> 文档语言口径（D3）：**中文版为权威文档**；英文 README/DESIGN/PUBLISHING/ROADMAP 只保留简明概览并指向本中文文档，不再逐段双语同步。

# 路线图

[English](ROADMAP.md) · [简体中文](ROADMAP.zh.md)

这个插件的方向：**让任何模型组合都能拥有一位独立顾问**，并且这条链路安全、可控、可被社区接手。

## 已在做的

- **当前已改为按对话自决**：新对话默认关闭、无模型、默认会诊 `breakthrough`；胶囊单页负责本对话的开关、顾问模型、协作模式、思考深度与 `finalReview`（本对话开关、默认关闭、全局值不静默派发）；设置页 0.15.0 精简为四项全局高级配置（外发前确认、脱敏、隐私档位、决策日志）并恢复 `settings.section` 注册，不再承担对话级配置或统计展示；`/advisor` 裸命令只读，`/advisor on|off` 只开关本对话。全局硬刹车已删除，旧会话 fail-closed 迁移。`fallbackRoute` 已于 0.15.0 移除，不再换路重试；`confirmBeforeSend` 新装代码默认与补丁一致为 `false`（常规单包默认静默脱敏外发，手动开启后逐次预览；`/advisor audit` 始终强制确认）。
- 三档协作模式：节点把关、疑难会诊、定时巡检。
- **收尾复核（初答可能已显示）**（对应上游 0.8.5）：回合收尾时宿主确定性地请顾问复核一次，有建议就交回主模型补充或改写回复；无必改硬伤（`NO_CONCERNS`）时默认静默。
- **审阅专用提示词族**：审阅与工具询问分成两套提示词；中途审阅与收尾复核共用同一段逐字不变的 system prompt，阶段说明写在转录之后（保住 provider 前缀缓存）。
- 对话上下文（按字节预算裁剪、`compact` 可压缩早期只读输出）+ 工具调用参数外发，统一脱敏与凭据策略。
- 顾问无工具调用边界：默认走标准无工具 LLM 路由（`tools: []` 与 `tool-call` 硬拦截）；第三方 CLI 桥接插件的沙箱与重试由其自身负责。
- 跨厂商多模态降级、连通性测活、轻量运行统计。
- **决策日志**：每次介入的元数据落盘（只记次数、耗时、Token 与建议哈希，不记正文），可跨会话汇总。
- **采纳推断**：送达之后主模型做了什么，决定这条建议算不算数（写类操作 / 收尾审阅后的改写 / 未观察到信号）。
- **预算闸门**：会话内与每日的次数上限，越线持续停发并在状态面板提示。
- **效果报告**：`npm run report` 读出 NO_CONCERNS 率、送达率、p50/p90、单建议成本、采纳率与终审增量。
- **严重度分级**（0.8.3）：结构化 findings，只让 blocker/concern 打回重写。
- **错误兜底链**（0.9.0；`fallbackRoute` 换路已于 **0.15.0 移除**）：0.9.0–0.14.x 曾在限流 / 5xx / 路由不可用时换一条用户显式配置的路由重试一次；0.15.0 起单包失败仅派发一次、不再换路。每次失败仍有可判定的 `failureKind` 与「本轮没有给出意见」的可见文案。
- **审阅行动作**（0.9.0）：审阅行的「忽略」把用户明确表态写回决策日志，「引用到输入框」仍是纯客户端行为。
- **隐私档位与图片闸门**（0.9.0）：`privacyTier=summary` 只发用户与助手的文字轮次；图片有总开关、张数上限与单图体积上限。
- **截断可见性**（0.9.0）：单条消息 / 工具参数 / 锚点被截、整条被省略、改稿被截，都会在载荷或结果里明说，不再静默。
- **显式独立复核与可靠性收敛**（0.10.0）：新增 `/advisor audit` 显式盲审通道（确定性首尾+本轮证据包、强制整包确认预览、未决分歧可见与无效回执拦截）；统一真实派发预算计数（单进程范围）与评测指标口径。
- **动态上下文预算、证据覆盖与输出截断治理**（0.11.0）：以按请求容量预算替代固定单条硬截、引入冻结证据清单与注水法分配、受控显式多批分块以及可配置的输出截断可见性。（历史：多批分块、综合调用与 `multiBatchEnabled` 等三键已于 0.15.0 PR 3 整体移除，工具通道只走单包路径，保留单包动态预算、预算优先保真、覆盖率摘要与输入截断提示。）
- **DSH 0.3.x 适配与终审可靠性收敛**（0.12.0）：完成 DeepSeek Harness 0.3.x 运行时适配，收敛双通道终审交付边界与采纳判定，并补全思考模型动态输出预算与诊断提示。
- **0.15.6 已落地（PR #96–#99）**：前瞻加固 Cordis `0.4.1+` `serial/bail` 返回值防护、`pilotPreset: 'cordis'` 别名兼容与 13 组宿主契约守卫（含 `settings.section` 与 `agent-tool-registry`）；补全 `decision-log` 状态白名单修复历史前置拦截记录派发误判、重构 `finalReview` 确认与请求超时分离并恢复超时可见失败行、对齐五通道作废分支 `outputDiagnostics` 透传与异常预算口径、修复 `postProbe` 结构化 404（`session_not_found`）；补齐 `npm run check` 82 文件全覆盖与守卫单测、`report.mjs` 统一 `isDispatchedDecision` + 轮转分片读取 + `dispatchConfig` 汇总；校准文档事实、清零 5 处站内断链并清理 20 处零引用死代码。
- **0.15.5 已落地（PR #91–#93）**：完成 DSH `v0.4.0-rc.1` 兼容适配（`engines.dsh` 与 `@deepseek-ai/dsh-tools` peer 同步放宽至 `>=0.3.0-rc.1 <0.4.0-0 || >=0.4.0-rc.1 <0.5.0-0`、对齐 `tokenUsage` v3、补监听 `llm/models-updated` 与 `credentials/record-updated`、清理示例 `openai/o3`、补齐 `check-host-contracts.mjs` 12 组契约守卫与 Node `24.22.3` `check-node24` CI）；`src/redaction.js` 将 `unclosed-tail-credential` 升级为逐行线性扫描并收口 Markdown 行内反引号边界（防漏报、防过吞、防提前截断）；`outputDiagnostics` 与决策日志新增白名单枚举 `reasoningEffort` / `reasoningEffortSource`（`DEFAULTS` 保持 58 键不变）。
- **0.15.4 已落地（PR #88）**：新增高置信 `unclosed-tail-credential` 规则封口常规长度末尾未闭合凭据泄露（覆盖容器 `name/value`、逆序 `value/name` 与按开引号分派的互斥转义原子）；修复审阅行「忽略」竞态与结构化 404（`not_found` / `unknown_decision_id`）语义分流；`tool.js` 未配路由不再输出 `'/'`、`isLoopbackHost` 严格 URL 校验、`check:host` win32 自动发现解包目录 `resources\app\dsh`；校准 `privacy.test.js` `1 MiB` / `512 KiB` 截断覆盖并收敛合成凭据夹具。
- **0.15.3 已落地（PR #67–#77、#84、#85）**：桌面胶囊实时在途进度与用量摘要、审阅失败人话化与一键恢复（含 `not_confirmed` / `未获确认`）、`audit` / `ask` 快捷入口、`/advisor` 全命令族精简中文化与 `/advisor diag`、零依赖宿主契约校验脚本 `npm run check:host`；修复桌面端转发 `POST` 省略 `Origin` 误拒（`dsh-app://app` + `owner` peer 透传）及测活/确认错误细分、独立复核终态文案双重括号与胶囊弹窗右对齐、脱敏 ReDoS 与二次扫描、DSH `0.3.0-rc.5` 宿主契约对齐与 54 项 `LLM_FAILURE_CODES` 闭合、性能/内存上限/边界可靠性收口、DSH Go 按会话隔离与真实思考档位对齐、确认预览顺序优化及多批可靠性修复。
- **0.15.2 已落地（PR #54–#64）**：`/advisor ask <provider>/<model> [--effort <level>] <焦点>` 单次临时强顾问路由（零状态污染、只读回显）；`/advisor audit [general|security|architecture|release]` 命令行领域检查清单（仅 `stage` 尾注、`checklist_incomplete` 护栏）；顾问侧只读追问 / 证据补交轻协议 `[NEED_EVIDENCE]`（非 `summary` 档最多 3 条、零工具零自动续跑、`decisions.jsonl` 零正文）；桌面胶囊与 DSH Go 双面板一键「测试连通」（0ms 派发 `/advisor test`、空回复不假绿）；高频 Provider 思考块纯计数观测与未闭合思考链护栏、429 `Retry-After` 提取与多通道空正文排查、单包 `tool-call` 硬拦截；O1/O8/`stuck-nudge-v2` 观测与轮转分片读取；修复 #61 图片附件宽高白名单与机器码 `failureCode` 安全透传、DSH `0.3.0-rc.5` 宿主契约 P0/P1 修复（胶囊命令失败可见、真实 `resolveModelInfo` 推理门禁与切模型清退、纯文本模型多模态感知、`UNSUPPORTED_CONTENT` 去图重试、DSH Go 2500ms 目录超时与 `guardAsync`），以及移除第三方 `antigravity` 私有路由契约与 3 键耦合（`DEFAULTS` 收敛至 58 键，保留轻量 `agy_tool` 拆包）。
- 零依赖模块化前端 + 完整离线单测。

## 宿主版本支持策略（DSH 0.3.x / 0.2.x）

- **`0.12.x` / `0.13.x` / `0.14.x` / `0.15.x`（`main` 分支，当前 npm `latest` 为 `0.15.6`）**：面向 DeepSeek Harness `0.3.x` 与 `0.4.0-rc.1+`（`0.15.5+` 的 `engines.dsh` 为 `>=0.3.0-rc.1 <0.4.0-0 || >=0.4.0-rc.1 <0.5.0-0`，已在 `0.3.0-rc.3`、`0.3.0-rc.5` 与 `0.4.0-rc.1` 隔离冒烟及本机实机验证核心链路；未验证的 `0.4.0-alpha.*` 与 `0.5.0+` 除外），适配局部 `AgentToolRegistry`、`remote.models.catalog()`、Cordis `AggregateError` 事件语义与 `sessionProjections.getProjections()`；`0.12.0` 为该线首个正式版，`0.13.0` 引入会话级覆盖与配置面收口，`0.14.0` 引入可用性修复、胶囊双 Tab 与全局关闭守卫，`0.15.0` 落地每对话单独配置与默认关、插件层不设输出默认上限、`finalReview` 本对话开关、移除 `fallbackRoute`、胶囊重做与精简设置入口，以及修复 #40 脱敏正则回溯卡死；`0.15.1` 已落地 O1 会诊静默门/严重度过滤、O8 纯文本长答终审、DSH Go 双面板直连对话真实生效态与思考深度/协作模式控制，以及 MiniMax Code 兼容恢复。`0.15.2` 精炼摘要：`/advisor ask` 单次临时强顾问路由、`/advisor audit` 领域检查清单、`[NEED_EVIDENCE]` 只读追问轻协议、桌面与 DSH Go 一键测活、O1/O8 徽标、Provider 思考块与 429 `Retry-After` 硬化、观测脚本适配与轮转分片读取、修复 #61 图片附件宽高与机器码 `failureCode`、DSH `0.3.0-rc.5` 宿主契约 P0/P1 修复，以及移除第三方 `antigravity` 私有契约与 3 键耦合（`DEFAULTS` 收敛至 58 键）。`0.15.3` 精炼摘要：胶囊实时进度与 failure 恢复、`audit`/`ask` 快捷入口、精简中文 `/advisor` 与 `diag`、零依赖 `check:host`、DSH `0.3.0-rc.5` 宿主契约与 54 码闭合、脱敏 ReDoS 封口、性能与内存边界收口、终态文案统一与弹窗右对齐，以及桌面端转发 `POST` 省略 `Origin` 放行与测活/确认错误细分。`0.15.4` 精炼摘要：未闭合引号尾部凭据脱敏与拦截补盲、审阅行「忽略」竞态守卫与结构化 404 分流、`tool.js` 空路由/`isLoopbackHost` 严格解析、`check:host` 解包目录自动发现，以及扫描上限与合成凭据夹具校准。`0.15.5` 精炼摘要：DSH `0.4.0-rc.1` 兼容适配与 12 组契约守卫、Node `24.22.3` CI、多行未闭合引号凭据脱敏与行内反引号收口，以及决策日志记录 `reasoningEffort` / `reasoningEffortSource`。`0.15.6` 精炼摘要：Cordis `0.4.1+` `serial/bail` 防护与 13 组宿主契约守卫、`decision-log` 状态白名单与 `finalReview` 超时可见性修复、`postProbe` 404 语义分流、`npm run check` 82 文件全覆盖与 `report.mjs` 口径/汇总增强，以及文档校准与零引用死代码清理。
- **`0.11.x`（DSH `0.2.x` 维护线）**：继续服务 DeepSeek Harness `0.2.x`（`>=0.2.2-rc.1 <0.3.0-0`）现役用户，承接必要稳定性、安全与观测修复；`0.11.4` 为最后一个兼容 0.2.x 的版本。`0.12.x` 不支持 DSH 0.2.x。
- **旧线维护期复核**：待 DSH `0.3.0` 正式稳定版发布后 30 天复核 `0.11.x` 维护窗口与归档节奏。

## 明确推迟（不在 0.12.0）

- 独立复核 A2 两段核对对照、领域模板、按风险自动触发与 R/S 评分正式启用、跨谱系严格验证、多进程原子共享账本、默认协作模式改 `breakthrough`（定位问题单独决策）。

## 接下来（按优先级）

| 优先级 | 事项 | 说明 |
|---|---|---|
| 高 | 更多 Provider 适配 | 让更多模型路由能稳定当顾问，尤其是那些默认带工具的路由；主干已完成思考块与 429 `Retry-After` 硬化，仍待更多真实路由实测 |
| 高 | 顾问效果基线 | 用 `evaluation/samples-v3.json` 建一套长期指标：独立发现率、复述率、漏报率、p90 延迟、人工采纳率 |
| 中 | 顾问侧的会话内追问 | 只读追问 / 证据补交轻协议 `[NEED_EVIDENCE]` 已在主干落地（最多 3 条、零工具、不自动续跑）；A2 两段核对请求与更完整的会话内追问仍在后续 |
| 中 | 显式独立复核 A2 核对与风险排队 | 领域检查清单模板已通过 `/advisor audit <template>` 落地；A2 两段核对请求、跨谱系自动证明与按风险自动排队尚未实现 |
| 中 | 策略编排 | 允许一个会话里混用多档策略（例如前半程节点把关、后半程疑难会诊） |
| 中 | 更多语言 | 界面文案与文档的英文完善；补日语、德语等 locale |
| 低 | 团队模式 | 一个会话挂多个顾问（不同厂商），主模型自行取舍 |
| 低 | 本地模型顾问 | 支持纯本地部署的模型作为顾问（隐私敏感场景） |

## 明确不做

- **不给顾问加工具。** 顾问只出文字建议；一旦它能动手，「独立复核」就变成了「另一个执行者」，本插件的意义就没了。
- **不做静默上传。** 顾问对话一律走已有的脱敏管线，且始终可关。
- **不做自动迭代改进**（`src/refinement.js` 已按 D7 删除，旧 `refineEnabled` / `refineThreshold` / `maxRefinements` 三键随 PR 3 移除并静默忽略）。在没有真实评价集证明净收益之前不恢复。

## 怎么参与

看 [CONTRIBUTING.md](../.github/CONTRIBUTING.md) 的「想帮忙但不确定从哪下手」。上表里任何一项都可以拆成小 issue 认领。
