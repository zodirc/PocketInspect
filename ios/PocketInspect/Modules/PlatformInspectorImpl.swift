import Foundation
import Darwin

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
            "batteryLevel": -1,
            "batteryState": "UNKNOWN",
            "screenWidthPx": 0,
            "screenHeightPx": 0,
            "pixelDensity": 1,
        ]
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
}
