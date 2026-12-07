/**
 * @file shared/cpp/turbomodule/NativeNetProbe.h
 * @brief NativeNetProbe 的 C++ TurboModule。把 resolveDns 与 probeTcpBatch 投递到探测核心。
 */
#pragma once

#include <atomic>
#include <memory>
#include <string>
#include <vector>

#include <ReactCommon/CallInvoker.h>
#include <ReactCommon/TurboModule.h>

#include "BoundedThreadPool.h"
#include "NetProbeTypes.h"
#include "PocketInspectSpecsJSI.h"

namespace facebook::react {

/**
 * @brief 构造已注册到 JS 的 NativeNetProbe。
 * @param jsInvoker 回到 JS 线程的调用器。
 * @return TurboModule 实例。
 */
std::shared_ptr<TurboModule> createNativeNetProbeModule(std::shared_ptr<CallInvoker> jsInvoker);

/**
 * @brief 纯 C++ 探测模块。方法在 4 线程池执行，结果经 AsyncPromise 回到 JS。
 */
class NativeNetProbe : public NativeNetProbeCxxSpec<NativeNetProbe> {
 public:
  /**
   * @brief 绑定 JS 调用器并启动线程池。
   * @param jsInvoker JS 线程调用器。
   */
  explicit NativeNetProbe(std::shared_ptr<CallInvoker> jsInvoker);

  /**
   * @brief 取消在途探测并等待线程池退出。
   */
  ~NativeNetProbe() override;

  /**
   * @brief 解析一批域名。
   * @param runtime JS 运行时。
   * @param requestId 本次调用的标识，用于区分并发进度事件。
   * @param hosts 主机名。
   * @param timeoutMs 每个主机的超时。
   * @return DNS 结果数组的 Promise。
   */
  AsyncPromise<folly::dynamic> resolveDns(
      jsi::Runtime& runtime,
      std::string requestId,
      std::vector<std::string> hosts,
      double timeoutMs);

  /**
   * @brief 探测一批 TCP 目标。
   * @param runtime JS 运行时。
   * @param requestId 本次调用的标识，用于区分并发进度事件。
   * @param targets 含 host、port、sampleCount 的对象数组。
   * @param timeoutMs 单次握手超时。
   * @return TCP 统计数组的 Promise。
   */
  AsyncPromise<folly::dynamic> probeTcpBatch(
      jsi::Runtime& runtime,
      std::string requestId,
      std::vector<folly::dynamic> targets,
      double timeoutMs);

 private:
  struct Jobs;

  /**
   * @brief 登记可取消的在途任务。
   * @return 取消标记。
   */
  std::shared_ptr<pocketinspect::CancelToken> trackToken();

  /**
   * @brief 任务结束后移除取消标记。
   * @param token 登记时返回的标记。
   */
  void releaseToken(const std::shared_ptr<pocketinspect::CancelToken>& token);

  /**
   * @brief 从线程池线程发出一条进度事件。JSI 对象在 JS 回调里创建。
   * @param requestId 调用标识。
   * @param kind dns 或 tcp。
   * @param index 刚完成项的下标，从 0 起。
   * @param total 本批总数。
   * @param label 主机或 host:port。
   */
  void emitProgress(const std::string& requestId, const std::string& kind, int index, int total, const std::string& label);

  std::shared_ptr<Jobs> jobs_;
  std::shared_ptr<std::atomic<bool>> alive_;
  pocketinspect::BoundedThreadPool pool_;
};

}  // namespace facebook::react
