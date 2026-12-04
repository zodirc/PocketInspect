/**
 * @file shared/cpp/turbomodule/NativeNetProbeModule.h
 * @brief 把 C++ 探测核心适配到 TurboModule 调用形状。RN 绑定在实现文件中。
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
 * @return 解析结果。
 */
std::vector<DnsProbeItem> nativeResolveDns(const std::vector<std::string>& hosts, int timeoutMs, CancelToken* cancel);

/**
 * @brief 同步执行一批 TCP 探测。
 * @param targets 目标。
 * @param timeoutMs 单次超时。
 * @param cancel 取消标记。
 * @return 探测结果。
 */
std::vector<TcpProbeItem> nativeProbeTcp(const std::vector<TcpTarget>& targets, int timeoutMs, CancelToken* cancel);

}  // namespace pocketinspect
