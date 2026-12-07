/**
 * @file shared/cpp/core/DnsResolver.cpp
 * @brief 使用 getaddrinfo 解析 IPv4/IPv6 并记录耗时。
 */

#include "DnsResolver.h"

#include <arpa/inet.h>
#include <netdb.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/types.h>

#include <chrono>
#include <cstring>
#include <future>

namespace pocketinspect {
namespace {

/**
 * @brief 计算自起点以来的毫秒数。
 * @param started 起点。
 * @return 毫秒。
 */
double elapsedMs(std::chrono::steady_clock::time_point started) {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
}

/**
 * @brief 把 addrinfo 链表转成文本地址。
 * @param info 地址链表。
 * @return 地址文本。
 */
std::vector<std::string> collectAddresses(addrinfo* info) {
  std::vector<std::string> addresses;
  char buffer[INET6_ADDRSTRLEN];
  for (addrinfo* node = info; node != nullptr; node = node->ai_next) {
    const void* raw = nullptr;
    if (node->ai_family == AF_INET) {
      raw = &reinterpret_cast<sockaddr_in*>(node->ai_addr)->sin_addr;
    } else if (node->ai_family == AF_INET6) {
      raw = &reinterpret_cast<sockaddr_in6*>(node->ai_addr)->sin6_addr;
    }
    if (raw == nullptr) {
      continue;
    }
    if (inet_ntop(node->ai_family, raw, buffer, sizeof(buffer)) != nullptr) {
      addresses.emplace_back(buffer);
    }
  }
  return addresses;
}

}  // namespace

DnsProbeItem resolveHost(const std::string& host, int timeoutMs, CancelToken* cancel) {
  DnsProbeItem item;
  item.host = host;
  if (cancel != nullptr && cancel->cancelled()) {
    item.errorCode = "ERR_TIMEOUT";
    item.errorMessage = "解析在开始前被取消";
    return item;
  }
  auto started = std::chrono::steady_clock::now();
  std::packaged_task<DnsProbeItem()> task([host] {
    DnsProbeItem resolved;
    resolved.host = host;
    addrinfo hints;
    std::memset(&hints, 0, sizeof(hints));
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    addrinfo* info = nullptr;
    const int code = getaddrinfo(host.c_str(), nullptr, &hints, &info);
    if (code != 0) {
      resolved.errorCode = code == EAI_NONAME ? "ERR_DNS_NXDOMAIN" : "ERR_DNS_FAIL";
      resolved.errorMessage = gai_strerror(code);
      if (info != nullptr) {
        freeaddrinfo(info);
      }
      return resolved;
    }
    resolved.success = true;
    resolved.addresses = collectAddresses(info);
    freeaddrinfo(info);
    return resolved;
  });
  auto future = task.get_future();
  std::thread worker(std::move(task));
  const auto status = future.wait_for(std::chrono::milliseconds(timeoutMs > 0 ? timeoutMs : 1));
  if (status == std::future_status::ready) {
    item = future.get();
    item.durationMs = elapsedMs(started);
    worker.join();
    return item;
  }
  worker.detach();
  item.errorCode = "ERR_TIMEOUT";
  item.errorMessage = "DNS 解析超时";
  item.durationMs = elapsedMs(started);
  return item;
}

std::vector<DnsProbeItem> resolveHosts(
    const std::vector<std::string>& hosts,
    int timeoutMs,
    CancelToken* cancel,
    const ProbeProgress& progress) {
  std::vector<DnsProbeItem> items;
  items.reserve(hosts.size());
  const int total = static_cast<int>(hosts.size());
  for (size_t index = 0; index < hosts.size(); ++index) {
    items.push_back(resolveHost(hosts[index], timeoutMs, cancel));
    if (progress) {
      progress(static_cast<int>(index), total, hosts[index]);
    }
  }
  return items;
}

}  // namespace pocketinspect
