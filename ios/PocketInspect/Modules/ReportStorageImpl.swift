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
     * @brief 原子保存报告并淘汰超出上限的最旧记录。
     * @param summary 索引字段。
     * @param reportJson 报告正文。
     * @param maxKeepCount 保留条数。
     * @return 报告标识。
     */
    func saveReport(summary: [String: Any], reportJson: String, maxKeepCount: Int) -> String? {
        guard let id = summary["id"] as? String, !id.isEmpty, maxKeepCount > 0 else { return nil }
        guard write(namespace: "reports", key: "\(id).json", json: reportJson) else { return nil }
        var rows = readIndex().filter { ($0["id"] as? String) != id }
        rows.append(summary)
        rows.sort { ($0["createdAtIso"] as? String ?? "") < ($1["createdAtIso"] as? String ?? "") }
        while rows.count > maxKeepCount {
            if let removed = rows.first?["id"] as? String {
                _ = delete(namespace: "reports", key: "\(removed).json")
            }
            rows.removeFirst()
        }
        guard let data = try? JSONSerialization.data(withJSONObject: rows), let text = String(data: data, encoding: .utf8) else {
            return nil
        }
        return write(namespace: "reports", key: "index.json", json: text) ? id : nil
    }

    /**
     * @brief 读取报告索引。
     * @return 索引行。
     */
    func reportIndex() -> [[String: Any]] {
        readIndex()
    }

    /**
     * @brief 读取报告正文。
     * @param reportId 报告标识。
     * @return JSON 文本。
     */
    func reportDetail(reportId: String) -> String? {
        read(namespace: "reports", key: "\(reportId).json")
    }

    /**
     * @brief 删除报告并更新索引。
     * @param reportId 报告标识。
     * @return 正文是否被删除。
     */
    func deleteReport(reportId: String) -> Bool {
        let removed = delete(namespace: "reports", key: "\(reportId).json")
        let kept = readIndex().filter { ($0["id"] as? String) != reportId }
        if let data = try? JSONSerialization.data(withJSONObject: kept), let text = String(data: data, encoding: .utf8) {
            _ = write(namespace: "reports", key: "index.json", json: text)
        }
        return removed
    }

    /**
     * @brief 清空报告目录。
     */
    func clearReports() {
        list(namespace: "reports").forEach { _ = delete(namespace: "reports", key: $0) }
    }

    /**
     * @brief 写出待分享文件。界面层负责弹出分享面板。
     * @param reportId 报告标识。
     * @param format json 或 md。
     * @param markdown Markdown 正文。
     * @return 文件地址。
     */
    func exportFile(reportId: String, format: String, markdown: String?) -> URL? {
        let ext = format == "md" ? "md" : "json"
        let body = format == "md" ? markdown : reportDetail(reportId: reportId)
        guard let body, write(namespace: "reports", key: "\(reportId).\(ext)", json: body) else { return nil }
        return directory("reports").appendingPathComponent("\(reportId).\(ext)")
    }

    /**
     * @brief 读取索引，损坏时返回空数组。
     * @return 索引行。
     */
    private func readIndex() -> [[String: Any]] {
        guard let text = read(namespace: "reports", key: "index.json"),
              let data = text.data(using: .utf8),
              let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            return []
        }
        return rows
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

/**
 * @brief 供 ObjC TurboModule 调用的沙箱存储入口。
 */
@objc(PIReportStorage)
final class PIReportStorage: NSObject {
    private let impl = ReportStorageImpl()

    /**
     * @brief 保存报告。
     * @param summary 索引字段。
     * @param reportJson 正文。
     * @param maxKeepCount 保留条数。
     * @return 报告标识，失败时为空。
     */
    @objc func saveReport(_ summary: NSDictionary, reportJson: NSString, maxKeepCount: NSNumber) -> NSString? {
        guard let id = impl.saveReport(summary: summary as? [String: Any] ?? [:], reportJson: reportJson as String, maxKeepCount: maxKeepCount.intValue) else {
            return nil
        }
        return id as NSString
    }

    /**
     * @brief 报告索引。
     * @return 行数组。
     */
    @objc func reportIndex() -> NSArray {
        let rows = impl.reportIndex()
        guard JSONSerialization.isValidJSONObject(rows),
              let data = try? JSONSerialization.data(withJSONObject: rows),
              let objects = try? JSONSerialization.jsonObject(with: data) as? NSArray else {
            return NSArray()
        }
        return objects
    }

    /**
     * @brief 报告正文。
     * @param reportId 报告标识。
     * @return JSON。
     */
    @objc func reportDetail(_ reportId: NSString) -> NSString? {
        guard let json = impl.reportDetail(reportId: reportId as String) else { return nil }
        return json as NSString
    }

    /**
     * @brief 删除报告。
     * @param reportId 报告标识。
     * @return 是否删掉正文。
     */
    @objc func deleteReport(_ reportId: NSString) -> Bool {
        impl.deleteReport(reportId: reportId as String)
    }

    /**
     * @brief 清空报告。
     */
    @objc func clearReports() {
        impl.clearReports()
    }

    /**
     * @brief 导出文件路径。
     * @param reportId 报告标识。
     * @param format json 或 md。
     * @param markdown Markdown。
     * @return 文件路径。
     */
    @objc func exportPath(_ reportId: NSString, format: NSString, markdown: NSString?) -> NSString? {
        guard let path = impl.exportFile(reportId: reportId as String, format: format as String, markdown: markdown as String?)?.path else {
            return nil
        }
        return path as NSString
    }

    /**
     * @brief 写入文档。reports 命名空间不走这条入口。
     * @param namespace 命名空间。
     * @param docKey 文档键。
     * @param json 正文。
     * @return 是否成功。
     */
    @objc func writeDocument(_ namespace: NSString, docKey: NSString, json: NSString) -> Bool {
        let space = namespace as String
        guard space != "reports" else { return false }
        return impl.write(namespace: space, key: docKey as String, json: json as String)
    }

    /**
     * @brief 读取文档。
     * @param namespace 命名空间。
     * @param docKey 文档键。
     * @return JSON。
     */
    @objc func readDocument(_ namespace: NSString, docKey: NSString) -> NSString? {
        guard let json = impl.read(namespace: namespace as String, key: docKey as String) else { return nil }
        return json as NSString
    }

    /**
     * @brief 删除文档。
     * @param namespace 命名空间。
     * @param docKey 文档键。
     * @return 是否删除。
     */
    @objc func deleteDocument(_ namespace: NSString, docKey: NSString) -> Bool {
        impl.delete(namespace: namespace as String, key: docKey as String)
    }

    /**
     * @brief 列出文档键。
     * @param namespace 命名空间。
     * @return 键列表。
     */
    @objc func listDocuments(_ namespace: NSString) -> NSArray {
        impl.list(namespace: namespace as String) as NSArray
    }
}
