# Pocket Inspect 跨平台 AI 客户端升级执行方案

> 文档性质：在现有代码上的升级执行方案。本阶段只形成方案，不改业务代码。  
> 基线：仓库当前实现 + `ARCHITECTURE.md`（V2 本地优先、零自有后端）。  
> 技术栈以 `package.json` 为准：React Native `0.88.1`、React `19.3.0`、TypeScript `6.0.3`、Zustand `5`、Zod `3`、React Navigation `7`。  
> 日期：2026-12-07。

本文所有“已经实现 / 有基础 / 缺失”均对应已读过的源文件。`ARCHITECTURE.md` 描述的是目标形态，与代码不一致的地方以代码为准，并在文中点名。

---

## 1. 目标与边界

升级要回答的工程问题是：在不拆掉离线巡检、不新建自有后端、不把密钥放进 JS 的前提下，把现有诊断客户端演进成能够验证下面六件事的智能客户端。

| 方向 | 在本项目里的落点 | 不做什么 |
| :--- | :--- | :--- |
| Agent 工程 | 加固现有 `DiagnosticAgentRunner` 循环、会话恢复、证据关联 | 不引入 LangChain / 多 Agent |
| 原生桥接 | 把已有 4 个 TurboModule 的线程、取消、进度和平台差异补完整 | 不把业务规则下沉到 C++ / Kotlin |
| 动态化与 Generative UI | 本地工作台描述 + 受控 UI 块协议 | 不跑任意 JS，不建配置中台 |
| 复杂渲染 | 排障时间线与流式增量的局部刷新 | 不重写渲染器 |
| 性能治理 | 用本应用自己的诊断模型记录启动、桥接、卡顿 | 不上报自有遥测服务 |
| 端云协同 | 云端继续做假设与选参；端侧只做确定性判断和可选的轻量分类 | 不在端侧跑通用大模型 |

必须继续遵守的铁律（来自 `ARCHITECTURE.md` 与 `.cursor/skills/pocketinspect-architecture`）：

1. 零自有后端。云端只在用户配置 BYOK 后端点直连。
2. 未配置模型或断网时，一键巡检、规则、历史、导出仍可用。
3. API Key 只经 `NativeLlmTransport.saveCredential` 进入 Keystore / Keychain。JS 只留 `keyMaskPreview`。
4. 模型只做假设、选参和结论文本。阈值、采集、门禁、超时由确定性代码执行。
5. C++ 只承担 POSIX DNS / TCP。不引入 OpenSSL、libcurl、端侧推理运行时到 `shared/cpp`。
6. 不采集 Wi-Fi SSID / BSSID，不新增定位类权限。
7. 工具保持现有 9 个，Schema 字母序稳定；只读并发不超过 4；相同签名第 3 次由 `DoomLoopGuard` 熔断。
8. `src/domain` 不导入 `react` / `react-native`。`src/domain/capabilities` 不导入 `agent` / `llm`。屏幕不直接调用 `specs/Native*.ts`。

能力分三档，后文每个设计都标注档位：

- **必须**：下一轮工程就要落地，用来证明桥接、动态化和复杂渲染。
- **演进**：协议和插槽先留好，功能排在必须项之后。
- **研究**：写清可行性与否决条件，不进入实施排期。

---

## 2. 现状：代码里实际有什么

### 2.1 进程内分层与启动链

```mermaid
flowchart TB
  subgraph js [JS / Hermes]
    App["src/app/App.tsx"]
    Runtime["createAppRuntime"]
    Stores["useInspectStore / useAgentSessionStore / useActiveStreamSlice"]
    Domain["BaselineOrchestrator + DiagnosticAgentRunner + UnifiedLlmClient"]
    Gateway["createNativeGateway"]
  end
  subgraph specs [specs Codegen]
    NP[NativeNetProbe]
    PI[NativePlatformInspector]
    RS[NativeReportStorage]
    LT[NativeLlmTransport]
  end
  subgraph cxx [shared/cpp]
    Pool["BoundedThreadPool 4"]
    Dns[DnsResolver]
    Tcp[TcpProber]
  end
  subgraph plat [平台]
    And["Kotlin: Inspector / Storage / Llm"]
    Ios["ObjC++ 薄桥 + Swift 实现"]
  end
  App --> Runtime --> Stores --> Domain --> Gateway
  Gateway --> NP & PI & RS & LT
  NP --> Pool --> Dns & Tcp
  PI --> And & Ios
  RS --> And & Ios
  LT --> And & Ios
```

启动顺序（`index.js` → `src/app/App.tsx`）：

1. `AppRegistry.registerComponent` 挂载 `App`。
2. `useEffect` 调用 `createNativeGateway()`，再 `createAppRuntime(gateway)`。
3. `bindInspect` / `bindAgent` 把同一个 `AppRuntime` 放进两个 Zustand store。
4. `bindAppStateRecovery()` 监听 `AppState`。
5. 渲染 `NavigationContainer`：底部 4 个 Tab（工作台、智能排障、历史中心、设置），栈上还有专项详情、报告详情、以及另一个 `Investigate` 路由。

`createAppRuntime`（`src/app/runtime.ts`）组装的对象：

| 字段 | 类型 | 作用 |
| :--- | :--- | :--- |
| `gateway` | `NativeGateway` | 四个 TurboModule 的端口 |
| `orchestrator` | `BaselineOrchestrator` | 离线一键巡检 |
| `reports` | `ReportRepository` | 报告归档，默认保留 100 份 |
| `memory` | `DiagnosticMemoryManager` | 会话、基线、备忘 |
| `profiles` | `ModelProfileStore` | `config/model_routing.json`，不含密钥 |
| `registry` | `DiagnosticToolRegistry` | 9 个工具 |
| `sessionBridge` | `{ current: ToolSessionView }` | 工具写假设树和快照的窄口 |
| `llm` | `UnifiedLlmClient` | 三协议流式客户端 |

屏幕与领域的实际依赖并不完全符合铁律：

- `ModelSettingsScreen` 通过 `useInspectStore` 拿到 `runtime` 后直接调用 `runtime.gateway.llm.saveCredential` 和 `runtime.llm.testConnection`。
- `InvestigationScreen` 直接 import `buildReport` / `agentInvestigationBlock`。
- 历史中心在屏幕里 `useState` 拉报告列表，没有独立的记录 store。

这三处是后续要收回 store 的具体位置，不是抽象的“分层问题”。

### 2.2 页面与状态

| 屏幕 | 文件 | 数据从哪来 | 渲染方式 |
| :--- | :--- | :--- | :--- |
| 工作台 | `src/screens/WorkbenchScreen.tsx` | `useInspectStore.report` | 单个 `ScrollView`。展示健康分、第一条 HTTP 的 `TimingBar`、FAIL/WARN 规则卡 |
| 智能排障 | `src/screens/InvestigationScreen.tsx` | 会话 store + `useActiveStreamSlice` | 单个 `ScrollView`。快捷意图、假设栏、思考、工具名、审批、结论文本 |
| 历史中心 | `src/screens/RecordsCenterScreen.tsx` | `reports.list()` + `memory.listSessions()` | `ScrollView`。报告可进详情；会话只显示标题，不能点开 |
| 设置 | `src/screens/ModelSettingsScreen.tsx` | 本地 state + gateway | 表单。只保存 `primary` 一个 profile |
| 专项详情 | `src/screens/InspectorDetailScreen.tsx` | 当前内存中的 `report` | `JSON.stringify` |
| 报告详情 | `src/screens/ReportDetailScreen.tsx` | `reports.get` | 标题、分数、导出 JSON / Markdown |

组件只有两组：`src/components/metrics/TimingBar.tsx`、`src/components/agent/InvestigationWidgets.tsx`。没有组件注册表，没有列表虚拟化，没有动画库。

三个 store 的分工已经按架构切开，但接线不完整：

- `useInspectStore`：`running` / `report` / `error`，`runBaseline` 调 `BaselineOrchestrator.run`。
- `useAgentSessionStore`：整份 `DiagnosticSession`。每次 `onPhase` 都 `setState({ session: { ...session } })`，订阅 `session` 的屏幕会整页更新。
- `useActiveStreamSlice`：流式 `thinking` / `text`。设计意图是只驱动底部页脚。`InvestigationScreen` 在屏幕根上同时订阅了这两段字符串，32ms 一次的 chunk 仍会重渲染整页 `ScrollView`。

### 2.3 能力三态

| 能力 | 状态 | 代码依据 |
| :--- | :--- | :--- |
| 离线一键巡检、规则、健康分、报告归档 | 已实现 | `BaselineOrchestrator`、`RuleEvaluator`、`builtinRules.json`（16 条）、`ReportRepository` |
| 声明式规则 SKIP / 平台字段降级 | 已实现 | `factPath.ts`、`RuleEvaluator.evaluateOne` |
| 9 工具、Zod 入参、双视图、字母序 Schema | 已实现 | `createDiagnosticTools.ts`、`DiagnosticToolRegistry.toolSchemas` |
| 公网放行 / 私网与非常规端口询问 / 环回拒绝 | 已实现 | `targetPolicy.ts`，单测覆盖 |
| Agent 循环、预算、死循环熔断、孤立 tool 修复、微压缩 | 已实现 | `DiagnosticAgentRunner`、`DoomLoopGuard`、`repair.ts`、`Compactor.ts` |
| 三协议 SSE 与工具参数拼接 | 已实现 | 三个 Adapter + `SseFrameParser`，`protocol.test.ts` |
| 密钥进 Keystore / Keychain，JS 只拿掩码 | 已实现 | `KeystoreCredentialVault.kt`、`KeychainCredentialVault.swift`、`ModelProfileStore.assertNoSecret` |
| 出站私网 IPv4 保序掩码 | 已实现 | `PrivacySanitizer`，只处理 IPv4 |
| C++ DNS / TCP、4 线程池、模块析构取消 | 已实现 | `NativeNetProbe.cpp`、`BoundedThreadPool.h` |
| 流式事件 32ms 聚合 | 已实现 | Android `LlmTransportModule`、iOS `LlmTransportImpl` |
| 工作台展示 DNS / TCP 探针 | 有基础 | 数据在 `report.probes`，界面只画 `probes.http[0]` |
| 排障证据卡 | 有基础 | `session.artifacts` 已写入完整 payload；`ProbeExecutionGroupCard` 只渲染工具名 |
| 会话持久化 | 有基础 | `saveSession` 每步落盘；启动不恢复，历史列表不能打开 |
| 前后台续跑 | 有基础 | `AppStateRecovery` 只把 `resumeHint` 设为 true；`continueAfterInterrupt` 依赖内存里的 runner |
| 在线判断 | 有基础 | 从规则卡进入时读 `facts.network.isConnected`；`runnerOf` 里 `isOnline: () => true` |
| 模型双槽 | 有基础 | `resolveFastProfile` 会回退到 primary；设置页不能配置 fastProfile |
| HTTPS 分段计时 | 有基础 | Android OkHttp `EventListener` 有分段；iOS `taskMetrics()` 固定返回 0 |
| 低电量 / 电量 | 有基础 | 规则 `env.lowpower`、`device.battery.low` 已存在；Android `isLowPowerMode` 恒为 false；iOS 电量恒为 -1、屏幕尺寸恒为 0 |
| 动态工作台、UI Schema、组件注册 | 缺失 | 无对应类型与渲染器 |
| Generative UI | 缺失 | 结论只解析一个 JSON 代码块，见 `conclusion.ts` |
| 多模态（图、语音、诊断文件导入） | 缺失 | `package.json` 无相关依赖，工具入参只有文本 |
| 虚拟列表、分页、帧率采样 | 缺失 | 六个屏幕都是 `ScrollView` |
| 性能埋点、Trace、崩溃关联 | 缺失 | 仅有 `ErrorBoundary` 吃 JS 渲染异常 |
| 端侧模型 | 缺失 | 架构文档明确拒绝向量库与端侧通用模型；代码中也没有推理运行时 |
| JS Bundle 热更新 | 缺失 | 无 CodePush / OTA 目录 |
| 探测进度回调 | 缺失 | `NativeNetProbe` 只有 Promise，整批结束才返回 |

---

## 3. 现有调用链（作为后续改造的不动点）

### 3.1 一键巡检

`WorkbenchScreen` 按钮 → `useInspectStore.runBaseline` → `BaselineOrchestrator.run`：

1. `Promise.all` 拉设备、环境、网络。任一失败则整次抛 `ERR_OS_RESTRICTED`。
2. `toInspectionFacts` 丢掉回环地址，把原生状态字符串收成 `OK | UNSUPPORTED_BY_OS | PERMISSION_DENIED | ERROR`。
3. `network.isConnected === false` 时不发包，错误列表写入 `ERR_OFFLINE`。
4. 否则在默认 2800ms 截止时间内并发：
   - `netProbe.resolveDns(['dns.google','one.one.one.one','example.com'])`
   - `netProbe.probeTcpBatch` 两个公网 443 目标，各采样 2 次
   - `inspector.probeHttp` 两个 HTTPS URL
5. `evaluateRules(loadBuiltinRules(), facts + probes)` → `buildReport` → `repository.save`。健康报告再 `memory.recordHealthy`（EMA，系数 0.8 / 0.2，画像键如 `WIFI_DIRECT`）。

这条链是离线底线，动态工作台和 Agent 只能消费它的 `DiagnosticReportV2`，不能替换它。

### 3.2 从异常卡进入排障

`WorkbenchScreen` 导航到栈上的 `Investigate`，参数只有 `{ ruleId, title }`。`InvestigationScreen` 的 effect 再从 `useInspectStore.report` 取出 facts，调用 `startFromRule`。

`useAgentSessionStore.run`：

1. `profiles.load()`。没有路由则把 phase 设为 `FAILED` / `ERR_LLM_AUTH`，不请求网络。
2. 有 facts 且 `isConnected === false` 时，用 `isOnline: () => false` 的 runner 走 `finishOffline`，结论标题固定为「设备当前离线」。
3. 否则 `DiagnosticAgentRunner.runTurn`。

快捷意图和输入框走 `startFromIntent`，此时没有 facts，在线被当成 true。这是离线短路的一个洞：用户在飞行模式下从排障 Tab 发一句话，仍会打到模型传输层。

### 3.3 Agent 一轮

`DiagnosticAgentRunner.loop`（`maxIterations = 10`，`maxSessionTokens = 80_000`）：

1. `PREPARING_CONTEXT`，`memory.saveSession`。
2. 倒数第二轮起从工具列表去掉 `resolve_dns`、`probe_tcp_connectivity`、`probe_http_timing`。
3. `ContextAssembler.prepare`：静态系统提示 + 字母序工具 + `<session_context>`。动态内容不进系统提示。出站文本过 `PrivacySanitizer`。
4. `UnifiedLlmClient.streamChat` → 原生 `startStream`。增量经 `onDelta` 写入 `useActiveStreamSlice`。
5. 无工具调用则 `parseConclusion`，证据 id 必须在 `session.artifacts` 的 key 里，编造的 id 被丢掉。
6. 有工具调用则 `DoomLoopGuard`（签名第 3 次熔断）→ `parseAndAuthorize` → `ASK_USER` 时 `requestApproval` 挂起 Promise，由 `InlineApprovalCard` 完成。
7. `dispatchToolBatch`：非 `concurrencySafe` 的工具先串行（计划、备忘），只读工具最多 4 路，单工具 8000ms。失败变成 tool 消息，不中断循环。
8. 工具结果拆成 `llmCompactView`（进消息）和 `uiArtifactPayload`（进 `session.artifacts`）。界面目前没有读 artifacts。

孤立调用修复在 `repairOrphanedToolCalls`：缺配对的 `tool_use` 补一条 `INTERRUPTED`。修复发生在组装请求时，不改已落盘的原消息。

### 3.4 模型传输

`UnifiedLlmClient.once`：

- 适配器生成 `WireRequest`（URL、鉴权头名、前缀、body）。body 里没有密钥。
- `startStream` 后用 `subscribe(onStreamEvent)` 按 `requestId` 过滤。
- `AbortSignal` 触发 `cancelStream`。
- 可重试：429、502、503、529、超时。最多再试 2 次。退避 1s → 2.5s，±20% 抖动；有 `Retry-After` 时优先。
- 401、402、400、同源不匹配不重试。上下文超限由 runner 强制摘要后再请求一次。

Android 与 iOS 都做了：源站等于凭据里的 `allowedOrigin`、公网必须 HTTPS、禁止把鉴权头跟随跨域重定向、UTF-8 残字节留下一轮、32ms 合并再 `emitOnStreamEvent`。

Android 与 iOS 都没做：把 `extraHeadersJson` 写进真实请求。契约字段已经在 `specs/NativeLlmTransport.ts` 里。

---

## 4. 原生桥接：按代码说明机制

### 4.1 四种模块分别用什么机制

| 模块 | 契约 | 注册 | 跨语言 | 返回方式 | 适合放什么 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `NativeNetProbe` | `specs/NativeNetProbe.ts` | Android `JNI_OnLoad` → `registerCxxModuleToGlobalModuleMap`；iOS `NativeNetProbeProvider +load` 做同一件事 | JSI，`NativeNetProbeCxxSpec` 方法表 | `AsyncPromise`，工作在 C++ 线程池，`CallInvoker` 回 JS | 两端 POSIX 完全一致、需要取消和计时的探测 |
| `NativePlatformInspector` | `specs/NativePlatformInspector.ts` | `PocketInspectPackage.getModule` / `RCTNativePlatformInspector` | Kotlin 直实现；iOS 是 `.mm` 转 Swift | Promise，方法体内同步算完再 resolve | 系统 API、OkHttp / URLSession |
| `NativeReportStorage` | `specs/NativeReportStorage.ts` | 同上 | 同上 | Promise | 沙箱文件。逻辑两端各写一份，因为路径和分享面板不同 |
| `NativeLlmTransport` | `specs/NativeLlmTransport.ts` | 同上 | 同上 | Promise 只表示“已接收”；数据走 `onStreamEvent` | 长连接、密钥、取消 |

`package.json` 的 `codegenConfig` 把 4 个模块都交给 Codegen。`shared/cpp/turbomodule/PocketInspectSpecsJSI.h` 里能看到全部方法表，但 C++ 只实现了 `NativeNetProbe`。另外三个走各平台的 `*Spec` 基类。这是正确分工：Codegen 统一的是类型，不是实现语言。

JSI 直连只保留给 `NativeNetProbe`。采集、存储、HTTP、密钥没有跨端二进制一致性，放进 C++ 会把 JNI / ObjC 桥再写一遍，维护成本高于省下的一次拷贝。

### 4.2 NativeNetProbe 的线程与生命周期

```mermaid
sequenceDiagram
  participant JS as JS 线程
  participant JSI as NativeNetProbe::resolveDns
  participant Pool as BoundedThreadPool
  participant Core as DnsResolver / TcpProber
  JS->>JSI: resolveDns(hosts, timeoutMs)
  JSI->>JSI: trackToken()
  JSI->>Pool: submit
  Pool->>Core: nativeResolveDns / nativeProbeTcp
  Core-->>Pool: vector 结果
  Pool->>JS: promise.resolve(folly::dynamic)
```

要点：

- 构造时 `pool_(4)`，队列容量 32。队列满时 `submit` 阻塞到有空位。析构时 `alive_` 置 false，取消全部 `CancelToken`，再 `shutdown()` 把已入队任务做完。
- JS 一次 `resolveDns` 只占池中一个 worker。worker 内部对 host **串行** `getaddrinfo`。一次 `probeTcpBatch` 同样串行每个目标、每个目标再串行采样。并发来自 JS 的 `ToolDispatcher`（上限 4），与池大小对齐。
- TCP 用非阻塞 `connect` + `poll`，切片 250ms，切片之间看 `CancelToken`。模块析构可以在一个切片内停掉握手。
- DNS 超时路径是另一回事：`resolveHost` 把 `getaddrinfo` 放进 `std::thread`，超时后 `worker.detach()`。系统调用本身不能取消，线程会活到 `getaddrinfo` 返回。这是当前 C++ 核心里最明确的生命周期缺口。
- 异常在 worker 里收成 `promise.reject`。`std::exception` 不会直接穿到 JS 未捕获崩溃。reject 的是 `Error(error.what())`，错误码字符串不稳定，网关没有再映射成 `DiagnosticError`。

调用开销：一次探测的主体是 DNS / 握手的毫秒到秒级等待。JSI 参数转换（字符串数组、folly::dynamic 对象）相对可忽略。不值得为了省这次转换把规则或 Agent 搬进 C++。

并发安全：池本身有队列锁；`Jobs::tokens` 有单独的 mutex；`CancelToken` 是 atomic。核心函数没有共享可变缓存。风险在超时 detach 的 DNS 线程与进程退出叠加，不在数据竞争。

### 4.3 平台模块的线程与差异

Android `PlatformInspectorModule` / `OkHttpTimingProbe`：

- `getDeviceInfo`、`getEnvironmentInfo`、`getNetworkState`、`probeHttp` 都在方法体内算完。`probeHttp` 对 URL **串行** `OkHttp Call.execute()`。两个基线 URL 会占住调用该方法的原生队列直到两个请求结束或超时。
- `isLowPowerMode` 写死 `false`，规则 `env.lowpower` 在 Android 上不会按真实省电状态失败。
- 不读 Wi-Fi SSID。网卡只留非回环 IPv4。
- 模块没有 `invalidate()`，也没有架构文档里写的 `CoroutineScope`。

iOS：

- `RCTNativePlatformInspector` 同步调 Swift，异常转 `reject`。
- `getNetworkState` 里 `NWPathMonitor` 用信号量最多等 300ms，等在 TurboModule 方法线程上。
- `HttpMetricsProber.probeOne` 同样用信号量等待，并且 `taskMetrics()` 返回全 0。成功响应的 `protocol` 来自 `value(forHTTPHeaderField: nil)`，分段瀑布在 iOS 上没有数据。规则 `net.http.tls.slow` 因此只在 Android 上有意义。
- 电量、屏幕宽高是占位值。越狱检测只读路径，符合“不向沙箱外写”的约束。

存储两端都是：命名空间 `reports | sessions | memory | config`，临时文件再改名，报告索引 FIFO。Android `getReportIndex` 把每个字段 `putString`，数字会变成字符串；iOS 走 JSON 反序列化，数字仍是数字。这是契约漂移，网关层用类型断言盖住了。

LLM 两端：

- Android 每个 `startStream` 起一个裸 `Thread`，`ConcurrentHashMap` 存 `Call`。`cancelStream` 调 `call.cancel()`。没有 `invalidate()`，上下文销毁后线程仍可能 `emitOnStreamEvent`。
- iOS 用 `URLSession` ephemeral + `URLSessionDataDelegate`，任务表在串行队列里改。`connectTimeoutMs` 没有单独使用，只把 `idleReadTimeoutMs` 写成 `timeoutInterval`。
- 密钥解密发生在原生方法里，明文留在这次调用的栈和 HTTP 头上，不回到 JS。这点已经做到。

### 4.4 共享与分平台

| 逻辑 | 放哪 | 原因 |
| :--- | :--- | :--- |
| DNS 计时、TCP RTT、取消切片 | `shared/cpp/core` | POSIX 一致，且已有宿主机测试 |
| 目标门禁、规则、报告组装、脱敏、Agent 循环 | `src/domain` | 要在 Jest 里回放，不能绑在 UI 或某端 SDK 上 |
| 设备 / 路径 / 系统 HTTP / 钥匙串 / 分享面板 | 各平台一份 | API 不同。iOS ATS、Android Keystore 没有公共子集值得再抽一层 C++ |
| 协议解析 | `src/domain/llm` | 三家 SSE 语义变化比两端原生 HTTP 更频繁 |

新增原生能力的判定：两端算法必须逐字节一致、且会阻塞或需要可取消，才进 C++。只是“某一端有这个系统 API”就留在该端，另一端返回 `UNSUPPORTED_BY_OS`。规则引擎已经会把这种字段变成 `SKIP`。

### 4.5 后续原生扩展只加两类，不加第三类

**必须：给现有探测补进度事件，而不是新模块。**

`NativeNetProbe` 增加 `onProbeProgress`（Codegen `EventEmitter`）。C++ 每完成一个 host 或一个 TCP 目标，经 `CallInvoker` 发一条 `{ requestId, kind, index, total, label }`。JS 巡检和工具卡用它画进度。Promise 仍是最终结果，事件只是旁路。这样同时验证 EventEmitter、跨线程投递和 UI 局部刷新。

频率限制在“每个目标一条”，基线最多 3 个 DNS + 2 个 TCP，不会接近 LLM 那种 32ms 洪峰。

**必须：平台采集补齐已经暴露给规则的字段。**

- Android：`PowerManager.isPowerSaveMode` 填 `isLowPowerMode`。
- iOS：`URLSessionTaskMetrics` 填 DNS / TCP / TLS / TTFB；`UIDevice` 电量（不新增权限用途字符串）。屏幕尺寸从 Swift 读 `UIScreen`，不要继续返回 0。
- 两端 `probeHttp` 改到各自的后台队列再 resolve，避免基线巡检占住模块队列。

**演进：系统状态采样仍走 `NativePlatformInspector`，不新建第五个模块。** 热状态、内存压力属于现有快照的字段扩展。新字段用 `FieldMetric*`，旧版本平台填 `UNSUPPORTED_BY_OS`。

**研究：端侧推理运行时。** 见第 8 节。即使以后做，也是独立 TurboModule，不链进 `pocketinspect_jni`，避免探测库体积和 16KB 页对齐被推理框架绑死。

---

## 5. AI 交互：在现有 Harness 上补洞

### 5.1 会话模型保持不变

继续用 `DiagnosticSession`：

- `messages` 放对话和工具摘要。
- `artifacts` 放完整探针，用 `artifactRefId` 关联。
- `plan` 放假设树。
- `grants` 放本会话已允许的 `lan` 或 `port:*`。
- `pendingSteer` 放执行中插入的用户句子，工具批次结束后由 `drainSteer` 写入。

不把 UI 描述塞进 `messages`。模型上下文和界面投影分开，避免卡片 JSON 把前缀缓存和压缩窗口打穿。

### 5.2 必须补上的交互缺口

| 缺口 | 现码 | 改法 |
| :--- | :--- | :--- |
| 排障 Tab 在离线时仍会请求模型 | `runnerOf` 的 `isOnline` 恒 true | 开跑前调 `gateway.inspector.getNetworkState()`。传输层返回 `ERR_OFFLINE` 时同样走本地结论，而不是 `FAILED` |
| 历史会话不能恢复 | `listSessions` 有摘要，`loadSession` 没有被 UI 调用；进程重启后 `PrivacySanitizer` 和 `DoomLoopGuard` 的 Map 是空的 | 从历史点进会话时 `loadSession`，用已落盘的 `grants` / `plan` / `messages` 重建 runner 的 sanitizer 与 guard。掩码表可以重建：对当前 facts 里的地址再 `sanitize` 一次即可，因为映射由地址角色决定，同一输入稳定 |
| 续跑用错 runner | `continueAfterInterrupt` 走 `runnerOf`。只有 `run()` 成功后 WeakMap 里才是带路由的实例 | 把 routing、isOnline 放进 store 的会话运行上下文，续跑读这份上下文 |
| 后台只做标记 | `AppStateRecovery` 在回到前台时如果 phase 仍是 `STREAMING_MODEL` 或 `EXECUTING_TOOLS` 就 `markInterrupted`。原生流可能已经在后台被系统掐断，JS 却还停在旧 phase | 回前台时若该 phase 超过一个 idle 读超时仍无 delta，主动 `cancelStream` 并修孤立工具，再展示现有的「点击继续」 |
| 证据和结论对不上界面 | `verifiedEvidenceIds` 过滤已实现，卡片不渲染 | 第 6 节的时间线按 artifact id 渲染，结论卡的 id 滚动定位到对应行 |
| 设置页只有一个模型槽 | `save` 写死 profile id `primary` | 同一页增加可选 fastProfile，仍走 `saveCredential` + `ModelProfileStore`。摘要继续用 `resolveFastProfile` |

多轮、流式、工具编排、审批、纠偏、预算、压缩这些机制已经在 runner 里，执行阶段是接线与恢复，不是重写循环。

### 5.3 任务状态怎么显示

沿用 `AgentPhase`，界面增加一条确定的进度，不让模型编进度百分比：

| phase | 用户看到的 |
| :--- | :--- |
| `PREPARING_CONTEXT` | 正在整理本机快照 |
| `STREAMING_MODEL` | 正在推理（思考折叠块） |
| `AWAITING_APPROVAL` | 内联审批卡，列出 `targetLabel` |
| `EXECUTING_TOOLS` | 本批工具名 + `onProbeProgress` 的 index/total |
| `COMPLETED` | 结论卡，证据 id 可点 |
| `FAILED` | `session.failure.code` 与现有文案（未配置模型、预算、鉴权） |
| `CANCELLED` | 保留已完成的工具消息，输入框继续可用 |

进度数据来自 phase、工具批次和原生事件。模型文本不作为进度源。

### 5.4 和诊断报告的关联

固化报告已经有类型：`DiagnosticReportV2.agentInvestigation` 含 `sessionId`、假设、`extraProbes`、结论。`InvestigationScreen` 点「生成正式诊断报告」时仍用工作台那份 `report.facts / probes / ruleResults`，`extraProbes` 传入的是空数组。会话里新打的 DNS / TCP / HTTP 没有进入报告。

必须改的数据流：

1. 从 `session.artifacts` 按 `toolName` 收集本次探测 payload，填进 `extraProbes`。
2. `modelSummary` 用 `profile.name + modelId`，不含掩码以外的密钥材料。
3. 报告详情按 `source === 'AGENT_INVESTIGATION'` 渲染结论和证据，而不是只显示分数。
4. 历史会话行保存 `reportId`（写进 session JSON，向后兼容：旧文件没有该字段就只显示会话）。

### 5.5 多模态：只做对诊断有用的一种

| 输入 | 档位 | 做法 |
| :--- | :--- | :--- |
| 文本症状、规则卡、快捷意图 | 已实现 | 保持 |
| 本机诊断 JSON / 已导出的 Markdown | 必须 | 用户从系统文档挑选文件，读入沙箱后走现有 `DiagnosticReportV2` 解析。解析失败显示「不是本应用报告」，不送给模型。解析成功则作为 `baselineFacts` 的来源之一，相当于「对比一份导入的报告」 |
| 图片 | 演进 | 需要相册或相机权限，和当前「零额外权限弹窗」冲突。排期前单独立项，不进第一轮 |
| 语音 | 研究 | 诊断场景用快捷意图和规则卡就能开工，语音不提升归因质量 |
| 通用文件（pcap、日志包） | 研究 | 没有解析器之前，文件进上下文只是噪声 |

导入报告不新增工具名。它在开跑前变成 `createSession` 已有的 `baselineFacts` / `baselineSummary`。模型仍通过现有 9 个工具取证。

---

## 6. 动态工作台与受控 Generative UI

### 6.1 先分清四种动态化

| 种类 | 本项目是否采用 | 载体 | 边界 |
| :--- | :--- | :--- | :--- |
| 配置动态化 | 必须，本地 | `config/workspace.json`，用户可导入导出 | 无自有配置服务。远程 URL 不作为运行时依赖 |
| UI 动态化 | 必须，闭集组件 | 下面的 `WorkspaceDocument` / `UiBlock` | 未知组件降级成文本卡，不 `eval` |
| 业务逻辑动态化 | 不采用 | — | 规则继续是随包的 `builtinRules.json`。换规则等于发版。避免一份远程 JSON 改变巡检结论 |
| 原生能力热更新 | 不采用 | — | TurboModule 随二进制发布。JS Bundle OTA 留作研究，见 6.6 |

工作台的「动态」指：同一套组件，按当前报告、会话阶段和本地布局文档决定出现哪些块、什么顺序。决策默认是确定性的。Agent 不负责排首页。

### 6.2 工作台决策

新增纯函数 `planWorkspace`，放在 `src/domain/capabilities/workspace/`，禁止依赖 `agent` 和 `llm`，这样断网、无 Key 时首页仍然能排。

输入：

- 最近一份 `DiagnosticReportV2` 或空。
- 当前 `AgentPhase` 或空。
- 可选的本地 `WorkspaceDocument`（用户关掉某块、固定某块）。

输出：`WorkspaceBlock[]`，每块只有：

```ts
type WorkspaceBlockType =
  | 'baseline_action'
  | 'health_summary'
  | 'http_timing'
  | 'rule_focus'
  | 'probe_dns'
  | 'probe_tcp'
  | 'resume_session'
  | 'quick_intent';

interface WorkspaceBlock {
  id: string;
  type: WorkspaceBlockType;
  payloadRef: 'report' | 'session' | 'none';
}
```

默认顺序（没有用户文档时）：

1. 有未完成会话 → `resume_session`。
2. `baseline_action`。
3. 有报告 → `health_summary`。
4. 有 FAIL/WARN → 最多 3 条 `rule_focus`（按 CRITICAL 优先，与现有卡片相同的「AI 深度归因」动作）。
5. 有 HTTP 探针 → `http_timing`；有 DNS / TCP → 对应块（补上现在没画出来的数据）。
6. 无报告 → `quick_intent`。

用户文档只能做两件事：隐藏某个 `type`，或把某个 `type` 钉在前面。不能增加可执行代码，不能改规则阈值。文档用 Zod 校验，失败则丢掉文档、用默认顺序，并在工作台底部显示「布局文档已忽略」。

状态放在新的 `useWorkspaceStore`：输入是 inspect report 和 agent phase 的选择器，输出是 block 列表。不要把 block 列表写进 `useInspectStore`，避免巡检的一次 `set` 和布局混在同一个订阅上。

### 6.3 组件注册

`src/components/workspace/registry.ts` 手写映射，Metro 可静态分析，全部打进主包：

```ts
const registry: Record<WorkspaceBlockType, ComponentType<{ block: WorkspaceBlock }>> = {
  baseline_action: BaselineActionBlock,
  health_summary: HealthSummaryBlock,
  http_timing: HttpTimingBlock,
  rule_focus: RuleFocusBlock,
  probe_dns: DnsProbeBlock,
  probe_tcp: TcpProbeBlock,
  resume_session: ResumeSessionBlock,
  quick_intent: QuickIntentBlock,
};
```

渲染器按 `block.type` 取值。映射里没有的 type 渲染 `UnknownBlock`（标题 + 「当前版本无法显示」）。这就是版本兼容：旧客户端读到新 type 不会白屏。

动作不放在 JSON 里当函数。每个块在组件内部调用 store 已有方法：`runBaseline`、`navigation.navigate('Investigate')`、`continueAfterInterrupt`。模型和工作台文档都不能注册新动作。

### 6.4 Generative UI：只发生在排障时间线

模型最终需要一种比「一整段结论 JSON」更细的界面输出，但不能直接产 React。演进阶段增加一种工具，或在结论通道旁增加一个受控块列表。为了保持 9 工具字母序和缓存前缀稳定，**不新增工具名**。结论 JSON 增加可选字段 `blocks`，由 `parseConclusion` 一并 Zod 校验。没有 `blocks` 的旧结论仍只显示 `ConclusionCard`。

块的闭集：

| type | 用途 | 数据从哪来 |
| :--- | :--- | :--- |
| `text` | 短说明 | 模型文本，限长 |
| `evidence_ref` | 指向已有 artifact | `artifactId` 必须存在于 `session.artifacts`，否则丢弃 |
| `timing` | 复用 `TimingBar` | 只允许引用 HTTP artifact 里的数字，不接受模型自填毫秒 |
| `choice` | 让用户选下一步 | 选项 id 必须是枚举：`retest_baseline`、`open_report`、`continue` |
| `fallback` | 校验失败时客户端自己插入 | 固定文案 |

校验失败、未知 type、引用了不存在的证据：丢掉该块，不影响已经通过校验的结论标题和修复步骤。全部失败则只渲染现在的 `ConclusionCard`。

动作授权：

- `retest_baseline` → `BaselineOrchestrator.run`，不经过模型。
- `open_report` → 导航到已保存的 `reportId`。
- `continue` → 把选项标签当作下一轮 user 消息，仍走 `ToolPolicyGate`。
- 块里不允许出现 URL 跳转、自定义工具名、任意 `navigate` 路由。

这和工具门禁是同一原则：模型提议，客户端按白名单执行。

### 6.5 一个完整场景

用户在工作台看到「HTTPS 握手耗时偏高」：

1. `planWorkspace` 把该规则放进 `rule_focus`。这个顺序由 FAIL/WARN 和严重级别决定，没有模型参与。
2. 用户点「AI 深度归因」。`startFromRule` 带上 60 秒内的 facts。
3. runner 流式输出。时间线追加思考页脚和工具行。`probe_http_timing` 的 payload 进 artifacts。
4. 若模型给出私网目标，phase 变为 `AWAITING_APPROVAL`，时间线插入现有审批卡。
5. 结论里的 `evidence_ref` 指向该 artifact。用户点引用，列表滚到 `TimingBar`。数字来自 OkHttp / URLSession，不是模型文本。
6. 用户点结论上的 `retest_baseline`。本地再跑一轮巡检，新报告替换工作台数据，`planWorkspace` 重算。若规则已 PASS，`rule_focus` 消失。

这条路径同时用到 Agent、原生探测、动态工作台、受控 UI 块和局部刷新。

### 6.6 Bundle 与原生版本

研究项，不排进必须阶段：

- JS 业务热更新（OTA）只允许替换 `src` 里的确定性资源，例如文案。规则文件若通过 OTA 更换，巡检结论会在不同安装包之间不可复现，与「规则随包」冲突。因此即使以后做 OTA，`builtinRules.json` 也不走热更新。
- 原生接口演进用 Spec 的可选字段和 `UNSUPPORTED_BY_OS`，不用运行时下载 so / framework。
- 回滚单位是「布局文档」：校验失败即回默认顺序。没有远程开关可以回滚。

---

## 7. 复杂页面怎么渲染

### 7.1 现有问题（有代码位置）

1. `InvestigationScreen` 根组件订阅 `thinking` 和 `text`。`useActiveStreamSlice` 没能隔离重渲染，因为订阅点在整页上。
2. `onPhase` 每次复制整个 `session`。工具批次结束时这是合理的一次更新；流式过程中如果也依赖 session 文本，就会和 slice 重复。
3. 时间线是 `ScrollView` 包全部消息。会话消息有微压缩，但界面没有窗口化。50 个会话乘多轮工具卡之后，历史页和排障页都会一次挂上全部子节点。
4. `ProbeExecutionGroupCard` 不读 `artifacts`，DNS / TCP / HTTP 的结构化结果到不了 `TimingBar`。
5. 专项详情把快照 `JSON.stringify` 进一个 `Text`。字段一多就是大字符串重排。

### 7.2 目标渲染结构

排障页拆成三块，订阅互不相交：

| 区域 | 订阅 | 更新时机 |
| :--- | :--- | :--- |
| `InvestigationPlanHeader` | `session.plan` | 计划工具写完 |
| `MessageList` | `session.messages` 的 id 列表 + 每行自己的 selector | 一轮工具结束或用户发消息 |
| `StreamFooter` | `useActiveStreamSlice` | 每个已节流的 chunk |

列表用 `@shopify/flash-list` 或 RN 自带 `FlatList`。优先 FlatList，少一个原生依赖；行高差异大（证据卡）时再量 FlashList。行组件 `React.memo`，比较 `message.id` 和 `phase`。证据卡按 `artifactRefId` 再订一份 artifact，避免整份 `artifacts` 字典进每行 props。

流式 footer 不把 chunk 写回 `messages`。等 `streamChat` 的这一轮结束，runner 已经会 push 完整 assistant 消息，那时 footer `reset()`，列表增加一行。这和现有 runner 的数据所有权一致，只改订阅位置。

工作台 block 列表很短（十块以内），用 `ScrollView` 即可。不要为了「虚拟化」把首页也换成列表库。每块 memo，`health_summary` 只订 `report.summary`。

报告详情按段渲染：摘要、规则（只展开 FAIL/WARN，PASS 折叠）、探针、Agent 结论。禁止再把整份报告 JSON 放进一个 `Text`。专项详情同样按字段行渲染，原始 JSON 收到「复制」动作里。

### 7.3 长列表与历史

- 排障列表：窗口化，`windowSize` 保持默认量级，初屏先渲染最后 20 条并 `scrollToEnd`。
- 历史中心：报告索引本来就是摘要数组（最多 100）。一次渲染 100 行文本可以接受。会话行改为可点击，点击后才 `loadSession` 读全文，避免进页面时把 50 份会话 JSON 全部解析上屏。
- 图片与大文件不进消息体。本方案的文件导入只保留解析后的报告结构。

### 7.4 动画与手势

必须阶段只保留现有按压反馈，不加手势库。审批卡、假设栏的展开用条件渲染。演进阶段若要做卡片展开动画，用 `react-native` 的 `LayoutAnimation` 或已随 RN 新架构提供的能力，在真机上用第 8 节的卡顿记录确认 JS 线程没有被动画计算占满，再决定是否引入 Reanimated。不预先加依赖。

### 7.5 线程开销和渲染的关系

跨桥数据保持「完成一条目标再通知」或「32ms 合并」。禁止把 TCP 每个 poll 切片推到 JS。JS 线程上禁止同步等待原生：平台模块的 `probeHttp` 和 iOS 路径等待改到后台队列后，巡检中的界面仍能响应停止和切换 Tab。

---

## 8. 性能治理与可观测性

约束：不建遥测后端。观测数据写在本机 `memory/perf_ring.json`，容量固定（例如 200 条），先进先出。设置页增加「本机性能记录」，用现有诊断界面把它展示出来。这本身就是一次性能治理实践，也复用 `NativeReportStorage`。

### 8.1 要记录的跨度

在 `createNativeGateway` 包一层计时，不改 Spec：

| 跨度 | 起止 | 用途 |
| :--- | :--- | :--- |
| `startup.runtime` | `App` effect 开始到两个 store bind 完成 | 冷启动里 JS 初始化 |
| `bridge.netProbe.*` | 调用到 Promise settle | 对照 C++ 耗时和队列等待 |
| `bridge.inspector.*` | 同上 | 发现平台方法是否堵在调用线程 |
| `bridge.llm.first_chunk` | `startStream` 到第一个 CHUNK | 首字延迟，含建连 |
| `tool.batch` | `dispatchToolBatch` 起止，附并发数 | 对照 4 路上限是否生效 |
| `js.hitch` | 前台时用 `requestAnimationFrame` 间隔减去帧预算 | JS 线程卡顿的近似值，不是显示屏合成帧率 |

每条记录：`name`、`durationMs`、`ok`、`errorCode`、`at`。不记录 URL 查询串、不记录密钥、不记录完整报告正文。探测 host 可以记，因为本机记录不会出站；若用户导出性能记录，走 `PrivacySanitizer`。

C++ 异常、Kotlin `Throwable`、Swift `Error` 继续在模块边界变成 reject 或 `onStreamEvent ERROR`。网关把 reject 的 message 收成现有 `toDiagnosticError`，写入同一条 span 的 `errorCode`。JS 渲染异常继续由 `ErrorBoundary` 接住，并追加一条 `js.render_error`。Native crash 与 C++ abort 不在 JS 环里，必须阶段不接第三方崩溃服务；研究阶段再评估是否接用户自己的崩溃收集，默认不做。

### 8.2 生命周期里已经能对上的风险

| 现象 | 现码 | 治理动作 |
| :--- | :--- | :--- |
| DNS 超时后线程仍在 | `DnsResolver.cpp` detach | 演进：用可 join 的在途表，进程内限制未完成 DNS 线程数；超时结果先返回，线程结束时只释放资源，不再 resolve |
| HTTP 探测占住模块队列 | Android `execute()` 串行；iOS 信号量 | 必须：后台队列执行，Promise 完成时再回 JS |
| LLM 线程泄漏 | Android 裸 Thread，无 `invalidate` | 必须：`invalidate()` 里 `cancel` 全部 Call 并中断读循环；emit 前检查模块仍有效 |
| 流式 setState 过频 | 原生已 32ms 合并，屏幕订阅位置抵消了收益 | 必须：Footer 单独订阅 |
| 会话 JSON 随 artifacts 变大 | 每步 `saveSession` 写整份会话 | 演进：artifacts 超过阈值时单独落 `sessions/<id>.artifacts.json`，主文件只留引用。微压缩已经在消息侧做了，文件侧还没有 |
| 安装包 | 无端侧模型、无额外原生 UI 库 | 保持。研究阶段的模型若超过 20MB 即否决 |

冷启动：当前没有 splash 业务，首屏就是四个 Tab 的空工作台。`createNativeGateway` 在第一次 effect 才执行，TurboModule 在第一次方法调用时才实例化（C++ 模块在库加载时注册，实例在 JS 第一次 `getEnforcing` 调用时创建）。性能记录先量这条，再决定要不要把巡检预热放到启动。默认不在启动时探测网络。

回归：现有 Jest（规则、协议、Agent 回放）和 `ci/scripts/run-cpp-tests.sh` 继续当功能门禁。性能门禁先不进 CI 数值门槛，避免模拟器抖动把流水线打红。本机记录用于人工对比：同一台设备、同一组基线目标，桥接 span 的中位数相对上一版的偏差。

---

## 9. 端侧 AI 与端云分工

### 9.1 已经在端上的「智能」

这些不是模型，但它们就是离线时的诊断能力，必须保留为端侧职责：

- 规则评估与健康分。
- 基线 EMA 对比（`compare_with_baseline`）。
- 离线短路结论。
- 门禁、死循环熔断、上下文微压缩。
- 工作台块顺序（`planWorkspace`）。

云端模型只在用户已配置凭据且网络可用时参与：理解症状、改假设树、选择探测参数、写结论文本和可选的 `blocks`。

### 9.2 路由

```mermaid
flowchart TD
  A[用户动作] --> B{动作类型}
  B -->|全面巡检 / 导出 / 看历史| C[确定性能力层]
  B -->|深度归因或自由提问| D{getNetworkState 且已配置模型}
  D -->|否| C
  D -->|是| E[云端 Agent 循环]
  E -->|工具调用| C
  C --> F[证据与报告留在本机]
  E --> F
```

没有单独的「端侧大模型路由」。网络不可用时的降级就是现有 `finishOffline` 加上本地规则结果，而不是换一个小模型继续聊天。

### 9.3 研究：轻量分类，带否决条件

唯一值得评估的端侧模型任务：把用户一句话分到已有四个快捷意图（域名、VPN/代理、对比历史、存储环境），分不准就当作自由文本走云端或离线说明。

候选运行时：系统自带的端侧推理接口（Android AICore / ML Kit GenAI、Apple Foundation Models）优先于打包 ExecuTorch 或 LiteRT。系统接口的模型不进安装包。

进入实现前的门槛（任一不满足就维持关键词或直接走云端）：

- 不新增危险权限。
- 安装包增量 ≤ 20MB；若用系统 API 则为 0。
- 峰值额外内存 ≤ 150MB。
- 分类延迟 P50 ≤ 300ms（本机性能记录）。
- 输入输出只含意图枚举，不把探针原文送进端侧模型之外的进程。系统 API 若会出设备，则默认关闭，设置里单独开关，并沿用 `PrivacySanitizer`。
- 推理库不链入 `libpocketinspect_jni`。

明确不做：端侧通用对话、向量检索、语音识别、以图片做故障检测。历史报告不足 100 份且是结构化 JSON，`query_diagnostic_history` 的字段过滤已经够用。

隐私边界维持现有划分：本机报告和证据卡保留原始值；出站文本经过 `PrivacySanitizer`。端侧分类若实现，输入用用户原句，不附带网卡地址。

---

## 10. 目标架构

在现有分层上增加三块，不替换 C++ 核心和四个 Spec 的职责。

```mermaid
flowchart TB
  subgraph ui [表现层]
    WB[工作台渲染器]
    INV[排障列表 + StreamFooter]
    REC[历史与报告]
    PERF[本机性能记录]
  end
  subgraph state [状态]
    IS[useInspectStore]
    AS[useAgentSessionStore]
    SS[useActiveStreamSlice]
    WS[useWorkspaceStore]
  end
  subgraph domain [domain 纯 TS]
    ORCH[BaselineOrchestrator]
    PLAN[planWorkspace]
    RUN[DiagnosticAgentRunner]
    LLM[UnifiedLlmClient]
    GATE[ToolPolicyGate + 结论块校验]
  end
  subgraph infra [本机基础设施]
    GW[NativeGateway 计时包装]
    RING[perf ring 写入 memory 命名空间]
  end
  WB --> WS --> PLAN
  INV --> AS & SS
  WS --> IS & AS
  IS --> ORCH
  AS --> RUN --> LLM
  RUN --> GATE
  ORCH & RUN & LLM --> GW --> RING
  PLAN --> ORCH
```

职责边界：

| 层 | 继续负责 | 新增 |
| :--- | :--- | :--- |
| 屏幕 | 通过 store 触发动作 | 工作台按 registry 渲染；排障列表与 footer 拆开；屏幕不再调用 gateway 和 `ReportBuilder` |
| Zustand | 巡检、会话、流式切片 | `useWorkspaceStore` 只存块列表与布局文档校验错误 |
| capabilities | 采集、规则、报告、9 工具 | `planWorkspace`、结论 `blocks` 的类型定义放在 types，校验函数放在 capabilities 或 runner 的 `conclusion.ts`（纯函数） |
| agent | 循环、上下文、脱敏、记忆 | 恢复 sanitizer / guard；离线与续跑使用真实网络状态 |
| llm | 三协议与重试 | 不增加协议 |
| C++ | DNS / TCP | 进度事件；收敛 DNS 超时线程 |
| 平台 | 采集、存储、流式传输 | 补齐规则已依赖的字段；HTTP 与路径查询离开模块调用线程；`invalidate` 取消流 |
| 观测 | 无 | gateway 计时 + 本机 ring |

状态、任务、会话的关系：

- **会话**是 `DiagnosticSession`，持久化在 `sessions/`。
- **任务**是 runner 的一次 `runTurn` 加上其中的工具批次，不单独建任务系统。phase 就是任务状态。
- **界面状态**是三份 store 对会话和报告的投影。流式文本不是会话的一部分，直到该轮 assistant 消息落盘。

端与云：云只收脱敏后的消息和工具定义；探测包从本机发出，不经过模型厂商。性能 ring 不出设备，除非用户主动导出。

---

## 11. 分阶段实施

每阶段都可以单独合入并在真机上看结果。不并行改同一条桥的线程模型。

### 阶段 1 — 把已有桥和会话补到可依赖

**问题：** 在线判断失真、iOS 计时为空、Android 省电恒 false、流无法随模块销毁停止、历史会话打不开、Agent 探针进不了报告。

**范围：**

- `src/store/useAgentSessionStore.ts`、`src/app/AppStateRecovery.ts`
- `src/screens/RecordsCenterScreen.tsx`、`InvestigationScreen.tsx`（只改数据接线，渲染大改放阶段 2）
- `android/.../PlatformInspectorModule.kt`、`OkHttpTimingProbe.kt`、`LlmTransportModule.kt`
- `ios/.../HttpMetricsProber.swift`、`PlatformInspectorImpl.swift`、`LlmTransportImpl.swift`
- `src/services/native/createNativeGateway.ts`（错误码映射，还不必加 ring）

**做法：**

- 开跑前读 `getNetworkState`。`ERR_OFFLINE` 走本地结论。
- 历史行调用已有 `loadSession`，导航到排障页并标记为恢复。
- Android 省电模式、iOS `URLSessionTaskMetrics`、电量与屏幕尺寸。
- `probeHttp` 与 iOS 路径查询放到后台队列。
- `extraHeadersJson` 真正写入请求。
- Android `invalidate()` 取消在途 Call。
- 固化报告时把 artifacts 里的探针填进 `extraProbes`。
- Android 报告索引按字段类型写入，与 iOS 对齐。

**依赖 / 风险：** 动到 TurboModule 方法线程后，要确认 Promise 仍在模块有效时 resolve。iOS TaskMetrics 只有走 delegate 的 `URLSession` 才有，现有 completion handler 版本需要换成带 delegate 的 session，和 LLM 传输是同一模式，可以对照 `LlmTransportImpl`。

**验收：**

- 飞行模式下从排障 Tab 发送，不产生 `startStream`（用现有脚本化传输的同类断言，再在真机看无请求）。
- iOS 一条成功的 HTTPS 探针 `tlsDurationMs > 0` 或明确的 `ERR_ATS_BLOCKED`，不再是全 0 成功。
- Android 打开系统省电模式后，`env.lowpower` 不为恒定 PASS。
- 杀掉进程后，历史里的会话能打开，消息和假设还在，再次发送不会 400（孤立工具已被修复）。
- 从排障生成的报告里 `extraProbes` 非空（当会话里确实打过探针）。

**成果：** 双端探测数据可信，会话可恢复。这是后面 UI 和动态化的前提。

### 阶段 2 — 排障时间线与流式局部刷新

**问题：** 证据已经采到，界面只显示工具名；流式 chunk 重渲染整页。

**范围：** `InvestigationScreen.tsx`、`InvestigationWidgets.tsx`、`TimingBar.tsx`、`useAgentSessionStore.ts` 的订阅方式。必要时把列表拆到 `src/components/agent/`。

**做法：**

- `FlatList` 渲染 `messages`。`tool` 行若有 `artifactRefId`，按 `toolName` 画 DNS 文本、TCP 的 RTT、HTTP 的 `TimingBar`。
- `StreamFooter` 单独订阅 slice。屏幕根不订阅 `thinking` / `text`。
- 结论卡的 `verifiedEvidenceIds` 滚动到对应行。
- 审批卡、假设栏保持现有组件，挂到列表头或悬浮区，不放进每行。

**依赖：** 阶段 1 的 artifact 数据可信。无新原生接口。

**风险：** 行高变化导致 `scrollToEnd` 抖动。验收时用一次长流式回复检查是否粘在底部，以及用户上滑后是否停止抢滚动。

**验收：**

- 同一次排障里能看见 DNS 地址、TCP RTT、HTTP 色条，数值与报告 JSON 一致。
- 流式过程中列表已完成行不因 chunk 反复卸载（可用 React Profiler 看 commit，或在行上打一次性日志确认不是每 chunk 都 commit 那些行）。
- 50 轮以内的回放会话滚动不卡死。Jest 仍覆盖结论解析；组件用现有测试风格补「有 artifact 时渲染 TimingBar」。

**成果：** 复杂会话页面的渲染结构落地，并直接服务于排障，而不是独立 demo。

### 阶段 3 — 本地动态工作台

**问题：** 首页结构写死，DNS/TCP 不出现，没有恢复入口；又不能为了动态化去建服务端。

**范围：** 新目录 `src/domain/capabilities/workspace/`、`src/components/workspace/`、`WorkbenchScreen.tsx`、`useWorkspaceStore`、`config` 命名空间读写（已有 `writeJsonDocument`）。

**做法：** 按第 6.2、6.3 节实现 `planWorkspace` 和闭集 registry。默认文档不存在时走内置顺序。设置页提供「恢复默认布局」。

**依赖：** 阶段 1 的会话恢复，这样 `resume_session` 块有可打开的对象。

**风险：** 布局文档与报告订阅弄到同一个 store 会导致巡检时整页闪动。验收时确认跑巡检过程中未变化的块不重新挂载。

**验收：**

- 无模型、飞行模式下，工作台仍能巡检并按 FAIL 规则排出 `rule_focus`。
- 损坏的 `workspace.json` 被忽略，默认布局仍可操作。
- 用户隐藏 `quick_intent` 后重启仍隐藏；恢复默认后重新出现。
- `capabilities/workspace` 单测不启动 RN。

**成果：** 配置动态化和 UI 动态化的最小闭环，运行时复杂度限于一个纯函数加一张静态表。

### 阶段 4 — 结论块（受控 Generative UI）

**问题：** 模型输出只有一段结论，无法引用证据或给出受控的下一步。

**范围：** `src/types/agent.ts` 的 `RootCauseConclusion`、`conclusion.ts`、排障结论卡、`__tests__/agent`。

**做法：** 按第 6.4 节增加可选 `blocks`。不改 9 个工具的 Schema 字母序（`blocks` 属于最终文本 JSON，不属于工具定义，因此不击穿静态工具前缀）。

**依赖：** 阶段 2 的证据行，否则 `evidence_ref` 无落点。

**风险：** 模型不稳定，经常输出非法块。校验必须失败开放，不能让整轮结论失败。

**验收：**

- 回放脚本给出含非法 type 和伪造 artifactId 的结论，界面仍显示标题，非法块消失。
- `retest_baseline` 触发的是 `BaselineOrchestrator`，抓包或传输替身证明没有因此多一次模型请求。
- 旧结论（无 blocks）界面与现在的 `ConclusionCard` 一致。

**成果：** Generative UI 的协议、绑定、授权、降级、版本兼容都在一条真实结论路径上验证过。

### 阶段 5 — 本机性能记录 + 探测进度

**问题：** 没有跨度就无法判断桥、流、列表哪一段慢；探测只有结束时的 Promise。

**范围：**

- `createNativeGateway.ts`、runner 的 batch 起止、`App.tsx` 启动点
- 新屏幕或设置页的一节，读 `memory/perf_ring.json`
- `specs/NativeNetProbe.ts` 增加事件；`NativeNetProbe.cpp` 在每个目标完成后 emit；双端注册方式不变
- 工作台或工具行消费进度

**做法：** 按第 8 节写 ring。进度事件与最终 Promise 并存。Codegen 重新生成后，只改 C++ 模块和 JS 订阅，Kotlin / Swift 的另外三个模块不动。

**依赖：** 阶段 2 的行组件，进度才有地方显示。Spec 变更要双端编译通过，即使 iOS / Android 的 C++ 是同一份。

**风险：** 进度回调若在池线程直接碰 JSI 会违反线程规则。必须经现有 `CallInvoker` / `AsyncEventEmitter`，与 LLM 的 `emitOnStreamEvent` 同一约束。

**验收：**

- 一次基线巡检后，ring 里有 `bridge.netProbe.resolveDns`、`bridge.inspector.probeHttp`，且时长与探针 `durationMs` 同量级。
- DNS 三个目标时，界面在 Promise 完成前看到 index 递增。
- 导出 ring 时不含 `apiKey`、不含 `Authorization`。
- 宿主机 C++ 测试仍通过；进度可以用一个假的 emitter 在单测里断言「每个 host 一次」。

**成果：** 性能治理有本机数据源；原生事件通道在探测业务上再验证一次（LLM 流已经是第一条）。

### 阶段 6 — 端侧分类可行性判定（可停止）

**问题：** 是否有必要在端侧放模型。

**范围：** 不改巡检链。单独的实验目录或文档附录记录测量，不链入 `pocketinspect_jni`。

**做法：** 只评估第 9.3 节的意图分类。先做一版确定性关键词（四个意图的现有文案）作为对照。系统 API 可用且满足门槛，才允许替换关键词；否则关闭实验。

**依赖：** 阶段 5 的本机计时，否则没有内存和延迟数据。

**验收：** 一份判定记录：采用或否决，附包体增量、内存、P50、权限。否决也是本阶段的完成，主应用行为保持阶段 1–5。

**成果：** 端云边界有一次基于本项目数据的结论，而不是预置一个模型。

### 阶段关系

```mermaid
flowchart LR
  P1[阶段1 桥与会话] --> P2[阶段2 时间线渲染]
  P1 --> P3[阶段3 动态工作台]
  P2 --> P4[阶段4 结论块]
  P2 --> P5[阶段5 性能记录与进度事件]
  P5 --> P6[阶段6 端侧判定]
  P3 --> P4
```

阶段 3 可在阶段 2 之后或与之并行，但不要和阶段 1 同时改 `InvestigationScreen` 的会话加载。阶段 6 可以永远不做。

---

## 12. 选型说明

| 决策 | 采用 | 不采用 | 边界 |
| :--- | :--- | :--- | :--- |
| Agent 运行时 | 继续手写 `DiagnosticAgentRunner` | LangGraph 等编排框架 | 步骤预算 10 轮，状态机已经在代码里 |
| 工具数量 | 保持 9 个 | 为 UI 块或进度再拆工具 | UI 块进结论 JSON，进度是原生事件 |
| 动态首页 | 本地文档 + 纯函数规划 | 自有配置服务、服务端驱动 UI | 与零后端冲突的方案直接排除 |
| 动态组件 | 静态 registry | 运行时下载组件、eval | 新组件随版本发布 |
| 列表 | FlatList | 继续 ScrollView 堆消息；不先引入 FlashList | 行高和 Profiler 证明 FlatList 不够再换 |
| 流式隔离 | 已有 slice，改正订阅点 | 自研渲染调度 | 原生 32ms 合并已经存在 |
| 观测 | 本机 ring + 现有存储 | 自建或第三方遥测后端 | 导出由用户主动触发并脱敏 |
| 端侧模型 | 先判定再决定 | 把 llama.cpp / ONNX 打进探测 so | 门槛见 9.3 |
| C++ 范围 | DNS、TCP、进度事件 | HTTP、规则、推理 | HTTP 依赖系统栈才有 TLS 分段 |
| 密钥 | Keystore / Keychain | JS 内存、配置 JSON | `ModelProfileStore` 已拒绝明文 |

---

## 13. 实施时的文件锚点

后续改代码时按这张表找位置，避免新开平行框架。

| 事项 | 修改点 |
| :--- | :--- |
| 巡检编排与时限 | `src/domain/capabilities/BaselineOrchestrator.ts` |
| 规则与健康分 | `src/domain/capabilities/rules/` |
| 工具与门禁 | `createDiagnosticTools.ts`、`targetPolicy.ts` |
| Agent 循环 | `DiagnosticAgentRunner.ts`、`ToolDispatcher.ts` |
| 上下文与压缩 | `ContextAssembler.ts`、`Compactor.ts`、`repair.ts` |
| 脱敏 | `PrivacySanitizer.ts`（演进再补 IPv6，必须阶段不扩大掩码范围，避免改变已有单测向量） |
| 模型 | `UnifiedLlmClient.ts` 与三个 Adapter |
| 端口与计时 | `src/services/native/ports.ts`、`createNativeGateway.ts` |
| C++ 探测 | `shared/cpp/core/*`、`shared/cpp/turbomodule/NativeNetProbe.cpp` |
| Android | `PlatformInspectorModule.kt`、`OkHttpTimingProbe.kt`、`LlmTransportModule.kt`、`ReportStorageModule.kt` |
| iOS | `PlatformInspectorImpl.swift`、`HttpMetricsProber.swift`、`LlmTransportImpl.swift`、对应 `.mm` |
| 工作台 / 排障 UI | `WorkbenchScreen.tsx`、`InvestigationScreen.tsx`、`InvestigationWidgets.tsx` |
| 契约 | `specs/Native*.ts` 与 `package.json` `codegenConfig`。只有进度事件需要改 Spec |

测试入口保持：`npm test`、`ci/scripts/run-cpp-tests.sh`。新增纯函数（workspace 规划、结论块校验、ring 容量）放在现有 `__tests__/capabilities` 与 `__tests__/agent`，用 `MemoryReportStorage`，不启动模拟器。

---

## 14. 本方案明确排后或不做

| 项 | 档位 | 原因 |
| :--- | :--- | :--- |
| IPv6 脱敏、fast 模型槽的独立连通测试 | 演进 | 主路径不依赖它们；fast 槽类型已支持 |
| DNS 线程从 detach 改为可回收池 | 演进 | 正确性风险低、实现要动核心，放在进度事件之后，避免一次 PR 同时改队列和回调 |
| 相册、语音、端侧通用模型、OTA、远程布局服务 | 研究或否决 | 与权限、包体或零后端冲突，且不提高现有排障闭环的完整性 |
| 第五个 TurboModule | 不做 | 采集扩展放进 `NativePlatformInspector` |
| 替换 Zustand、替换 Navigation、引入重型 UI 运行时 | 不做 | 当前页面数量盖不住迁移成本 |

完成阶段 1 到 5 之后，项目应能演示一条连续路径：动态工作台根据真实规则排出入口 → 云端 Agent 多轮取证 → 原生进度与证据卡局部刷新 → 结论块只引用真实探针 → 报告固化 → 本机性能记录能指出桥接耗时。阶段 6 只回答要不要端侧模型。离线巡检在每个阶段结束后都要再跑通一次，作为没有退化的总验收。
