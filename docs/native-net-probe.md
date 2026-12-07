# NativeNetProbe 调用链

`NativeNetProbe` 只做 DNS 解析计时和 TCP 握手统计。JS 用模块名 `NativeNetProbe` 找到 C++ TurboModule，探测在 4 线程池里执行，结果用 Promise 回到 JS。

## 1. 按钮和运行时

工作台按钮调用 store。`src/screens/WorkbenchScreen.tsx`

```tsx
const report = useInspectStore(state => state.report);
const runBaseline = useInspectStore(state => state.runBaseline);
const http = report?.probes.http[0];

<Pressable style={styles.primary} onPress={() => void runBaseline()} disabled={running}>
  <Text style={styles.primaryText}>{running ? '正在巡检…' : '全面巡检'}</Text>
</Pressable>
```

`src/store/useInspectStore.ts`

```ts
runBaseline: async () => {
  const runtime = get().runtime;
  if (!runtime) {
    return;
  }
  set({ running: true, error: null });
  try {
    const report = await runtime.orchestrator.run({
      repository: runtime.reports,
      onHealthyBaseline: item => runtime.memory.recordHealthy(item),
    });
    set({ report, running: false });
  } catch (error) {
    set({ running: false, error: error instanceof Error ? error.message : '巡检失败' });
  }
},
```

`runtime` 在应用启动时装上。`src/app/App.tsx`

```ts
const runtime = createAppRuntime(createNativeGateway());
bindInspect(runtime);
```

`src/app/runtime.ts`

```ts
return {
  gateway,
  orchestrator: new BaselineOrchestrator(gateway),
```

## 2. 巡检发出调用

`src/domain/capabilities/BaselineOrchestrator.ts`

```ts
const [dns, tcp, http] = await Promise.all([
  this.capture(() => this.gateway.netProbe.resolveDns(BASELINE_DNS_HOSTS, remain()), errors, 'dns'),
  this.capture(
    () => this.gateway.netProbe.probeTcpBatch(BASELINE_TCP_TARGETS, remain()),
    errors,
    'tcp',
  ),
  this.capture(() => this.gateway.inspector.probeHttp(BASELINE_HTTP_URLS, remain()), errors, 'http'),
]);
probes.dns = dns ?? [];
probes.tcp = tcp ?? [];
```

排障工具走同一对端口。`src/domain/capabilities/tools/createDiagnosticTools.ts`

```ts
const items = await deps.gateway.netProbe.resolveDns(input.hosts, input.timeoutMs);
```

```ts
const items = await deps.gateway.netProbe.probeTcpBatch(input.targets, input.timeoutMs);
```

## 3. 网关转到 Spec

`src/services/native/createNativeGateway.ts`

```ts
netProbe: {
  resolveDns: (hosts, timeoutMs) => NativeNetProbe.resolveDns(hosts, timeoutMs).then(items => items.map(item => ({ ...item, addresses: [...item.addresses] }))),
  probeTcpBatch: (targets, timeoutMs) => NativeNetProbe.probeTcpBatch(targets, timeoutMs).then(items => [...items]),
},
```

`specs/NativeNetProbe.ts`

```ts
export interface Spec extends TurboModule {
  resolveDns(hosts: ReadonlyArray<string>, timeoutMs: number): Promise<ReadonlyArray<DnsProbeItem>>;
  probeTcpBatch(
    targets: ReadonlyArray<TcpTargetInput>,
    timeoutMs: number,
  ): Promise<ReadonlyArray<TcpProbeItem>>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativeNetProbe');
```

## 4. 启动时按同名注册

Android 先加载库。`android/app/src/main/java/com/pocketinspect/modules/PocketInspectPackage.kt`

```kotlin
companion object {
    init {
        System.loadLibrary("pocketinspect_jni")
    }
}
```

`android/app/src/main/jni/OnLoad.cpp`

```cpp
return facebook::jni::initialize(vm, [] {
  facebook::react::registerCxxModuleToGlobalModuleMap(
      std::string(facebook::react::NativeNetProbe::kModuleName),
      [](std::shared_ptr<facebook::react::CallInvoker> jsInvoker) {
        return facebook::react::createNativeNetProbeModule(std::move(jsInvoker));
      });
});
```

iOS 在类加载时做同样的事。`ios/PocketInspect/Bridge/NativeNetProbeProvider.mm`

```objc
+ (void)load {
  facebook::react::registerCxxModuleToGlobalModuleMap(
      std::string(facebook::react::NativeNetProbe::kModuleName),
      [](std::shared_ptr<facebook::react::CallInvoker> jsInvoker) {
        return facebook::react::createNativeNetProbeModule(std::move(jsInvoker));
      });
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params {
  return facebook::react::createNativeNetProbeModule(params.jsInvoker);
}
```

模块名来自 Codegen 基类。`shared/cpp/turbomodule/PocketInspectSpecsJSI.h`

```cpp
class JSI_EXPORT NativeNetProbeCxxSpec : public TurboModule {
public:
  static constexpr std::string_view kModuleName = "NativeNetProbe";

protected:
  NativeNetProbeCxxSpec(std::shared_ptr<CallInvoker> jsInvoker) : TurboModule(std::string{NativeNetProbeCxxSpec::kModuleName}, jsInvoker) {
    methodMap_["resolveDns"] = MethodMetadata {.argCount = 2, .invoker = __resolveDns};
    methodMap_["probeTcpBatch"] = MethodMetadata {.argCount = 2, .invoker = __probeTcpBatch};
  }
```

JS 参数在这两个静态函数里拆开，再调用 `NativeNetProbe::resolveDns` / `probeTcpBatch`。同一文件：

```cpp
static jsi::Value __resolveDns(jsi::Runtime &rt, TurboModule &turboModule, const jsi::Value* args, size_t count) {
  static_assert(
    bridging::getParameterCount(&T::resolveDns) == 3,
    "Expected resolveDns(...) to have 3 parameters");
  return bridging::callFromJs<jsi::Value>(rt, &T::resolveDns,  static_cast<NativeNetProbeCxxSpec*>(&turboModule)->jsInvoker_, static_cast<T*>(&turboModule),
    count <= 0 ? throw jsi::JSError(rt, "Expected argument in position 0 to be passed") : args[0].asObject(rt).asArray(rt),
    count <= 1 ? throw jsi::JSError(rt, "Expected argument in position 1 to be passed") : args[1].asNumber());
}

static jsi::Value __probeTcpBatch(jsi::Runtime &rt, TurboModule &turboModule, const jsi::Value* args, size_t count) {
  static_assert(
    bridging::getParameterCount(&T::probeTcpBatch) == 3,
    "Expected probeTcpBatch(...) to have 3 parameters");
  return bridging::callFromJs<jsi::Value>(rt, &T::probeTcpBatch,  static_cast<NativeNetProbeCxxSpec*>(&turboModule)->jsInvoker_, static_cast<T*>(&turboModule),
    count <= 0 ? throw jsi::JSError(rt, "Expected argument in position 0 to be passed") : args[0].asObject(rt).asArray(rt),
    count <= 1 ? throw jsi::JSError(rt, "Expected argument in position 1 to be passed") : args[1].asNumber());
}
```

## 5. 线程池调用核心

`shared/cpp/turbomodule/NativeNetProbe.cpp`

```cpp
std::shared_ptr<TurboModule> createNativeNetProbeModule(std::shared_ptr<CallInvoker> jsInvoker) {
  return std::make_shared<NativeNetProbe>(std::move(jsInvoker));
}

NativeNetProbe::NativeNetProbe(std::shared_ptr<CallInvoker> jsInvoker)
    : NativeNetProbeCxxSpec(std::move(jsInvoker)),
      jobs_(std::make_shared<Jobs>()),
      alive_(std::make_shared<std::atomic<bool>>(true)),
      pool_(4) {}
```

```cpp
const bool queued = pool_.submit([this, promise, hosts = std::move(hosts), timeout, token, alive]() mutable {
  try {
    if (!alive->load() || token->cancelled()) {
      promise.reject(Error("ERR_TIMEOUT"));
    } else {
      promise.resolve(dnsToDynamic(pocketinspect::nativeResolveDns(hosts, timeout, token.get())));
    }
  } catch (const std::exception& error) {
    promise.reject(Error(error.what()));
  }
  releaseToken(token);
});
return promise;
```

```cpp
promise.resolve(tcpToDynamic(pocketinspect::nativeProbeTcp(toTargets(targets), timeout, token.get())));
```

回传前先把核心结构收成 JS 字段。空错误码变成 `null`。同一文件：

```cpp
folly::dynamic dnsToDynamic(const std::vector<pocketinspect::DnsProbeItem>& items) {
  folly::dynamic rows = folly::dynamic::array();
  for (const auto& item : items) {
    folly::dynamic addresses = folly::dynamic::array();
    for (const auto& address : item.addresses) {
      addresses.push_back(address);
    }
    rows.push_back(folly::dynamic::object("host", item.host)("success", item.success)("durationMs", item.durationMs)(
        "addresses", std::move(addresses))("errorCode", nullableText(item.errorCode))(
        "errorMessage", nullableText(item.errorMessage)));
  }
  return rows;
}
```

```cpp
folly::dynamic tcpToDynamic(const std::vector<pocketinspect::TcpProbeItem>& items) {
  folly::dynamic rows = folly::dynamic::array();
  for (const auto& item : items) {
    rows.push_back(folly::dynamic::object("host", item.host)("port", item.port)("reachable", item.reachable)(
        "rttMinMs", item.rttMinMs)("rttAvgMs", item.rttAvgMs)("rttMaxMs", item.rttMaxMs)(
        "packetLossRate", item.packetLossRate)("errorCode", nullableText(item.errorCode)));
  }
  return rows;
}
```

TCP 入参从 JS 对象读出 `host`、`port`、`sampleCount`：

```cpp
std::vector<pocketinspect::TcpTarget> toTargets(const std::vector<folly::dynamic>& rows) {
  std::vector<pocketinspect::TcpTarget> targets;
  targets.reserve(rows.size());
  for (const auto& row : rows) {
    pocketinspect::TcpTarget target;
    target.host = row.getDefault("host", "").asString();
    target.port = static_cast<int>(row.getDefault("port", 0).asDouble());
    target.sampleCount = static_cast<int>(row.getDefault("sampleCount", 3).asDouble());
    if (target.sampleCount < 1) {
      target.sampleCount = 1;
    }
    targets.push_back(std::move(target));
  }
  return targets;
}
```

同步入口只转发。`shared/cpp/turbomodule/NativeNetProbeModule.cpp`

```cpp
std::vector<DnsProbeItem> nativeResolveDns(const std::vector<std::string>& hosts, int timeoutMs, CancelToken* cancel) {
  return resolveHosts(hosts, timeoutMs, cancel);
}

std::vector<TcpProbeItem> nativeProbeTcp(const std::vector<TcpTarget>& targets, int timeoutMs, CancelToken* cancel) {
  return probeTcpBatch(targets, timeoutMs, cancel);
}
```

DNS 逐个解析，系统调用是 `getaddrinfo`。`shared/cpp/core/DnsResolver.cpp`

```cpp
std::vector<DnsProbeItem> resolveHosts(const std::vector<std::string>& hosts, int timeoutMs, CancelToken* cancel) {
  std::vector<DnsProbeItem> items;
  items.reserve(hosts.size());
  for (const auto& host : hosts) {
    items.push_back(resolveHost(host, timeoutMs, cancel));
  }
  return items;
}
```

```cpp
const int code = getaddrinfo(host.c_str(), nullptr, &hints, &info);
```

TCP 逐个目标采样。`shared/cpp/core/TcpProber.cpp`

```cpp
std::vector<TcpProbeItem> probeTcpBatch(const std::vector<TcpTarget>& targets, int timeoutMs, CancelToken* cancel) {
  std::vector<TcpProbeItem> items;
  items.reserve(targets.size());
  for (const auto& target : targets) {
    items.push_back(probeTcp(target, timeoutMs, cancel));
  }
  return items;
}
```

```cpp
if (cancel != nullptr && cancel->cancelled()) {
  item.errorCode = "ERR_TIMEOUT";
  break;
}
double rtt = 0;
if (connectOnce(address, length, timeoutMs, cancel, &rtt, &errorCode)) {
  rtts.push_back(rtt);
}
```

## 6. 结果回到报告和界面

`promise.resolve` 在 JS 线程兑现。网关第 3 节的 `.then` 接住数组，巡检写入 `probes.dns` / `probes.tcp`，再交给 `buildReport`。`src/domain/capabilities/report/ReportBuilder.ts`

```ts
summary: {
  overallStatus: status,
  score: healthScore(input.ruleResults),
  counts,
},
facts: input.facts,
probes: input.probes,
```

`summary` 是健康分。DNS 和 TCP 的原文在 `probes`。store 把整份报告放进状态。`src/store/useInspectStore.ts`

```ts
const report = await runtime.orchestrator.run({
  repository: runtime.reports,
  onHealthyBaseline: item => runtime.memory.recordHealthy(item),
});
set({ report, running: false });
```

工作台只渲染健康分，以及 HTTP 探测的分段时间。`src/screens/WorkbenchScreen.tsx`

```tsx
const http = report?.probes.http[0];

{report.summary.overallStatus} · {report.summary.score}

{http ? <TimingBar dns={http.dnsDurationMs} tcp={http.tcpDurationMs} tls={http.tlsDurationMs} ttfb={http.ttfbDurationMs} /> : null}
```

`report.probes.dns` 和 `report.probes.tcp` 留在这份报告里，当前屏幕没有单独画出它们。

模块析构时取消在途任务并停掉线程池。`shared/cpp/turbomodule/NativeNetProbe.cpp`

```cpp
NativeNetProbe::~NativeNetProbe() {
  alive_->store(false);
  std::vector<std::shared_ptr<pocketinspect::CancelToken>> tokens;
  {
    std::lock_guard<std::mutex> lock(jobs_->mutex);
    tokens.swap(jobs_->tokens);
  }
  for (const auto& token : tokens) {
    token->cancel();
  }
  pool_.shutdown();
}
```
