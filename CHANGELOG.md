# Changelog

All notable changes to `dsh-consult-advisor` are documented here.

## 0.15.2 (2026-12-26)

### 新增能力
- 单次临时强顾问路由 `/advisor ask <provider>/<model> [--effort <level>] <焦点>`（支持 `-e`、`--effort=`、`none -> off`）：不写入本对话开关、模型/策略/思考深度与全局配置，状态与会话投影零污染；关闭态也可显式点名，但拒绝与主模型同路由。完整复用外发脱敏、确认预览、预算守卫与标准无工具 LLM 路由（`tools: []` 与工具调用硬拦截），只读回显不调用 `agent.inject()`。
- `/advisor audit` 二期领域检查清单模板：支持 `/advisor audit [general|security|architecture|release]`（含 `on` / `mark` 形态，`pending` 态可原地切模板）；`security` / `architecture` / `release` 各 5 项检查清单注入 `stage` 尾注槽位，不触碰 system prompt 前缀且受改稿 `requiredTail` 保护；漏报必检项自动补齐 `unknown (omitted by advisor)` 并标记 `checklist_incomplete`。
- 顾问只读追问 / 证据补交轻协议（`[NEED_EVIDENCE]`）：非 `summary` 档允许在回复末尾附最多 3 条结构化只读证据追问（`target` / `why` / `check`），顾问仍零工具且绝不自动续跑；与 O1 严重度门限联动、不静默吞掉，在工具结果与 DSH Go 工具卡结构化呈现，`decisions.jsonl` 零正文落盘。

### 界面与 DSH Go 手机端
- 桌面端输入框胶囊主屏新增「测试连通」一键原位测活（关闭顾问亦可测活；切换模型/思考深度或关闭弹窗时自动复位；7 级可读失败映射与 `Retry-After` 展示）；DSH Go `advisor-model` 与 `advisor-stats` 双面板同步新增「测试连通」，以 0ms 同步派发 `/advisor test` 并严守 3 秒桥接超时。
- B3 审阅反馈细节微调：工具结果与 DSH Go 卡片克制展示 O1 过滤掉的 `[nit]` 条数；终审折叠行按需展示 `纯文本复核`（O8）与 `已滤 N 条 nit`（O1）轻徽标，不改变 120 字符 `summary` 格式，历史消息零渲染。

### Provider 适配硬化与护栏
- 思考流块（`reasoning-delta` / `thinking-delta` / `block-start|end`）纯计数观测与前导 `<think>` / `<thinking>` 剥离；未闭合思考链撞输出上限时清空可见正文并标记 `unclosedThinking`，杜绝半截思考链被当建议或送入 `audit` JSON 解析；零思考链原文写入日志。
- 单包原子 `tool-call` 流事件硬拦截，进一步加固零工具契约。
- 429 限流提取 `Retry-After`（秒 / 毫秒 / 时长 / HTTP-date / 响应头，夹紧 `[1, 3600]`）与限流消息精准分类；统一 `tool` / `final-review` / `proactive` / `audit` / `advisor-ask` 五通道空正文排查提示；修复 `probeAdvisorRoute` 空回复假绿问题。

### 宿主契约修复与去耦合
- 修复 #61：图片块白名单 `sanitizeImageBlock` 保留正安全整数 `attachment.width` / `attachment.height`（适配 DSH `0.3.0-rc.5` 附件校验，继续剥离 `path`/`name`/`alt`/`exif`/`url`/`caption` 等元数据）；新增严格机器码正则白名单 `sanitizeFailureCode`，全通道在决策日志与失败提示透传 `failureCode`（严守零自由正文红线，绝不回显或落盘 `failure.message`）。
- 修复 DSH `0.3.0-rc.5` 宿主契约 P0/P1：桌面胶囊命令执行补齐业务失败判定与告警横幅（失败不误切回主屏）；推理档位门禁与 `/advisor` 切模型统一走 `resolveModelInfo`（`readModelMetadata`），切模型时自动清退不兼容旧思考深度；保留 `inputModalities` 识别纯文本模型主动剥图、标 `images_missing` 并切至 `NO_IMAGE_REVIEW_RULE`，去图重试白名单加入 `UNSUPPORTED_CONTENT`；DSH Go `refreshCatalog` 补齐 2500ms 超时保护与并发去重，async 回调增加 `guardAsync` 降级兜底；桌面胶囊过滤非枚举思考深度档位；全局 `reasoningEffort` 归一小写枚举，`probeRoute` 优先使用会话级 `reasoningEffort`。
- 移除对第三方 `dsh-agy-link`（`antigravity`）的私有路由契约、观测器（`src/route-observer.js`）与 `routeContract` / `routeTransport` / `routeSandbox` 三键：`DEFAULTS` 由 61 键收敛至 58 键（活跃 25 键 / 兼容 33 键），旧配置携带时静默忽略、不报错；继续保留轻量 `agy_tool` 拆包兼容与原生 `tool-call` 硬拦截。

### 观测脚本
- `scripts/report.mjs` 新增 O1 分通道 `[nit]` 过滤统计（`severity.byChannel`）、O8 纯文本长答终审统计（`textOnlyFinalReview`）与 `stuck-nudge-v2` 轻摘要（`--version` 过滤时标注 `unscopedByVersion`）。
- `scripts/observe-nudges.mjs` 新增独立的 `stuck-nudge-v2` 汇总块（不污染冻结的旧 T0 观察队列），并改为复用 `createDecisionLog().readAll()` 合并读取轮转分片。

## 0.15.1 (2026-12-24)

### 行为与配置
- 原子开启：单条命令即可锁定本对话的顾问模型、策略与思考深度，重启后不漂移。
- 统一 `confirmBeforeSend`：新装默认与代码默认均为 `false`，常规单包默认静默脱敏外发；`/advisor audit` 仍强制确认。
- 移除多批分段审阅（`multiBatch`）及 9 个废弃/退役配置键（`multiBatchEnabled`、`maxBatchesPerReview`、`maxChunkRetries`、`refineEnabled`、`refineThreshold`、`maxRefinements`、`maxInputTokens`、`auditDepth`、`auditTemplate`）；`DEFAULTS` 由 70 个减至 61 个键，旧配置静默忽略、不报错。

### 界面与 DSH Go 手机端
- DSH Go `advisor-model` 与 `advisor-stats` 面板接入当前对话真实生效态，直接下发会话级 `/advisor` 命令。
- 手机端主屏补齐「协作模式」切换与完整思考深度档位（含 `off` / `max`，优先按模型声明的子集）。
- 主模型与顾问同路由开启时，桌面端胶囊外层状态点转黄并提示，手机端双面板同步显示告警。
- 修复 `client-src/i18n.js` 中 `capsuleLabel`，清理 220 对废弃词条（`client.js` 体积缩减约 17.7%）。

### 兼容与护栏
- 恢复 `proactive` 显式模式下的短回合收尾补审兜底，补齐 MiniMax Code 看图/无图提示词规则。
- `breakthrough` 非 `final` 工具通道接入 O1 静默门、严重度过滤与防退化采纳护栏。
- O8 纯文本长答回合（含仅调用 `todo_write` 的纯文本回合）支持显式开启 `finalReview` 后的收尾复核。
- `parseRouteText` 拒绝字面 `<provider>/<model>` 尖括号占位。

### 文档与打包
- 同步 `README.zh.md`、`README.md`、`docs/DESIGN.zh.md`、`docs/CONFIG-TIERS.zh.md`、`locale/*.json` 与安全策略文档。
- `package.json` 的 `files` 补入 `docs/DETAIL.md` 与 `docs/DETAIL.zh.md`。

## 0.15.0 (2026-12-24)

### 行为变化
- 默认不开启：每个对话默认关闭顾问，不自动继承其他对话或全局启用状态。
- 新对话会预填上次选择的模型/策略/思考深度等偏好，但仍需手动开启。
- 每对话单独配置：开关、顾问模型、协作模式、思考深度与收尾复核均按对话生效。
- 旧对话升级后按 fail-closed 处理，需要重新开启一次。
- 插件层不设输出默认上限：未显式配置 `maxOutputTokens` 时不下发 `maxTokens`，并如实记录宿主实际生效的 `hostMaxTokens` / `hostMaxTokensSource`。
- `finalReview` 改为本对话开关，默认关闭。
- 已删除 `fallbackRoute` 降级路由功能。

### 界面
- 输入框顾问胶囊重做为纯图标 + 状态点，点击展开单页配置面板（不再跳转设置页）。
- 支持按对话选择思考深度（推理强度档位保持上游英文档位名）。
- 设置界面精简为四项全局高级项入口：外发前确认、脱敏、隐私档位、决策日志。

### 触发
- 卡住提醒 v2：双通道阶梯提醒，不强制调用顾问，并修正已关闭事件不会误归因后续顾问调用。

### 修复
- 修复 #40：Unicode 凭据脱敏正则与键值/URI 正则存在灾难性回溯导致阻塞 DSH 主线程的问题。
- 修复迁移后旧会话胶囊点击无效的问题。
- 修复工具可见性时序问题。

### 宿主范围
- 支持 DSH 0.3 线（`engines.dsh`: `>=0.3.0-rc.1 <0.4.0-0`）。
- DSH 0.4 alpha 兼容不在本版承诺内。
