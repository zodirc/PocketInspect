/**
 * @file android/app/src/main/jni/OnLoad.cpp
 * @brief 加载时把 NativeNetProbe 注册进 C++ TurboModule 全局表。
 */

#include <fbjni/fbjni.h>
#include <jni.h>

#include <ReactCommon/CxxTurboModuleUtils.h>

#include "NativeNetProbe.h"

namespace {

/**
 * @brief 库加载时注册 NativeNetProbe，使 JS 的 resolveDns / probeTcpBatch 落到 C++ 核心。
 * @param vm Java 虚拟机。
 * @return JNI 版本。
 */
jint initialize(JavaVM* vm) {
  return facebook::jni::initialize(vm, [] {
    facebook::react::registerCxxModuleToGlobalModuleMap(
        std::string(facebook::react::NativeNetProbe::kModuleName),
        [](std::shared_ptr<facebook::react::CallInvoker> jsInvoker) {
          return facebook::react::createNativeNetProbeModule(std::move(jsInvoker));
        });
  });
}

}  // namespace

extern "C" JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) { return initialize(vm); }
