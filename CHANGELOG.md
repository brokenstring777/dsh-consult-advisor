# Changelog

All notable changes to `dsh-consult-advisor` are documented here.

## 0.15.6 (2026-12-30)

### 兼容性前瞻加固与宿主契约守卫
- Cordis `0.4.1+` `serial/bail` 防护、`pilotPreset: 'cordis'` 别名兼容与 13 组宿主契约守卫（PR #96）：`index.js` 在 `agent/turn-stopping` 注册边界丢弃回调返回值、`src/tool-visibility.js` 的 `agent/created` 显式返回 `undefined`，避免未来误返 `false` 截断 Cordis `0.4.1+` `serial` 派发；`src/config.js` 的 `isPilotPreset` 与全仓 4 处调用点透传 `agent`，兼容 DSH `0.4.1+` 将 `'cordis'` 规范化为 `'standard'`（`DEFAULTS` 维持 58 键不变）；`scripts/check-host-contracts.mjs` 修复注释漏过滤（Nit 2）与派发调用收窄（Nit 1），补齐 `settings.section` 插槽校验并新增第 13 组 `agent-tool-registry`（`./pipeline` 导出与 `register`/`get`/`getAll`/`set`）。

### 运行时可靠性修复
- 决策日志状态白名单、收尾复核超时窗口与前端探活 404 分流（PR #97）：`src/decision-log.js` 将 `PRE_DISPATCH_STATUSES` 18 项单源展开并入 `LOG_STATUSES` 并补入 `advisor_failed`，修复写入/读回剥除 `status` 导致缺 `dispatched` 历史记录被误判为已派发而虚增日预算的缺陷；`src/final-review.js` 将请求计时从确认前 `beginTurnGuard` 迁至确认通过后的独立 `makePhaseSignal`，解耦确认与请求超时预算，并让请求超时自然落入可见失败分支（记 `finalOutcome: 'failed'`、落完整 `outputDiagnostics`、挂 `<failure kind="timeout">` 行）；`src/final-review.js`、`src/proactive.js`、`src/audit.js` 在作废分支保留原始 `response` 的 `outputDiagnostics`（含 `hostMaxTokens*` / `reasoningEffort*`）；统一 `src/audit.js` 与 `src/tool.js` 异常捕获的预算与固定失败模板口径；`client-src/catalog.js`、`client-src/i18n.js`、`client.js` 修复 `postProbe` 对结构化 HTTP 404（`session_not_found`）的透传与中英文提示，空体或非 JSON 才回落 `no_endpoint`。

### 门禁、观测脚本与文档清理
- `npm run check` 全覆盖与 `scripts/report.mjs` 口径校准（PR #98）：补齐 `package.json` `scripts.check` 漏检的 7 个受跟踪脚本/模块（75 → 82 项，含 `src/bounded-map.js`）并在 `tests/peer-deps.test.js` 加入防漏检离线守卫；`scripts/report.mjs` 统一按 `isDispatchedDecision` 计派发与早退、移除 `readRecords` 的主文件 `existsSync` 短路以兼容仅剩轮转分片时的读取、新增纯枚举 `dispatchConfig` 汇总 `reasoningEffort`/`reasoningEffortSource`/`hostMaxTokensSource`（非法值归 `unrecorded` 且不虚增有效计数），并仅在 `fallbacks > 0` 时渲染降级换路次数；修正 `scripts/market-sync.mjs` 头注释计数。
- 文档事实校准、站内断链清零与零引用死代码清理（PR #99）：同步 5 处现行支持声明的 `check:host` 组数（12 → 13）、更新 `docs/ROADMAP.md` 58 键与按对话自决口径、对齐 `docs/PUBLISHING.zh.md` 发布清单与 `peerDependencies`-only 依赖契约、更正 `README.zh.md` 设置页说明与 DSH 徽章、移除已删机制残留文案并修复全部 5 处站内断链；删除 12 项零引用死导出、3 处纯转发再导出及 5 项未导出内部死代码，并重建 `client.js`。

## 0.15.5 (2026-12-28)

### 兼容性与守卫增强
- DSH `v0.4.0-rc.1` 兼容适配与 5 组宿主契约守卫（PR #91）：`package.json` 与 `package-lock.json` 将 `engines.dsh` 及 `peerDependencies["@deepseek-ai/dsh-tools"]` 同步放宽至 `>=0.3.0-rc.1 <0.4.0-0 || >=0.4.0-rc.1 <0.5.0-0`（排除未验证的 `0.4.0-alpha.*` 与 `0.5.0+`）；`src/main-usage.js` 对齐宿主 `tokenUsage` v3（`assistant/attempt` 流含 `finish` chunk 时关闭替换槽，含相同四桶早退路径）；`index.js` 与 `src/dsh-go/host.js` 补监听 `llm/models-updated` 与 `credentials/record-updated` 并在卸载时释放 disposer；`scripts/check-host-contracts.mjs` 扩展为 12 组契约校验（含 Cordis `remote:<namespace>` + `normalizeServiceName` 过渡层检查与零依赖 SemVer 范围助手）；`client-src/entry.js` / `client.js` 保留点号键并补注 Cordis P19 过渡层；用户可见命令示例中的 `openai/o3` 替换为 `<provider>/<model>`；`.github/workflows/ci.yml` 新增 Node `24.22.3` 的 `check-node24` CI 作业。

### 修复与可观测性
- 多行未闭合引号凭据脱敏与行内反引号收口（PR #92）：`src/redaction.js` 将 `unclosed-tail-credential` 规则升级为逐行线性扫描（保留原始 `\r\n` / `\n` / `\r` 与行尾空白），封口工具输出尾行（如 `bytes=51` / `exit_code=0`）、多行提示词及 Markdown 代码块围栏前的漏报；对成对 Markdown 行内反引号片段内的非反引号未闭合引号在闭合反引号前收口，同时保证普通未闭合引号值内的字面反引号不提前截断漏密；调整 `SECRET_RULES` 顺序防止同行多段反引号跨界配对；新增合成夹具 `SYNTHETIC_TAIL_LITERAL_BT` / `SYNTHETIC_TAIL_PAIRED_BT` 及多行/端到端/ReDoS 线性回归单测。
- 决策日志记录实际 `reasoningEffort` 与解析来源（PR #93）：`src/advisor-client.js`、`src/output-integrity.js` 与 `src/decision-log.js` 在 `outputDiagnostics` 中补记白名单枚举 `reasoningEffort`（保留空串 `''` 区分适配器默认与历史未记录记录）与 `reasoningEffortSource`（`adapter_default` / `configured` / `fallback_undeclared` / `fallback_unsupported` / `unknown`），不新增 `DEFAULTS` 配置键（维持 58 键与冻结守卫不变），不改变调用与降档行为。

## 0.15.4 (2026-12-27)

### 修复与可靠性硬化
- 未闭合引号尾部凭据脱敏与拦截补盲（PR #88，P1-1）：`src/redaction.js` 新增高置信规则 `unclosed-tail-credential` 并接入 `SECRET_RULES`，覆盖常规长度文本物理末尾未闭合的凭据值（裸 `"`/`'`/`` ` ``、单层/双层转义引号、容器 `name/value` 校验 `classifyCredentialKey` 以及逆序 `value/name`）；逆序分支启用 `d` 标志以 `match.indices` 取精确值区间并去掉闭合引号前多余的 `(?<!\\)`，按开引号类型分派既有互斥原子，兼顾防漏检、防误吞已闭合短值、回归 #40 与 ReDoS 线性复杂度。
- 审阅行「忽略」竞态守卫与 404 语义分流（PR #88，P2-1 / P2-2）：`client-src/review-row.js` 补齐 `ignoreBusy` / `ignoreSeqRef` / `aliveRef` 与切会话清 `notice` 守卫；`client-src/catalog.js` 的 `postReviewAction` 对含非空 `status` 的结构化 404（如 `not_found` / `unknown_decision_id`）原样透传并显示专属中英文文案，空体或非 JSON 才回落 `no_endpoint`，并重建 `client.js`。
- 路由字段、Host 头校验与 Windows 解包目录自动发现（PR #88，P3-1 / P3-2 / P3-4）：`src/tool.js` 在未配置 `provider`/`model` 时返回空串而非字面 `'/'`；`src/http-route.js` 的 `isLoopbackHost` 改用 `new URL()` 严格校验回环主机与端口（拒绝 userinfo/路径/查询/列表/空白、`::ffff:*` 映射与规范化绕过，保留对端 `isLoopbackAddress`）；`scripts/check-host-contracts.mjs` 在 Windows 上优先探测含宿主包的 `resources\app\dsh` 并在 `--dsh-root` 少一层时给出路径提示。
- 文档与测试校准（PR #88）：`README.zh.md` 状态行同步至 `0.15.4`；`tests/privacy.test.js` 扫描上限夹具按真实阈值（`1 MiB` / `512 KiB`，裸参数 `~586 KiB`）放大并断言 `scanCappedItems > 0`；合成 P1-1 凭据字面量统一迁入 `tests/fixtures/synthetic-secrets.mjs` 以保持 gitleaks 清洁。

## 0.15.3 (2026-12-26)

### 新增能力与体验优化
- 桌面胶囊实时在途进度与用量摘要（PR #67）：`statsOf(sessionId)` 提前计算 `pending` 态 `activeRequests`；胶囊按需串行轮询只读元数据（`429` 退避、隐藏态暂停、停表清态），在途时展示阶段、路由与已等待秒数。
- 审阅失败人话化与一键恢复（PR #68）：补齐 8 类 `FAILURE_KIND` 中英短标签（PR #85 另补 `not_confirmed` / `未获确认`），保留 `data-advisor-review-failure-kind` 与 `title` 原始机器码；失败行提供独立的「降一档思考深度 / 测试连通 / 切换顾问模型」恢复动作区（绝不自动重发，与引用/忽略隔离）。
- 胶囊快捷入口与说明精简（PR #69）：精简三档协作模式与收尾复核说明；`/stats` 透传白名单 `audit` 元数据，胶囊新增「独立复核（`/advisor audit`）」一键子页与「临时会诊（`/advisor ask`）」零自动发送快捷入口。
- `/advisor` 全命令族精简中文化与按需诊断分层（PR #73）：默认输出 3 行紧凑中文状态与 1–2 行写命令短回执；新增 `/advisor diag`、`/advisor status --verbose` / `-v` 与 `/advisor help`，保留会话投影标记与机器协议标签。
- 零依赖 DSH 宿主契约自动校验脚本（PR #72）：新增 `scripts/check-host-contracts.mjs` 与 `npm run check:host`，可直接解析 Electron `app.asar` 与源码目录核验 7 组核心契约。

### 修复与可靠性硬化
- 桌面端转发 `POST` 省略 `Origin` 误拒与测活/确认文案细分（PR #85）：`TRUSTED_APP_ORIGIN_RE` 补入 `dsh-app://app`（含尾斜杠），`rejectIfUntrusted(ctx, req, peer)` 仅在 `peer.principal.kind === 'owner'` 且回环/Host/非 cross-site 校验通过时允许写请求省略 `Origin`，`registerProbeRoute`、`registerStatsRoute` 与 `registerReviewActionRoute` 透传第 3 参数 `peer`；拆分 `untrusted_request`、`route_not_allowed` 与上游 401/403 报错文案；`src/consent.js` 显式映射 `ASK_CANCELLED` -> `cancelled` 与 `NO_PROVIDER` -> `no_answerer`，审阅行补齐 `failureKindNotConfirmed`（`未获确认` / `Not confirmed`）。
- 独立复核终态文案统一与胶囊弹窗右对齐（PR #84）：`src/audit-protocol.js` 导出 `AUDIT_TERMINAL_LABELS` 与 `formatAuditTerminalLabel`，消除双重括号与英文原码泄漏（`/advisor diag` 保留原码）；胶囊弹窗改为优先右对齐胶囊并保留视口左右边距钳制。
- 性能、内存上限与边界可靠性收口（PR #77）：预算闸门按需读日额度与决策日志读侧指纹缓存；`sessionById` 仅索引 `state.meta` 恢复 `WeakMap` 回收；`audit` `inFlight` 按 `${sessionId}#${turn}` 去重；终审外层异常补记账与可见失败行；进程级 Map/Set 统一有界上限；`requestConsent` 按 `UserQuestionError.code` 精确分流；更新本地 HTTP 来源校验契约说明。
- 确认预览重排与 DSH `0.3.0-rc.5` 全部 54 项 `LLM_FAILURE_CODES` 闭合（PR #76）：确认预览将「本轮对话与图片哈希」置顶、「固定系统策略」后置；补齐 13 个请求/路由错误码归类并单列 10 个注册期内部码，`npm run check:host -- --strict` 达成 `7 pass, 0 warn, 0 fail`。
- 客户端与 DSH Go 体验对齐（PR #75）：桌面胶囊不再受全局 `configForms` 只读锁死；巡检失败行接入统一 `AdvisorReviewRow` 与一键恢复；`/stats` 白名单透传真实 `modelEfforts` 并在换模时清旧防串；DSH Go 面板 `pickerStep` 按会话隔离并读取真实思考档位。
- 第一批可靠性修复（PR #74）：移除 `probeAdvisorRoute` 硬编码 `maxTokens: 64` 并用 `sanitizeFailureCode` 保留机器码；在途进度句柄 `finally` 兜底与 15 分钟僵尸 TTL；`final-review` 通知补 `session.append` 同步重入退避；`/advisor ask` 异常补记账；修复 `/advisor diag` 统计括号错位。
- DSH `0.3.0-rc.5` 宿主契约对齐（PR #71）：「临时问一次」改用 `captureInsertion()` + `insertText()`（降级 `setDraft()`）；支持 `image/offload` 事件投影与 `originalDimensions` 白名单；`block-start` 对齐 `chunk.blockType` 与 `IMAGE_OFFLOAD_REQUIRED` 去图重试；对齐 `providerRetryAfterMs` 与大写 `LLM_FAILURE_CODES`。
- 脱敏 ReDoS 与二次复杂度封口（PR #70）：重写 `NATURAL_LANGUAGE_CN_PREFIX`、将 XML 截断尾扫描改为单趟索引、收窄 `UNICODE_KEY_PREFIX` 并消除 `UNCLOSED_CRED_ASSIGN_START_RE` 前缀重叠，新增独立 Worker 硬超时回归防线。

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
