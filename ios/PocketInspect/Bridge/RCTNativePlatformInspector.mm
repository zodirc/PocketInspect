/**
 * @file ios/PocketInspect/Bridge/RCTNativePlatformInspector.mm
 * @brief 把 NativePlatformInspector 的四个方法转到 Swift 采集实现。
 */

#import <Foundation/Foundation.h>

#if __has_include(<PocketInspectSpecs/PocketInspectSpecs.h>)
#import <PocketInspectSpecs/PocketInspectSpecs.h>
#elif __has_include(<ReactCodegen/PocketInspectSpecs.h>)
#import <ReactCodegen/PocketInspectSpecs.h>
#else
#import "PocketInspectSpecs.h"
#endif

#import "PocketInspect-Swift.h"

/**
 * @brief 平台采集 TurboModule。Codegen 按类名 RCTNativePlatformInspector 创建。
 */
@interface RCTNativePlatformInspector : NativePlatformInspectorSpecBase <NativePlatformInspectorSpec>
@end

@implementation RCTNativePlatformInspector {
  PIPlatformInspector *_inspector;
}

/**
 * @brief 持有无状态采集器。
 * @return 实例。
 */
- (instancetype)init {
  if (self = [super init]) {
    _inspector = [PIPlatformInspector new];
  }
  return self;
}

/**
 * @brief 返回生成的 JSI 适配，实例方法由它回调。
 * @param params 模块初始化参数。
 * @return Spec JSI。
 */
- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params {
  return std::make_shared<facebook::react::NativePlatformInspectorSpecJSI>(params);
}

/**
 * @brief 读取设备快照。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)getDeviceInfo:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  @try {
    resolve([_inspector deviceInfo]);
  } @catch (NSException *exception) {
    reject(@"ERR_OS_RESTRICTED", exception.reason, nil);
  }
}

/**
 * @brief 读取环境快照。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)getEnvironmentInfo:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  @try {
    resolve([_inspector environmentInfo]);
  } @catch (NSException *exception) {
    reject(@"ERR_OS_RESTRICTED", exception.reason, nil);
  }
}

/**
 * @brief 读取网络路径。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)getNetworkState:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    @try {
      resolve([self->_inspector networkState]);
    } @catch (NSException *exception) {
      reject(@"ERR_OS_RESTRICTED", exception.reason, nil);
    }
  });
}

/**
 * @brief 做 HTTPS 分段计时。
 * @param urls 地址。
 * @param timeoutMs 超时。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)probeHttp:(NSArray *)urls
        timeoutMs:(double)timeoutMs
          resolve:(RCTPromiseResolveBlock)resolve
           reject:(RCTPromiseRejectBlock)reject {
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    @try {
      resolve([self->_inspector probeHttp:urls timeoutMs:@(timeoutMs)]);
    } @catch (NSException *exception) {
      reject(@"ERR_TIMEOUT", exception.reason, nil);
    }
  });
}

@end
