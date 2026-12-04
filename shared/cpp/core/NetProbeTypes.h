/**
 * @file shared/cpp/core/NetProbeTypes.h
 * @brief DNS 与 TCP 探测的跨平台结果结构。
 */
#pragma once

#include <atomic>
#include <cstdint>
#include <string>
#include <vector>

namespace pocketinspect {

/**
 * @brief 单域名解析结果。
 */
struct DnsProbeItem {
  std::string host;
  bool success = false;
  double durationMs = 0;
  std::vector<std::string> addresses;
  std::string errorCode;
  std::string errorMessage;
};

/**
 * @brief TCP 探测目标。
 */
struct TcpTarget {
  std::string host;
  int port = 0;
  int sampleCount = 3;
};

/**
 * @brief 单目标 TCP 统计。
 */
struct TcpProbeItem {
  std::string host;
  int port = 0;
  bool reachable = false;
  double rttMinMs = 0;
  double rttAvgMs = 0;
  double rttMaxMs = 0;
  double packetLossRate = 1;
  std::string errorCode;
};

/**
 * @brief 协作式取消标记。工作线程在每次 poll 切片后读取。
 */
class CancelToken {
 public:
  /**
   * @brief 请求取消。
   */
  void cancel() { cancelled_.store(true); }

  /**
   * @brief 是否已取消。
   * @return 已取消时为真。
   */
  bool cancelled() const { return cancelled_.load(); }

 private:
  std::atomic<bool> cancelled_{false};
};

}  // namespace pocketinspect
