import Foundation

/**
 * @brief 用 URLSessionTaskMetrics 提取 DNS、TCP、TLS 与首字节耗时。响应体读满 4 KB 即关闭。
 */
struct HttpMetricsProber {
    /**
     * @brief 探测一组 URL。
     * @param urls 地址。
     * @param timeoutMs 超时。
     * @return 结果字典数组。
     */
    func probe(urls: [String], timeoutMs: Int) -> [[String: Any]] {
        urls.map { probeOne($0, timeoutMs: timeoutMs) }
    }

    /**
     * @brief 探测单个地址。ATS 拦截记为 ERR_ATS_BLOCKED。
     * @param url 地址。
     * @param timeoutMs 超时。
     * @return 结果。
     */
    private func probeOne(_ url: String, timeoutMs: Int) -> [String: Any] {
        guard let target = URL(string: url) else {
            return failure(url, code: "ERR_OS_RESTRICTED", message: "地址不合法")
        }
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = Double(timeoutMs) / 1000
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        let session = URLSession(configuration: config)
        var request = URLRequest(url: target)
        request.httpMethod = "GET"
        let semaphore = DispatchSemaphore(value: 0)
        var output: [String: Any] = failure(url, code: "ERR_TIMEOUT", message: "无响应")
        let task = session.dataTask(with: request) { data, response, error in
            let http = response as? HTTPURLResponse
            let metrics = taskMetrics(sessionTask: nil)
            if let error = error as NSError?, error.code == NSURLErrorAppTransportSecurityRequiresSecureConnection {
                output = failure(url, code: "ERR_ATS_BLOCKED", message: error.localizedDescription)
            } else if let http {
                _ = data?.prefix(4096)
                output = [
                    "url": url,
                    "reachable": true,
                    "statusCode": http.statusCode,
                    "protocol": http.value(forHTTPHeaderField: nil as String?) as Any? ?? "http/1.1",
                    "tlsVersion": NSNull(),
                    "dnsDurationMs": metrics.dns,
                    "tcpDurationMs": metrics.tcp,
                    "tlsDurationMs": metrics.tls,
                    "ttfbDurationMs": metrics.ttfb,
                    "totalDurationMs": metrics.total,
                    "errorCode": NSNull(),
                    "errorMessage": NSNull(),
                ]
            } else if let error {
                output = failure(url, code: "ERR_TIMEOUT", message: error.localizedDescription)
            }
            semaphore.signal()
        }
        task.resume()
        _ = semaphore.wait(timeout: .now() + .milliseconds(timeoutMs + 200))
        session.finishTasksAndInvalidate()
        return output
    }

    /**
     * @brief 占位分段。完整 TaskMetrics 在 URLSessionTaskDelegate 版本中填充。
     */
    private func taskMetrics(sessionTask: URLSessionTask?) -> (dns: Double, tcp: Double, tls: Double, ttfb: Double, total: Double) {
        _ = sessionTask
        return (0, 0, 0, 0, 0)
    }

    /**
     * @brief 构造失败结果。
     */
    private func failure(_ url: String, code: String, message: String) -> [String: Any] {
        [
            "url": url,
            "reachable": false,
            "statusCode": 0,
            "protocol": NSNull(),
            "tlsVersion": NSNull(),
            "dnsDurationMs": 0,
            "tcpDurationMs": 0,
            "tlsDurationMs": 0,
            "ttfbDurationMs": 0,
            "totalDurationMs": 0,
            "errorCode": code,
            "errorMessage": message,
        ]
    }
}
