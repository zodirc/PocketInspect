/**
 * @file shared/cpp/turbomodule/NativeNetProbeModule.h
 * @brief DNS 与 TCP 的同步入口。JS 线程的 AsyncPromise 在 NativeNetProbe.cpp 里调用它们。
 */
#pragma once

#include <string>
#include <vector>

#include "NetProbeTypes.h"

namespace pocketinspect {

/**
 * @brief 同步执行一批 DNS 解析。JS 绑定负责把调用投递到 4 线程池。
 * @param hosts 主机列表。
 * @param timeoutMs 单主机超时。
 * @param cancel 取消标记。
 * @param progress 每完成一个主机后回调，默认为空。
 * @return 解析结果。
 */
std::vector<DnsProbeItem> nativeResolveDns(
    const std::vector<std::string>& hosts,
    int timeoutMs,
    CancelToken* cancel,
    const ProbeProgress& progress = {});

/**
 * @brief 同步执行一批 TCP 探测。
 * @param targets 目标。
 * @param timeoutMs 单次超时。
 * @param cancel 取消标记。
 * @param progress 每完成一个目标后回调，默认为空。
 * @return 探测结果。
 */
std::vector<TcpProbeItem> nativeProbeTcp(
    const std::vector<TcpTarget>& targets,
    int timeoutMs,
    CancelToken* cancel,
    const ProbeProgress& progress = {});

}  // namespace pocketinspect
