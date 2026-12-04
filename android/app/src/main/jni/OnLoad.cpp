/**
 * @file android/app/src/main/jni/OnLoad.cpp
 * @brief JNI 加载入口。TurboModule 提供者在 React Native 预制库可用时注册 NativeNetProbe。
 */

#include <jni.h>

namespace {

/**
 * @brief 库加载时的占位初始化。具体 CxxSpec 注册由 RNGP 生成代码调用。
 * @param vm Java 虚拟机。
 * @return JNI 版本。
 */
jint initialize(JavaVM* vm) {
  (void)vm;
  return JNI_VERSION_1_6;
}

}  // namespace

extern "C" JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) { return initialize(vm); }
