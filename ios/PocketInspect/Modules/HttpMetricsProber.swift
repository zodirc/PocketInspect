import Foundation

/**
 * @brief 用 URLSessionTaskMetrics 提取 DNS、TCP、TLS 与首字节耗时。不中途取消任务，以免丢掉指标。
 */
final class HttpMetricsProber: NSObject, URLSessionDataDelegate {
    private let lock = NSLock()
    private var metricsByTask: [Int: URLSessionTaskMetrics] = [:]
    private var waits: [Int: ProbeWait] = [:]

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
        config.timeoutIntervalForResource = Double(timeoutMs) / 1000
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        var request = URLRequest(url: target)
        request.httpMethod = "GET"
        let wait = ProbeWait(url: url)
        let task = session.dataTask(with: request)
        lock.lock()
        waits[task.taskIdentifier] = wait
        lock.unlock()
        task.resume()
        _ = wait.semaphore.wait(timeout: .now() + .milliseconds(timeoutMs + 500))
        lock.lock()
        let output = waits.removeValue(forKey: task.taskIdentifier)?.output ?? failure(url, code: "ERR_TIMEOUT", message: "无响应")
        metricsByTask.removeValue(forKey: task.taskIdentifier)
        lock.unlock()
        session.finishTasksAndInvalidate()
        return output
    }

    /**
     * @brief 收完指标后再结束任务。这里只记下指标，不取消下载。
     */
    func urlSession(_ session: URLSession, task: URLSessionTask, didFinishCollecting metrics: URLSessionTaskMetrics) {
        lock.lock()
        metricsByTask[task.taskIdentifier] = metrics
        lock.unlock()
    }

    /**
     * @brief 忽略超出展示需要的正文，但不因此取消任务。
     */
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        _ = data
    }

    /**
     * @brief 任务结束后组装结果并唤醒等待方。
     */
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        lock.lock()
        let metrics = metricsByTask[task.taskIdentifier]
        let wait = waits[task.taskIdentifier]
        lock.unlock()
        guard let wait else {
            return
        }
        let http = task.response as? HTTPURLResponse
        let timing = durations(metrics)
        if let nsError = error as NSError?, nsError.code == NSURLErrorAppTransportSecurityRequiresSecureConnection || nsError.code == -1022 {
            wait.output = failure(wait.url, code: "ERR_ATS_BLOCKED", message: nsError.localizedDescription)
        } else if let http {
            wait.output = [
                "url": wait.url,
                "reachable": true,
                "statusCode": http.statusCode,
                "protocol": metrics?.transactionMetrics.last?.networkProtocolName ?? "http/1.1",
                "tlsVersion": NSNull(),
                "dnsDurationMs": timing.dns,
                "tcpDurationMs": timing.tcp,
                "tlsDurationMs": timing.tls,
                "ttfbDurationMs": timing.ttfb,
                "totalDurationMs": timing.total,
                "errorCode": NSNull(),
                "errorMessage": NSNull(),
            ]
        } else if let error {
            wait.output = failure(wait.url, code: "ERR_TIMEOUT", message: error.localizedDescription)
        }
        wait.semaphore.signal()
    }

    /**
     * @brief 从最后一次事务里取分段耗时。
     * @param metrics 任务指标。
     * @return 五段毫秒数。
     */
    private func durations(_ metrics: URLSessionTaskMetrics?) -> (dns: Double, tcp: Double, tls: Double, ttfb: Double, total: Double) {
        guard let transaction = metrics?.transactionMetrics.last else {
            return (0, 0, 0, 0, 0)
        }
        return (
            milliseconds(transaction.domainLookupStartDate, transaction.domainLookupEndDate),
            milliseconds(transaction.connectStartDate, transaction.connectEndDate),
            milliseconds(transaction.secureConnectionStartDate, transaction.secureConnectionEndDate),
            milliseconds(transaction.requestStartDate, transaction.responseStartDate),
            milliseconds(transaction.fetchStartDate, transaction.responseEndDate)
        )
    }

    /**
     * @brief 两个时间点的毫秒差。缺任一端时记 0。
     * @param start 开始。
     * @param end 结束。
     * @return 毫秒。
     */
    private func milliseconds(_ start: Date?, _ end: Date?) -> Double {
        guard let start, let end else {
            return 0
        }
        return max(0, end.timeIntervalSince(start) * 1000)
    }

    /**
     * @brief 构造失败结果。
     * @param url 地址。
     * @param code 错误码。
     * @param message 说明。
     * @return 结果字典。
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

/**
 * @brief 单次 HTTP 探测的等待槽。
 */
private final class ProbeWait {
    let url: String
    let semaphore = DispatchSemaphore(value: 0)
    var output: [String: Any]
    init(url: String) {
        self.url = url
        self.output = [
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
            "errorCode": "ERR_TIMEOUT",
            "errorMessage": "无响应",
        ]
    }
}
