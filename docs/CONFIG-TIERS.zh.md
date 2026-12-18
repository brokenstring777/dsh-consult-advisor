# 配置分档（0.12.1）

> 本文件是 0.12.1 观察期的配置分档记录：**只标不删，不新增配置项，不改默认策略与 finalReview 默认**。
> 71 项 = `src/config.js` 中 `DEFAULTS` 的全部键；机器可读来源见 [config-tiers.json](config-tiers.json)。

## 总览

| 档位 | 数量 | 说明 |
|---|---:|---|
| 保留——有界面 / 明确场景 | 30 | 用户可直接在设置页/原生表单操作，或对应明确的高级使用场景；本轮不改行为。 |
| 保留——内部边界 | 26 | 不面向普通用户，但承担超时、预算、隔离、轮转、单派发契约等运行边界；本轮保留。 |
| 冻结成常量（仍接受旧键） | 2 | 值固定为常量，配置里写旧键仍可解析（不报错），但不改变行为；本轮不删除键。 |
| 标弃用（仍读不删） | 9 | 旧上限四项与不产生提醒信号的卡住阈值；标弃用并从新配置引导中淡出，但归一化仍读取以兼容旧配置。 |
| 冻结待定 | 4 | 无真实收益证据前保持默认关闭/冻结；观察期不改默认，不删键，待后续专项评审。 |
| **合计** | **71** | 与 DEFAULTS 键数一致 |

## 分档明细（折叠）

<details>
<summary><b>保留——有界面 / 明确场景</b>（30 项）— 用户可直接在设置页/原生表单操作，或对应明确的高级使用场景；本轮不改行为。</summary>

| # | 配置键 | 默认值 | 理由 |
|---:|---|---|---|
| 1 | `enabled` | `false` | 设置页与 /advisor 的总开关，最核心的可控入口。 |
| 2 | `pilotPreset` | `""` | 明确场景：没有 agent preset 的部署（如 SDK profile）用空串表示不按 preset 筛选。 |
| 3 | `route` | `""` | 设置页顾问模型选择器写入的组合路由；与 provider/model 归一化并在冲突时给出警告。 |
| 4 | `provider` | `""` | 顾问路由 provider；设置页联动写回、状态/冲突诊断与接口调用都要读。 |
| 5 | `model` | `""` | 顾问路由 model；设置页联动写回、状态/冲突诊断与接口调用都要读。 |
| 6 | `reasoningEffort` | `""` | 设置页推理强度选择；留空走适配器默认。 |
| 7 | `strategy` | `"minimax"` | 设置页三档协作模式（节点把关/疑难会诊/定时巡检）。 |
| 8 | `reviewEverySteps` | `10` | 设置页定时巡检间隔（1–100 步）。 |
| 9 | `scope` | `"all"` | 设置页生效范围（全部/仅指定主模型）。 |
| 10 | `mainModels` | `[]` | 设置页指定主模型清单，与 scope=selected 配合。 |
| 11 | `modelContextWindow` | `0` | 明确场景：用户可为上下文窗口未暴露的路由显式声明窗口；0 表示读目录/保守估算。 |
| 12 | `contextStrategy` | `"smart"` | 明确场景：上下文覆盖策略 economy/smart/complete，与三档模式解耦。 |
| 13 | `confirmBeforeSend` | `true` | 设置页『外发前确认』开关，默认开启的外发闸门。 |
| 14 | `redactBeforeSend` | `true` | 设置页『脱敏』开关，外发前机器标识/凭据处理总闸。 |
| 15 | `secretPolicy` | `"mask"` | 设置页『凭据处理』：mask 打码继续 / block 整包拦截。 |
| 16 | `contextMode` | `"full"` | 明确场景：full/compact 上下文构造模式，仍被归一化与状态展示读取。 |
| 17 | `privacyTier` | `"full"` | 设置页隐私档位：full 完整转发 / summary 只发文字轮次。 |
| 18 | `outboundImagesEnabled` | `true` | 设置页『外发图片』总开关。 |
| 19 | `maxOutboundImages` | `4` | 设置页一次外发图片张数上限（0=不限）。 |
| 20 | `maxOutboundImageBytes` | `1048576` | 设置页单张图片体积上限（默认 1 MB）。 |
| 21 | `reviewProfile` | `"general"` | 明确场景：general 通用复核 / security 追加安全审计清单。 |
| 22 | `fallbackRoute` | `""` | 明确场景：主路由限流/5xx/不可用时用户显式配置的降级路由（留空不降级）。 |
| 23 | `finalReview` | `true` | 设置页『收尾复核』开关，默认开启；本轮不改默认。 |
| 24 | `finalReviewInterimMode` | `"skip"` | 明确场景：中途汇报回合 skip 跳过 / review 按阶段巡检口径审。 |
| 25 | `finalReviewProactiveFallback` | `true` | 明确场景：定时巡检模式下回合早停时补一次收尾复核。 |
| 26 | `auditPolicy` | `"explicit"` | 显式独立复核总策略（explicit 显式触发 / off 关闭），也只有这两个已实现口径。 |
| 27 | `auditFamilyPolicy` | `"prefer_different"` | 显式独立复核谱系策略（prefer_different 优先不同家族 / require_verified_different 无法核实即拒绝外发）。 |
| 28 | `decisionLogEnabled` | `true` | 设置页『决策日志』开关，默认开启。 |
| 29 | `budgetMaxCallsPerSession` | `0` | 设置页会话内调用次数上限（0=不限）。 |
| 30 | `budgetMaxCallsPerDay` | `0` | 设置页每日调用次数上限（0=不限）。 |

</details>

<details>
<summary><b>保留——内部边界</b>（26 项）— 不面向普通用户，但承担超时、预算、隔离、轮转、单派发契约等运行边界；本轮保留。</summary>

| # | 配置键 | 默认值 | 理由 |
|---:|---|---|---|
| 31 | `maxResponseBytes` | `32768` | 顾问正文本地字节硬上限（4KiB–128KiB），防止本地输出无限膨胀。 |
| 32 | `maxBatchesPerReview` | `6` | 多批审阅的批数内部边界（1–16），只在 multiBatchEnabled 时生效。 |
| 33 | `maxChunkRetries` | `1` | 单批失败补发次数内部边界（0–3），控制重试放大。 |
| 34 | `maxFocusCodePoints` | `2048` | focus 文本上限的内部边界（256–8192），超限显式拒发并回报码点数。 |
| 35 | `confirmationTimeoutMs` | `900000` | 确认预览等待超时的内部边界，超时按未确认处理。 |
| 36 | `requestTimeoutMs` | `600000` | 单次顾问请求超时的内部边界。 |
| 37 | `proactiveTimeoutMs` | `120000` | 定时巡检独立超时边界，避免 pre-step 长时间阻塞主循环。 |
| 38 | `maxConcurrentPerProfile` | `2` | 每 profile 并发上限的内部边界，防止顾问调用堆积。 |
| 39 | `maxConsultationsPerTurn` | `4` | 单轮咨询次数上限的内部边界。 |
| 40 | `breakthroughMaxPerTurn` | `2` | 疑难会诊模式单轮咨询上限的内部边界。 |
| 41 | `strictPhaseContract` | `false` | phase/focus 阶段契约的兼容边界：false 兼容旧调用，true 严格拦截缺失项。 |
| 42 | `requireOwnerSource` | `true` | 独立复核证据包要求来源归属校验的内部边界。 |
| 43 | `routeContract` | `"single-dispatch"` | 单次派发契约的内部适配边界，默认拒绝已知会二次派发的适配器。 |
| 44 | `routeTransport` | `""` | antigravity 传输选择的内部适配边界（single-dispatch 下要求 cli）。 |
| 45 | `routeSandbox` | `false` | 顾问路由沙箱开关的内部适配边界。 |
| 46 | `finalReviewTimeoutMs` | `300000` | 收尾复核超时的内部边界。 |
| 47 | `finalReviewMaxPerTurn` | `2` | 收尾复核单轮次数上限的内部边界。 |
| 48 | `auditTimeoutMs` | `100000` | 独立复核通道超时的内部边界。 |
| 49 | `auditMarkTtlMs` | `1800000` | 显式 audit 登记标记有效期（默认 30 分钟）的内部边界。 |
| 50 | `decisionLogPath` | `""` | 决策日志路径内部边界；测试/合成脚本靠它强制隔离，断言不是全局日志。 |
| 51 | `decisionLogMaxBytes` | `1048576` | 决策日志按字节轮转的内部边界。 |
| 52 | `decisionLogMaxFiles` | `3` | 决策日志保留历史文件数的内部边界。 |
| 53 | `budgetMaxTokensPerSession` | `0` | 会话内 token 预算内部边界（0=不限），由预算闸门读取。 |
| 54 | `budgetMaxTokensPerDay` | `0` | 每日 token 预算内部边界（0=不限），由预算闸门读取。 |
| 55 | `stuckConsecutiveErrorsThreshold` | `2` | 有提醒信号的卡住阈值：连续失败达到阈值才生成 consecutive_errors 提醒候选；本轮冻结默认值。 |
| 56 | `stuckTestFailuresThreshold` | `2` | 有提醒信号的卡住阈值：自测失败达到阈值才生成 test_failures 提醒候选；本轮冻结默认值。 |

</details>

<details>
<summary><b>冻结成常量（仍接受旧键）</b>（2 项）— 值固定为常量，配置里写旧键仍可解析（不报错），但不改变行为；本轮不删除键。</summary>

| # | 配置键 | 默认值 | 理由 |
|---:|---|---|---|
| 57 | `auditDepth` | `"blind"` | 首版只有 blind：归一化仍接受旧键但不采用其值，恒为常量 blind；状态如实说明按首版口径执行。 |
| 58 | `auditTemplate` | `"general"` | 首版只有 general：归一化仍接受旧键但不采用其值，恒为常量 general。 |

</details>

<details>
<summary><b>标弃用（仍读不删）</b>（9 项）— 旧上限四项与不产生提醒信号的卡住阈值；标弃用并从新配置引导中淡出，但归一化仍读取以兼容旧配置。</summary>

| # | 配置键 | 默认值 | 理由 |
|---:|---|---|---|
| 59 | `maxInputTokens` | `6000` | 旧上限四项之一：只在显式配置时约束 maxOutputTokens，实际窗口由路由/目录与动态预算决定；保留读取兼容旧配置。 |
| 60 | `maxOutputTokens` | `4096` | 旧上限四项之一：未显式配置时走动态输出预算；显式旧值只作基线并给出移除指引。 |
| 61 | `maxConversationBytes` | `120000` | 旧上限四项之一：显式配置变成硬顶，默认走自适应动态预算；保留旧键读取。 |
| 62 | `maxEvents` | `4000` | 旧上限四项之一：会话事件窗口旧上限；默认 4000，显式旧值仍读取并提示移除。 |
| 63 | `stuckToolCallsThreshold` | `16` | 无提醒信号阈值：tool_calls 原因从不进入 stuckNudge 文案，不影响实际提醒；标弃用。 |
| 64 | `stuckFileOpsThreshold` | `5` | 无提醒信号阈值：file_churn 原因不进入 stuckNudge 文案；标弃用。 |
| 65 | `stuckElapsedMs` | `180000` | 无提醒信号阈值：stagnation 耗时阈值不进入 stuckNudge 文案；标弃用。 |
| 66 | `stuckMinStepsForElapsed` | `8` | 无提醒信号阈值：仅配合耗时停滞判定，不产生提醒信号；标弃用。 |
| 67 | `stuckNoProgressSteps` | `10` | 无提醒信号阈值：无进展步数停滞不进入 stuckNudge 文案；标弃用。 |

</details>

<details>
<summary><b>冻结待定</b>（4 项）— 无真实收益证据前保持默认关闭/冻结；观察期不改默认，不删键，待后续专项评审。</summary>

| # | 配置键 | 默认值 | 理由 |
|---:|---|---|---|
| 68 | `multiBatchEnabled` | `false` | 冻结待定：受控多批分块审阅仅作用于主动 tool 通道，默认关闭；无真实收益证据前不动默认。 |
| 69 | `refineEnabled` | `false` | 冻结待定：改进轮次（refinement）实验能力，默认关闭；无真实评价集净收益证据前冻结。 |
| 70 | `refineThreshold` | `0.6` | 冻结待定：refine 完成度阈值，随 refineEnabled 一并冻结。 |
| 71 | `maxRefinements` | `3` | 冻结待定：改进轮次上限，随 refineEnabled 一并冻结。 |

</details>

## 只标不删的边界

- 本轮未删除任何配置键、未改 `DEFAULTS` 值、未改 `finalReview` 默认（仍为 `true`）、未改 `strategy` 默认（仍为 `minimax`）。
- `auditDepth` / `auditTemplate`：归一化仍接受旧键（不报错），值恒为常量 `blind` / `general`。
- 旧上限四项（`maxInputTokens` / `maxOutputTokens` / `maxConversationBytes` / `maxEvents`）与 5 个无提醒信号阈值标弃用，但归一化与读取路径保留。
- `refineEnabled` / `refineThreshold` / `maxRefinements` / `multiBatchEnabled` 冻结待定：默认值不变（关闭/false）。
- 三个提醒上限（2/3/4）是 `src/runtime.js` 内部常量，不在 71 项配置内；七个卡住阈值默认值由 `tests/freeze-guards.test.js` 哈希锁定。
