import Foundation
import Security

/**
 * @brief 使用 Keychain 保存模型凭据，设备解锁后才可读取，且不进入备份。
 */
struct KeychainCredentialVault {
    /**
     * @brief 写入凭据。
     * @param profileId 配置标识。
     * @param payload 已序列化的凭据 JSON。
     */
    func save(profileId: String, payload: Data) throws {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "pocketinspect.llm",
            kSecAttrAccount as String: profileId,
        ]
        SecItemDelete(query as CFDictionary)
        var insert = query
        insert[kSecValueData as String] = payload
        insert[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let status = SecItemAdd(insert as CFDictionary, nil)
        if status != errSecSuccess {
            throw NSError(domain: "ERR_STORAGE_IO", code: Int(status))
        }
    }

    /**
     * @brief 读取凭据。
     * @param profileId 配置标识。
     * @return JSON 数据。
     */
    func load(profileId: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "pocketinspect.llm",
            kSecAttrAccount as String: profileId,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess else { return nil }
        return item as? Data
    }

    /**
     * @brief 删除凭据。
     * @param profileId 配置标识。
     * @return 是否删除成功。
     */
    func delete(profileId: String) -> Bool {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "pocketinspect.llm",
            kSecAttrAccount as String: profileId,
        ]
        return SecItemDelete(query as CFDictionary) == errSecSuccess
    }
}
