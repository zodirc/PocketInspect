package com.pocketinspect.modules.inspector

import android.app.ActivityManager
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.os.StatFs
import android.provider.Settings
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.pocketinspect.specs.NativePlatformInspectorSpec
import java.io.File
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors

/**
 * @brief 采集硬件、环境与网络路径。不读取 Wi-Fi SSID。
 */
class PlatformInspectorModule(context: ReactApplicationContext) : NativePlatformInspectorSpec(context) {
    private val httpProbe = OkHttpTimingProbe()
    private val io = Executors.newSingleThreadExecutor()
    @Volatile private var alive = true

    /**
     * @brief 停止尚未开始的 HTTP 探测。
     */
    override fun invalidate() {
        alive = false
        io.shutdownNow()
        super.invalidate()
    }

    /**
     * @brief 读取设备硬件信息。
     */
    override fun getDeviceInfo(promise: Promise) {
        try {
            val activity = reactApplicationContext.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            val memory = ActivityManager.MemoryInfo()
            activity.getMemoryInfo(memory)
            val stat = StatFs(reactApplicationContext.filesDir.absolutePath)
            val battery = reactApplicationContext.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
            val map = Arguments.createMap()
            map.putString("platform", "android")
            map.putString("brand", Build.BRAND ?: "")
            map.putString("modelName", Build.MODEL ?: "")
            map.putString("modelIdentifier", Build.MODEL ?: "")
            map.putString("osVersion", Build.VERSION.RELEASE ?: "")
            map.putString("buildNumber", Build.DISPLAY ?: "")
            map.putMap("securityPatch", metricString("OK", Build.VERSION.SECURITY_PATCH))
            map.putString("cpuArch", Build.SUPPORTED_ABIS.firstOrNull() ?: "")
            map.putArray("supportedAbis", Arguments.fromList(Build.SUPPORTED_ABIS.toList()))
            map.putInt("cpuCores", Runtime.getRuntime().availableProcessors())
            map.putDouble("totalMemoryBytes", memory.totalMem.toDouble())
            map.putDouble("availableMemoryBytes", memory.availMem.toDouble())
            map.putDouble("totalStorageBytes", stat.totalBytes.toDouble())
            map.putDouble("availableStorageBytes", stat.availableBytes.toDouble())
            val level = battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
            map.putDouble("batteryLevel", if (level < 0) -1.0 else level / 100.0)
            map.putString("batteryState", batteryState(battery))
            val metrics = reactApplicationContext.resources.displayMetrics
            map.putInt("screenWidthPx", metrics.widthPixels)
            map.putInt("screenHeightPx", metrics.heightPixels)
            map.putDouble("pixelDensity", metrics.density.toDouble())
            promise.resolve(map)
        } catch (error: Throwable) {
            promise.reject("ERR_OS_RESTRICTED", error.message, error)
        }
    }

    /**
     * @brief 读取环境与启发式安全信号。只做只读检查。
     */
    override fun getEnvironmentInfo(promise: Promise) {
        val map = Arguments.createMap()
        map.putBoolean("isEmulator", isEmulator())
        map.putMap("isRootedOrJailbrokenHeuristic", metricBool("OK", looksRooted()))
        map.putBoolean("isDebuggerAttached", android.os.Debug.isDebuggerConnected())
        val dev = Settings.Global.getInt(reactApplicationContext.contentResolver, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1
        map.putMap("isDevModeEnabled", metricBool("OK", dev))
        val power = reactApplicationContext.getSystemService(Context.POWER_SERVICE) as PowerManager
        map.putBoolean("isLowPowerMode", power.isPowerSaveMode)
        map.putString("locale", Locale.getDefault().toLanguageTag())
        map.putString("timeZone", TimeZone.getDefault().id)
        map.putInt("utcOffsetMinutes", TimeZone.getDefault().getOffset(System.currentTimeMillis()) / 60000)
        map.putDouble("systemUptimeSeconds", android.os.SystemClock.elapsedRealtime() / 1000.0)
        map.putBoolean("isSandboxWritable", reactApplicationContext.filesDir.canWrite())
        promise.resolve(map)
    }

    /**
     * @brief 读取连通性、VPN、代理与非回环网卡地址。
     */
    override fun getNetworkState(promise: Promise) {
        val connectivity = reactApplicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = connectivity.activeNetwork
        val caps = network?.let { connectivity.getNetworkCapabilities(it) }
        val map = Arguments.createMap()
        val connected = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
        map.putBoolean("isConnected", connected)
        map.putString("connectionType", connectionType(caps))
        map.putBoolean("isExpensiveOrMetered", caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) == false && connected)
        map.putMap("isVpnActive", metricBool("OK", caps?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true))
        val proxy = connectivity.defaultProxy
        map.putBoolean("isProxyConfigured", proxy != null && !proxy.host.isNullOrEmpty())
        map.putString("proxyHost", proxy?.host)
        if (proxy == null) map.putNull("proxyPort") else map.putInt("proxyPort", proxy.port)
        val addresses = Arguments.createArray()
        interfaceAddresses().forEach { addresses.pushString(it) }
        map.putArray("interfaceAddresses", addresses)
        promise.resolve(map)
    }

    /**
     * @brief 委托 OkHttp 做无缓存分段计时。
     */
    override fun probeHttp(urls: ReadableArray, timeoutMs: Double, promise: Promise) {
        if (!alive) {
            promise.reject("ERR_TIMEOUT", "模块已销毁")
            return
        }
        val list = (0 until urls.size()).mapNotNull { urls.getString(it) }
        io.execute {
            try {
                promise.resolve(httpProbe.probe(list, timeoutMs.toLong()))
            } catch (error: Throwable) {
                promise.reject("ERR_TIMEOUT", error.message, error)
            }
        }
    }

    /**
     * @brief 构造字符串指标。
     */
    private fun metricString(status: String, value: String?): com.facebook.react.bridge.WritableMap {
        val map = Arguments.createMap()
        map.putString("status", status)
        if (value == null) map.putNull("value") else map.putString("value", value)
        return map
    }

    /**
     * @brief 构造布尔指标。
     */
    private fun metricBool(status: String, value: Boolean): com.facebook.react.bridge.WritableMap {
        val map = Arguments.createMap()
        map.putString("status", status)
        map.putBoolean("value", value)
        return map
    }

    /**
     * @brief 判断常见模拟器特征。
     */
    private fun isEmulator(): Boolean {
        return Build.FINGERPRINT.contains("generic") || Build.MODEL.contains("Emulator") || Build.MODEL.contains("Android SDK")
    }

    /**
     * @brief 只读启发式，不写探测沙箱外路径。
     */
    private fun looksRooted(): Boolean {
        if (Build.TAGS?.contains("test-keys") == true) return true
        return listOf("/system/bin/su", "/system/xbin/su").any { File(it).exists() }
    }

    /**
     * @brief 映射电池状态。
     */
    private fun batteryState(battery: BatteryManager): String {
        return if (battery.isCharging) "CHARGING" else "UNPLUGGED"
    }

    /**
     * @brief 映射传输类型。
     */
    private fun connectionType(caps: NetworkCapabilities?): String {
        if (caps == null) return "NONE"
        return when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "WIFI"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "CELLULAR"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ETHERNET"
            else -> "UNKNOWN"
        }
    }

    /**
     * @brief 枚举非回环 IPv4 地址。
     */
    private fun interfaceAddresses(): List<String> {
        return NetworkInterface.getNetworkInterfaces().toList().flatMap { nic ->
            nic.inetAddresses.toList().filterIsInstance<Inet4Address>().filter { !it.isLoopbackAddress }.map { it.hostAddress ?: "" }
        }.filter { it.isNotEmpty() }
    }
}
