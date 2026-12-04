---
name: pocketinspect-brief
description: 为 Pocket Inspect 编写或修改代码时强制使用中文 @brief 注释。在新增函数、类、文件，或用户提到注释、@brief、文档注释时使用。
---

# 中文 @brief 注释

本仓库的导出符号与文件头必须使用中文 `@brief`。标识符保持架构文档中的英文名称。

## 文件头

每个源文件开头：

```ts
/**
 * @file src/domain/agent/runner/DiagnosticAgentRunner.ts
 * @brief 事件驱动的排障主循环。
 */
```

`@file` 使用仓库内相对路径。`@brief` 只用一句话说明职责。

## 函数、类与方法

```ts
/**
 * @brief 按 32 毫秒窗口合并 SSE 文本块。
 * @param chunk 新到达的文本。
 * @returns 已经收齐的事件。
 */
```

要求：

- `@brief` 使用中文，说明意图，不复述函数名。
- 有参数时写 `@param`，有返回值时写 `@returns`，说明同样使用中文。
- 不写无信息量的注释，例如“设置变量”。
- 类型、错误码、工具名、协议名保持英文，例如 `ERR_LLM_ORIGIN_MISMATCH`、`resolve_dns`。

C++、Kotlin、Swift 使用同一套标签。Kotlin 用 KDoc，Swift 用 `///` 或块注释，但必须包含 `@brief`。

## 不要

- 不要把动态时间、密钥或用户数据写进注释示例。
- 不要用英文整句代替 `@brief`。
- 不要在 `src/domain/` 的注释里建议引入 LangChain、向量库或自有后端。
