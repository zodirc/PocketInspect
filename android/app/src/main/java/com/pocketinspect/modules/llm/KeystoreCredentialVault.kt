package com.pocketinspect.modules.llm

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * @brief 用 AndroidKeyStore 的 AES-GCM 保存 API Key，密钥不出硬件安全域。
 */
class KeystoreCredentialVault(private val preferencesName: String = "pocketinspect_llm_vault") {
    private val store = KeyStore.getInstance(ANDROID_KEY_STORE).apply { load(null) }

    /**
     * @brief 加密并保存凭据，返回脱敏掩码。明文只存在于本次调用栈。
     * @param profileId 配置标识。
     * @param allowedOrigin 允许的源站。
     * @param allowPlainHttpLan 是否允许该内网源站明文。
     * @param apiKey 明文密钥。
     * @param writer 把密文写入私有偏好的函数。
     * @return 掩码。
     */
    fun save(
        profileId: String,
        allowedOrigin: String,
        allowPlainHttpLan: Boolean,
        apiKey: String,
        writer: (String, String) -> Unit,
    ): String {
        val payload = """{"apiKey":${json(apiKey)},"allowedOrigin":${json(allowedOrigin)},"allowPlainHttpLan":$allowPlainHttpLan}"""
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        val encrypted = cipher.doFinal(payload.toByteArray(Charsets.UTF_8))
        val packed = Base64.encodeToString(cipher.iv + encrypted, Base64.NO_WRAP)
        writer(profileId, packed)
        return mask(apiKey)
    }

    /**
     * @brief 解密凭据。
     * @param packed Base64 密文。
     * @return JSON 明文。
     */
    fun decrypt(packed: String): String {
        val bytes = Base64.decode(packed, Base64.NO_WRAP)
        val iv = bytes.copyOfRange(0, GCM_IV_LENGTH)
        val body = bytes.copyOfRange(GCM_IV_LENGTH, bytes.size)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, iv))
        return cipher.doFinal(body).toString(Charsets.UTF_8)
    }

    /**
     * @brief 取得或创建硬件绑定密钥。
     * @return AES 密钥。
     */
    private fun secretKey(): SecretKey {
        val existing = store.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) {
            return existing
        }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEY_STORE)
        generator.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build(),
        )
        return generator.generateKey()
    }

    /**
     * @brief 生成界面可展示的掩码。
     * @param apiKey 明文。
     * @return 掩码。
     */
    private fun mask(apiKey: String): String {
        if (apiKey.length <= 8) return "***"
        return apiKey.take(3) + "..." + apiKey.takeLast(4)
    }

    /**
     * @brief 最小 JSON 字符串转义。
     * @param value 原文。
     * @return JSON 字符串字面量。
     */
    private fun json(value: String): String {
        return "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
    }

    companion object {
        private const val ANDROID_KEY_STORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "pocketinspect.llm.aes"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val GCM_IV_LENGTH = 12
    }
}
