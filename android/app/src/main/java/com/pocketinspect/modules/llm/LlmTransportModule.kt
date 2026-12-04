package com.pocketinspect.modules.llm

import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableMap
import com.pocketinspect.specs.NativeLlmTransportSpec
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.nio.charset.StandardCharsets
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * @brief 同源校验、防重定向和 32 毫秒节流的流式传输。密钥只在原生层注入。
 */
class LlmTransportModule(context: ReactApplicationContext) : NativeLlmTransportSpec(context) {
    private val prefs = context.getSharedPreferences("pocketinspect_llm_vault", 0)
    private val vault = KeystoreCredentialVault()
    private val calls = ConcurrentHashMap<String, Call>()
    private val client = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    /**
     * @brief 保存凭据并立刻丢掉明文。
     */
    override fun saveCredential(profileId: String, allowedOrigin: String, allowPlainHttpLan: Boolean, apiKey: String, promise: com.facebook.react.bridge.Promise) {
        try {
            val mask = vault.save(profileId, allowedOrigin, allowPlainHttpLan, apiKey) { id, packed ->
                prefs.edit().putString(id, packed).apply()
            }
            promise.resolve(mask)
        } catch (error: Throwable) {
            promise.reject("ERR_STORAGE_IO", error.message, error)
        }
    }

    /**
     * @brief 查询凭据是否存在。
     */
    override fun hasCredential(profileId: String, promise: com.facebook.react.bridge.Promise) {
        promise.resolve(prefs.contains(profileId))
    }

    /**
     * @brief 删除凭据。
     */
    override fun deleteCredential(profileId: String, promise: com.facebook.react.bridge.Promise) {
        promise.resolve(prefs.edit().remove(profileId).commit())
    }

    /**
     * @brief 校验源站后建立流式连接，并按 32 毫秒合并文本块。
     */
    override fun startStream(request: ReadableMap, promise: com.facebook.react.bridge.Promise) {
        val requestId = request.getString("requestId") ?: return promise.reject("ERR_LLM_BAD_REQUEST", "缺少 requestId")
        val profileId = request.getString("profileId") ?: return promise.reject("ERR_LLM_AUTH", "缺少 profileId")
        val endpoint = request.getString("endpointUrl") ?: return promise.reject("ERR_LLM_BAD_REQUEST", "缺少地址")
        val packed = prefs.getString(profileId, null) ?: return promise.reject("ERR_LLM_AUTH", "未配置密钥")
        val secret = parseSecret(vault.decrypt(packed))
        val origin = originOf(endpoint)
        if (origin == null || origin != secret.origin) {
            emit(requestId, "ERROR", 0, null, -1, "ERR_LLM_ORIGIN_MISMATCH", "请求源站与凭据绑定不一致")
            promise.resolve(null)
            return
        }
        if (!endpoint.startsWith("https://") && !(secret.allowPlain && isLanHttp(endpoint))) {
            emit(requestId, "ERROR", 0, null, -1, "ERR_LLM_ORIGIN_MISMATCH", "公网端点必须使用 HTTPS")
            promise.resolve(null)
            return
        }
        val headerName = request.getString("authHeaderName") ?: "Authorization"
        val prefix = request.getString("authSchemePrefix") ?: ""
        val builder = Request.Builder().url(endpoint).post((request.getString("bodyJson") ?: "{}").toRequestBody(JSON))
        if (headerName != "NONE") {
            builder.header(headerName, prefix + secret.apiKey)
        }
        val call = client.newBuilder()
            .connectTimeout((request.getDouble("connectTimeoutMs")).toLong(), TimeUnit.MILLISECONDS)
            .readTimeout((request.getDouble("idleReadTimeoutMs")).toLong(), TimeUnit.MILLISECONDS)
            .build()
            .newCall(builder.build())
        calls[requestId] = call
        promise.resolve(null)
        Thread {
            try {
                emit(requestId, "OPEN", 0, null, -1, null, null)
                val response = call.execute()
                val retryAfter = response.header("Retry-After")?.toDoubleOrNull()?.toInt() ?: -1
                if (!response.isSuccessful) {
                    emit(requestId, "ERROR", response.code, null, retryAfter, httpCode(response.code), response.message)
                    return@Thread
                }
                val source = response.body?.source() ?: return@Thread
                val decoder = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                val pending = ByteArrayOutputStream()
                var lastEmit = System.nanoTime()
                val text = StringBuilder()
                while (!source.exhausted()) {
                    val chunk = source.readByteArray(4096)
                    pending.write(chunk)
                    val decoded = decodeComplete(decoder, pending)
                    if (decoded.isNotEmpty()) {
                        text.append(decoded)
                    }
                    val elapsedMs = (System.nanoTime() - lastEmit) / 1_000_000
                    if (text.isNotEmpty() && elapsedMs >= 32) {
                        emit(requestId, "CHUNK", response.code, text.toString(), -1, null, null)
                        text.setLength(0)
                        lastEmit = System.nanoTime()
                    }
                }
                if (text.isNotEmpty()) {
                    emit(requestId, "CHUNK", response.code, text.toString(), -1, null, null)
                }
                emit(requestId, "COMPLETE", response.code, null, -1, null, null)
            } catch (error: Throwable) {
                emit(requestId, "ERROR", 0, null, -1, "ERR_LLM_TIMEOUT", error.message)
            } finally {
                calls.remove(requestId)
            }
        }.start()
    }

    /**
     * @brief 立即取消底层调用。
     */
    override fun cancelStream(requestId: String, promise: com.facebook.react.bridge.Promise) {
        calls.remove(requestId)?.cancel()
        promise.resolve(null)
    }

    /**
     * @brief 向 JS 发送节流后的事件。
     */
    private fun emit(requestId: String, type: String, status: Int, chunk: String?, retryAfter: Int, code: String?, message: String?) {
        val map = Arguments.createMap()
        map.putString("requestId", requestId)
        map.putString("eventType", type)
        map.putInt("statusCode", status)
        if (chunk == null) map.putNull("chunk") else map.putString("chunk", chunk)
        map.putInt("retryAfterSeconds", retryAfter)
        if (code == null) map.putNull("errorCode") else map.putString("errorCode", code)
        if (message == null) map.putNull("errorMessage") else map.putString("errorMessage", message)
        emitOnStreamEvent(map)
    }

    /**
     * @brief 只解码完整的 UTF-8 前缀，残余字节留在缓冲。
     */
    private fun decodeComplete(decoder: java.nio.charset.CharsetDecoder, pending: ByteArrayOutputStream): String {
        val bytes = pending.toByteArray()
        var end = bytes.size
        var index = bytes.size - 1
        var cont = 0
        while (index >= 0 && bytes[index].toInt() and 0xC0 == 0x80 && cont < 3) {
            index -= 1
            cont += 1
        }
        if (index >= 0) {
            val lead = bytes[index].toInt() and 0xFF
            val need = when {
                lead and 0x80 == 0 -> 1
                lead and 0xE0 == 0xC0 -> 2
                lead and 0xF0 == 0xE0 -> 3
                lead and 0xF8 == 0xF0 -> 4
                else -> 1
            }
            if (bytes.size - index < need) {
                end = index
            }
        }
        if (end <= 0) return ""
        val out = decoder.decode(ByteBuffer.wrap(bytes, 0, end))
        val rest = bytes.copyOfRange(end, bytes.size)
        pending.reset()
        pending.write(rest)
        return out.toString()
    }

    private fun originOf(url: String): String? {
        val uri = Uri.parse(url)
        val scheme = uri.scheme ?: return null
        val host = uri.host ?: return null
        val port = if (uri.port == -1) if (scheme == "https") 443 else 80 else uri.port
        return "$scheme://$host:$port"
    }

    private fun isLanHttp(url: String): Boolean {
        val host = Uri.parse(url).host ?: return false
        return host.startsWith("10.") || host.startsWith("192.168.") || host.startsWith("172.")
    }

    private fun httpCode(status: Int): String {
        return when (status) {
            401, 403 -> "ERR_LLM_AUTH"
            402 -> "ERR_LLM_QUOTA"
            429 -> "ERR_LLM_RATE_LIMIT"
            502, 503, 529 -> "ERR_LLM_OVERLOADED"
            else -> "ERR_LLM_BAD_REQUEST"
        }
    }

    private fun parseSecret(json: String): Secret {
        val apiKey = Regex(""""apiKey"\s*:\s*"((?:\\.|[^"])*)"""").find(json)?.groupValues?.get(1) ?: ""
        val origin = Regex(""""allowedOrigin"\s*:\s*"((?:\\.|[^"])*)"""").find(json)?.groupValues?.get(1) ?: ""
        val allow = json.contains(""""allowPlainHttpLan":true""")
        return Secret(apiKey.replace("\\\"", "\""), origin, allow)
    }

    private data class Secret(val apiKey: String, val origin: String, val allowPlain: Boolean)

    companion object {
        private val JSON = "application/json; charset=utf-8".toMediaType()
    }
}
