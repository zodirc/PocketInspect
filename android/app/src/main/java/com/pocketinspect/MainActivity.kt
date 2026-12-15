/**
 * @file android/app/src/main/java/com/pocketinspect/MainActivity.kt
 * @brief 启动 ReactActivity，组件名与 AppRegistry 注册名一致。
 */
package com.pocketinspect

import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

/**
 * @brief 启动器 Activity。JS 根组件名为 PocketInspect。
 */
class MainActivity : ReactActivity() {

    /**
     * @brief 返回 AppRegistry.registerComponent 使用的名称。
     * @return 根组件名。
     */
    override fun getMainComponentName(): String = "PocketInspect"

    /**
     * @brief 使用 New Architecture 的 Activity 委托。
     * @return ReactActivity 委托。
     */
    override fun createReactActivityDelegate(): ReactActivityDelegate =
        DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
