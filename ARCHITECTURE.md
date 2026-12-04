# Pocket Inspect 工程架构设计文档（V2：本地优先 + 云端大模型 Agent 协同版）

> **项目定位**：基于 React Native 新架构（New Architecture）的 Android / iOS 跨平台智能设备与网络诊断应用  
> **架构范式**：本地优先（Local-First）、零自有后端（Zero-Backend）、确定性快检与云端 Agent 深度排障双引擎协同  
> **基线版本**：React Native `0.88.1`（强制启用 New Architecture：Hermes V1 / Fabric / Bridgeless / TurboModules + Codegen）

---

## 1. 项目总体架构与演进设计

### 1.1 产品形态重塑：为什么引入 Agent，以及拒绝什么样的伪 Agent

传统移动端诊断工具（含 V1 版本）的核心局限在于**“静态清单式巡检”**：只能针对预设目标跑完固定探针并输出百余项原始指标与静态文案。面对真实排障场景——例如*“Wi-Fi 显示已连接但访问特定业务域名间歇性超时”*、*“开启代理或 VPN 后出现 TLS 握手失败，需区分是 DNS 污染、路由劫持、端口阻断还是中间人证书拦截”*、*“对比上次正常状态定位设备卡顿或掉电诱因”*——固定工作流无法自主提出假设、无法动态构造探测目标（如提取解析出的 IPv4/IPv6 地址分别做端口建连对比），也无法将跨层指标（系统代理 + DNS 耗时 + TCP RTT + TLS 版本 + TTFB）关联成闭环根因链。

与此同时，移动端诊断工具也**绝不能退化为“外挂一个纯文本聊天框”**：
1. **断网与零配置可用性不可妥协**：网络完全中断时云端模型天然不可达，此时恰恰需要本地确定性探测与规则引擎秒级定位物理断网、飞行模式或本地网卡异常。
2. **移动端输入高摩擦与“幻觉”零容忍**：用户在手机上不愿输入冗长现象描述，更不能接受大模型脱离真实探针数据“凭经验猜测”。所有诊断结论必须锚定在可验证的原生探测证据之上。

因此，Pocket Inspect V2 采用**“确定性基线快检（Fast-Path）+ 假设驱动云端 Agent 深度排障（Agentic Deep-Loop）”双引擎协同架构**：
- **本地确定性引擎（离线/零配置 100% 可用，`< 3s` 收敛）**：负责全量硬件/环境快照采集、默认网络连通性探针、内置声明式规则评估与健康评分，同时产出结构化事实快照作为 Agent 的零冷启动初始上下文。
- **云端诊断 Agent 引擎（BYOK / 兼容网关直连，无自有后端）**：以移动端 SRE 排障专家形态运作，从异常规则卡片、历史差异或用户症状切入，自主完成**“假设生成 → 动态选参调用原生工具 → 并发多步探测 → 观察对比基线 → 根因收敛与修复验证”**。

### 1.2 成熟 Agent 应用与开源工程架构经验吸收

本架构综合研究了当前主流成熟 Agent 系统（**Claude Code、Codex CLI、OpenCode、Cline、Goose、Aider、Pi** 等）的源码与工程实践，针对移动端跨平台客户端的资源与安全约束进行了定向吸收与裁剪：

| 架构维度 | 成熟开源/生产级 Agent 核心经验 | Pocket Inspect 的工程化吸收与适配决策 | 明确规避的过度设计（反模式） |
| :--- | :--- | :--- | :--- |
| **编排运行时** | 头部生产级 Agent 均采用宿主语言原生异步循环（`while` loop + 中间件策略）手写 Harness，零重型编排框架依赖 | 采用纯 TypeScript 编写轻量事件驱动 `DiagnosticAgentRunner`（约 350 行核心循环）+ 可组合回合策略（预算、压缩、安全门禁、死循环守卫） | **拒绝引入 LangChain / LangGraph / LlamaIndex / AutoGen**：避免黑盒 Prompt 拼接、Metro 打包体积膨胀与流式调试困难 |
| **模型接入与缓存** | Claude Code / OpenCode 严格切分静态前缀与动态上下文边界，最大化命中服务端 Prompt Cache | 构建薄层多协议适配器（OpenAI 兼容 / Anthropic / Gemini），固定 System Prompt 与 Tool Schema 字节序，将动态状态后置注入 | **拒绝捆绑多家重型官方 Node SDK**：消除 RN 环境 `ReadableStream` 兼容补丁包袱与多套 HTTP 栈冗余 |
| **任务规划机制** | Codex `update_plan` / Claude Code `TodoWrite` 将规划外化为轻量状态工具，随观测结果动态修正，而非拆分为重型多 Agent | 设计零 I/O 的 `update_investigation_plan` 状态工具，在单 Agent 循环内维护假设树（待验证/验证中/已证实/已排除）并实时同步 UI | **拒绝拆分为独立 Planner / Executor / Critic 多子 Agent**：避免移动端多轮串行首字延迟翻倍与 3~10 倍 Token 消耗 |
| **工具体系设计** | Cline 全面转向原生结构化 Tool Calling；Claude Code 区分只读工具并发执行与副作用工具串行门禁；收敛高内聚工具数量 | 收敛为 **9 个高内聚领域工具**（无需延迟加载检索层）；只读采集/探测工具按有界并发（`max=4`）批量调度，大幅压缩多探针墙钟耗时 | **拒绝将底层细碎 API 1:1 包装成数十个原子工具**：防止工具定义挤占上下文窗口及模型选参混淆 |
| **安全边界与容错** | Claude Code `PreToolUse` / Codex 确定性策略网关 + 代理层凭据隔离 + Cursor/OpenCode“可读拒绝反馈”与 `doom_loop` 检测 | 原生 Keystore/Keychain 隔离 API Key（JS 零明文接触）；内网/非常规端口探测强制经确定性 `ToolPolicyGate` 审批；连续重复调用自动熔断 | **拒绝依赖 System Prompt 软约束防越权**：防止提示词注入诱导扫描局域网或通过伪造请求外泄 API Key |
| **上下文与记忆** | Claude Code / OpenCode 先对旧工具大输出做无损微压缩，超阈值再做锚定增量摘要；记忆采用结构化文件按需注入而非向量库 | 采用“工具双视图输出 + 旧轮次确定性微压缩 + 锚定增量摘要”两级治理；记忆采用“会话证据板 + 自动统计基线 + 显式设备备忘”三层 JSON | **拒绝引入端侧向量数据库（`sqlite-vec` / ONNX Embedding）**：设备历史报告 `< 100` 份且高度结构化，精确字段检索远优于语义模糊匹配 |

### 1.3 核心架构原则与工程红线

1. **零自有后端（Zero Self-Hosted Backend）**：应用不建设任何业务服务端、账号体系、中转网关或遥测收集服务。云端推理仅在用户主动配置自有模型凭据（BYOK 或企业兼容网关）后，由终端直连目标模型 API。
2. **离线自治底线不退化**：未配置 API Key 或处于飞行模式/完全断网时，一键全面巡检、设备/环境/网络状态采集、本地声明式规则评估、历史报告查阅与导出均 **100% 独立完整可用**。
3. **密钥零入 JS 内存（Zero-JS-Key-Exposure）**：API Key 唯一加密存储于 Android Keystore 与 iOS Keychain；JS 层仅持有脱敏 `profileId`，鉴权请求头在原生传输层完成域名同源校验后动态注入。
4. **模型推理与确定性执行严格解耦**：云端大模型仅负责意图解析、假设推演、工具选参与跨维归因；阈值规则计算、原生采集、POSIX 网络探测、安全门禁与超时熔断全部由确定性代码执行。
5. **克制下沉 C++ 与原生最小权限**：维持仅将跨端 POSIX 一致的 DNS 解析计时与非阻塞 TCP RTT 探测下沉至 C++20；严禁在 C++ 引入 OpenSSL/libcurl；坚守 Android 零危险权限弹窗、iOS 零隐私权限弹窗（不采集 Wi-Fi SSID/BSSID）。
6. **平台降级与隐私出站显式可控**：平台不支持字段统一标记 `UNSUPPORTED_BY_OS`；所有发往云端模型的诊断数据必须先经本地 `PrivacySanitizer` 脱敏（掩码内网主机位 IP、路径用户名与敏感凭据）。

### 1.4 总体分层架构图

```mermaid
flowchart TB
    subgraph UI["表现与协同交互层 (TypeScript / React 19 / Fabric)"]
        Workbench["诊断工作台 (Dashboard)<br/>秒级基线快检 / 异常情境排障锚点"]
        AgentCanvas["智能排障画布 (Investigation Screen)<br/>动态假设栏 / 原生证据卡 / 内联审批 / 中途纠偏"]
        DetailAndHistory["专项详情 & 报告与会话中心<br/>分类指标 / 历史对比 / JSON & Markdown 导出"]
        ModelSettings["模型与隐私中心<br/>多提供商配置 / 连通性测试 / 记忆与脱敏管理"]
        Store["状态管理层 (Zustand 分片)<br/>useInspectStore | useAgentSessionStore | useActiveStreamSlice"]
    end

    subgraph Harness["Agent 核心编排与上下文治理层 (Pure TypeScript - src/domain/agent/)"]
        Runner["DiagnosticAgentRunner<br/>事件驱动循环 / 并发工具批次 / 中断与纠偏控制"]
        Planner["InvestigationPlanState<br/>假设状态树维护 (pending / verifying / confirmed / ruled_out)"]
        CtxMgr["ContextAssembler & Compactor<br/>静态缓存边界 / 孤立调用修复 / 微压缩 & 增量摘要"]
        PolicyGate["ToolPolicyGate & DoomLoopGuard<br/>公网自动放行 / 内网与敏感端口审批 / 重复调用熔断"]
        MemoryMgr["DiagnosticMemoryManager<br/>会话证据板 / 滚动健康基线库 / 显式设备备忘"]
        Sanitizer["PrivacySanitizer<br/>内网 IP 拓扑保序掩码 / 敏感字段过滤"]
    end

    subgraph LLM["云端模型接入层 (Pure TypeScript - src/domain/llm/)"]
        LlmClient["UnifiedLlmClient & ModelRouter<br/>主力推理槽 + 轻量辅助槽 / 指数退避重试 / Token 预算账本"]
        Adapters["多协议适配器 (零第三方重型 SDK)<br/>OpenAICompatAdapter | AnthropicMessagesAdapter | GeminiAdapter"]
        SseParser["SseFrameParser<br/>跨块 UTF-8 行重组 / 标准 SSE 事件帧解析"]
    end

    subgraph Capabilities["共享确定性诊断能力层 (Pure TypeScript - src/domain/capabilities/)"]
        BaselineOrch["BaselineOrchestrator<br/>离线可用一键并发巡检 / 超时熔断"]
        ToolReg["DiagnosticToolRegistry (9 个高内聚工具)<br/>Zod 参数校验 / 双视图投影 (LLM 摘要 + UI 证据载荷)"]
        Collectors["Collectors & Normalizers<br/>设备 / 环境 / 网络数据标准化与降级元数据补全"]
        RuleEval["RuleEvaluator + builtinRules.json<br/>声明式规则评估器 / SKIP 传播 / 健康评分"]
        ReportRepo["Report & Session Repository<br/>报告 v2 归档 / 会话持久化 / FIFO 容量轮转"]
        NativeFacade["Native Gateway 封装层<br/>契约窄化 / 超时守卫 / 标准错误码转换"]
    end

    subgraph Bridge["跨语言契约层 (React Native 0.88 New Architecture)"]
        Hermes["Hermes V1 (Bytecode + JSI)"]
        Codegen["Codegen 强类型契约 (specs/Native*.ts)<br/>4 个正交 TurboModules + EventEmitter"]
    end

    subgraph CxxCore["跨平台 C++ 核心层 (shared/cpp - C++20)"]
        NetProbeTM["NativeNetProbeModule (Pure C++ TurboModule)"]
        NetProbeCore["NetProbeCore + BoundedThreadPool (4 Workers)<br/>POSIX getaddrinfo DNS 计时 / 非阻塞 TCP connect+poll RTT"]
    end

    subgraph Platform["原生平台适配层 (Android Kotlin / iOS ObjC++ & Swift 6)"]
        PlatInspector["NativePlatformInspector<br/>硬件/环境/网络路径 + OkHttp / URLSession HTTPS 分段计时"]
        PlatStorage["NativeReportStorage<br/>沙箱命名空间原子 JSON 读写 + 系统面板文件分享 (.json/.md)"]
        PlatLlm["NativeLlmTransport<br/>Keystore/Keychain 硬件凭据库 + 同源校验头注入 + 原生流式 SSE"]
    end

    Workbench & AgentCanvas & DetailAndHistory & ModelSettings <--> Store
    Store <--> BaselineOrch & Runner & ReportRepo
    Runner --> Planner & CtxMgr & PolicyGate & MemoryMgr
    CtxMgr --> Sanitizer & MemoryMgr
    Runner --> LlmClient --> Adapters --> SseParser
    Runner --> ToolReg
    BaselineOrch --> Collectors & RuleEval & ReportRepo
    ToolReg --> Collectors & RuleEval & ReportRepo & MemoryMgr
    SseParser & Collectors & ReportRepo --> NativeFacade
    NativeFacade <--> Hermes <--> Codegen

    Codegen ==>|"JSI 直连"| NetProbeTM --> NetProbeCore
    Codegen ==>|"JNI / ObjC++"| PlatInspector & PlatStorage & PlatLlm
```

### 1.5 原有架构资产的保留、复用与调整对照

| 原有模块 / 设计决策 | V2 处置策略 | 具体演进说明与工程收益 |
| :--- | :--- | :--- |
| **React Native `0.88.1` 新架构基线** | **完全保留** | 继续唯一启用 Hermes V1 + Fabric + TurboModules，不开发自定义原生 UI 组件 |
| **Pure C++20 `NativeNetProbe`** | **完全保留并放大价值** | 底层 C++ 线程池、DNS 解析与 TCP 非阻塞探测代码零改动复用；从仅探测固定内置域名升级为可由 Agent 动态指定任意目标域名、解析 IP 与端口进行多轮对比探测 |
| **`NativePlatformInspector`** | **完全保留** | 设备、环境、网络状态及系统栈 `OkHttp`/`URLSession` HTTPS 四段计时原样复用，同时服务于离线快检与 Agent 单点深挖工具 |
| **`RuleEvaluator` + `builtinRules.json`** | **保留并升级定位** | 一方面保障断网/无 Key 场景完整巡检能力；另一方面作为 Agent 的“毫秒级预筛器”，避免大模型消耗数千 Token 逐字段排查正常指标 |
| **`NativeReportStorage`** | **轻量扩展** | 在保留报告原子写入、FIFO 淘汰与系统分享基础上，扩展受控沙箱命名空间（`reports`/`sessions`/`memory`/`config`）原子 JSON 读写及 `.md` 排障报告导出 |
| **“100% 封闭离线”原则** | **合理调整** | 演进为**“本地优先 + 在线可选云端直连增强”**：离线核心链路零退化；新增 `NativeLlmTransport` 实现零自有后端的安全云端模型流式通信 |

---

## 2. 技术栈选型与关键架构取舍

### 2.1 技术栈与工具链版本矩阵

| 技术领域 | 选型与版本约束 | 核心职责与工程定位 |
| :--- | :--- | :--- |
| **跨端框架** | React Native `0.88.1` + React `19.3.0` | 默认且唯一启用新架构（Fabric + TurboModules + Bridgeless） |
| **开发语言 (JS)** | TypeScript `^6.0.3`（`strict: true`） | 负责 UI 协同交互、Agent Harness 编排、多协议模型适配、上下文压缩、规则评估与契约定义 |
| **JS 引擎与打包** | Hermes V1 + Metro `0.87.x` | Release 预编译 `.hbc` 字节码，保障低冷启动耗时与流式长会话低内存占用 |
| **UI 渲染与路由** | Fabric + React Navigation `^7.x` | `@react-navigation/native-stack` + `bottom-tabs`（搭配 `react-native-screens ^4.x`） |
| **状态与契约校验** | Zustand `^5.x` + Zod `^3.24+` | Zustand 分离静态会话态与高频流式增量态；Zod 统一承担规则校验、LLM 工具参数校验与 JSON Schema 导出 |
| **原生通信契约** | Codegen + JSI + `CodegenTypes.EventEmitter` | 4 个强类型 TurboModules；利用新架构类型化 `EventEmitter` 推送节流后的原生 SSE 数据块 |
| **跨平台核心层** | C++20 + POSIX Socket API + CMake `3.22+` | 跨端微秒级一致的 DNS 计时与非阻塞 TCP 握手 RTT 探测；零第三方 C++ 依赖 |
| **Android 原生** | Kotlin `2.2.0` + Coroutines, Gradle `9.4.1`, AGP `9.2.1`, NDK `27.1.12297006` | `minSdk 24` / `compileSdk 37` / `targetSdk 36`；Kotlin 实现平台采集、OkHttp 探测与流式 SSE、`AndroidKeyStore` AES-GCM 密钥保险箱 |
| **iOS 原生** | Swift `6.x` + ObjC++, Xcode `26.0+`, CocoaPods `1.16+` | `iOS >= 15.1`；Swift 实现系统采集、`URLSessionDataDelegate` 流式 SSE、`Security.framework` Keychain 凭据存储与原子文件存储 |
| **测试工具链** | Jest `29.x` + RNTL + GoogleTest `1.15+` | Jest 覆盖规则引擎、Agent 状态机确定性回放、上下文压缩与协议解析；GoogleTest 在宿主机验证 C++ 核心 |
| **CI/CD** | Jenkins（Declarative Pipeline） | Linux 节点执行静态门禁、Agent 回放单测、C++ 宿主测试与 Android 打包；macOS 节点执行 iOS 归档 |

### 2.2 五项关键架构取舍（防过度设计评估）

#### 取舍一：为何手写轻量 TypeScript Agent Harness，而不引入 LangChain.js / LangGraph？
- **问题本质**：移动端排障单次会话工具调用通常在 `2 ~ 8` 步之间，核心难点在于**多厂商缓存前缀对齐、中断后孤立工具块修复、原生探测并发控制与 UI 结构化实时投射**。
- **评估结论**：通用 Agent 框架抽象层厚重，不仅在 React Native/Hermes 下存在 Node Web API 兼容补丁负担，还会遮蔽底层消息结构导致 Anthropic `cache_control` 失效或流式块解析异常。采用 **约 350 行纯函数与异步状态机构建 `DiagnosticAgentRunner`**，零外部运行时依赖，100% 掌控每一次模型请求载荷，可在 Jest 中通过录制 SSE 帧实现毫秒级确定性回放测试。

#### 取舍二：为何采用“薄原生 SSE 传输层 + 纯 TS 协议解析”，而不直接使用内置 `fetch` 或重型第三方 SDK？
- **React Native 现实约束**：在裸工程（Bare Workflow）React Native `0.88.1` 中，内置 `fetch` 底层仍基于 `XMLHttpRequest` 桥接，`response.body` 为 `undefined`（不支持标准 `ReadableStream` 流式读取），导致主流云端 SDK 在 RN 中退化为等待整包返回后一次性吐出全文；若改用 `XHR.onprogress` 增量读取，`responseText` 会在整个长连接生命周期内不断累加完整响应字符串，造成高频内存拷贝；且在 JS 层拼接请求头必然导致 API Key 明文暴露于 JS 堆内存。
- **最优工程解**：复用工程已有的 Android `OkHttp` 与 iOS `URLSession`，构建薄层 `NativeLlmTransport` TurboModule：
  1. **原生层只做三件事**：从系统硬件级凭据库读取 API Key 并校验请求同源性、建立流式 HTTP 连接并按 `32ms` 窗口聚合推送 UTF-8 文本块、提供毫秒级 Socket 取消（`Call.cancel()` / `URLSessionDataTask.cancel()`）。
  2. **TS 层负责全部协议语义**：SSE 行帧切分（`SseFrameParser`）与 OpenAI / Anthropic / Gemini 增量 JSON 解析全部留在纯 TypeScript 层，既消除了原生多厂商适配代码，又实现了真正的首字流式体验与硬件级密钥隔离。

#### 取舍三：为何不引入本地向量数据库（RAG）或端侧小模型？
- **数据量级实算**：应用保留最近 100 份报告、50 条历史会话、1 份滚动统计基线（`< 8 KB`）与最多 30 条用户设备备忘（`< 4 KB`）。
- 若引入 `llama.rn` 或 ONNX Embedding 模型 + `sqlite-vec`，会导致安装包体积暴增数十至数百 MB、显著增加低端机内存压力与发热，而实际检索需求仅仅是*“查询上次同网络类型下的正常报告”*或*“筛选过去 7 天出现 `ERR_TLS_HANDSHAKE` 的记录”*。通过**结构化元数据索引过滤 + 按需工具读取**，检索精度 100%、耗时 `< 2ms`、包体积增量 `0 KB`。

#### 取舍四：为何保留 `RuleEvaluator` 并让其与大模型协同，而非全部交给大模型判断？
- 单份设备与环境快照包含近百项底层指标（内存字节数、补丁日期、代理端口、网卡地址等）。若每次排障都将原始大 JSON 直接塞给大模型做全量异常扫描，不仅浪费大量输入 Token，还容易出现数值换算偏差。
- 让 `RuleEvaluator` 在 `< 2ms` 内完成确定性阈值筛选，仅将 `FAIL`/`WARN` 异常项与关键环境摘要优先呈现给 Agent，实现**“确定性规则保底广度、大模型推理聚焦深度”**。

#### 取舍五：凭据存储为何直接采用原生 `AndroidKeyStore` + iOS `Keychain`？
- Android 官方 `EncryptedSharedPreferences` 已废弃，引入第三方跨端安全存储库会增加不必要的 Gradle/Pod 原生升级耦合。直接在 `NativeLlmTransport` 内使用系统标准 `AndroidKeyStore`（`AES/GCM/NoPadding` 256-bit 硬件绑定密钥）与 iOS `Security.framework`（`kSecAttrAccessibleWhenUnlockedThisDeviceOnly`），仅需约 80 行 Kotlin/Swift 代码即可获得系统最高等级加密保护且不随未加密备份导出。

---

## 3. 云端模型接入与调用治理（零自有后端架构）

### 3.1 多提供商协议兼容体系

客户端内置 **3 套标准传输协议适配器**，覆盖当前全部主流公有云大模型与私有/企业推理网关，无需服务端中转：

| 协议适配器 | 覆盖模型服务商与网关 | 工具调用与推理流特性支持 |
| :--- | :--- | :--- |
| **`OpenAICompatAdapter`** | OpenAI、DeepSeek、阿里云百炼（Qwen）、OpenRouter、LiteLLM / OneAPI 企业网关、局域网 Ollama / vLLM | 支持标准 `Chat Completions` SSE 流式 `tool_calls` 增量分片拼接、`reasoning_content` / 思考块增量解析、`stream_options.include_usage` 精确 Token 统计 |
| **`AnthropicMessagesAdapter`** | Anthropic 官方 API、兼容 Anthropic Messages 协议的企业网关 | 支持 `content_block_start/delta/stop` 流式事件、`thinking` 扩展思考块、`tool_use` 增量 `input_json_delta` 拼接，以及显式 `cache_control: { type: "ephemeral" }` 断点标记 |
| **`GeminiAdapter`** | Google Gemini API (`streamGenerateContent?alt=sse`) | 支持 `functionDeclarations` / `functionCall` / `functionResponse` 双向映射、`thought` 部件识别与 `usageMetadata` 实时读取 |

**双槽位模型路由机制（`ModelRoutingConfig`）**：
- **`primaryProfile`（主排障模型槽，必填）**：承载复杂症状理解、多步假设规划、工具调度与根因综合分析（推荐具备强 Tool Calling 能力的旗舰或主力模型）。
- **`fastProfile`（轻量辅助模型槽，可选，缺省自动回退至 `primaryProfile`）**：承载高压缩比的后台辅助任务——如长对话增量摘要压缩（Context Compaction）与会话短标题自动生成，进一步降低用户 API 成本与等待延迟。

### 3.2 零密钥暴露（Zero-JS-Key-Exposure）凭据管理与安全绑定

```mermaid
sequenceDiagram
    autonumber
    actor User as 用户
    participant SettingsUI as 模型配置页 (TS)
    participant ConfigStore as NativeReportStorage (config)
    participant Transport as NativeLlmTransport (KT/Swift)
    participant Vault as Android Keystore / iOS Keychain
    participant Cloud as 云端大模型 API

    Note over User,Vault: 阶段一：配置模型凭据（密钥写入即隔离）
    User->>SettingsUI: 输入 BaseURL、ModelID 与 API Key
    SettingsUI->>ConfigStore: 保存非敏感元数据 (profileId, baseUrl, protocol, modelId)
    SettingsUI->>Transport: saveCredential(profileId, allowedOrigin, allowPlainHttpLan, rawApiKey)
    Transport->>Vault: 硬件加密存储 { apiKey, allowedOrigin } (清空内存临时缓冲)
    Transport-->>SettingsUI: 返回脱敏掩码标识 (如 "sk-...9f2a")

    Note over SettingsUI,Cloud: 阶段二：Agent 发起流式推理（JS 全程无密钥）
    SettingsUI->>Transport: startStream(requestId, profileId, endpointUrl, bodyJson)
    Transport->>Vault: 按 profileId 读取 { apiKey, allowedOrigin }
    Transport->>Transport: 强制校验 Origin(endpointUrl) === allowedOrigin 且满足 HTTPS 策略
    alt 同源校验不通过 (疑似篡改或重定向劫持)
        Transport-->>SettingsUI: emit ERROR (ERR_LLM_ORIGIN_MISMATCH) 拒绝发送密钥
    else 校验通过
        Transport->>Cloud: 注入 Authorization / x-api-key 请求头并建立流式 SSE 连接
        loop 32ms 节流窗口聚合分片
            Cloud-->>Transport: SSE 数据流分片
            Transport-->>SettingsUI: onStreamEvent({ requestId, eventType: 'CHUNK', chunk })
        end
        Cloud-->>Transport: [DONE] / 流正常结束
        Transport-->>SettingsUI: onStreamEvent({ requestId, eventType: 'COMPLETE' })
    end
```

- **防凭据泄露硬约束**：`NativeLlmTransport` 禁止跟随跨域 HTTP 重定向（`followSslRedirects = false` / `URLSessionTaskDelegate` 拦截跨域 `willPerformHTTPRedirection`），杜绝恶意网关利用 `302` 重定向窃取 `Authorization` 头。
- **HTTPS 默认强制与局域网显式豁免**：公网端点强制要求 `https://`；仅当用户在配置本地私有推理服务（如 `http://192.168.x.x:11434`）并显式勾选“允许局域网明文 HTTP”时，仅对该特定内网 IP 放行明文传输。

### 3.3 Prompt 缓存边界对齐（Static / Dynamic Cache Boundary）

多步工具调用场景下，同一轮排障往往连续发起 3~6 次模型请求。为最大化命中云端服务商的前缀 KV 缓存（Anthropic Prompt Caching / OpenAI & DeepSeek 自动前缀缓存）：

1. **静态前缀区（字节级恒定，跨轮次/跨会话100%稳定）**：
   - 第 1 部分：核心诊断专家身份、归因严谨性准则（严禁编造未采集指标、必须区分确定性证据与推断假设）、输出结构规范。
   - 第 2 部分：**固定字母序排列**的 9 个诊断工具 JSON Schema 定义。
   - *切分标记*：在 `AnthropicMessagesAdapter` 中，于静态区末尾精确打上 `cache_control: { type: 'ephemeral' }` 断点；在 `OpenAICompatAdapter` 中保证前导 `system` 消息与 `tools` 数组无任何动态时间戳或随机数。
2. **动态注入区（置于首条对话上下文 `<session_context>` 及后续消息流）**：
   - 当前设备平台摘要（如 `Android 16 / Pixel 9 / Offline=false / VPN=true`）、相关联的本地健康基线摘要、脱敏后的用户设备备忘，均通过结构化 `<session_context>` 块注入消息流而非拼接进顶层静态 System Prompt，避免每轮动态状态微调击穿整段前缀缓存。

### 3.4 弹性调用治理、预算熔断与出站隐私脱敏

1. **分级错误分类与重试策略**：
   - **可重试瞬态错误**：HTTP `429`（优先解析并遵守 `Retry-After` 响应头）、`502 / 503 / 529`（服务过载）、流尚未产出任何 `tool_use` 前的底层网络闪断。执行指数退避重试（`1s -> 2.5s`，附 `±20%` 随机抖动，单步最多重试 `2` 次）。
   - **不可重试终态错误**：`401 / 403`（密钥失效或无权限）、`400`（参数或模型名不匹配）、`402`（余额不足）、本地网络离线（`ERR_OFFLINE`）。立即中止重试，保留当前会话现场，向 UI 抛出可操作指引（如“切换备用模型配置”或“降级查看本地离线诊断结果”）。
2. **Token 与步骤硬预算守卫（`UsageBudgetGuard`）**：
   - 单次排障执行默认硬上限：`maxIterations = 10` 轮模型迭代、`maxSessionTokens = 80,000` Tokens（用户可在设置页调整）。
   - 当达到 `maxIterations - 1` 时，Harness 临时移除主动探测工具列表并注入收敛提示，强制模型基于已有全部证据立即生成阶段性诊断总结，防止意外无限消耗用户额度。
3. **出站隐私脱敏器（`PrivacySanitizer`）**：
   - 在任何原生采集快照或工具结果送入 `ContextAssembler` 组装云端请求前，自动执行**会话内一致性保序掩码**：
     - 本地私有网卡 IP 与内网网关（如 `192.168.31.105`、`192.168.31.1`）映射为稳定伪名 `192.168.x.H1 [LAN_SELF]`、`192.168.x.G1 [LAN_GW]`，既隐藏真实局域网拓扑细节，又保留“是否处于同一子网”的逻辑关系供模型推理。
     - 自动剥离 URL 查询串中的 `token=` / `key=` / `password=` 敏感参数及沙箱绝对路径前缀。
     - 本地落盘报告与 UI 证据卡仍展示真实原始值（通过会话内存映射表还原或直接读取原始 `uiArtifactPayload`）。

---

## 4. Agent 核心执行机制设计

### 4.1 双引擎协同决策流

Pocket Inspect 不把所有请求盲目推给云端大模型，而是根据触发入口与实时网络可达性自动路由：

1. **路径 A：一键全面快检（`BaselineOrchestrator`）**：
   - 用户点击首页「全面巡检」时直接走本地确定性并发采集 + C++ 探测 + `RuleEvaluator`，`2~3s` 内给出健康分与分项检测卡，并自动更新本地滚动健康基线 `baselines.json`。全程零 Token 消耗、离线完全可用。
2. **路径 B：假设驱动深度排障（`DiagnosticAgentRunner`）**：
   - 当用户从某张 `FAIL/WARN` 异常卡点击「深度归因」、输入自定义排障症状（如*“排查 `api.corp.com:8443` 为什么连不上”*），或要求对比历史报告时启动。
   - 若启动瞬间检测到设备 `isConnected === false`，Harness **本地直接短路**：先执行本地设备/环境与离线网络状态采集，直接渲染本地确定性断网诊断卡，并提示网络恢复后可继续云端追问，绝不发生无意义的云端超时等待。

### 4.2 Agent 多步动态排障执行时序图

```mermaid
sequenceDiagram
    autonumber
    actor User as 用户
    participant UI as 排障画布 UI (Fabric)
    participant Runner as DiagnosticAgentRunner (TS)
    participant Ctx as ContextAssembler & Sanitizer
    participant LLM as UnifiedLlmClient + NativeLlmTransport
    participant Gate as ToolPolicyGate
    participant Tools as DiagnosticToolRegistry
    participant Native as C++ NetProbe / PlatformInspector

    User->>UI: 点击异常卡「深度排查」或输入目标域名症状
    UI->>Runner: runTurn(sessionId, userIntent, attachedBaselineFacts?)
    Runner->>UI: 状态流转 -> PREPARING_CONTEXT

    loop 迭代排障循环 (iteration <= maxIterations, 直至模型给出最终结论或用户中止)
        Runner->>Ctx: 组装消息 (静态缓存前缀 + 脱敏上下文 + 微压缩历史 + 孤立调用修复)
        Ctx-->>Runner: PreparedModelRequest (校验 Token 预算)
        Runner->>UI: 状态流转 -> STREAMING_MODEL
        Runner->>LLM: streamChat(request)

        loop 原生 32ms 节流流式事件推送
            LLM-->>Runner: StreamDelta (thinkingDelta / textDelta / toolCallDelta)
            Runner-->>UI: 实时刷新折叠思考流与流式文本切片
        end
        LLM-->>Runner: AssistantTurnResult (text + toolCalls[] + tokenUsage)

        alt 模型未请求任何工具 (自然收敛完成)
            Runner->>UI: 解析结论卡并流转 -> COMPLETED
        else 模型发出 1..N 个结构化工具调用 (如 update_plan + resolve_dns + probe_http)
            Runner->>Gate: 校验参数合法性、死循环指纹与目标网络策略
            alt 命中内网地址或非常规端口需用户授权 (ASK_USER)
                Gate-->>UI: 状态流转 -> AWAITING_APPROVAL (展示内联授权卡片)
                User->>UI: 点击「允许本次探测」或「拒绝」
                UI-->>Gate: ApprovalDecision
            end

            Runner->>UI: 状态流转 -> EXECUTING_TOOLS (渲染实时探针进度卡)
            par 只读采集与网络探测工具并发调度 (并发上限 4)
                Gate->>Tools: execute(toolCall_1)
                Tools->>Native: JSI / TurboModule 确定性探测
                Native-->>Tools: RawExecutionData
                Tools-->>Runner: ToolOutcome { llmCompactView, uiArtifactPayload }
            and 状态与规划类工具同步执行
                Gate->>Tools: execute(update_investigation_plan)
                Tools-->>Runner: 更新假设状态树
            end

            Runner->>UI: 挂载原生可视化证据卡 + 刷新顶部假设进度栏
            Runner->>Runner: 将脱敏后的 llmCompactView 追加为 tool_result，进入下一轮推理
        end
    end
```

### 4.3 任务理解、轻量动态规划与多步骤执行控制

1. **意图理解与零冗余起步**：
   - 若当前会话在过去 `60s` 内已有 `BaselineSnapshot`（如刚从首页巡检跳转而来），`ContextAssembler` 直接将该快照的紧凑摘要（平台版本、网络类型、代理/VPN 开启态、`FAIL/WARN` 规则列表）注入首轮上下文。模型无需重复调用基础硬件采集工具即可直接提出针对性假设，减少整整一轮 RTT（节省 `2~4s`）。
2. **显式假设驱动动态规划（`update_investigation_plan`）**：
   - 借鉴 Codex 与 Claude Code 的轻量状态工具思想，当问题涉及 2 步以上排查时，模型调用零延迟的纯内存工具 `update_investigation_plan`，维护 `2~5` 个结构化排障假设项：
     - 每个假设项包含：`id`、`hypothesis`（如 `"系统 HTTP 代理端口不可达导致全站请求失败"`）、`status`（`pending` | `verifying` | `confirmed` | `ruled_out`）、`evidenceSummary`（支撑证据简述）。
   - **动态调整能力**：当第 1 步 `resolve_dns` 发现域名同时返回 IPv4 与 IPv6 地址，且默认 `probe_http` 报连接超时时，模型可在第 2 步动态修改计划，新增假设 `"IPv6 路由黑洞导致 Happy Eyeballs 降级缓慢"`，并立即调用 `probe_tcp` 分别对解析出的 IPv4 与 IPv6 地址并发测试 `443` 端口建连 RTT，实现真正的动态分支演进。
3. **并发只读调度与故障隔离**：
   - 工具在注册表中声明 `concurrencySafe: boolean`。所有只读采集与探测工具均标记为 `true`；当模型单轮同时发出多个探测请求（如同时解析 3 个关联域名并读取本地历史基线）时，`ToolDispatcher` 使用有界信号量（最大并发数 `4`，与 C++ `BoundedThreadPool` 工作线程数严格对齐）并发执行。
   - 单个工具超时（默认单工具硬上限 `8000ms`）或报错不会抛出未捕获异常中断循环，而是包装为结构化错误结果（含 `errorCode` 与可读说明）回传给模型，由模型自主判断是网络确实不通（本身即为关键诊断证据！）还是需要更换探测参数。
4. **死循环守卫（`DoomLoopGuard`）与可读拒绝反馈**：
   - 计算每次工具调用的规范化签名 `sha256(toolName + canonicalJson(args))`。同一轮排障内若完全相同的调用签名出现第 `3` 次，`DoomLoopGuard` 直接拦截执行并返回系统级提示：`"TOOL_LOOP_BLOCKED: 该工具与相同参数已连续执行 2 次且结果一致，请基于已有结果推理或调整探测维度"`。
   - 若用户在审批卡上点击「拒绝探测内网 IP」，返回 `"USER_DECLINED_TARGET: 用户拒绝探测内网地址 192.168.x.G1，请跳过局域网网关直接探测，改用公网对比法继续分析"`，避免模型因静默报错而反复重试。

### 4.4 结构化结果分析与归因输出契约

为防止最终结论沦为冗长散文，模型在完成排障收敛时输出遵循固定结构约定（并支持一键固化为 V2 诊断报告）：
- **根因结论摘要（`rootCause` + `confidence`: `'HIGH' | 'MEDIUM' | 'LOW'`）**：明确指出已证实的主因，若受限于 OS 沙箱无法 100% 实锤（如 iOS 无法抓包查看第三方 VPN 内部隧道策略），必须如实标记 `MEDIUM` 并说明边界。
- **证据链锚点（`evidenceIds[]`）**：引用会话中实际执行过的探针记录 `toolCallId`（UI 渲染为可点击角标，点击直接定位展开对应的 DNS/TCP/HTTPS 原始数据卡片）。
- **分步修复建议（`remediations[]`）**：区分用户在本机可立即执行的操作（如关闭异常系统代理、切换私有 DNS、清理存储空间）与服务端/网络管理员侧排查建议，并附带**「修复后一键复测」**动作按钮。

---

## 5. 工具体系与业务能力融合及职责边界

### 5.1 模型推理、Agent 编排与实际执行三层职责边界

| 职责维度 | 云端大模型层（Model Inference） | Agent 编排层（TypeScript Harness） | 确定性执行层（Capabilities / C++ / Native） |
| :--- | :--- | :--- | :--- |
| **核心定位** | 概率性语义理解、跨维关联推理与动态决策 | 确定性状态流转、安全门禁、上下文与预算管控 | 确定性系统指标采集、高精度网络发包计时与规则运算 |
| **负责事项** | 1. 理解自然语言排障诉求<br/>2. 生成与修正排障假设<br/>3. 选择工具并生成目标域名/端口参数<br/>4. 综合多步异构证据输出根因与修复方案 | 1. 维护对话消息树与生命周期状态机<br/>2. 执行 Zod 参数校验与 `ToolPolicyGate` 审批<br/>3. 并发调度工具、裁剪输出、执行脱敏与压缩<br/>4. 管理重试、流式取消、超时熔断与会话持久化 | 1. 调用 Android/iOS 系统 API 读取硬件/环境/网络状态<br/>2. 执行 C++20 POSIX `getaddrinfo` 与非阻塞 TCP `poll`<br/>3. 执行 `OkHttp`/`URLSession` HTTPS 四段计时<br/>4. 运行 `RuleEvaluator` 纯函数评估与沙箱原子存储 |
| **严禁越界** | 严禁凭空捏造探针数值；严禁绕过工具自行心算复杂阈值规则；不直接持有任何权限开关 | 不内置硬编码排障 if-else 剧本限制模型探索；不阻塞 UI 主线程 | 零大模型/Prompt 感知；零会话上下文状态依赖；任何输入均在有限时间内确定性返回 |

### 5.2 核心诊断工具矩阵（9 个高内聚工具）

全部工具均复用 `src/domain/capabilities/` 下的无状态服务函数（与离线一键巡检 100% 同源），每个工具执行器统一返回双视图结构 `ToolExecutionResult<T>`：
- **`llmCompactView`**：面向大模型优化的高信噪比结构化文本/JSON（控制在 `100 ~ 450 Tokens` 内，剥离 UI 渲染冗余字段）。
- **`uiArtifactPayload`**：完整强类型原始业务对象，持久保存于本地会话证据表，供前端渲染原生图表与卡片。

| 序号 | 工具名称 (`toolName`) | 底层复用模块 | 并发安全 | 安全门禁策略 | 核心功能与输入输出设计 |
| :--- | :--- | :--- | :---: | :--- | :--- |
| 1 | `update_investigation_plan` | `AgentPlanState` (纯内存) | 否 (状态写) | 自动放行 | 创建或更新当前排障假设清单（假设描述、状态、关键依据），驱动顶部假设进度栏实时刷新 |
| 2 | `get_device_and_env_snapshot` | `Collectors` -> `NativePlatformInspector` | 是 | 自动放行 | 按维度（`device` / `environment` / `network_state` / `all`）获取实时标准化快照及 `UNSUPPORTED_BY_OS` 降级说明 |
| 3 | `run_baseline_rules` | `RuleEvaluator` + `builtinRules.json` | 是 | 自动放行 | 对最新快照执行本地声明式规则库评估，返回健康评分、全部 `FAIL/WARN` 异常项及 `PASS/SKIP` 统计计数 |
| 4 | `resolve_dns` | `NativeNetProbe` (C++20) | 是 | 目标策略校验 | 对 `1~5` 个域名执行 POSIX `getaddrinfo` 解析，返回耗时、解析出的 IPv4/IPv6 列表、疑似 Bogon/保留地址提示及错误码 |
| 5 | `probe_tcp_connectivity` | `NativeNetProbe` (C++20) | 是 | 目标策略校验 | 对指定 `host/IP + port` 列表（上限 6 组，每组采样 `1~5` 次）执行非阻塞 TCP 握手，返回可达性、`min/avg/max` RTT 与丢包率 |
| 6 | `probe_http_timing` | `NativePlatformInspector` (OkHttp / URLSession) | 是 | 目标策略校验 | 对 `1~4` 个 HTTP/HTTPS URL 执行无缓存连接探测，返回状态码、协议（`h2`/`http/1.1`）、TLS 版本及 `DNS/TCP/TLS/TTFB/Total` 分段耗时瀑布 |
| 7 | `compare_with_baseline` | `DiagnosticMemoryManager` (`baselines.json`) | 是 | 自动放行 | 将当前探针或设备指标与本机同网络类型（如 `WIFI` 或 `CELLULAR`）的历史健康基线（P50/P90 延迟、可用存储水位）进行定量偏差对比 |
| 8 | `query_diagnostic_history` | `ReportRepository` (`reports/index.json`) | 是 | 自动放行 | 按状态（`CRITICAL`/`WARNING`）、时间范围或报告 ID 检索历史巡检/排障报告摘要及指定报告的异常详情 |
| 9 | `save_diagnostic_note` | `DiagnosticMemoryManager` (`device_notes.json`) | 否 (状态写) | 自动放行 (带容量上限) | 记录值得跨会话保留的设备/网络环境特征备忘（如用户确认的测试网关域名、常用代理架构说明），单条限 200 字 |

### 5.3 确定性工具安全门禁（`ToolPolicyGate`）

针对主动发包的网络探测工具（`resolve_dns`、`probe_tcp_connectivity`、`probe_http_timing`），在进入原生层前强制执行确定性规则校验，兼顾**防 SSRF / 防提示词注入探测内网**与**避免意外触发 iOS 本地网络权限弹窗**：

1. **硬性阻断（`DENY`，任何模式下不可绕过）**：
   - 回环地址（`127.0.0.0/8`、`::1`、`localhost`）；
   - 云元数据与链路本地敏感地址（`169.254.0.0/16`、`fe80::/10`）；
   - 非 `http:` / `https:` 协议 Scheme（如 `file://`、`javascript:`）或单次批量目标超限。
2. **显式用户审批（`ASK_USER`，暂停执行并弹出内联授权卡片）**：
   - RFC1918 私有局域网网段（`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`）及 `.local` / `.lan` 域名（**关键价值**：在 iOS 上向局域网 IP 发包会触发系统“允许查找并连接到本地网络上的设备”弹窗；通过前置内联审批卡，仅在用户主动排查家庭/企业内网网关且明确点击允许时才发起探测，保证日常公网诊断零系统弹窗）；
   - `probe_tcp_connectivity` 探测非常规敏感运维端口（标准免审白名单端口：`53, 80, 443, 8080, 8443`；其余端口如 `22, 3306, 6379` 需用户单次确认或本会话信任）。
3. **自动静默放行（`ALLOW`）**：
   - 公网域名与公网 IP 在标准诊断端口上的只读连通性探测（`probe_http_timing` 在原生层强制锁定 `GET/HEAD` 方法、不携带任何 Cookie 凭据且读取响应体上限截断为 `4 KB` 立即关闭流，杜绝大流量下载消耗）。

---

## 6. 多轮对话、上下文管理、记忆机制与执行状态管理

### 6.1 多轮排障会话模型与中断自愈机制

单条会话 `DiagnosticSession` 采用**结构化消息列表 + 独立证据字典**分离存储：
- `messages: AgentMessage[]`：记录 `user`、`assistant`（含 `thinking`、`text`、`toolCalls[]`）与 `tool`（仅含 `toolCallId`、`llmCompactView` 及 `artifactRefId` 引用）。
- `artifacts: Record<string, ToolUiArtifact>`：按 `artifactRefId` 存储完整原始探针数据，既让 UI 随时渲染高精度图表，又避免大体积原始数组反复进入模型消息流。
- **孤立工具调用自愈（Orphaned `tool_use` Repair）**：当用户在工具执行中途点击「停止」、切换后台被系统挂起回收或遭遇断网时，消息末尾可能残留带有 `toolCalls` 的 `assistant` 消息而缺少配对的 `tool` 响应（直接发往 Anthropic/OpenAI/Gemini 会触发 `400 Bad Request` 协议错误）。`ContextAssembler` 在每次构建请求前自动扫描并补齐 `{ role: 'tool', toolCallId, isError: true, content: 'INTERRUPTED: 上一轮执行被用户中止或系统中断' }`，确保会话随时可无缝续聊。

### 6.2 预算感知的两阶段上下文压缩（Context Compaction）

采用轻量字符/字节启发式估算（CJK 字符按 `1.5 tokens/char`、ASCII 按 `0.28 tokens/char` 估算，并利用每次响应返回的真实 `usage.inputTokens` 动态校准系数），设定上下文水位线 `triggerThreshold = min(modelContextWindow * 0.75, 48_000)`：

1. **第一阶段：零成本确定性微压缩（Deterministic Micro-Compaction，优先触发）**：
   - **保留尾部原样窗口（Verbatim Tail）**：最近 `2` 个完整用户回合及最近 `4` 次工具调用的 `llmCompactView` 保持 100% 原文不动，保障当前推理连贯性。
   - **压缩早期工具输出**：将更早轮次中体积超过 `300 chars` 的历史 `tool` 消息替换为单行确定性摘要（如 `"[已归档证据 #art_03] probe_http_timing(https://api.example.com): status=200, TLSv1.3, total=1840ms (DNS:42ms, TCP:38ms, TLS:1610ms, TTFB:150ms)"`）。该操作纯本地毫秒级完成，零模型调用开销，可释放 `60%~80%` 的历史上下文空间。
2. **第二阶段：锚定增量摘要（Anchored Incremental Summarization，兜底触发）**：
   - 仅当微压缩后仍超过预算阈值（或收到云端 `context_length_exceeded` 错误自动回退重试）时，调用 `fastProfile`（禁用全部工具）对尾部保留窗口之前的早期对话生成结构化增量摘要（固定章节：`排查目标`、`已证实环境事实`、`已排除假设`、`待验证线索`），并将旧摘要合并更新为单条锚定块，避免多轮反复全量重摘要导致早期关键线索丢失。

### 6.3 面向设备诊断的三层本地记忆体系

不构建泛化闲聊记忆，专注沉淀**对后续设备与网络排障有实质增益的结构化记忆**：

| 记忆层级 | 存储载体与生命周期 | 写入与更新机制 | 注入与消费方式 |
| :--- | :--- | :--- | :--- |
| **L1 会话工作记忆**<br/>(Working Memory) | 内存态 + `sessions/<id>.json`<br/>（保留最近 50 个会话） | 随每步工具执行实时更新 `InvestigationPlan` 与 `EvidenceBoard` | 当前会话全量可见；支持杀进程重启后恢复完整排障时间线 |
| **L2 统计基线记忆**<br/>(Episodic Baseline) | `memory/baselines.json`<br/>（常驻本机，`< 8 KB`） | **纯确定性自动维护（零 LLM 开销）**：每次一键巡检健康度为 `HEALTHY` 时，按网络画像键（如 `WIFI_DIRECT`、`WIFI_VPN`、`CELLULAR_DIRECT`）采用指数滑动平均（EMA）更新 DNS 解析耗时、公共端点 TCP/TLS 基线耗时及可用存储水位 | 首轮上下文注入 3 行当前网络类型的基线参考值；或由模型调用 `compare_with_baseline` 执行精确定量对比 |
| **L3 语义设备备忘**<br/>(Semantic Profile) | `memory/device_notes.json`<br/>（上限 30 条，`< 4 KB`） | 1. 模型识别到长期有效的用户环境特征时调用 `save_diagnostic_note` 写入<br/>2. 用户在「模型与记忆设置」页手动增删改或一键清空 | 经 `PrivacySanitizer` 过滤后注入动态上下文 `<device_notes>`；UI 显著标注“已引用本地备忘”保证完全透明可控 |

### 6.4 Agent 执行生命周期状态机与移动端前后台韧性

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> PREPARING_CONTEXT : 用户发起排障 / 点击异常卡
    PREPARING_CONTEXT --> COMPLETED : 本地识别完全离线 -> 直接生成离线诊断结论卡
    PREPARING_CONTEXT --> STREAMING_MODEL : 上下文组装与预算校验通过

    STREAMING_MODEL --> EXECUTING_TOOLS : 收到合法 tool_calls 且全部命中 ALLOW
    STREAMING_MODEL --> AWAITING_APPROVAL : 存在命中 ASK_USER 的敏感目标探测
    STREAMING_MODEL --> COMPLETED : 模型未调工具，输出完整归因结论
    STREAMING_MODEL --> FAILED : 终态 API 错误 (401/402) 或重试耗尽
    STREAMING_MODEL --> CANCELLED : 用户点击停止 / 会话切换销毁

    AWAITING_APPROVAL --> EXECUTING_TOOLS : 用户批准 (含拒绝部分后继续)
    AWAITING_APPROVAL --> PREPARING_CONTEXT : 用户全部拒绝 -> 注入可读拒绝原因重推理
    AWAITING_APPROVAL --> CANCELLED : 用户取消本次排障

    EXECUTING_TOOLS --> PREPARING_CONTEXT : 工具批次完成 (追加 tool_result 并消费排队中的用户纠偏消息)
    EXECUTING_TOOLS --> CANCELLED : 用户点击停止

    COMPLETED --> PREPARING_CONTEXT : 用户继续追问 / 点击「修复后复测」
    FAILED --> PREPARING_CONTEXT : 用户切换模型配置或点击「重试本轮」
    CANCELLED --> PREPARING_CONTEXT : 用户补充新指令继续会话 (自动修复孤立调用)
```

- **中途插话与方向纠偏（Mid-Run Steering）**：在 `STREAMING_MODEL` 或 `EXECUTING_TOOLS` 阶段，输入框切换为「补充线索 / 纠偏」模式；用户提交补充信息（如*“刚切到了 5G 流量”*）后进入 `pendingSteerQueue`，在当前正在执行的工具批次一结束即刻插入消息队列，再发起下一轮模型推理，无需粗暴丢弃已采集完的探针结果。
- **前后台切换韧性**：监听 React Native `AppState`；每完成一次模型响应或工具批次即刻原子落盘 `sessions/<id>.json`。若应用退至后台被 OS 挂起导致原生 SSE 连接断开（抛出 Socket Reset），回到前台时状态机自动捕获并落入可恢复中断态，顶部展示轻量「连接因后台挂起中断 — 点击继续完成分析」横幅，一键无缝续跑。

---

## 7. 前端交互与 Agent 执行协同设计

### 7.1 情境化排障入口（消灭空白对话框冷启动）

界面结构采用四大主导航域（底部 Tab：**工作台 `Workbench` | 智能排障 `Investigate` | 历史中心 `Records` | 设置 `Settings`**），实现传统确定性视图与 Agent 排障流的双向无缝跳转：

1. **工作台异常锚点直达**：首页一键巡检完成后，任意 `FAIL` 或 `WARN` 规则项（如*“HTTPS 探测 TLS 握手耗时过高 (1,920ms)”*、*“检测到系统代理已开启但连通异常”*）右侧均提供 **「AI 深度归因」** 按钮。点击后无需打字，直接携带当前完整 `DiagnosticReport` 快照与异常焦点进入排障画布立即启动定向探测。
2. **场景化快捷诊断胶囊（Quick Intents）**：排障画布空状态下直接提供高频结构化入口——*「指定域名/端口连通性深挖」*、*「开启 VPN/代理后网络异常排查」*、*「对比上次正常报告找退化原因」*、*「存储与运行环境健康评估」*。
3. **排障成果反向沉淀为标准报告**：任意一次多轮 Agent 排障收敛后，点击结论卡底部的 **「生成正式诊断报告」**，即可将本次会话采集到的最新快照、所有探针证据与 AI 根因结论合并保存为标准 `DiagnosticReport (schemaVersion: 2)`，统一进入历史报告中心并支持导出 `.json` 或 `.md` 文件。

### 7.2 结构化排障画布组件协同设计

排障过程绝不把原始 JSON 刷屏展示给用户，而是将每类事件映射为专用原生 Fabric UI 组件：

- **顶部吸顶假设状态栏（`InvestigationPlanHeader`）**：折叠态单行展示当前进度（如 `正在验证假设 2/3：检查 IPv6 443 端口连通性`），展开可查看全部已排除与已证实的假设链条。
- **推理思考折叠块（`ReasoningDisclosure`）**：流式推理期间展示单行动态摘要与脉冲态，模型开始调用工具或输出正式结论后自动收起为单行，用户可按需展开审阅推理逻辑。
- **聚合工具探测组卡（`ProbeExecutionGroupCard`）**：同一批次并发执行的多个探针聚合成一张紧凑任务卡，实时显示各项耗时；点击任意探针直接展开复用自工作台的**原生可视化证据组件**（如 HTTP `DNS/TCP/TLS/TTFB` 彩色分段耗时条、TCP 丢包率与抖动区间徽章、历史基线偏差百分比标签），让用户用肉眼即可交叉核验数据真实性。
- **内联安全授权卡（`InlineApprovalCard`）**：命中 `ASK_USER` 时嵌入时间线焦点位置，清晰展示目标地址、端口与申请原因（如*“即将向局域网地址 192.168.1.1:443 发起 TCP 握手探测”*），提供 `允许本次` / `本会话允许私有网段` / `拒绝并跳过` 三键操作。

### 7.3 Fabric 高帧率流式渲染保障（60 / 120fps）

为避免云端大模型每秒吐出数十个 Token 触发整页消息列表重排掉帧：
1. **原生层 `32ms` 时间窗聚合**：`NativeLlmTransport` 在 Kotlin/Swift 后台线程使用缓冲池按 `32ms`（约 30Hz）合并到达的 SSE 字节片段再通过 `emitOnStreamEvent` 推向 JS，将跨 JSI 事件频率降低 `70%+`。
2. **Zustand 状态切片读写分离**：已完成的历史消息与工具证据卡存于不可变数组 `useAgentSessionStore.items`（每个列表项包裹 `React.memo`）；正在流式增长的当前回合增量文本独立存放于 `useActiveStreamSlice`，仅驱动列表底部单个轻量 `StreamingTurnFooter` 组件局部重绘，确保长排障会话全程滚动丝滑。

---

## 8. 模块职责、核心接口与项目目录结构

### 8.1 模块职责划分与单向依赖关系

| 层级 | 模块名称 | 路径位置 | 核心职责 | 依赖下游 |
| :--- | :--- | :--- | :--- | :--- |
| **表现层** | `Screens & Widgets` | `src/screens/`, `src/components/` | 工作台、专项详情、结构化排障画布、历史报告与会话列表、模型与隐私设置 | `Zustand Stores` |
| **状态层** | `Stores` | `src/store/` | `useInspectStore`（基线快检态）、`useAgentSessionStore`（会话与审批态）、`useActiveStreamSlice`（高频流式态） | `BaselineOrchestrator`, `DiagnosticAgentRunner`, `Repositories` |
| **Agent 层** | `DiagnosticAgentRunner` | `src/domain/agent/runner/` | 事件驱动排障主循环、并发工具调度、`DoomLoopGuard`、中途纠偏与取消控制 | `ContextAssembler`, `ToolPolicyGate`, `UnifiedLlmClient`, `ToolRegistry` |
| **Agent 层** | `Context & Memory` | `src/domain/agent/context/`, `memory/` | 静态/动态缓存切分、孤立调用自愈、两阶段上下文压缩、`PrivacySanitizer`、三层记忆读写 | `NativeReportStorage` (via Repository), `UnifiedLlmClient` |
| **模型层** | `UnifiedLlmClient` | `src/domain/llm/` | 3 套云端协议适配、双槽模型路由、SSE 帧解析、指数退避重试、Token 预算统计 | `Native Gateway` (`NativeLlmTransport`) |
| **能力层** | `Baseline & Tools` | `src/domain/capabilities/` | `BaselineOrchestrator`（离线快检）、`DiagnosticToolRegistry`（9 个工具双视图封装）、`Collectors`、`RuleEvaluator`、`ReportRepository` | `Native Gateway` |
| **服务层** | `Native Gateway` | `src/services/native/` | 封装 4 个 TurboModule Spec，提供超时保护、类型窄化、标准错误码映射与单测 Mock 注入点 | `specs/Native*.ts` |
| **C++ 层** | `NativeNetProbe` | `shared/cpp/` | 基于 C++20 有界线程池执行跨平台 POSIX DNS 解析计时与并发非阻塞 TCP RTT 探测 | POSIX Socket API |
| **平台层** | `NativePlatformInspector` | `android/.../inspector/`, `ios/.../Inspector/` | 硬件、系统环境、网络路径采集及 `OkHttp`/`URLSession` HTTPS 分段耗时探测 | OS SDK + OkHttp / URLSession |
| **平台层** | `NativeReportStorage` | `android/.../storage/`, `ios/.../Storage/` | 沙箱受控命名空间原子 JSON 读写、FIFO 容量轮转、`.json`/`.md` 系统分享导出 | `FileProvider` / `UIActivityViewController` |
| **平台层** | `NativeLlmTransport` | `android/.../llm/`, `ios/.../Llm/` | Keystore/Keychain API Key 加密存储、请求同源校验头注入、原生流式 SSE 读取与取消 | `AndroidKeyStore` + OkHttp / `Keychain` + URLSession |

### 8.2 跨语言原生契约（Codegen Specs）

> **Codegen 编码规范**：`specs/Native*.ts` 仅使用 Codegen 原生支持的基础类型、`Readonly<{...}>`、`ReadonlyArray<T>`、`Promise<T>` 与 `CodegenTypes.EventEmitter<T>`；复杂业务联合类型窄化统一在 `src/services/native/` 完成。

#### 1) `specs/NativeNetProbe.ts`（Pure C++ TurboModule — 完全复用保留）

```typescript
import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface DnsProbeItem {
  readonly host: string;
  readonly success: boolean;
  readonly durationMs: number;
  readonly addresses: ReadonlyArray<string>; // 解析出的 IPv4 / IPv6 地址列表
  readonly errorCode: string | null;         // 如 ERR_DNS_NXDOMAIN / ERR_TIMEOUT
  readonly errorMessage: string | null;
}

export interface TcpTargetInput {
  readonly host: string;                     // 支持域名或直接传入特定 IPv4/IPv6 地址进行单栈验证
  readonly port: number;
  readonly sampleCount: number;              // 采样次数（1 ~ 5，默认 3 次）
}

export interface TcpProbeItem {
  readonly host: string;
  readonly port: number;
  readonly reachable: boolean;
  readonly rttMinMs: number;
  readonly rttAvgMs: number;
  readonly rttMaxMs: number;
  readonly packetLossRate: number;           // 0.0 ~ 1.0
  readonly errorCode: string | null;
}

export interface Spec extends TurboModule {
  resolveDns(hosts: ReadonlyArray<string>, timeoutMs: number): Promise<ReadonlyArray<DnsProbeItem>>;
  probeTcpBatch(targets: ReadonlyArray<TcpTargetInput>, timeoutMs: number): Promise<ReadonlyArray<TcpProbeItem>>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativeNetProbe');
```

#### 2) `specs/NativePlatformInspector.ts`（Android Kotlin / iOS Swift+ObjC++ — 原样保留复用）

```typescript
import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface FieldMetricString {
  readonly status: string; // 'OK' | 'UNSUPPORTED_BY_OS' | 'PERMISSION_DENIED' | 'ERROR'
  readonly value: string | null;
}

export interface FieldMetricBool {
  readonly status: string;
  readonly value: boolean | null;
}

export interface DeviceRawInfo {
  readonly platform: string;               // 'android' | 'ios'
  readonly brand: string;
  readonly modelName: string;
  readonly modelIdentifier: string;        // 如 'Pixel 9' / 'iPhone17,1'
  readonly osVersion: string;
  readonly buildNumber: string;
  readonly securityPatch: FieldMetricString; // Android 有效，iOS 返回 UNSUPPORTED_BY_OS
  readonly cpuArch: string;                // 'arm64-v8a' | 'arm64' | 'x86_64'
  readonly supportedAbis: ReadonlyArray<string>;
  readonly cpuCores: number;
  readonly totalMemoryBytes: number;
  readonly availableMemoryBytes: number;
  readonly totalStorageBytes: number;
  readonly availableStorageBytes: number;
  readonly batteryLevel: number;           // 0.0 ~ 1.0，未知时为 -1
  readonly batteryState: string;           // 'CHARGING' | 'UNPLUGGED' | 'FULL' | 'UNKNOWN'
  readonly screenWidthPx: number;
  readonly screenHeightPx: number;
  readonly pixelDensity: number;
}

export interface EnvironmentRawInfo {
  readonly isEmulator: boolean;
  readonly isRootedOrJailbrokenHeuristic: FieldMetricBool;
  readonly isDebuggerAttached: boolean;
  readonly isDevModeEnabled: FieldMetricBool; // Android ADB/开发者选项；iOS 置 UNSUPPORTED_BY_OS
  readonly isLowPowerMode: boolean;
  readonly locale: string;
  readonly timeZone: string;
  readonly utcOffsetMinutes: number;
  readonly systemUptimeSeconds: number;
  readonly isSandboxWritable: boolean;
}

export interface NetworkStateRawInfo {
  readonly isConnected: boolean;
  readonly connectionType: string;         // 'WIFI' | 'CELLULAR' | 'ETHERNET' | 'NONE' | 'UNKNOWN'
  readonly isExpensiveOrMetered: boolean;
  readonly isVpnActive: FieldMetricBool;
  readonly isProxyConfigured: boolean;
  readonly proxyHost: string | null;
  readonly proxyPort: number | null;
  readonly interfaceAddresses: ReadonlyArray<string>; // 本地非回环网卡 IPv4/IPv6
}

export interface HttpProbeItem {
  readonly url: string;
  readonly reachable: boolean;
  readonly statusCode: number;             // 失败时为 0
  readonly protocol: string | null;        // 'h2' | 'http/1.1'
  readonly tlsVersion: string | null;      // 'TLSv1.3' | 'TLSv1.2' | null
  readonly dnsDurationMs: number;
  readonly tcpDurationMs: number;
  readonly tlsDurationMs: number;
  readonly ttfbDurationMs: number;
  readonly totalDurationMs: number;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

export interface Spec extends TurboModule {
  getDeviceInfo(): Promise<DeviceRawInfo>;
  getEnvironmentInfo(): Promise<EnvironmentRawInfo>;
  getNetworkState(): Promise<NetworkStateRawInfo>;
  probeHttp(urls: ReadonlyArray<string>, timeoutMs: number): Promise<ReadonlyArray<HttpProbeItem>>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativePlatformInspector');
```

#### 3) `specs/NativeReportStorage.ts`（扩展沙箱命名空间存储与多格式导出）

```typescript
import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface ReportIndexItem {
  readonly id: string;
  readonly schemaVersion: number;            // 1: 纯基线报告, 2: 含 Agent 归因结论报告
  readonly source: string;                   // 'BASELINE' | 'AGENT_INVESTIGATION'
  readonly title: string;
  readonly createdAtIso: string;
  readonly deviceModel: string;
  readonly osSummary: string;
  readonly overallStatus: string;            // 'HEALTHY' | 'WARNING' | 'CRITICAL'
  readonly passCount: number;
  readonly warnCount: number;
  readonly failCount: number;
  readonly skipCount: number;
  readonly durationMs: number;
}

export interface Spec extends TurboModule {
  // 报告专用原子接口（含索引维护与 FIFO 容量淘汰）
  saveReport(summary: ReportIndexItem, reportJson: string, maxKeepCount: number): Promise<string>;
  getReportIndex(): Promise<ReadonlyArray<ReportIndexItem>>;
  getReportDetailJson(reportId: string): Promise<string | null>;
  deleteReport(reportId: string): Promise<boolean>;
  clearAllReports(): Promise<void>;
  exportReportFile(reportId: string, format: string, markdownContent: string | null): Promise<boolean>;

  // 受控沙箱命名空间原子 JSON 读写（namespace 仅允许 'sessions' | 'memory' | 'config'）
  writeJsonDocument(namespace: string, docKey: string, jsonContent: string): Promise<boolean>;
  readJsonDocument(namespace: string, docKey: string): Promise<string | null>;
  deleteJsonDocument(namespace: string, docKey: string): Promise<boolean>;
  listDocumentKeys(namespace: string): Promise<ReadonlyArray<string>>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativeReportStorage');
```

#### 4) `specs/NativeLlmTransport.ts`（新增：硬件凭据保险箱 + 原生同源流式 SSE）

```typescript
import type { TurboModule, CodegenTypes } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface LlmStreamRequest {
  readonly requestId: string;
  readonly profileId: string;
  readonly endpointUrl: string;
  readonly authHeaderName: string;           // 'Authorization' | 'x-api-key' | 'x-goog-api-key' | 'NONE'
  readonly authSchemePrefix: string;         // 'Bearer ' | ''
  readonly extraHeadersJson: string;         // 非敏感自定义请求头 JSON 对象
  readonly bodyJson: string;
  readonly connectTimeoutMs: number;         // 默认 15000ms
  readonly idleReadTimeoutMs: number;        // 流式分片最大静默间隔，默认 45000ms
}

export type LlmStreamEvent = Readonly<{
  requestId: string;
  eventType: string;                         // 'OPEN' | 'CHUNK' | 'COMPLETE' | 'ERROR'
  statusCode: number;
  chunk: string | null;                      // 经 32ms 节流合并后的 UTF-8 SSE 文本块
  retryAfterSeconds: number;                 // 429 场景提取 Retry-After，缺省 -1
  errorCode: string | null;                  // 如 ERR_LLM_AUTH / ERR_LLM_ORIGIN_MISMATCH / ERR_LLM_TIMEOUT
  errorMessage: string | null;
}>;

export interface Spec extends TurboModule {
  saveCredential(
    profileId: string,
    allowedOrigin: string,
    allowPlainHttpLan: boolean,
    apiKey: string,
  ): Promise<string>;                        // 返回脱敏掩码摘要，如 "sk-...8a1f"
  hasCredential(profileId: string): Promise<boolean>;
  deleteCredential(profileId: string): Promise<boolean>;

  startStream(request: LlmStreamRequest): Promise<void>;
  cancelStream(requestId: string): Promise<void>;
  readonly onStreamEvent: CodegenTypes.EventEmitter<LlmStreamEvent>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativeLlmTransport');
```

### 8.3 TypeScript 核心领域模型定义

```typescript
// src/types/llm.ts —— 跨服务商统一模型与消息契约
export type LlmWireProtocol = 'openai-compatible' | 'anthropic-messages' | 'google-gemini';

export interface ModelProviderProfile {
  id: string;
  name: string;                              // 如 "Anthropic Direct" / "DeepSeek" / "Corp Gateway"
  protocol: LlmWireProtocol;
  baseUrl: string;                           // 如 "https://api.anthropic.com/v1"
  modelId: string;
  contextWindowTokens: number;               // 如 128000 / 200000
  maxOutputTokens: number;                   // 如 4096 / 8192
  keyMaskPreview: string | null;             // 仅展示掩码，绝不含真实 apiKey
  allowPlainHttpLan: boolean;
  extraHeaders?: Record<string, string>;
}

// src/types/agent.ts —— 假设状态树、双视图工具契约与排障结论
export type HypothesisStatus = 'pending' | 'verifying' | 'confirmed' | 'ruled_out';

export interface InvestigationHypothesis {
  id: string;
  hypothesis: string;
  status: HypothesisStatus;
  evidenceSummary?: string;
}

export type ToolApprovalPolicy = 'ALLOW' | 'ASK_USER' | 'DENY';

export interface ToolExecutionOutcome<TArtifact = unknown> {
  toolCallId: string;
  toolName: string;
  isError: boolean;
  durationMs: number;
  llmCompactView: string;                    // 压缩高信噪比视图（送入 LLM 上下文）
  uiArtifactPayload?: TArtifact;             // 完整强类型载荷（送入本地会话证据字典渲染原生卡片）
}

export interface DiagnosticToolDefinition<TInput, TArtifact = unknown> {
  name: string;
  description: string;
  inputSchema: import('zod').ZodType<TInput>;
  concurrencySafe: boolean;
  evaluatePolicy: (input: TInput, sessionGrants: ReadonlySet<string>) => {
    policy: ToolApprovalPolicy;
    grantScopeKey?: string;
    reason?: string;
  };
  execute: (input: TInput, signal: AbortSignal) => Promise<{
    llmCompactView: string;
    uiArtifactPayload?: TArtifact;
  }>;
}

export interface RootCauseConclusion {
  rootCauseTitle: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  summary: string;
  verifiedEvidenceIds: string[];             // 关联会话内具体探针记录 ID
  remediations: Array<{
    step: string;
    scope: 'DEVICE_USER' | 'NETWORK_ADMIN' | 'SERVER_SIDE';
  }>;
}

// src/types/report.ts —— 兼容 V1 的 V2 统一诊断报告 Schema
export interface DiagnosticReportV2 {
  schemaVersion: 2;
  id: string;
  source: 'BASELINE' | 'AGENT_INVESTIGATION';
  title: string;
  createdAtIso: string;
  durationMs: number;
  appVersion: string;
  summary: {
    overallStatus: 'HEALTHY' | 'WARNING' | 'CRITICAL';
    score: number;
    counts: Record<'PASS' | 'WARN' | 'FAIL' | 'SKIP', number>;
  };
  facts: {
    device: DeviceSnapshot;
    environment: EnvironmentSnapshot;
    network: NetworkSnapshot;
  };
  ruleResults: RuleCheckResult[];
  agentInvestigation?: {                     // 仅当经由 Agent 深度排障生成时附带
    sessionId: string;
    modelSummary: string;                    // 如 "anthropic / claude-sonnet"（不含凭据）
    hypotheses: InvestigationHypothesis[];
    extraProbes: Array<DnsProbeItem | TcpProbeItem | HttpProbeItem>;
    conclusion: RootCauseConclusion;
  };
  collectionErrors: DiagnosticError[];
}

// src/types/rules.ts —— 声明式规则契约（供离线巡检与 run_baseline_rules 工具共用）
export type RuleCategory = 'device' | 'network' | 'environment' | 'security';
export type RuleSeverity = 'INFO' | 'WARNING' | 'CRITICAL';
export type CheckStatus = 'PASS' | 'WARN' | 'FAIL' | 'SKIP';
export type RuleOperator =
  | 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte'
  | 'in' | 'notIn' | 'contains' | 'matchesRegex' | 'exists';

export interface LeafCondition {
  factPath: string;
  operator: RuleOperator;
  value?: unknown;
}

export interface ConditionGroup {
  all?: Array<LeafCondition | ConditionGroup>;
  any?: Array<LeafCondition | ConditionGroup>;
}

export interface RuleDefinition {
  id: string;
  version: number;
  category: RuleCategory;
  title: string;
  description: string;
  platforms?: Array<'android' | 'ios'>;
  requiresOnline?: boolean;
  severity: RuleSeverity;
  passCondition: ConditionGroup;
  expectedText: string;
  remediation: string;
}

export interface RuleCheckResult {
  ruleId: string;
  category: RuleCategory;
  title: string;
  severity: RuleSeverity;
  status: CheckStatus;
  actualValue: unknown;
  expectedText: string;
  reason: string;                            // 如 "UNSUPPORTED_BY_OS" / "OFFLINE"
  remediation: string | null;
}
```

### 8.4 统一错误码与故障隔离规范

1. **底层采集与探测错误码**：`ERR_TIMEOUT`、`ERR_OFFLINE`、`ERR_DNS_NXDOMAIN`、`ERR_DNS_FAIL`、`ERR_TCP_REFUSED`、`ERR_TCP_UNREACHABLE`、`ERR_TLS_HANDSHAKE`、`ERR_ATS_BLOCKED`、`ERR_OS_RESTRICTED`、`ERR_STORAGE_IO`。
2. **云端模型与 Agent 治理错误码**：
   - `ERR_LLM_ORIGIN_MISMATCH`：请求目标 Origin 与加密凭据绑定域名不一致或违反 HTTPS 约束（原生层直接拦截）；
   - `ERR_LLM_AUTH` / `ERR_LLM_QUOTA`：API Key 无效、过期或账户余额不足（终态不重试）；
   - `ERR_LLM_RATE_LIMIT` / `ERR_LLM_OVERLOADED`：触发限流或服务繁忙（按 `Retry-After` 指数退避）；
   - `ERR_LLM_CONTEXT_OVERFLOW`：超出上下文窗口（自动触发阶段二锚定增量摘要后重试一次）；
   - `ERR_TOOL_POLICY_DENIED` / `ERR_DOOM_LOOP_STOPPED`：命中安全门禁拦截或重复调用熔断（转为可读工具观测反馈给模型）。
3. **原生异常零穿透边界**：C++ `std::exception`、Kotlin `Throwable` 与 Swift `Error` 必须在模块边界内全部捕获并转换为结构化错误码或 `Promise.reject(code, message)`，严禁向 JSI 栈帧直接抛出未捕获原生崩溃。

### 8.5 项目目录结构与分层依赖铁律

```text
PocketInspect/
├── ARCHITECTURE.md                       # 工程架构设计文档（本文档）
├── package.json                          # 依赖声明、脚本与 codegenConfig 统一入口
├── tsconfig.json                         # 严格模式 TypeScript 配置
├── metro.config.js                       # Metro 打包配置
├── babel.config.js
├── jest.config.js
├── index.js
│
├── specs/                                # [契约层] Codegen 唯一扫描目录 (4 个正交模块)
│   ├── NativeNetProbe.ts                 # Pure C++20 POSIX DNS / TCP 并发探测契约
│   ├── NativePlatformInspector.ts        # 平台硬件/环境/网络路径与系统栈 HTTPS 计时契约
│   ├── NativeReportStorage.ts            # 报告、会话、本地记忆原子 JSON 存储与导出契约
│   └── NativeLlmTransport.ts             # Keystore/Keychain 凭据库 + 同源流式 SSE 契约
│
├── shared/                               # [C++ 核心层] 双端共享零 JSI 耦合网络核心
│   └── cpp/
│       ├── CMakeLists.txt                # 构建 pocketinspect_core 及宿主机 GoogleTest
│       ├── core/
│       │   ├── NetProbeTypes.h
│       │   ├── BoundedThreadPool.h       # 固定 4 工作线程有界队列与优雅停机
│       │   ├── DnsResolver.h / .cpp      # getaddrinfo IPv4/IPv6 解析与计时
│       │   └── TcpProber.h / .cpp        # 非阻塞 socket + connect + poll RTT 采样
│       ├── turbomodule/
│       │   └── NativeNetProbeModule.h / .cpp
│       └── tests/
│           ├── DnsResolverTest.cpp
│           └── TcpProberTest.cpp
│
├── src/                                  # [前端与业务领域层] TypeScript 源码
│   ├── app/                              # 根容器、导航树、AppState 前后台恢复守卫与全局错误边界
│   ├── screens/
│   │   ├── WorkbenchScreen.tsx           # 一键基线巡检总览 + 异常项「AI 深度归因」锚点
│   │   ├── InvestigationScreen.tsx       # 结构化 Agent 排障画布（时间线、内联审批、中途纠偏）
│   │   ├── InspectorDetailScreen.tsx     # 设备 / 网络 / 环境 / 规则专项详情页
│   │   ├── RecordsCenterScreen.tsx       # 历史报告与历史排障会话双视图列表
│   │   ├── ReportDetailScreen.tsx        # 报告详情展示与 JSON / Markdown 导出
│   │   └── ModelSettingsScreen.tsx       # 云端模型配置、连通测试、本地记忆与脱敏策略管理
│   ├── components/
│   │   ├── metrics/                      # 通用原生可视化组件（分段耗时瀑布条、RTT 徽章、指标行）
│   │   └── agent/                        # 假设进度栏、折叠思考流、工具证据组卡、内联安全审批卡
│   ├── store/
│   │   ├── useInspectStore.ts            # 离线基线快检状态管理
│   │   ├── useAgentSessionStore.ts       # 排障会话列表、已完成消息树与审批等待态
│   │   └── useActiveStreamSlice.ts       # 高频流式增量文本/思考状态切片（隔离重渲染）
│   ├── domain/                           # [核心领域层] 纯 TypeScript，零 React / UI 依赖
│   │   ├── capabilities/                 # 离线快检与 Agent 工具 100% 共享的确定性业务能力
│   │   │   ├── BaselineOrchestrator.ts   # 一键巡检并发调度与超时熔断
│   │   │   ├── collectors/               # 原生原始结构标准化与降级标记转换器
│   │   │   ├── rules/                    # RuleEvaluator.ts + builtinRules.json + schema.ts
│   │   │   ├── report/                   # ReportBuilder.ts + ReportRepository.ts + MarkdownExporter.ts
│   │   │   └── tools/                    # DiagnosticToolRegistry.ts 及 9 个工具定义与双视图格式化器
│   │   ├── llm/                          # 云端模型接入与调用治理
│   │   │   ├── UnifiedLlmClient.ts       # 模型槽路由、指数退避重试与 Token 预算统计
│   │   │   ├── SseFrameParser.ts         # 标准 SSE 帧流式切分器
│   │   │   └── adapters/                 # OpenAICompatAdapter / AnthropicMessagesAdapter / GeminiAdapter
│   │   └── agent/                        # Agent 核心执行引擎 (Harness)
│   │       ├── runner/                   # DiagnosticAgentRunner.ts + DoomLoopGuard.ts
│   │       ├── policy/                   # ToolPolicyGate.ts (公网/内网/敏感端口确定性门禁)
│   │       ├── context/                  # StaticPromptBuilder.ts + ContextAssembler.ts + Compactor.ts
│   │       ├── privacy/                  # PrivacySanitizer.ts (IP 保序掩码与敏感参数清洗)
│   │       └── memory/                   # SessionRepository.ts + DiagnosticMemoryManager.ts
│   ├── services/
│   │   └── native/                       # 4 个 TurboModule 安全网关、超时包装与 Mock 注入点
│   ├── types/                            # 全局领域类型与标准错误码字典
│   └── utils/
│
├── __tests__/                            # Jest 单元与确定性回放测试
│   ├── capabilities/                     # RuleEvaluator / BaselineOrchestrator 测试
│   ├── llm/                              # SSE 分块边界与三家模型协议解析测试
│   ├── agent/                            # Agent 循环回放、孤立调用修复、微压缩、内网审批门禁测试
│   └── screens/                          # 工作台与排障画布关键交互测试
│
├── android/                              # [Android 原生工程]
│   └── app/src/main/
│       ├── AndroidManifest.xml           # 仅声明 INTERNET 与 ACCESS_NETWORK_STATE
│       ├── jni/                          # CMakeLists.txt (16KB 对齐) + OnLoad.cpp
│       └── java/com/pocketinspect/modules/
│           ├── PocketInspectPackage.kt
│           ├── inspector/                # PlatformInspectorModule.kt + OkHttpTimingProbe.kt
│           ├── storage/                  # ReportStorageModule.kt (命名空间原子读写 + FileProvider)
│           └── llm/                      # LlmTransportModule.kt + KeystoreCredentialVault.kt
│
├── ios/                                  # [iOS 原生工程]
│   └── PocketInspect/
│       ├── Info.plist                    # ATS 策略与零敏感隐私弹窗配置
│       ├── PrivacyInfo.xcprivacy         # Apple Required Reason API 声明
│       ├── Bridge/                       # ObjC++ 薄胶水层 (含 NativeLlmTransportSpecBase 事件桥接)
│       └── Modules/                      # Swift 6 平台业务实现
│           ├── PlatformInspectorImpl.swift
│           ├── HttpMetricsProber.swift
│           ├── ReportStorageImpl.swift
│           ├── LlmTransportImpl.swift    # URLSessionDataDelegate 增量流与 32ms 节流器
│           └── KeychainCredentialVault.swift
│
└── ci/
    ├── Jenkinsfile
    └── scripts/
        ├── run-cpp-tests.sh
        ├── build-android-release.sh
        └── build-ios-archive.sh
```

**架构分层铁律**：
1. `src/screens/` 与 `src/components/` **严禁**直接引用 `specs/Native*.ts` 或 `UnifiedLlmClient`，所有操作经由 `store` 驱动 `domain` 单向执行。
2. `src/domain/` 全目录禁止导入 `react` 或 `react-native` UI 组件，保证全部规则评估、SSE 解析、上下文压缩与 Agent 多步循环可在 Node 环境下由 Jest 高速无头运行。
3. `src/domain/capabilities/` **严禁反向依赖** `src/domain/agent/` 或 `src/domain/llm/`，确保离线确定性巡检链路完全独立于大模型模块。

---

## 9. Android / iOS 原生集成、平台适配与隐私合规

### 9.1 Codegen 注册与原生挂载方案

在根目录 `package.json` 中集中声明 4 个模块绑定关系，供 Android RNGP 与 iOS `ReactCodegen` 自动生成强类型绑定：

```json
{
  "name": "PocketInspect",
  "codegenConfig": {
    "name": "PocketInspectSpecs",
    "type": "modules",
    "jsSrcsDir": "specs",
    "android": {
      "javaPackageName": "com.pocketinspect.specs"
    },
    "ios": {
      "modulesProvider": {
        "NativeNetProbe": "NativeNetProbeProvider",
        "NativePlatformInspector": "RCTNativePlatformInspector",
        "NativeReportStorage": "RCTNativeReportStorage",
        "NativeLlmTransport": "RCTNativeLlmTransport"
      }
    }
  }
}
```

- **Pure C++ TurboModule (`NativeNetProbe`)**：继承 `NativeNetProbeCxxSpec`，JS 线程构造 `AsyncPromise` 后投递至固定 4 线程 `BoundedThreadPool`（单次 `poll` 切片 `<= 250ms` 响应析构取消信号），完成后经 `CallInvoker::invokeAsync` 回到 JS 线程回调；Android `CMakeLists.txt` 添加 `-Wl,-z,max-page-size=16384` 满足 Android 15+ **16 KB 内存页对齐要求**；iOS 直接将 `shared/cpp` 引用进 `PocketInspect.xcodeproj`（`c++20`）并经 `NativeNetProbeProvider.mm` 暴露。
- **平台特定 TurboModules (`NativePlatformInspector` / `NativeReportStorage` / `NativeLlmTransport`)**：
  - Android 端继承各自生成的 `*Spec` 基类，内部绑定模块级 `CoroutineScope(SupervisorJob() + Dispatchers.IO)`（在 `invalidate()` 时统一取消在途协程与流式 `OkHttp` 请求），通过 `PocketInspectPackage : BaseReactPackage` 注册。
  - iOS 端由 `.mm` 薄胶水层实现 ObjC++ 协议并转发至 Swift 6 实现类；其中 `RCTNativeLlmTransport` 继承 Codegen 生成的 `NativeLlmTransportSpecBase` 基类，直接调用 `[self emitOnStreamEvent:payloadDict]` 向 JS 推送类型化流式事件。

### 9.2 `NativeLlmTransport` 双端关键实现细节

| 核心机制 | Android 实现方案 (`Kotlin` + `OkHttp`) | iOS 实现方案 (`Swift 6` + `URLSession`) | 工程关键细节 |
| :--- | :--- | :--- | :--- |
| **硬件级凭据加密** | `java.security.KeyStore` (`"AndroidKeyStore"`) 生成 `AES/GCM/NoPadding` 256-bit 密钥；加密 `{ apiKey, allowedOrigin, allowPlainHttpLan }` JSON 后以 Base64 存入私有 `SharedPreferences` | `Security.framework` `SecItemAdd` / `SecItemCopyMatching`（`kSecClassGenericPassword`，`kSecAttrAccessibleWhenUnlockedThisDeviceOnly`）存储加密序列化字典 | 零第三方加密库依赖；密钥不出设备安全域、不进入 iCloud 或 Android Auto Backup |
| **同源校验与防重定向窃密** | 解析 `endpointUrl` 的 `scheme + host + port` 与密文绑定的 `allowedOrigin` 严格比对；独立 `OkHttpClient` 设置 `followRedirects(false)`、`followSslRedirects(false)` | `URLComponents` 严格比对 `scheme + host + port`；自定义 `URLSessionTaskDelegate` 在 `willPerformHTTPRedirection` 中对跨域重定向直接返回 `nil` 阻断 | 彻底阻断通过篡改路径或服务端 `302` 跳转将用户 API Key 泄露给第三方域名的攻击路径 |
| **真流式增量解码与节流** | `Dispatchers.IO` 协程读取 `response.body.source()`，使用增量 `CharsetDecoder(UTF_8)`（妥善处理跨 TCP 包截断的多字节中文 UTF-8 字符），按 `32ms` 缓冲合并推送 | 独立 `URLSession(configuration: .ephemeral)` 实现 `urlSession(_:dataTask:didReceive:)`，维护末尾不完整 UTF-8 字节残余缓冲（`pendingUtf8Bytes`）并按 `32ms` `Task` 节流推送 | 解决跨网络包截断中文字符产生 `U+FFFD` 乱码的经典顽疾；`idleReadTimeoutMs` 设为 `45s` 兼容推理模型长思考静默期 |
| **并发流管理与即时取消** | `ConcurrentHashMap<String, Call>` 管理在途请求，`cancelStream(requestId)` 立即执行 `call.cancel()` | Actor 隔离字典 `[String: URLSessionDataTask]` 管理任务，`cancelStream(requestId)` 立即调用 `task.cancel()` | 用户点击「停止」后毫秒级掐断底层 TCP/TLS Socket，立即停止云端继续计费生成 |

### 9.3 Android 与 iOS 平台能力差异矩阵及隐私合规清单

| 诊断与基础能力维度 | Android 实现方案 (`minSdk 24`, `targetSdk 36`) | iOS 实现方案 (`iOS 15.1+`, 沙箱受限环境) | 差异边界与架构决策 |
| :--- | :--- | :--- | :--- |
| **硬件型号与 CPU** | `Build.MODEL`、`Build.SUPPORTED_ABIS`、`Runtime.availableProcessors()` | `sysctlbyname("hw.machine")`、`ProcessInfo.activeProcessorCount`、`NXGetLocalArchInfo` | iOS 不公开实时 CPU 主频与 `/proc/cpuinfo`，统一输出架构名与核心数 |
| **内存与存储空间** | `ActivityManager.MemoryInfo`（总内存/可用内存）；`StatFs(filesDir)` | `ProcessInfo.physicalMemory`、`os_proc_available_memory()`；`volumeAvailableCapacityForImportantUsageKey` | iOS 采用 `os_proc_available_memory()` 表征当前进程可用内存水位 |
| **安全补丁与开发态** | `Build.VERSION.SECURITY_PATCH`；`Settings.Global.ADB_ENABLED` / `DEVELOPMENT_SETTINGS_ENABLED` | 安全补丁与全局开发者开关返回 `UNSUPPORTED_BY_OS`；`sysctl` `P_TRACED` 检测调试器挂载 | `RuleEvaluator` 与 Agent 工具层对 `UNSUPPORTED_BY_OS` 自动置 `SKIP`，绝不误判为故障 |
| **Root / 越狱启发式检测** | 只读检查 `Build.TAGS` (`test-keys`) 及常见只读路径存在性 | 排除模拟器后仅使用只读路径/符号链接特征检查 | **红线**：iOS 严禁向沙箱外路径尝试写探测或调用私有 API，报告明确标注为启发式参考指标 |
| **网络路径、代理与 VPN** | `ConnectivityManager.activeNetwork` + `NetworkCapabilities` (`TRANSPORT_VPN`) + `defaultProxy` + `LinkProperties` | `NWPathMonitor` + `getifaddrs()` (`en0`/`pdp_ip0`) + `CFNetworkCopySystemProxySettings()` (`utun`/`ppp` 作用域特征) | **主动舍弃 Wi-Fi SSID / BSSID 采集**，彻底规避双端精确定位权限弹窗 |
| **HTTP / HTTPS 计时探测** | 独立无缓存 `OkHttpClient`（禁用连接池）+ `EventListener` 提取四段耗时与 `Handshake.tlsVersion` | 独立 `URLSession(.ephemeral)` + `URLSessionTaskMetrics` 提取分段耗时 | iOS ATS 拦截纯 HTTP 时将 `-1022` 精确归类为 `ERR_ATS_BLOCKED`，作为确定性诊断结论返回 |
| **沙箱存储与多格式导出** | `filesDir/{reports,sessions,memory,config}/` 临时文件原子替换；`FileProvider` + `ACTION_SEND` 分享 `.json`/`.md` | `Application Support/{reports,sessions,memory,config}/`（`isExcludedFromBackup = true`）原子写入；`UIActivityViewController`（适配 iPad Popover） | 零外部数据库依赖，无需任何外部存储权限 |

**权限控制与隐私合规红线**：
1. **Android (`AndroidManifest.xml`)**：仅声明 `android.permission.INTERNET` 与 `android.permission.ACCESS_NETWORK_STATE` 两个普通权限；严禁声明定位、电话状态、外部存储或应用列表查询权限。
2. **iOS (`PrivacyInfo.xcprivacy`)**：`NSPrivacyTracking = false`；由于无开发者自有后端收集用户数据，`NSPrivacyCollectedDataTypes` 为空；准确声明 `DiskSpace`（`E174.1`/`85F4.1`）、`SystemBootTime`（`35F9.1`）、`FileTimestamp`（`C617.1`）三项 Required Reason API。
3. **云端模型直连的数据透明机制**：首次配置云端模型凭据时，界面显式说明*“仅在您主动发起 AI 排障时，经本地 `PrivacySanitizer` 脱敏后的诊断指标才会直接发送至您所配置的模型 API 端点”*，并提供一键清空本地会话与设备记忆入口。

---

## 10. 编译打包、质量门禁与分阶段开发计划

### 10.1 构建工具链协同与 Jenkins 自动化流水线

```mermaid
flowchart LR
    Specs["specs/Native*.ts<br/>(4 个 TurboModule 契约)"]
    TS["src/**/*.{ts,tsx}<br/>builtinRules.json"]
    CPP["shared/cpp/**/*.{h,cpp}"]

    Gate["Stage 1: Linux 质量门禁 (linux-android)<br/>1. npm ci & tsc --noEmit & eslint<br/>2. Jest (规则引擎 + SSE 协议 + Agent 回放)<br/>3. CMake + GoogleTest 宿主 C++ 单测"]

    subgraph AndroidBuild["Stage 2A: Android 构建 (linux-android)"]
        RNGP["RNGP Codegen + Metro + hermesc (.hbc)"]
        NDK["CMake + NDK 27.1 (16KB 对齐) + Kotlin 2.2 + R8"]
        APK["Signed APK / AAB + mapping.txt"]
    end

    subgraph iOSBuild["Stage 2B: iOS 构建 (macos-ios)"]
        Pod["CocoaPods + ReactCodegen + hermesc"]
        Xcode["Xcode 26 (Clang C++20 + Swift 6)"]
        IPA["PocketInspect.xcarchive -> Signed IPA + dSYM"]
    end

    Specs & TS & CPP --> Gate
    Gate --> RNGP --> NDK --> APK
    Gate --> Pod --> Xcode --> IPA
```

- **构建节点基线**：
  - `linux-android`（Ubuntu 24.04 LTS, 8C16G+）：预装 Node `22.14+`、JDK `17`、CMake `3.22+`、Ninja、g++/Clang、Android SDK `37` 与 NDK `27.1.12297006`。
  - `macos-ios`（macOS 15.x+ Apple Silicon）：预装 Node `22.14+`、Ruby `3.3+` + Bundler、CocoaPods `1.16+`、Xcode `26.0+`。
- **核心 `ci/Jenkinsfile` 流水线结构**：

```groovy
pipeline {
  agent none
  options {
    timestamps()
    timeout(time: 45, unit: 'MINUTES')
    disableConcurrentBuilds(abortPrevious: true)
  }
  environment {
    NODE_ENV = 'production'
    CI = 'true'
  }
  stages {
    stage('Quality Gate: TS, Agent Replay & Host C++ Tests') {
      agent { label 'linux-android' }
      steps {
        sh 'npm ci --prefer-offline'
        sh 'npm run typecheck && npm run lint'
        sh 'npm test -- --ci --coverage'
        sh './ci/scripts/run-cpp-tests.sh'
      }
      post {
        always { junit allowEmptyResults: true, testResults: 'reports/junit/**/*.xml' }
      }
    }
    stage('Parallel Native Builds') {
      parallel {
        stage('Android Build') {
          agent { label 'linux-android' }
          steps {
            sh 'npm ci --prefer-offline'
            script {
              if (env.TAG_NAME || env.BRANCH_NAME == 'main') {
                withCredentials([
                  file(credentialsId: 'pocketinspect-release-keystore', variable: 'KEYSTORE_FILE'),
                  string(credentialsId: 'pocketinspect-keystore-pwd', variable: 'KEYSTORE_PWD'),
                  string(credentialsId: 'pocketinspect-key-alias', variable: 'KEY_ALIAS'),
                  string(credentialsId: 'pocketinspect-key-pwd', variable: 'KEY_PWD')
                ]) {
                  sh './ci/scripts/build-android-release.sh'
                }
              } else {
                sh 'cd android && ./gradlew assembleDebug lintDebug --no-daemon'
              }
            }
          }
          post {
            success {
              archiveArtifacts artifacts: 'android/app/build/outputs/**/*.apk, android/app/build/outputs/**/*.aab, android/app/build/outputs/mapping/release/mapping.txt', allowEmptyArchive: true
            }
          }
        }
        stage('iOS Build') {
          agent { label 'macos-ios' }
          steps {
            sh 'npm ci --prefer-offline'
            sh 'cd ios && bundle install && bundle exec pod install --repo-update'
            script {
              if (env.TAG_NAME || env.BRANCH_NAME == 'main') {
                withCredentials([
                  file(credentialsId: 'pocketinspect-ios-p12', variable: 'IOS_CERT_PATH'),
                  string(credentialsId: 'pocketinspect-ios-p12-pwd', variable: 'IOS_CERT_PWD'),
                  file(credentialsId: 'pocketinspect-ios-profile', variable: 'IOS_PROFILE_PATH')
                ]) {
                  sh './ci/scripts/build-ios-archive.sh'
                }
              } else {
                sh '''
                  xcodebuild -workspace ios/PocketInspect.xcworkspace \
                    -scheme PocketInspect -configuration Debug \
                    -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
                    CODE_SIGNING_ALLOWED=NO build
                '''
              }
            }
          }
          post {
            success {
              archiveArtifacts artifacts: 'ios/build/export/*.ipa, ios/build/PocketInspect.xcarchive/dSYMs/**', allowEmptyArchive: true
            }
          }
        }
      }
    }
  }
}
```

**四层自动化测试门禁要求**：
1. **宿主机 C++ 核心单测（GoogleTest）**：验证 `BoundedThreadPool`、`DnsResolver` 与 `TcpProber` 并发安全性、250ms 切片取消响应与 IPv4/IPv6 解析准确性。
2. **模型协议与 SSE 分片单测（Jest）**：验证多字节中文跨块截断、Anthropic/OpenAI/Gemini 增量 `tool_use` JSON 拼接、`429 Retry-After` 退避与流式中断，覆盖率 `>= 95%`。
3. **Agent Harness 确定性回放单测（Jest Mock Replay）**：录制多轮排障剧本验证只读并发调度、内网 IP `ASK_USER` 挂起与拒绝反馈、`DoomLoopGuard` 连续 3 次重复熔断、孤立 `tool_use` 修复、确定性微压缩及 `PrivacySanitizer` 拓扑保序掩码，覆盖率 `>= 90%`。
4. **双端签名安全与产物归档**：签名凭据统一托管于 Jenkins Credentials Store（iOS 使用构建期临时独立 Keychain 并在 `cleanup` 销毁），归档产物统一生成 SHA-256 校验值。

---

### 10.2 分阶段开发计划及验收标准（Phase 1 ~ Phase 6）

按“底层契约与确定性能力先行 → 云端传输与模型适配 → Agent 核心引擎 → 协同交互闭环 → 生产加固”拆分为 6 个可独立编译验收的迭代阶段：

#### Phase 1：工程初始化与 4 个跨语言 Codegen 契约骨架打通
- **核心任务**：
  1. 初始化 React Native `0.88.1` 工程，配置严格 TypeScript、ESLint、Jest 及 AGP 9 / 16KB 页对齐编译选项。
  2. 完成 `specs/` 下 `NativeNetProbe`、`NativePlatformInspector`、`NativeReportStorage`、`NativeLlmTransport` 四个契约定义与 `codegenConfig` 注册。
  3. 跑通双端 C++ / Kotlin / ObjC++ + Swift 桩模块绑定及 `onStreamEvent` 事件发射链路验证。
- **验收标准（DoD）**：
  - `npm run typecheck` 零报错；Android 与 iOS Debug 编译一次通过，测试页成功调用全部 4 个 TurboModule 桩方法并接收到模拟 `onStreamEvent` 回调。

#### Phase 2：C++ 网络探测核心、平台采集与本地确定性巡检闭环（离线基线可用）
- **核心任务**：
  1. 完成 `shared/cpp/core` C++20 DNS/TCP 探测核心与宿主机 GoogleTest；完成双端 `NativePlatformInspector` 与 `NativeReportStorage`（含命名空间原子 JSON 读写与 `.json`/`.md` 导出）。
  2. 实现 `src/domain/capabilities/` 下的 `Collectors`、`RuleEvaluator` + `builtinRules.json`、`BaselineOrchestrator` 与 `ReportRepository`。
- **验收标准（DoD）**：
  - 宿主机 C++ 单测与 `capabilities` Jest 单测（覆盖率 `>= 90%`）全部通过。
  - 在未配置任何模型且开启飞行模式（完全断网）与正常联网两种状态下，均可 `< 3s` 完成全面巡检、准确识别 `SKIP`/`OFFLINE`、持久化报告并拉起系统分享导出。

#### Phase 3：硬件级凭据库、原生流式 SSE 与多协议模型接入层
- **核心任务**：
  1. 实现 Android `KeystoreCredentialVault` + `LlmTransportModule` 与 iOS `KeychainCredentialVault` + `LlmTransportImpl`（含同源绑定校验、防重定向、跨包 UTF-8 解码与 `32ms` 节流推送）。
  2. 实现纯 TS 层的 `SseFrameParser`、`OpenAICompatAdapter`、`AnthropicMessagesAdapter`、`GeminiAdapter` 与 `UnifiedLlmClient`（含双槽路由、指数退避重试与模型连通性测试能力）。
- **验收标准（DoD）**：
  - 验证 JS 层全程无法读取明文 API Key；篡改测试请求域名与绑定 `allowedOrigin` 不一致时，原生层立即阻断并返回 `ERR_LLM_ORIGIN_MISMATCH`。
  - 实测接入 OpenAI 兼容端点、Anthropic 与 Gemini 执行流式对话及带参 Tool Call，首字流式响应正常，点击取消可在 `100ms` 内断开底层 Socket。

#### Phase 4：Agent 核心引擎（Harness）、工具融合、上下文压缩与本地记忆
- **核心任务**：
  1. 封装 9 个高内聚诊断工具（含 `llmCompactView` 与 `uiArtifactPayload` 双视图投影）及确定性 `ToolPolicyGate`（公网放行 / 内网与非常规端口审批 / 环回阻断）。
  2. 实现 `PrivacySanitizer`、`ContextAssembler`（静态缓存边界切分 + 孤立调用自愈 + 两阶段上下文压缩）、`DiagnosticMemoryManager`（会话持久化 + 自动统计基线 `baselines.json` + 语义备忘 `device_notes.json`）。
  3. 实现 `DiagnosticAgentRunner` 状态机与 `DoomLoopGuard`。
- **验收标准（DoD）**：
  - `src/domain/agent/` 确定性回放单测覆盖率 `>= 90%`，完整覆盖并发探测、内网拦截审批、重复调用熔断、中断续聊自愈与超长会话微压缩。
  - 验证内网 IP 在送往模型前已被稳定掩码脱敏，且同轮多次推理请求的前缀静态块保持字节级一致。

#### Phase 5：工作台与智能排障画布协同 UI 闭环
- **核心任务**：
  1. 完成四大核心界面：工作台（一键快检 + 异常项「AI 深度归因」直达锚点）、结构化排障画布（吸顶假设栏、折叠思考流、原生探针可视化组卡、内联安全审批卡、中途纠偏输入与结论卡）、历史报告与排障会话中心、模型与隐私设置页。
  2. 完成 Zustand 流式状态切片隔离与 `AppState` 前后台中断恢复提示。
- **验收标准（DoD）**：
  - 从工作台任意 `FAIL/WARN` 项一键发起排障，无需手动打字即可携带基线快照完成多步靶向探测并输出可溯源结论卡，支持一键固化为 V2 报告并导出 JSON / Markdown。
  - 高速流式输出期间列表滚动帧率稳定无卡顿；前后台切换或断网重连后会话数据零丢失且可无缝续聊。

#### Phase 6：稳定性加固、混淆签名与 Jenkins 分布式 CI 交付
- **核心任务**：
  1. 补齐全局 ErrorBoundary、R8 混淆规则（保护 Codegen Spec、JNI 入口与序列化模型）、iOS Archive 签名配置与 RNTL 关键交互测试。
  2. 落地 `ci/Jenkinsfile` 与自动化构建验证脚本，打通 Linux + macOS 双节点全链路门禁。
- **验收标准（DoD）**：
  - Release 包（Hermes `.hbc` 预编译 + R8 压缩）在 Android 与 iOS 真机全功能验证通过，全程零运行时危险权限弹窗（公网排障场景）。
  - Jenkins 流水线自动跑通 TS 检查、Jest 规则与 Agent 回放测试、宿主机 C++ 测试及双端并行打包归档。
