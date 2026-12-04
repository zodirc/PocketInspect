---
name: pocketinspect-architecture
description: 按 Pocket Inspect 架构文档实现或修改诊断、Agent、模型接入与原生模块。在改动 src/domain、specs、shared/cpp、android、ios 或提到排障、TurboModule、BYOK、规则引擎时使用。
---

# Pocket Inspect 架构约束

先读仓库根目录 `ARCHITECTURE.md`。实现必须同时满足下面的铁律。

## 分层

- 屏幕和组件只通过 Zustand store 驱动领域层，禁止引用 `specs/Native*.ts` 或 `UnifiedLlmClient`。
- `src/domain/` 禁止导入 `react` 与 `react-native`。
- `src/domain/capabilities/` 禁止导入 `src/domain/agent/` 或 `src/domain/llm/`。
- 云端模型只做假设与选参。阈值、采集、门禁、超时都由确定性代码执行。

## 安全

- API Key 只经 `NativeLlmTransport.saveCredential` 进入 Keystore 或 Keychain。JS 状态里只留 `keyMaskPreview`。
- 公网探测自动放行。回环、链路本地与非 http(s) 直接拒绝。私网和非常规端口必须 `ASK_USER`。
- 出站文本先过 `PrivacySanitizer`。本机报告和证据卡保留原始值。
- 不采集 Wi-Fi SSID / BSSID，不新增危险权限。

## 工具与上下文

- 只注册架构中的 9 个工具，并保持工具 Schema 字母序稳定。
- 只读工具并发不超过 4。相同签名第 3 次由 `DoomLoopGuard` 熔断。
- 静态系统提示与工具定义不得拼入时间戳或设备状态。动态内容放进 `<session_context>`。
- 断网或未配置模型时，一键巡检、规则、历史与导出仍须可用。

## 注释

新增或修改的代码同时遵守 [中文 @brief 规范](../pocketinspect-brief/SKILL.md)。
