/**
 * @file shared/cpp/turbomodule/NativeNetProbeModule.cpp
 * @brief NativeNetProbe 的 C++ 实现入口。JSI AsyncPromise 由双端 OnLoad 投递到线程池。
 */

#include "NativeNetProbeModule.h"

#include "DnsResolver.h"
#include "TcpProber.h"

namespace pocketinspect {

std::vector<DnsProbeItem> nativeResolveDns(
    const std::vector<std::string>& hosts,
    int timeoutMs,
    CancelToken* cancel,
    const ProbeProgress& progress) {
  return resolveHosts(hosts, timeoutMs, cancel, progress);
}

std::vector<TcpProbeItem> nativeProbeTcp(
    const std::vector<TcpTarget>& targets,
    int timeoutMs,
    CancelToken* cancel,
    const ProbeProgress& progress) {
  return probeTcpBatch(targets, timeoutMs, cancel, progress);
}

}  // namespace pocketinspect
