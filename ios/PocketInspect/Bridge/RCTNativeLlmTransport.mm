/**
 * @file ios/PocketInspect/Bridge/RCTNativeLlmTransport.mm
 * @brief 把 NativeLlmTransport 的凭据与流式方法转到 Swift，并把事件发回 JS。
 */

#if __has_include(<PocketInspectSpecs/PocketInspectSpecs.h>)
#import <PocketInspectSpecs/PocketInspectSpecs.h>
#elif __has_include(<ReactCodegen/PocketInspectSpecs.h>)
#import <ReactCodegen/PocketInspectSpecs.h>
#else
#import "PocketInspectSpecs.h"
#endif

#import "PocketInspect-Swift.h"

/**
 * @brief 可空字段收成 NSNull，避免字典插入 nil。
 * @param value 文本。
 * @return 文本或 NSNull。
 */
static id PINullText(NSString *value) {
  return value == nil ? [NSNull null] : value;
}

/**
 * @brief 流式传输 TurboModule。事件经 SpecBase 推到 JS。
 */
@interface RCTNativeLlmTransport : NativeLlmTransportSpecBase <NativeLlmTransportSpec>
@end

@implementation RCTNativeLlmTransport {
  PILlmTransport *_transport;
}

/**
 * @brief 接上 Swift 事件并转发为 onStreamEvent。
 * @return 实例。
 */
- (instancetype)init {
  if (self = [super init]) {
    _transport = [PILlmTransport new];
    __weak RCTNativeLlmTransport *weakSelf = self;
    _transport.onEvent = ^(
        NSString *requestId,
        NSString *eventType,
        NSNumber *statusCode,
        NSString *chunk,
        NSNumber *retryAfterSeconds,
        NSString *errorCode,
        NSString *errorMessage) {
      RCTNativeLlmTransport *strongSelf = weakSelf;
      if (strongSelf == nil) {
        return;
      }
      [strongSelf emitOnStreamEvent:@{
        @"requestId" : requestId ?: @"",
        @"eventType" : eventType ?: @"ERROR",
        @"statusCode" : statusCode ?: @0,
        @"chunk" : PINullText(chunk),
        @"retryAfterSeconds" : retryAfterSeconds ?: @(-1),
        @"errorCode" : PINullText(errorCode),
        @"errorMessage" : PINullText(errorMessage),
      }];
    };
  }
  return self;
}

/**
 * @brief 返回生成的 JSI 适配。
 * @param params 模块初始化参数。
 * @return Spec JSI。
 */
- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params {
  return std::make_shared<facebook::react::NativeLlmTransportSpecJSI>(params);
}

/**
 * @brief 保存凭据并返回掩码。
 * @param profileId 配置标识。
 * @param allowedOrigin 绑定源站。
 * @param allowPlainHttpLan 是否允许局域网明文。
 * @param apiKey 明文密钥。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)saveCredential:(NSString *)profileId
         allowedOrigin:(NSString *)allowedOrigin
     allowPlainHttpLan:(BOOL)allowPlainHttpLan
                apiKey:(NSString *)apiKey
               resolve:(RCTPromiseResolveBlock)resolve
                reject:(RCTPromiseRejectBlock)reject {
  NSError *error = nil;
  NSString *mask = [_transport saveCredential:profileId
                                allowedOrigin:allowedOrigin
                            allowPlainHttpLan:allowPlainHttpLan
                                       apiKey:apiKey
                                        error:&error];
  if (error != nil || mask == nil) {
    reject(@"ERR_STORAGE_IO", error.localizedDescription ?: @"凭据写入失败", error);
    return;
  }
  resolve(mask);
}

/**
 * @brief 查询凭据。
 * @param profileId 配置标识。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)hasCredential:(NSString *)profileId
              resolve:(RCTPromiseResolveBlock)resolve
               reject:(RCTPromiseRejectBlock)reject {
  resolve(@([_transport hasCredential:profileId]));
}

/**
 * @brief 删除凭据。
 * @param profileId 配置标识。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)deleteCredential:(NSString *)profileId
                 resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject {
  resolve(@([_transport deleteCredential:profileId]));
}

/**
 * @brief 启动流。传输错误由 onStreamEvent 回报。
 * @param request 请求字段。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)startStream:(JS::NativeLlmTransport::LlmStreamRequest &)request
            resolve:(RCTPromiseResolveBlock)resolve
             reject:(RCTPromiseRejectBlock)reject {
  [_transport begin:request.requestId()
           profileId:request.profileId()
         endpointUrl:request.endpointUrl()
      authHeaderName:request.authHeaderName()
    authSchemePrefix:request.authSchemePrefix()
    extraHeadersJson:request.extraHeadersJson()
            bodyJson:request.bodyJson()
     connectTimeoutMs:@(request.connectTimeoutMs())
    idleReadTimeoutMs:@(request.idleReadTimeoutMs())];
  resolve(nil);
}

/**
 * @brief 取消流。
 * @param requestId 请求标识。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)cancelStream:(NSString *)requestId
             resolve:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject {
  [_transport cancel:requestId];
  resolve(nil);
}

/**
 * @brief 模块失效时取消在途流。不调用父类，生成的 SpecBase 不一定声明该方法。
 */
- (void)invalidate {
  [_transport cancelAll];
}

@end
