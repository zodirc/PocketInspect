import Foundation

/**
 * @brief 流式请求描述，与 TurboModule 契约字段对齐。
 */
struct LlmStreamRequest {
    let requestId: String
    let profileId: String
    let endpointUrl: String
    let authHeaderName: String
    let authSchemePrefix: String
    let extraHeadersJson: String
    let bodyJson: String
    let connectTimeoutMs: Int
    let idleReadTimeoutMs: Int
}

/**
 * @brief URLSession 增量读取、跨包 UTF-8 重组、32 毫秒节流与跨域重定向阻断。
 */
final class LlmTransportImpl: NSObject, URLSessionDataDelegate {
    private let vault = KeychainCredentialVault()
    private var tasks: [String: URLSessionDataTask] = [:]
    private var pending: [String: Data] = [:]
    private var buffers: [String: String] = [:]
    private var lastEmit: [String: Date] = [:]
    private let queue = DispatchQueue(label: "pocketinspect.llm")
    var onEvent: ((String, String, Int, String?, Int, String?, String?) -> Void)?

    /**
     * @brief 保存凭据并返回掩码。
     */
    func saveCredential(profileId: String, allowedOrigin: String, allowPlainHttpLan: Bool, apiKey: String) throws -> String {
        let payload: [String: Any] = ["apiKey": apiKey, "allowedOrigin": allowedOrigin, "allowPlainHttpLan": allowPlainHttpLan]
        try vault.save(profileId: profileId, payload: JSONSerialization.data(withJSONObject: payload))
        if apiKey.count <= 8 { return "***" }
        return String(apiKey.prefix(3)) + "..." + String(apiKey.suffix(4))
    }

    /**
     * @brief 校验源站后启动流。跨域重定向在代理方法中被丢弃。
     */
    func start(request: LlmStreamRequest) throws {
        guard let data = vault.load(profileId: request.profileId),
              let secret = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let apiKey = secret["apiKey"] as? String,
              let origin = secret["allowedOrigin"] as? String else {
            onEvent?(request.requestId, "ERROR", 0, nil, -1, "ERR_LLM_AUTH", "未配置密钥")
            return
        }
        guard let url = URL(string: request.endpointUrl), originOf(url) == origin else {
            onEvent?(request.requestId, "ERROR", 0, nil, -1, "ERR_LLM_ORIGIN_MISMATCH", "请求源站与凭据绑定不一致")
            return
        }
        let allowPlain = secret["allowPlainHttpLan"] as? Bool ?? false
        if url.scheme != "https" && !(allowPlain && isLan(url)) {
            onEvent?(request.requestId, "ERROR", 0, nil, -1, "ERR_LLM_ORIGIN_MISMATCH", "公网端点必须使用 HTTPS")
            return
        }
        var http = URLRequest(url: url)
        http.httpMethod = "POST"
        http.httpBody = request.bodyJson.data(using: .utf8)
        applyExtraHeaders(&http, json: request.extraHeadersJson, authHeaderName: request.authHeaderName)
        if request.authHeaderName != "NONE" {
            http.setValue(request.authSchemePrefix + apiKey, forHTTPHeaderField: request.authHeaderName)
        }
        let idle = Double(max(request.idleReadTimeoutMs, 1)) / 1000
        let resource = Double(max(request.connectTimeoutMs + request.idleReadTimeoutMs, 1)) / 1000
        http.timeoutInterval = idle
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = idle
        config.timeoutIntervalForResource = resource
        let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        let task = session.dataTask(with: http)
        queue.sync { tasks[request.requestId] = task }
        task.taskDescription = request.requestId
        onEvent?(request.requestId, "OPEN", 0, nil, -1, nil, nil)
        task.resume()
    }

    /**
     * @brief 凭据是否存在。
     * @param profileId 配置标识。
     * @return 是否已保存。
     */
    func hasCredential(profileId: String) -> Bool {
        vault.load(profileId: profileId) != nil
    }

    /**
     * @brief 删除凭据。
     * @param profileId 配置标识。
     * @return 是否删除成功。
     */
    func deleteCredential(profileId: String) -> Bool {
        vault.delete(profileId: profileId)
    }

    /**
     * @brief 取消任务。
     */
    func cancel(requestId: String) {
        queue.sync { tasks.removeValue(forKey: requestId)?.cancel() }
    }

    /**
     * @brief 取消全部在途流。模块销毁时调用。
     */
    func cancelAll() {
        queue.sync {
            for (_, task) in tasks {
                task.cancel()
            }
            tasks.removeAll()
        }
    }

    /**
     * @brief 解析附加头并跳过鉴权头名。鉴权头由调用方随后写入。
     * @param request 正在构造的请求。
     * @param json 附加头 JSON。
     * @param authHeaderName 鉴权头名。
     */
    private func applyExtraHeaders(_ request: inout URLRequest, json: String, authHeaderName: String) {
        guard let data = json.data(using: .utf8),
              let headers = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return
        }
        for (key, value) in headers {
            if key.caseInsensitiveCompare(authHeaderName) == .orderedSame {
                continue
            }
            if let text = value as? String, !text.isEmpty {
                request.setValue(text, forHTTPHeaderField: key)
            }
        }
    }

    /**
     * @brief 阻断跨域重定向，避免 Authorization 被带到其他主机。
     */
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        guard let current = task.originalRequest?.url, let next = newRequest.url, originOf(current) == originOf(next) else {
            completionHandler(nil)
            return
        }
        completionHandler(newRequest)
    }

    /**
     * @brief 重组 UTF-8 并按 32 毫秒推送。
     */
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        let requestId = dataTask.taskDescription ?? ""
        queue.sync {
            var pendingBytes = pending[requestId] ?? Data()
            pendingBytes.append(data)
            let (text, rest) = decodeComplete(pendingBytes)
            pending[requestId] = rest
            buffers[requestId, default: ""].append(text)
            let last = lastEmit[requestId] ?? .distantPast
            if Date().timeIntervalSince(last) >= 0.032, let chunk = buffers[requestId], !chunk.isEmpty {
                buffers[requestId] = ""
                lastEmit[requestId] = Date()
                onEvent?(requestId, "CHUNK", 200, chunk, -1, nil, nil)
            }
        }
    }

    /**
     * @brief 结束或报错。
     */
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let requestId = task.taskDescription ?? ""
        let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
        if let error {
            onEvent?(requestId, "ERROR", status, nil, -1, transportCode(error), error.localizedDescription)
        } else {
            queue.sync {
                if let chunk = buffers[requestId], !chunk.isEmpty {
                    onEvent?(requestId, "CHUNK", status, chunk, -1, nil, nil)
                }
            }
            onEvent?(requestId, "COMPLETE", status, nil, -1, nil, nil)
        }
    }

    /**
     * @brief 把系统网络错误收成现有错误码。断网不是读超时。
     * @param error 会话错误。
     * @returns 错误码。
     */
    private func transportCode(_ error: Error) -> String {
        let nsError = error as NSError
        if nsError.domain == NSURLErrorDomain {
            switch nsError.code {
            case NSURLErrorCancelled:
                return "ERR_LLM_CANCELLED"
            case NSURLErrorNotConnectedToInternet, NSURLErrorNetworkConnectionLost, NSURLErrorDataNotAllowed, NSURLErrorDNSLookupFailed:
                return "ERR_OFFLINE"
            default:
                break
            }
        }
        return "ERR_LLM_TIMEOUT"
    }

    /**
     * @brief 取出 scheme、host 与端口。
     */
    private func originOf(_ url: URL) -> String? {
        guard let scheme = url.scheme, let host = url.host else { return nil }
        let port = url.port ?? (scheme == "https" ? 443 : 80)
        return "\(scheme)://\(host):\(port)"
    }

    /**
     * @brief 判断是否为显式放行的局域网地址。
     */
    private func isLan(_ url: URL) -> Bool {
        guard let host = url.host else { return false }
        return host.hasPrefix("10.") || host.hasPrefix("192.168.") || host.hasPrefix("172.")
    }

    /**
     * @brief 保留尾部不完整 UTF-8 字节。
     */
    private func decodeComplete(_ data: Data) -> (String, Data) {
        var end = data.count
        var index = data.count - 1
        var cont = 0
        while index >= 0 && data[index] & 0xC0 == 0x80 && cont < 3 {
            index -= 1
            cont += 1
        }
        if index >= 0 {
            let lead = data[index]
            let need: Int
            if lead & 0x80 == 0 { need = 1 }
            else if lead & 0xE0 == 0xC0 { need = 2 }
            else if lead & 0xF0 == 0xE0 { need = 3 }
            else if lead & 0xF8 == 0xF0 { need = 4 }
            else { need = 1 }
            if data.count - index < need { end = index }
        }
        guard end > 0 else { return ("", data) }
        let text = String(data: data.prefix(end), encoding: .utf8) ?? ""
        return (text, data.suffix(data.count - end))
    }
}

/**
 * @brief 供 ObjC TurboModule 调用的流式传输入口。事件回调留在 ObjC 侧发到 JS。
 */
@objc(PILlmTransport)
final class PILlmTransport: NSObject {
    private let impl = LlmTransportImpl()

    /**
     * @brief 节流后的流式事件。参数依次为请求标识、事件类型、状态码、文本、Retry-After、错误码、错误信息。
     */
    @objc var onEvent: ((NSString, NSString, NSNumber, NSString?, NSNumber, NSString?, NSString?) -> Void)?

    /**
     * @brief 把 Swift 回调转成 ObjC block。
     */
    override init() {
        super.init()
        impl.onEvent = { [weak self] requestId, eventType, status, chunk, retry, code, message in
            self?.onEvent?(
                requestId as NSString,
                eventType as NSString,
                NSNumber(value: status),
                chunk as NSString?,
                NSNumber(value: retry),
                code as NSString?,
                message as NSString?
            )
        }
    }

    /**
     * @brief 保存凭据。
     * @param profileId 配置标识。
     * @param allowedOrigin 绑定源站。
     * @param allowPlainHttpLan 是否允许局域网明文。
     * @param apiKey 明文密钥，调用后不保留在 JS。
     * @return 掩码。
     */
    @objc func saveCredential(_ profileId: NSString, allowedOrigin: NSString, allowPlainHttpLan: Bool, apiKey: NSString) throws -> NSString {
        try impl.saveCredential(
            profileId: profileId as String,
            allowedOrigin: allowedOrigin as String,
            allowPlainHttpLan: allowPlainHttpLan,
            apiKey: apiKey as String
        ) as NSString
    }

    /**
     * @brief 查询凭据。
     * @param profileId 配置标识。
     * @return 是否存在。
     */
    @objc func hasCredential(_ profileId: NSString) -> Bool {
        impl.hasCredential(profileId: profileId as String)
    }

    /**
     * @brief 删除凭据。
     * @param profileId 配置标识。
     * @return 是否删除。
     */
    @objc func deleteCredential(_ profileId: NSString) -> Bool {
        impl.deleteCredential(profileId: profileId as String)
    }

    /**
     * @brief 启动流。失败通过 onEvent 回报。
     * @param requestId 请求标识。
     * @param profileId 配置标识。
     * @param endpointUrl 端点。
     * @param authHeaderName 鉴权头。
     * @param authSchemePrefix 鉴权前缀。
     * @param extraHeadersJson 附加头 JSON。
     * @param bodyJson 请求体。
     * @param connectTimeoutMs 连接超时。
     * @param idleReadTimeoutMs 读空闲超时。
     */
    @objc func begin(
        _ requestId: NSString,
        profileId: NSString,
        endpointUrl: NSString,
        authHeaderName: NSString,
        authSchemePrefix: NSString,
        extraHeadersJson: NSString,
        bodyJson: NSString,
        connectTimeoutMs: NSNumber,
        idleReadTimeoutMs: NSNumber
    ) {
        let request = LlmStreamRequest(
            requestId: requestId as String,
            profileId: profileId as String,
            endpointUrl: endpointUrl as String,
            authHeaderName: authHeaderName as String,
            authSchemePrefix: authSchemePrefix as String,
            extraHeadersJson: extraHeadersJson as String,
            bodyJson: bodyJson as String,
            connectTimeoutMs: connectTimeoutMs.intValue,
            idleReadTimeoutMs: idleReadTimeoutMs.intValue
        )
        do {
            try impl.start(request: request)
        } catch {
            onEvent?(requestId, "ERROR", 0, nil, NSNumber(value: -1), "ERR_LLM_BAD_REQUEST", error.localizedDescription as NSString)
        }
    }

    /**
     * @brief 取消流。
     * @param requestId 请求标识。
     */
    @objc func cancel(_ requestId: NSString) {
        impl.cancel(requestId: requestId as String)
    }

    /**
     * @brief 取消全部在途流。
     */
    @objc func cancelAll() {
        impl.cancelAll()
    }
}
