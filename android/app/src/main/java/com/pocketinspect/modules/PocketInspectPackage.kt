package com.pocketinspect.modules

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.pocketinspect.modules.inspector.PlatformInspectorModule
import com.pocketinspect.modules.llm.LlmTransportModule
import com.pocketinspect.modules.storage.ReportStorageModule

/**
 * @brief 注册三个平台 TurboModule。NativeNetProbe 由 C++ provider 单独挂载。
 */
class PocketInspectPackage : BaseReactPackage() {
    /**
     * @brief 加载探测库，JNI_OnLoad 会注册 NativeNetProbe。
     */
    companion object {
        init {
            System.loadLibrary("pocketinspect_jni")
        }
    }

    /**
     * @brief 按名称创建模块。
     * @param name 模块名。
     * @param reactContext 上下文。
     * @return 模块实例。
     */
    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? {
        return when (name) {
            "NativePlatformInspector" -> PlatformInspectorModule(reactContext)
            "NativeReportStorage" -> ReportStorageModule(reactContext)
            "NativeLlmTransport" -> LlmTransportModule(reactContext)
            else -> null
        }
    }

    /**
     * @brief 声明模块元数据。
     * @return 模块信息表。
     */
    override fun getReactModuleInfoProvider(): ReactModuleInfoProvider {
        return ReactModuleInfoProvider {
            mapOf(
                "NativePlatformInspector" to info("NativePlatformInspector"),
                "NativeReportStorage" to info("NativeReportStorage"),
                "NativeLlmTransport" to info("NativeLlmTransport"),
            )
        }
    }

    /**
     * @brief 构造 TurboModule 元数据。
     * @param name 模块名。
     * @return 元数据。
     */
    private fun info(name: String): ReactModuleInfo {
        return ReactModuleInfo(name, name, false, false, false, true)
    }
}
