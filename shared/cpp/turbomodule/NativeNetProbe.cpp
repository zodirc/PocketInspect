/**
 * @file shared/cpp/turbomodule/NativeNetProbe.cpp
 * @brief 把 NativeNetProbe 的两个 Promise 方法投递到 DNS / TCP 核心，再回到 JS。
 */

#include "NativeNetProbe.h"

#include <algorithm>
#include <mutex>
#include <utility>

#include <folly/dynamic.h>
#include <jsi/jsi.h>
#include <react/bridging/EventEmitter.h>

#include "NativeNetProbeModule.h"

namespace facebook::react {
namespace {

/**
 * @brief 空字符串收成 JSON null，对齐契约里的可空字段。
 * @param value 核心返回的文本。
 * @return 动态值。
 */
folly::dynamic nullableText(const std::string& value) {
  return value.empty() ? folly::dynamic(nullptr) : folly::dynamic(value);
}

/**
 * @brief 把 DNS 结果收成 JS 数组。
 * @param items 核心结果。
 * @return 动态数组。
 */
folly::dynamic dnsToDynamic(const std::vector<pocketinspect::DnsProbeItem>& items) {
  folly::dynamic rows = folly::dynamic::array();
  for (const auto& item : items) {
    folly::dynamic addresses = folly::dynamic::array();
    for (const auto& address : item.addresses) {
      addresses.push_back(address);
    }
    rows.push_back(folly::dynamic::object("host", item.host)("success", item.success)("durationMs", item.durationMs)(
        "addresses", std::move(addresses))("errorCode", nullableText(item.errorCode))(
        "errorMessage", nullableText(item.errorMessage)));
  }
  return rows;
}

/**
 * @brief 把 TCP 统计收成 JS 数组。
 * @param items 核心结果。
 * @return 动态数组。
 */
folly::dynamic tcpToDynamic(const std::vector<pocketinspect::TcpProbeItem>& items) {
  folly::dynamic rows = folly::dynamic::array();
  for (const auto& item : items) {
    rows.push_back(folly::dynamic::object("host", item.host)("port", item.port)("reachable", item.reachable)(
        "rttMinMs", item.rttMinMs)("rttAvgMs", item.rttAvgMs)("rttMaxMs", item.rttMaxMs)(
        "packetLossRate", item.packetLossRate)("errorCode", nullableText(item.errorCode)));
  }
  return rows;
}

/**
 * @brief 从 JS 对象读出 TCP 目标。
 * @param rows 动态对象数组。
 * @return 核心目标。
 */
std::vector<pocketinspect::TcpTarget> toTargets(const std::vector<folly::dynamic>& rows) {
  std::vector<pocketinspect::TcpTarget> targets;
  targets.reserve(rows.size());
  for (const auto& row : rows) {
    pocketinspect::TcpTarget target;
    target.host = row.getDefault("host", "").asString();
    target.port = static_cast<int>(row.getDefault("port", 0).asDouble());
    target.sampleCount = static_cast<int>(row.getDefault("sampleCount", 3).asDouble());
    if (target.sampleCount < 1) {
      target.sampleCount = 1;
    }
    targets.push_back(std::move(target));
  }
  return targets;
}

/**
 * @brief 把毫秒超时收成正整数。
 * @param timeoutMs JS 传入的超时。
 * @return 至少 1 毫秒。
 */
int timeoutOf(double timeoutMs) {
  if (timeoutMs < 1) {
    return 1;
  }
  return static_cast<int>(timeoutMs);
}

}  // namespace

/**
 * @brief 在途取消标记。模块析构时统一取消。
 */
struct NativeNetProbe::Jobs {
  std::mutex mutex;
  std::vector<std::shared_ptr<pocketinspect::CancelToken>> tokens;
};

std::shared_ptr<TurboModule> createNativeNetProbeModule(std::shared_ptr<CallInvoker> jsInvoker) {
  return std::make_shared<NativeNetProbe>(std::move(jsInvoker));
}

NativeNetProbe::NativeNetProbe(std::shared_ptr<CallInvoker> jsInvoker)
    : NativeNetProbeCxxSpec(std::move(jsInvoker)),
      jobs_(std::make_shared<Jobs>()),
      alive_(std::make_shared<std::atomic<bool>>(true)),
      pool_(4) {}

NativeNetProbe::~NativeNetProbe() {
  alive_->store(false);
  std::vector<std::shared_ptr<pocketinspect::CancelToken>> tokens;
  {
    std::lock_guard<std::mutex> lock(jobs_->mutex);
    tokens.swap(jobs_->tokens);
  }
  for (const auto& token : tokens) {
    token->cancel();
  }
  pool_.shutdown();
}

std::shared_ptr<pocketinspect::CancelToken> NativeNetProbe::trackToken() {
  auto token = std::make_shared<pocketinspect::CancelToken>();
  std::lock_guard<std::mutex> lock(jobs_->mutex);
  jobs_->tokens.push_back(token);
  return token;
}

void NativeNetProbe::releaseToken(const std::shared_ptr<pocketinspect::CancelToken>& token) {
  std::lock_guard<std::mutex> lock(jobs_->mutex);
  auto found = std::find(jobs_->tokens.begin(), jobs_->tokens.end(), token);
  if (found != jobs_->tokens.end()) {
    jobs_->tokens.erase(found);
  }
}

void NativeNetProbe::emitProgress(
    const std::string& requestId,
    const std::string& kind,
    int index,
    int total,
    const std::string& label) {
  if (!alive_->load()) {
    return;
  }
  const auto found = eventEmitterMap_.find("onProbeProgress");
  if (found == eventEmitterMap_.end()) {
    return;
  }
  auto emitter = std::static_pointer_cast<AsyncEventEmitter<jsi::Value>>(found->second);
  emitter->emit([requestId, kind, index, total, label](jsi::Runtime& rt) -> jsi::Value {
    jsi::Object object(rt);
    object.setProperty(rt, "requestId", jsi::String::createFromUtf8(rt, requestId));
    object.setProperty(rt, "kind", jsi::String::createFromUtf8(rt, kind));
    object.setProperty(rt, "index", index);
    object.setProperty(rt, "total", total);
    object.setProperty(rt, "label", jsi::String::createFromUtf8(rt, label));
    return jsi::Value(rt, object);
  });
}

AsyncPromise<folly::dynamic> NativeNetProbe::resolveDns(
    jsi::Runtime& runtime,
    std::string requestId,
    std::vector<std::string> hosts,
    double timeoutMs) {
  auto promise = AsyncPromise<folly::dynamic>(runtime, jsInvoker_);
  auto token = trackToken();
  const int timeout = timeoutOf(timeoutMs);
  auto alive = alive_;
  const bool queued = pool_.submit([this, promise, requestId = std::move(requestId), hosts = std::move(hosts), timeout, token, alive]() mutable {
    try {
      if (!alive->load() || token->cancelled()) {
        promise.reject(Error("ERR_TIMEOUT"));
      } else {
        pocketinspect::ProbeProgress progress = [this, requestId](int index, int total, const std::string& label) {
          emitProgress(requestId, "dns", index, total, label);
        };
        promise.resolve(dnsToDynamic(pocketinspect::nativeResolveDns(hosts, timeout, token.get(), progress)));
      }
    } catch (const std::exception& error) {
      promise.reject(Error(error.what()));
    }
    releaseToken(token);
  });
  if (!queued) {
    releaseToken(token);
    promise.reject(Error("ERR_TIMEOUT"));
  }
  return promise;
}

AsyncPromise<folly::dynamic> NativeNetProbe::probeTcpBatch(
    jsi::Runtime& runtime,
    std::string requestId,
    std::vector<folly::dynamic> targets,
    double timeoutMs) {
  auto promise = AsyncPromise<folly::dynamic>(runtime, jsInvoker_);
  auto token = trackToken();
  const int timeout = timeoutOf(timeoutMs);
  auto alive = alive_;
  const bool queued = pool_.submit([this, promise, requestId = std::move(requestId), targets = std::move(targets), timeout, token, alive]() mutable {
    try {
      if (!alive->load() || token->cancelled()) {
        promise.reject(Error("ERR_TIMEOUT"));
      } else {
        pocketinspect::ProbeProgress progress = [this, requestId](int index, int total, const std::string& label) {
          emitProgress(requestId, "tcp", index, total, label);
        };
        promise.resolve(tcpToDynamic(pocketinspect::nativeProbeTcp(toTargets(targets), timeout, token.get(), progress)));
      }
    } catch (const std::exception& error) {
      promise.reject(Error(error.what()));
    }
    releaseToken(token);
  });
  if (!queued) {
    releaseToken(token);
    promise.reject(Error("ERR_TIMEOUT"));
  }
  return promise;
}

}  // namespace facebook::react
