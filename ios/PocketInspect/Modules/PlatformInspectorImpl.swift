import Foundation
import Darwin
import Network
import UIKit

/**
 * @brief 采集 iOS 允许公开的设备、环境与网络路径。不读取 Wi-Fi 标识。
 */
struct PlatformInspectorImpl {
    /**
     * @brief 设备快照。安全补丁在 iOS 上标记为不支持。
     * @return 字段字典。
     */
    func deviceInfo() -> [String: Any] {
        let process = ProcessInfo.processInfo
        let display = mainThreadDisplay()
        return [
            "platform": "ios",
            "brand": "Apple",
            "modelName": machine(),
            "modelIdentifier": machine(),
            "osVersion": process.operatingSystemVersionString,
            "buildNumber": "",
            "securityPatch": ["status": "UNSUPPORTED_BY_OS", "value": NSNull()],
            "cpuArch": "arm64",
            "supportedAbis": ["arm64"],
            "cpuCores": process.activeProcessorCount,
            "totalMemoryBytes": process.physicalMemory,
            "availableMemoryBytes": osAvailableMemory(),
            "totalStorageBytes": volumeCapacity(),
            "availableStorageBytes": volumeAvailable(),
            "batteryLevel": display.level,
            "batteryState": display.state,
            "screenWidthPx": display.width,
            "screenHeightPx": display.height,
            "pixelDensity": display.scale,
        ]
    }

    /**
     * @brief 在主线程读取电量和屏幕。JS 线程不是主线程，因此用同步派发。
     * @return 电量、充电状态和像素尺寸。
     */
    private func mainThreadDisplay() -> (level: Float, state: String, width: Int, height: Int, scale: Double) {
        let read = {
            let device = UIDevice.current
            device.isBatteryMonitoringEnabled = true
            let state: String
            switch device.batteryState {
            case .charging:
                state = "CHARGING"
            case .full:
                state = "FULL"
            case .unplugged:
                state = "UNPLUGGED"
            default:
                state = "UNKNOWN"
            }
            let bounds = UIScreen.main.bounds
            let scale = UIScreen.main.scale
            return (device.batteryLevel, state, Int(bounds.width * scale), Int(bounds.height * scale), Double(scale))
        }
        if Thread.isMainThread {
            return read()
        }
        return DispatchQueue.main.sync(execute: read)
    }

    /**
     * @brief 环境快照。开发者开关在 iOS 上不可读。
     * @return 字段字典。
     */
    func environmentInfo() -> [String: Any] {
        return [
            "isEmulator": machine().contains("x86") || machine().contains("i386"),
            "isRootedOrJailbrokenHeuristic": ["status": "OK", "value": jailbreakHeuristic()],
            "isDebuggerAttached": debuggerAttached(),
            "isDevModeEnabled": ["status": "UNSUPPORTED_BY_OS", "value": NSNull()],
            "isLowPowerMode": ProcessInfo.processInfo.isLowPowerModeEnabled,
            "locale": Locale.current.identifier,
            "timeZone": TimeZone.current.identifier,
            "utcOffsetMinutes": TimeZone.current.secondsFromGMT() / 60,
            "systemUptimeSeconds": ProcessInfo.processInfo.systemUptime,
            "isSandboxWritable": FileManager.default.isWritableFile(atPath: NSTemporaryDirectory()),
        ]
    }

    /**
     * @brief 读取 hw.machine。
     * @return 机型标识。
     */
    private func machine() -> String {
        var size = 0
        sysctlbyname("hw.machine", nil, &size, nil, 0)
        var value = [CChar](repeating: 0, count: size)
        sysctlbyname("hw.machine", &value, &size, nil, 0)
        return String(cString: value)
    }

    /**
     * @brief 进程可用内存。
     * @return 字节数。
     */
    private func osAvailableMemory() -> UInt64 {
        if #available(iOS 13.0, *) { return UInt64(os_proc_available_memory()) }
        return 0
    }

    /**
     * @brief 卷总容量。
     * @return 字节数。
     */
    private func volumeCapacity() -> Int64 {
        let values = try? URL(fileURLWithPath: NSHomeDirectory()).resourceValues(forKeys: [.volumeTotalCapacityKey])
        return Int64(values?.volumeTotalCapacity ?? 0)
    }

    /**
     * @brief 重要用途可用容量。
     * @return 字节数。
     */
    private func volumeAvailable() -> Int64 {
        let values = try? URL(fileURLWithPath: NSHomeDirectory()).resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        return values?.volumeAvailableCapacityForImportantUsage ?? 0
    }

    /**
     * @brief 检测调试器。只读 sysctl，不调用私有接口。
     * @return 是否被调试。
     */
    private func debuggerAttached() -> Bool {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var mib = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        let result = sysctl(&mib, 4, &info, &size, nil, 0)
        if result != 0 { return false }
        return (info.kp_proc.p_flag & P_TRACED) != 0
    }

    /**
     * @brief 只读路径启发式。不向沙箱外写探测。
     * @return 是否命中。
     */
    private func jailbreakHeuristic() -> Bool {
        if machine().contains("x86") { return false }
        return ["/Applications/Cydia.app", "/bin/bash"].contains { FileManager.default.fileExists(atPath: $0) }
    }

    /**
     * @brief 读取连通性、代理与非回环地址。VPN 只看 utun、ipsec、ppp。
     * @return 字段字典。
     */
    func networkState() -> [String: Any] {
        let addresses = interfaceAddresses()
        let path = currentPath()
        let proxy = systemProxy()
        let connected = path?.status == .satisfied || !addresses.isEmpty
        return [
            "isConnected": connected,
            "connectionType": connectionType(path, hasAddress: !addresses.isEmpty),
            "isExpensiveOrMetered": path?.isExpensive ?? false,
            "isVpnActive": ["status": "OK", "value": vpnActive()],
            "isProxyConfigured": proxy.host != nil,
            "proxyHost": proxy.host ?? NSNull(),
            "proxyPort": proxy.port ?? NSNull(),
            "interfaceAddresses": addresses,
        ]
    }

    /**
     * @brief 短等 NWPath，超时后按地址是否存在判断。
     * @return 当前路径。
     */
    private func currentPath() -> NWPath? {
        let monitor = NWPathMonitor()
        let semaphore = DispatchSemaphore(value: 0)
        var path: NWPath?
        monitor.pathUpdateHandler = { value in
            path = value
            semaphore.signal()
        }
        monitor.start(queue: DispatchQueue(label: "pocketinspect.path"))
        _ = semaphore.wait(timeout: .now() + .milliseconds(300))
        monitor.cancel()
        return path
    }

    /**
     * @brief 映射系统路径类型。
     * @param path 当前路径。
     * @param hasAddress 是否有非回环地址。
     * @return WIFI、CELLULAR、ETHERNET、NONE 或 UNKNOWN。
     */
    private func connectionType(_ path: NWPath?, hasAddress: Bool) -> String {
        guard let path, path.status == .satisfied else { return hasAddress ? "UNKNOWN" : "NONE" }
        if path.usesInterfaceType(.wifi) { return "WIFI" }
        if path.usesInterfaceType(.cellular) { return "CELLULAR" }
        if path.usesInterfaceType(.wiredEthernet) { return "ETHERNET" }
        return "UNKNOWN"
    }

    /**
     * @brief 枚举非回环 IPv4，并记下隧道网卡。
     * @return 地址列表。
     */
    private func interfaceAddresses() -> [String] {
        var head: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&head) == 0, let first = head else { return [] }
        defer { freeifaddrs(head) }
        var addresses: [String] = []
        var cursor: UnsafeMutablePointer<ifaddrs>? = first
        while let nic = cursor {
            if let addr = nic.pointee.ifa_addr, addr.pointee.sa_family == UInt8(AF_INET) {
                var buffer = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                if getnameinfo(addr, socklen_t(addr.pointee.sa_len), &buffer, socklen_t(buffer.count), nil, 0, NI_NUMERICHOST) == 0 {
                    let ip = String(cString: buffer)
                    if ip != "127.0.0.1" && !ip.isEmpty { addresses.append(ip) }
                }
            }
            cursor = nic.pointee.ifa_next
        }
        return addresses
    }

    /**
     * @brief 隧道网卡上有 IPv4 时视为 VPN。
     * @return 是否命中。
     */
    private func vpnActive() -> Bool {
        var head: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&head) == 0, let first = head else { return false }
        defer { freeifaddrs(head) }
        var cursor: UnsafeMutablePointer<ifaddrs>? = first
        while let nic = cursor {
            let name = String(cString: nic.pointee.ifa_name)
            let tunnel = name.hasPrefix("utun") || name.hasPrefix("ipsec") || name.hasPrefix("ppp")
            if tunnel, let addr = nic.pointee.ifa_addr, addr.pointee.sa_family == UInt8(AF_INET) {
                return true
            }
            cursor = nic.pointee.ifa_next
        }
        return false
    }

    /**
     * @brief 读取系统 HTTP 代理。
     * @return 主机与端口。
     */
    private func systemProxy() -> (host: String?, port: Int?) {
        guard let settings = CFNetworkCopySystemProxySettings()?.takeRetainedValue() as? [String: Any] else {
            return (nil, nil)
        }
        let enabled = (settings["HTTPEnable"] as? Int ?? 0) == 1
        let host = settings["HTTPProxy"] as? String
        let port = settings["HTTPPort"] as? Int
        if !enabled || host == nil || host?.isEmpty == true { return (nil, nil) }
        return (host, port)
    }
}

/**
 * @brief 供 ObjC TurboModule 调用的设备采集入口。
 */
@objc(PIPlatformInspector)
final class PIPlatformInspector: NSObject {
    private let impl = PlatformInspectorImpl()
    private let http = HttpMetricsProber()

    /**
     * @brief 设备快照。
     * @return 字段字典。
     */
    @objc func deviceInfo() -> NSDictionary {
        bridge(impl.deviceInfo()) as? NSDictionary ?? NSDictionary()
    }

    /**
     * @brief 环境快照。
     * @return 字段字典。
     */
    @objc func environmentInfo() -> NSDictionary {
        bridge(impl.environmentInfo()) as? NSDictionary ?? NSDictionary()
    }

    /**
     * @brief 网络路径快照。
     * @return 字段字典。
     */
    @objc func networkState() -> NSDictionary {
        bridge(impl.networkState()) as? NSDictionary ?? NSDictionary()
    }

    /**
     * @brief HTTPS 分段计时。
     * @param urls 地址。
     * @param timeoutMs 超时。
     * @return 结果数组。
     */
    @objc func probeHttp(_ urls: NSArray, timeoutMs: NSNumber) -> NSArray {
        let rows = http.probe(urls: urls.compactMap { $0 as? String }, timeoutMs: timeoutMs.intValue)
        return bridge(rows) as? NSArray ?? NSArray()
    }

    /**
     * @brief 把 Swift 字典收成 ObjC 对象，保留 null。
     * @param value JSON 兼容值。
     * @return 字典或数组。
     */
    private func bridge(_ value: Any) -> NSObject {
        guard JSONSerialization.isValidJSONObject(value),
              let data = try? JSONSerialization.data(withJSONObject: value),
              let object = try? JSONSerialization.jsonObject(with: data) as? NSObject else {
            return NSDictionary()
        }
        return object
    }
}
