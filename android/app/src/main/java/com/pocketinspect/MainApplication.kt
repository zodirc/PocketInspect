/**
 * @file android/app/src/main/java/com/pocketinspect/MainApplication.kt
 * @brief 初始化 SoLoader，并把 PocketInspectPackage 挂到 ReactHost。
 */
package com.pocketinspect

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.pocketinspect.modules.PocketInspectPackage

/**
 * @brief 应用进程入口。NativeNetProbe 随 PocketInspectPackage 加载 libpocketinspect_jni。
 */
class MainApplication : Application(), ReactApplication {

    /**
     * @brief 构造 Bridgeless ReactHost，并注册无法 Autolink 的应用内 Package。
     */
    override val reactHost: ReactHost by lazy {
        getDefaultReactHost(
            context = applicationContext,
            packageList =
                PackageList(this).packages.apply {
                    add(PocketInspectPackage())
                },
        )
    }

    /**
     * @brief 先加载 React Native 原生库，再交给 Activity 创建 React 根视图。
     */
    override fun onCreate() {
        super.onCreate()
        loadReactNative(this)
    }
}
