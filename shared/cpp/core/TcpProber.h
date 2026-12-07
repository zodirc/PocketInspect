/**
 * @file shared/cpp/core/TcpProber.h
 * @brief 非阻塞 connect + poll 的 TCP RTT 采样接口。
 */
#pragma once

#include <vector>

#include "NetProbeTypes.h"

namespace pocketinspect {

/**
 * @brief 对单个目标做多次非阻塞握手。poll 切片不超过 250 毫秒以便响应取消。
 * @param target 目标。
 * @param timeoutMs 单次握手超时。
 * @param cancel 取消标记。
 * @return 统计结果。
 */
TcpProbeItem probeTcp(const TcpTarget& target, int timeoutMs, CancelToken* cancel);

/**
 * @brief 顺序探测一批目标。
 * @param targets 目标列表。
 * @param timeoutMs 单次超时。
 * @param cancel 取消标记。
 * @param progress 每完成一个目标后回调，默认为空。
 * @return 结果列表。
 */
std::vector<TcpProbeItem> probeTcpBatch(
    const std::vector<TcpTarget>& targets,
    int timeoutMs,
    CancelToken* cancel,
    const ProbeProgress& progress = {});

}  // namespace pocketinspect
