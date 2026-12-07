/**
 * @file shared/cpp/core/TcpProber.cpp
 * @brief 非阻塞 TCP 握手与 250 毫秒 poll 切片。
 */

#include "TcpProber.h"

#include <arpa/inet.h>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

#include <algorithm>
#include <chrono>
#include <cerrno>
#include <cstring>
#include <string>
#include <vector>

namespace pocketinspect {
namespace {

/**
 * @brief poll 单次等待上限，保证取消信号能在切片内被观察到。
 */
constexpr int kPollSliceMs = 250;

/**
 * @brief 把套接字设为非阻塞。
 * @param fd 套接字。
 * @return 成功时为真。
 */
bool setNonBlocking(int fd) {
  const int flags = fcntl(fd, F_GETFL, 0);
  return flags >= 0 && fcntl(fd, F_SETFL, flags | O_NONBLOCK) == 0;
}

/**
 * @brief 解析第一个可用地址。优先数值地址，失败再走 getaddrinfo。
 * @param host 主机。
 * @param port 端口。
 * @param storage 地址缓冲。
 * @param length 地址长度。
 * @return 成功时为真。
 */
bool resolveFirst(const std::string& host, int port, sockaddr_storage* storage, socklen_t* length) {
  std::memset(storage, 0, sizeof(*storage));
  in_addr ipv4 {};
  in6_addr ipv6 {};
  if (inet_pton(AF_INET, host.c_str(), &ipv4) == 1) {
    auto* addr = reinterpret_cast<sockaddr_in*>(storage);
    addr->sin_family = AF_INET;
    addr->sin_port = htons(static_cast<uint16_t>(port));
    addr->sin_addr = ipv4;
    *length = sizeof(sockaddr_in);
    return true;
  }
  if (inet_pton(AF_INET6, host.c_str(), &ipv6) == 1) {
    auto* addr = reinterpret_cast<sockaddr_in6*>(storage);
    addr->sin6_family = AF_INET6;
    addr->sin6_port = htons(static_cast<uint16_t>(port));
    addr->sin6_addr = ipv6;
    *length = sizeof(sockaddr_in6);
    return true;
  }
  addrinfo hints;
  std::memset(&hints, 0, sizeof(hints));
  hints.ai_socktype = SOCK_STREAM;
  hints.ai_family = AF_UNSPEC;
  addrinfo* info = nullptr;
  if (getaddrinfo(host.c_str(), nullptr, &hints, &info) != 0 || info == nullptr) {
    return false;
  }
  std::memcpy(storage, info->ai_addr, info->ai_addrlen);
  *length = static_cast<socklen_t>(info->ai_addrlen);
  if (storage->ss_family == AF_INET) {
    reinterpret_cast<sockaddr_in*>(storage)->sin_port = htons(static_cast<uint16_t>(port));
  } else if (storage->ss_family == AF_INET6) {
    reinterpret_cast<sockaddr_in6*>(storage)->sin6_port = htons(static_cast<uint16_t>(port));
  }
  freeaddrinfo(info);
  return true;
}

/**
 * @brief 做一次非阻塞握手。
 * @param address 目标地址。
 * @param length 地址长度。
 * @param timeoutMs 超时。
 * @param cancel 取消标记。
 * @param rttMs 成功时写出 RTT。
 * @param errorCode 失败时写出错误码。
 * @return 握手成功时为真。
 */
bool connectOnce(const sockaddr_storage& address, socklen_t length, int timeoutMs, CancelToken* cancel, double* rttMs,
                 std::string* errorCode) {
  const int fd = ::socket(address.ss_family, SOCK_STREAM, 0);
  if (fd < 0 || !setNonBlocking(fd)) {
    if (fd >= 0) {
      ::close(fd);
    }
    *errorCode = "ERR_TCP_UNREACHABLE";
    return false;
  }
  const auto started = std::chrono::steady_clock::now();
  const int rc = ::connect(fd, reinterpret_cast<const sockaddr*>(&address), length);
  if (rc == 0) {
    *rttMs = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
    ::close(fd);
    return true;
  }
  if (errno != EINPROGRESS) {
    *errorCode = errno == ECONNREFUSED ? "ERR_TCP_REFUSED" : "ERR_TCP_UNREACHABLE";
    ::close(fd);
    return false;
  }
  int waited = 0;
  const int budget = timeoutMs > 0 ? timeoutMs : 1000;
  while (waited < budget) {
    if (cancel != nullptr && cancel->cancelled()) {
      *errorCode = "ERR_TIMEOUT";
      ::close(fd);
      return false;
    }
    const int slice = std::min(kPollSliceMs, budget - waited);
    pollfd pfd {};
    pfd.fd = fd;
    pfd.events = POLLOUT;
    const int polled = ::poll(&pfd, 1, slice);
    waited += slice;
    if (polled == 0) {
      continue;
    }
    if (polled < 0) {
      *errorCode = "ERR_TCP_UNREACHABLE";
      ::close(fd);
      return false;
    }
    int soError = 0;
    socklen_t len = sizeof(soError);
    getsockopt(fd, SOL_SOCKET, SO_ERROR, &soError, &len);
    ::close(fd);
    if (soError == 0) {
      *rttMs = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
      return true;
    }
    *errorCode = soError == ECONNREFUSED ? "ERR_TCP_REFUSED" : "ERR_TCP_UNREACHABLE";
    return false;
  }
  *errorCode = "ERR_TIMEOUT";
  ::close(fd);
  return false;
}

}  // namespace

TcpProbeItem probeTcp(const TcpTarget& target, int timeoutMs, CancelToken* cancel) {
  TcpProbeItem item;
  item.host = target.host;
  item.port = target.port;
  sockaddr_storage address;
  socklen_t length = 0;
  if (!resolveFirst(target.host, target.port, &address, &length)) {
    item.errorCode = "ERR_DNS_FAIL";
    item.packetLossRate = 1;
    return item;
  }
  const int samples = std::max(1, std::min(target.sampleCount, 5));
  std::vector<double> rtts;
  std::string errorCode;
  for (int index = 0; index < samples; ++index) {
    if (cancel != nullptr && cancel->cancelled()) {
      item.errorCode = "ERR_TIMEOUT";
      break;
    }
    double rtt = 0;
    if (connectOnce(address, length, timeoutMs, cancel, &rtt, &errorCode)) {
      rtts.push_back(rtt);
    } else if (item.errorCode.empty()) {
      item.errorCode = errorCode;
    }
  }
  if (!rtts.empty()) {
    item.reachable = true;
    item.rttMinMs = *std::min_element(rtts.begin(), rtts.end());
    item.rttMaxMs = *std::max_element(rtts.begin(), rtts.end());
    double sum = 0;
    for (double value : rtts) {
      sum += value;
    }
    item.rttAvgMs = sum / static_cast<double>(rtts.size());
    item.packetLossRate = static_cast<double>(samples - static_cast<int>(rtts.size())) / static_cast<double>(samples);
    if (item.packetLossRate == 0) {
      item.errorCode.clear();
    }
  } else {
    item.packetLossRate = 1;
    if (item.errorCode.empty()) {
      item.errorCode = "ERR_TCP_UNREACHABLE";
    }
  }
  return item;
}

std::vector<TcpProbeItem> probeTcpBatch(
    const std::vector<TcpTarget>& targets,
    int timeoutMs,
    CancelToken* cancel,
    const ProbeProgress& progress) {
  std::vector<TcpProbeItem> items;
  items.reserve(targets.size());
  const int total = static_cast<int>(targets.size());
  for (size_t index = 0; index < targets.size(); ++index) {
    items.push_back(probeTcp(targets[index], timeoutMs, cancel));
    if (progress) {
      progress(static_cast<int>(index), total, targets[index].host + ":" + std::to_string(targets[index].port));
    }
  }
  return items;
}

}  // namespace pocketinspect
