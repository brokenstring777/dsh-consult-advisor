# Changelog

All notable changes to `dsh-consult-advisor` are documented here.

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
