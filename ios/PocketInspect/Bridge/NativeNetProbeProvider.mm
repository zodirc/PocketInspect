/**
 * @file ios/PocketInspect/Bridge/NativeNetProbeProvider.mm
 * @brief 把 NativeNetProbe 注册成纯 C++ TurboModule，resolveDns 与 probeTcpBatch 进入探测核心。
 */

#import <Foundation/Foundation.h>
#import <ReactCommon/CxxTurboModuleUtils.h>
#import <ReactCommon/RCTTurboModule.h>

#include "NativeNetProbe.h"

/**
 * @brief Codegen modulesProvider 按类名 NativeNetProbeProvider 实例化。
 */
@interface NativeNetProbeProvider : NSObject <RCTModuleProvider>
@end

@implementation NativeNetProbeProvider

/**
 * @brief 类加载时写入全局 C++ 模块表，优先于 ObjC 查找。
 */
+ (void)load {
  facebook::react::registerCxxModuleToGlobalModuleMap(
      std::string(facebook::react::NativeNetProbe::kModuleName),
      [](std::shared_ptr<facebook::react::CallInvoker> jsInvoker) {
        return facebook::react::createNativeNetProbeModule(std::move(jsInvoker));
      });
}

/**
 * @brief 全局表未命中时仍返回同一个 C++ 模块。
 * @param params ObjC 初始化参数，只使用 jsInvoker。
 * @return NativeNetProbe。
 */
- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params {
  return facebook::react::createNativeNetProbeModule(params.jsInvoker);
}

@end
