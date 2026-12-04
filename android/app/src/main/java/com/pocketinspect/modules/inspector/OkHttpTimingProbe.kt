package com.pocketinspect.modules.inspector

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableArray
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.EventListener
import java.util.concurrent.TimeUnit

/**
 * @brief 禁用连接池的 HTTPS 分段计时。只发 GET，读取上限 4 KB。
 */
class OkHttpTimingProbe {
    /**
     * @brief 逐个探测 URL。
     * @param urls 地址列表。
     * @param timeoutMs 超时。
     * @return 结果数组。
     */
    fun probe(urls: List<String>, timeoutMs: Long): WritableArray {
        val array = Arguments.createArray()
        urls.forEach { url -> array.pushMap(probeOne(url, timeoutMs)) }
        return array
    }

    /**
     * @brief 探测单个地址并拆出 DNS、TCP、TLS、TTFB。
     * @param url 地址。
     * @param timeoutMs 超时。
     * @return 结果映射。
     */
    private fun probeOne(url: String, timeoutMs: Long): com.facebook.react.bridge.WritableMap {
        val timing = Timing()
        val client = OkHttpClient.Builder()
            .connectTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .readTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .retryOnConnectionFailure(false)
            .eventListener(object : EventListener() {
                override fun dnsStart(call: okhttp3.Call, domainName: String) { timing.dnsStart = now() }
                override fun dnsEnd(call: okhttp3.Call, domainName: String, inetAddressList: List<java.net.InetAddress>) { timing.dnsMs = since(timing.dnsStart) }
                override fun connectStart(call: okhttp3.Call, inetSocketAddress: java.net.InetSocketAddress, proxy: java.net.Proxy) { timing.tcpStart = now() }
                override fun secureConnectStart(call: okhttp3.Call) { timing.tcpMs = since(timing.tcpStart); timing.tlsStart = now() }
                override fun secureConnectEnd(call: okhttp3.Call, handshake: okhttp3.Handshake?) {
                    timing.tlsMs = since(timing.tlsStart)
                    timing.tlsVersion = handshake?.tlsVersion?.javaName
                }
                override fun responseHeadersStart(call: okhttp3.Call) { timing.ttfbMs = since(timing.started) }
            })
            .build()
        val map = Arguments.createMap()
        map.putString("url", url)
        timing.started = now()
        try {
            val response = client.newCall(Request.Builder().url(url).get().header("Cache-Control", "no-cache").build()).execute()
            val body = response.body
            body?.byteStream()?.use { input ->
                val buffer = ByteArray(4096)
                input.read(buffer)
            }
            body?.close()
            map.putBoolean("reachable", true)
            map.putInt("statusCode", response.code)
            map.putString("protocol", response.protocol.toString())
            map.putString("tlsVersion", timing.tlsVersion)
            map.putDouble("dnsDurationMs", timing.dnsMs)
            map.putDouble("tcpDurationMs", timing.tcpMs)
            map.putDouble("tlsDurationMs", timing.tlsMs)
            map.putDouble("ttfbDurationMs", timing.ttfbMs)
            map.putDouble("totalDurationMs", since(timing.started))
            map.putNull("errorCode")
            map.putNull("errorMessage")
            response.close()
        } catch (error: Throwable) {
            map.putBoolean("reachable", false)
            map.putInt("statusCode", 0)
            map.putNull("protocol")
            map.putNull("tlsVersion")
            map.putDouble("dnsDurationMs", timing.dnsMs)
            map.putDouble("tcpDurationMs", timing.tcpMs)
            map.putDouble("tlsDurationMs", timing.tlsMs)
            map.putDouble("ttfbDurationMs", 0.0)
            map.putDouble("totalDurationMs", since(timing.started))
            map.putString("errorCode", "ERR_TIMEOUT")
            map.putString("errorMessage", error.message)
        }
        return map
    }

    private fun now() = System.nanoTime()
    private fun since(started: Long) = if (started == 0L) 0.0 else (System.nanoTime() - started) / 1_000_000.0

    private class Timing {
        var started = 0L
        var dnsStart = 0L
        var tcpStart = 0L
        var tlsStart = 0L
        var dnsMs = 0.0
        var tcpMs = 0.0
        var tlsMs = 0.0
        var ttfbMs = 0.0
        var tlsVersion: String? = null
    }
}
