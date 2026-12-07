/**
 * @file shared/cpp/core/DnsResolver.h
 * @brief POSIX getaddrinfo 解析计时接口。
 */
#pragma once

#include <string>
#include <vector>

#include "NetProbeTypes.h"

namespace pocketinspect {

/**
 * @brief 解析一个主机名并统计耗时。超时后返回 ERR_TIMEOUT，不取消已在系统内的 getaddrinfo。
 * @param host 主机名。
 * @param timeoutMs 超时毫秒。
 * @param cancel 取消标记。
 * @return 解析结果。
 */
DnsProbeItem resolveHost(const std::string& host, int timeoutMs, CancelToken* cancel);

/**
 * @brief 顺序解析一批主机。调用方负责把批次投递到线程池。
 * @param hosts 主机列表。
 * @param timeoutMs 每个主机的超时。
 * @param cancel 取消标记。
 * @param progress 每完成一个主机后回调，默认为空。
 * @return 与输入顺序一致的结果。
 */
std::vector<DnsProbeItem> resolveHosts(
    const std::vector<std::string>& hosts,
    int timeoutMs,
    CancelToken* cancel,
    const ProbeProgress& progress = {});

}  // namespace pocketinspect
