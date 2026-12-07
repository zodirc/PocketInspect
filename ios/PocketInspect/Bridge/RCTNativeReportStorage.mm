/**
 * @file ios/PocketInspect/Bridge/RCTNativeReportStorage.mm
 * @brief 把 NativeReportStorage 的读写、索引与分享转到 Swift 沙箱实现。
 */

#import <UIKit/UIKit.h>

#if __has_include(<PocketInspectSpecs/PocketInspectSpecs.h>)
#import <PocketInspectSpecs/PocketInspectSpecs.h>
#elif __has_include(<ReactCodegen/PocketInspectSpecs.h>)
#import <ReactCodegen/PocketInspectSpecs.h>
#else
#import "PocketInspectSpecs.h"
#endif

#import "PocketInspect-Swift.h"

/**
 * @brief 找到当前可弹出分享面板的控制器。
 * @return 顶层控制器。
 */
static UIViewController *PITopViewController(void) {
  UIWindow *window = nil;
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (![scene isKindOfClass:[UIWindowScene class]]) {
      continue;
    }
    for (UIWindow *candidate in ((UIWindowScene *)scene).windows) {
      if (candidate.isKeyWindow) {
        window = candidate;
        break;
      }
    }
  }
  UIViewController *controller = window.rootViewController;
  while (controller.presentedViewController != nil) {
    controller = controller.presentedViewController;
  }
  return controller;
}

/**
 * @brief 报告存储 TurboModule。
 */
@interface RCTNativeReportStorage : NativeReportStorageSpecBase <NativeReportStorageSpec>
@end

@implementation RCTNativeReportStorage {
  PIReportStorage *_storage;
}

/**
 * @brief 持有沙箱存储。
 * @return 实例。
 */
- (instancetype)init {
  if (self = [super init]) {
    _storage = [PIReportStorage new];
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
  return std::make_shared<facebook::react::NativeReportStorageSpecJSI>(params);
}

/**
 * @brief 保存报告。
 * @param summary 索引字段。
 * @param reportJson 正文。
 * @param maxKeepCount 保留条数。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)saveReport:(JS::NativeReportStorage::ReportIndexItem &)summary
        reportJson:(NSString *)reportJson
      maxKeepCount:(double)maxKeepCount
           resolve:(RCTPromiseResolveBlock)resolve
            reject:(RCTPromiseRejectBlock)reject {
  NSDictionary *fields = @{
    @"id" : summary.id_() ?: @"",
    @"schemaVersion" : @(summary.schemaVersion()),
    @"source" : summary.source() ?: @"",
    @"title" : summary.title() ?: @"",
    @"createdAtIso" : summary.createdAtIso() ?: @"",
    @"deviceModel" : summary.deviceModel() ?: @"",
    @"osSummary" : summary.osSummary() ?: @"",
    @"overallStatus" : summary.overallStatus() ?: @"",
    @"passCount" : @(summary.passCount()),
    @"warnCount" : @(summary.warnCount()),
    @"failCount" : @(summary.failCount()),
    @"skipCount" : @(summary.skipCount()),
    @"durationMs" : @(summary.durationMs()),
  };
  NSString *reportId = [_storage saveReport:fields reportJson:reportJson maxKeepCount:@(maxKeepCount)];
  if (reportId == nil) {
    reject(@"ERR_STORAGE_IO", @"报告写入失败", nil);
    return;
  }
  resolve(reportId);
}

/**
 * @brief 返回索引。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)getReportIndex:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  resolve([_storage reportIndex]);
}

/**
 * @brief 读取正文。
 * @param reportId 报告标识。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)getReportDetailJson:(NSString *)reportId
                    resolve:(RCTPromiseResolveBlock)resolve
                     reject:(RCTPromiseRejectBlock)reject {
  resolve([_storage reportDetail:reportId]);
}

/**
 * @brief 删除报告。
 * @param reportId 报告标识。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)deleteReport:(NSString *)reportId
             resolve:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject {
  resolve(@([_storage deleteReport:reportId]));
}

/**
 * @brief 清空报告。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)clearAllReports:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_storage clearReports];
  resolve(nil);
}

/**
 * @brief 写出文件并弹出系统分享。
 * @param reportId 报告标识。
 * @param format json 或 md。
 * @param markdownContent Markdown 正文。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)exportReportFile:(NSString *)reportId
                  format:(NSString *)format
         markdownContent:(NSString *)markdownContent
                 resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject {
  NSString *path = [_storage exportPath:reportId format:format markdown:markdownContent];
  if (path == nil) {
    resolve(@NO);
    return;
  }
  dispatch_async(dispatch_get_main_queue(), ^{
    UIViewController *presenter = PITopViewController();
    if (presenter == nil) {
      resolve(@NO);
      return;
    }
    UIActivityViewController *activity =
        [[UIActivityViewController alloc] initWithActivityItems:@[ [NSURL fileURLWithPath:path] ] applicationActivities:nil];
    activity.popoverPresentationController.sourceView = presenter.view;
    [presenter presentViewController:activity animated:YES completion:nil];
    resolve(@YES);
  });
}

/**
 * @brief 写入文档。
 * @param namespace 命名空间。
 * @param docKey 文档键。
 * @param jsonContent 正文。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)writeJsonDocument:(NSString *)namespace
                   docKey:(NSString *)docKey
              jsonContent:(NSString *)jsonContent
                  resolve:(RCTPromiseResolveBlock)resolve
                   reject:(RCTPromiseRejectBlock)reject {
  resolve(@([_storage writeDocument:namespace docKey:docKey json:jsonContent]));
}

/**
 * @brief 读取文档。
 * @param namespace 命名空间。
 * @param docKey 文档键。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)readJsonDocument:(NSString *)namespace
                  docKey:(NSString *)docKey
                 resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject {
  resolve([_storage readDocument:namespace docKey:docKey]);
}

/**
 * @brief 删除文档。
 * @param namespace 命名空间。
 * @param docKey 文档键。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)deleteJsonDocument:(NSString *)namespace
                    docKey:(NSString *)docKey
                   resolve:(RCTPromiseResolveBlock)resolve
                    reject:(RCTPromiseRejectBlock)reject {
  resolve(@([_storage deleteDocument:namespace docKey:docKey]));
}

/**
 * @brief 列出文档键。
 * @param namespace 命名空间。
 * @param resolve 成功回调。
 * @param reject 失败回调。
 */
- (void)listDocumentKeys:(NSString *)namespace
                 resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject {
  resolve([_storage listDocuments:namespace]);
}

@end
