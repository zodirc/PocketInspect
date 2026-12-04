/**
 * @file ios/PocketInspect/Bridge/NativeNetProbeProvider.mm
 * @brief 把共享 C++ 探测核心暴露为 NativeNetProbe。完整 CxxSpec 继承由 Codegen 基类接入。
 */

#include <string>
#include <vector>

#include "../../../shared/cpp/turbomodule/NativeNetProbeModule.h"

/**
 * @brief 供 Codegen provider 调用的 C 接口占位，避免在桥接头里扩散 JSI 类型。
 */
extern "C" void PocketInspectNetProbeAnchor(void) {
  pocketinspect::CancelToken cancel;
  (void)pocketinspect::nativeResolveDns(std::vector<std::string>{"localhost"}, 1000, &cancel);
}
