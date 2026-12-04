import Foundation

/**
 * @brief 报告、会话、记忆与配置的原子 JSON 存储。
 */
struct ReportStorageImpl {
    private let root: URL
    private let namespaces: Set<String> = ["reports", "sessions", "memory", "config"]

    /**
     * @brief 使用 Application Support，并排除备份。
     */
    init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        root = base.appendingPathComponent("PocketInspect", isDirectory: true)
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var mutable = root
        try? mutable.setResourceValues(values)
    }

    /**
     * @brief 原子写入文档。
     * @param namespace 命名空间。
     * @param key 文档键。
     * @param json JSON 文本。
     * @return 是否成功。
     */
    func write(namespace: String, key: String, json: String) -> Bool {
        guard namespaces.contains(namespace), !key.contains(".."), !key.contains("/") else { return false }
        let dir = directory(namespace)
        let target = dir.appendingPathComponent(key)
        let temp = dir.appendingPathComponent(key + ".tmp")
        do {
            try json.data(using: .utf8)?.write(to: temp, options: .atomic)
            if FileManager.default.fileExists(atPath: target.path) {
                try FileManager.default.removeItem(at: target)
            }
            try FileManager.default.moveItem(at: temp, to: target)
            return true
        } catch {
            return false
        }
    }

    /**
     * @brief 读取文档。
     */
    func read(namespace: String, key: String) -> String? {
        guard namespaces.contains(namespace) else { return nil }
        return try? String(contentsOf: directory(namespace).appendingPathComponent(key), encoding: .utf8)
    }

    /**
     * @brief 删除文档。
     */
    func delete(namespace: String, key: String) -> Bool {
        guard namespaces.contains(namespace) else { return false }
        do {
            try FileManager.default.removeItem(at: directory(namespace).appendingPathComponent(key))
            return true
        } catch {
            return false
        }
    }

    /**
     * @brief 列出文档键。
     */
    func list(namespace: String) -> [String] {
        guard namespaces.contains(namespace) else { return [] }
        let urls = (try? FileManager.default.contentsOfDirectory(at: directory(namespace), includingPropertiesForKeys: nil)) ?? []
        return urls.map(\.lastPathComponent).sorted()
    }

    /**
     * @brief 取得命名空间目录。
     */
    private func directory(_ namespace: String) -> URL {
        let url = root.appendingPathComponent(namespace, isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }
}
