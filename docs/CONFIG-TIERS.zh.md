> 文档语言口径（D3）：**中文版为权威文档**；英文 README/DESIGN/PUBLISHING/ROADMAP 只保留简明概览并指向本中文文档，不再逐段双语同步。

# 配置分档（0.15.0 · PR 3 清理后）

> 0.15.0 PR 3 清理后配置分档：DEFAULTS 共 61 键（27 个活跃配置 + 34 个历史兼容键）。已移除 multiBatch 3 键（multiBatchEnabled/maxBatchesPerReview/maxChunkRetries）、refinement 3 键（refineEnabled/refineThreshold/maxRefinements）、maxInputTokens、auditDepth、auditTemplate 共 9 键；旧配置携带时静默忽略、不报错、不产生行为。confirmBeforeSend 新装默认 false（常规单包静默脱敏外发；/advisor audit 始终强制确认）。桌面设置页只显示四项全局高级配置（confirmBeforeSend/redactBeforeSend/privacyTier/decisionLogEnabled）；enabled/strategy/finalReview 已隐藏，由顾问胶囊、DSH Go 面板或 /advisor 按对话控制。
> 61 项 = `src/config.js` 中 `DEFAULTS` 的全部键；机器可读来源见 [config-tiers.json](config-tiers.json)。

## 总览

| 档位 | 数量 | 说明 |
|---|---:|---|
| 保留——有界面 / 明确场景 | 29 | 用户可通过桌面设置页四项全局高级配置、顾问胶囊 / DSH Go 面板（按对话）操作，或对应明确的高级使用场景；本轮不改行为（confirmBeforeSend 新装默认 false）。 |
| 保留——内部边界 | 24 | 不面向普通用户，但承担超时、预算、隔离、轮转、单派发契约等运行边界；本轮保留。 |
| 冻结成常量（仍接受旧键） | 0 | 值固定为常量，配置里写旧键仍可解析（不报错），但不改变行为；PR 3 清理后已无配置项：auditDepth/auditTemplate 旧键静默忽略，代码恒用 blind/general 常量。 |
| 标弃用（仍读不删） | 8 | 旧覆盖上限三项（maxOutputTokens/maxConversationBytes/maxEvents，仍作为显式覆盖上限保留）与不产生提醒信号的 5 个卡住阈值；标弃用并从新配置引导中淡出，但归一化仍读取以兼容旧配置。 |
| 冻结待定 | 0 | 无真实收益证据前保持默认关闭/冻结；PR 3 移除 multiBatch 后已无配置项，旧 multiBatch 三键静默忽略。 |
| **合计** | **61** | 与 DEFAULTS 键数一致 |

## 分档明细（折叠）

<details>
<summary><b>保留——有界面 / 明确场景</b>（29 项）— 用户可通过桌面设置页四项全局高级配置、顾问胶囊 / DSH Go 面板（按对话）操作，或对应明确的高级使用场景；本轮不改行为（confirmBeforeSend 新装默认 false）。</summary>

| # | 配置键 | 默认值 | 理由 |
|---:|---|---|---|
| 1 | `enabled` | `false` | 按对话生效的顾问复核总开关（会话投影优先）；已从桌面设置页与 DSH Go 原生设置页主区隐藏，日常由顾问胶囊 / DSH Go 面板 / /advisor 控制当前对话，旧全局键仅保留兼容读取。 |
| 2 | `pilotPreset` | `""` | 明确场景：没有 agent preset 的部署（如 SDK profile）用空串表示不按 preset 筛选。 |
| 3 | `route` | `""` | 顾问胶囊 / DSH Go 面板的顾问模型选择器写入的组合路由；与 provider/model 归一化并在冲突时给出警告。 |
| 4 | `provider` | `""` | 顾问路由 provider；设置页联动写回、状态/冲突诊断与接口调用都要读。 |
| 5 | `model` | `""` | 顾问路由 model；设置页联动写回、状态/冲突诊断与接口调用都要读。 |
| 6 | `reasoningEffort` | `""` | 顾问胶囊 / DSH Go 面板的推理强度选择；留空走适配器默认。 |
| 7 | `strategy` | `"minimax"` | 按对话生效的协作模式（minimax 节点把关 / breakthrough 疑难会诊 / proactive 定时巡检）；已从 DSH Go 原生设置页隐藏，由顾问胶囊或 /advisor 控制当前对话，旧全局键保留兼容读取。 |
| 8 | `reviewEverySteps` | `10` | 协作模式为定时巡检时的巡检间隔（1–100 步）。 |
| 9 | `scope` | `"all"` | 生效范围（全部主模型 / 仅指定主模型）。 |
| 10 | `mainModels` | `[]` | 指定主模型清单，与 scope=selected 配合。 |
| 11 | `modelContextWindow` | `0` | 明确场景：用户可为上下文窗口未暴露的路由显式声明窗口；0 表示读目录/保守估算。 |
| 12 | `contextStrategy` | `"smart"` | 明确场景：上下文覆盖策略 economy/smart/complete，与三档模式解耦。 |
| 13 | `confirmBeforeSend` | `false` | 桌面设置页四项全局高级配置之一『外发前确认』；新装默认 false（常规单包静默脱敏外发），显式开启后常规外发逐次确认；/advisor audit 独立复核无论开关如何始终强制确认。 |
| 14 | `redactBeforeSend` | `true` | 桌面设置页四项全局高级配置之一『脱敏』，外发前机器标识/凭据处理总闸。 |
| 15 | `secretPolicy` | `"mask"` | 凭据处理策略：mask 打码继续 / block 整包拦截。 |
| 16 | `contextMode` | `"full"` | 明确场景：full/compact 上下文构造模式，仍被归一化与状态展示读取。 |
| 17 | `privacyTier` | `"full"` | 桌面设置页四项全局高级配置之一『隐私档位』：full 完整转发 / summary 只发文字轮次。 |
| 18 | `outboundImagesEnabled` | `true` | 外发图片总开关：关闭后图片一律不外发（正文占位保留）。 |
| 19 | `maxOutboundImages` | `4` | 单次外发图片张数上限（0=不限）。 |
| 20 | `maxOutboundImageBytes` | `1048576` | 单张图片体积上限（默认 1 MB）。 |
| 21 | `reviewProfile` | `"general"` | 明确场景：general 通用复核 / security 追加安全审计清单。 |
| 22 | `finalReview` | `true` | 旧全局键默认保留 `true`，仅作兼容读取（不会随对话开启静默派发）；本对话收尾复核默认关闭，已从 DSH Go 原生设置页隐藏，需在顾问胶囊 / DSH Go 面板 / `/advisor session finalReview on` 显式开启。 |
| 23 | `finalReviewInterimMode` | `"skip"` | 明确场景：中途汇报回合 skip 跳过 / review 按阶段巡检口径审。 |
| 24 | `finalReviewProactiveFallback` | `true` | 明确场景：定时巡检模式下回合早停时补一次收尾复核。 |
| 25 | `auditPolicy` | `"explicit"` | 显式独立复核总策略（explicit 显式触发 / off 关闭），也只有这两个已实现口径。 |
| 26 | `auditFamilyPolicy` | `"prefer_different"` | 显式独立复核谱系策略（prefer_different 优先不同家族 / require_verified_different 无法核实即拒绝外发）。 |
| 27 | `decisionLogEnabled` | `true` | 桌面设置页四项全局高级配置之一『决策日志』，默认开启（只记元数据，不记正文）。 |
| 28 | `budgetMaxCallsPerSession` | `0` | 会话内调用次数上限（0=不限）。 |
| 29 | `budgetMaxCallsPerDay` | `0` | 每日调用次数上限（0=不限）。 |

</details>

<details>
<summary><b>保留——内部边界</b>（24 项）— 不面向普通用户，但承担超时、预算、隔离、轮转、单派发契约等运行边界；本轮保留。</summary>

| # | 配置键 | 默认值 | 理由 |
|---:|---|---|---|
| 30 | `maxResponseBytes` | `32768` | 顾问正文本地字节硬上限（4KiB–128KiB），防止本地输出无限膨胀。 |
| 31 | `maxFocusCodePoints` | `2048` | focus 文本上限的内部边界（256–8192），超限显式拒发并回报码点数。 |
| 32 | `confirmationTimeoutMs` | `900000` | 确认预览等待超时的内部边界，超时按未确认处理。 |
| 33 | `requestTimeoutMs` | `600000` | 单次顾问请求超时的内部边界。 |
| 34 | `proactiveTimeoutMs` | `120000` | 定时巡检独立超时边界，避免 pre-step 长时间阻塞主循环。 |
| 35 | `maxConcurrentPerProfile` | `2` | 每 profile 并发上限的内部边界，防止顾问调用堆积。 |
| 36 | `maxConsultationsPerTurn` | `4` | 单轮咨询次数上限的内部边界。 |
| 37 | `breakthroughMaxPerTurn` | `2` | 疑难会诊模式单轮咨询上限的内部边界。 |
| 38 | `strictPhaseContract` | `false` | phase/focus 阶段契约的兼容边界：false 兼容旧调用，true 严格拦截缺失项。 |
| 39 | `requireOwnerSource` | `true` | 独立复核证据包要求来源归属校验的内部边界。 |
| 40 | `routeContract` | `"single-dispatch"` | 单次派发契约的内部适配边界，默认拒绝已知会二次派发的适配器。 |
| 41 | `routeTransport` | `""` | antigravity 传输选择的内部适配边界（single-dispatch 下要求 cli）。 |
| 42 | `routeSandbox` | `false` | 顾问路由沙箱开关的内部适配边界。 |
| 43 | `finalReviewTimeoutMs` | `300000` | 收尾复核超时的内部边界。 |
| 44 | `finalReviewMaxPerTurn` | `2` | 收尾复核单轮次数上限的内部边界。 |
| 45 | `auditTimeoutMs` | `100000` | 独立复核通道超时的内部边界。 |
| 46 | `auditMarkTtlMs` | `1800000` | 显式 audit 登记标记有效期（默认 30 分钟）的内部边界。 |
| 47 | `decisionLogPath` | `""` | 决策日志路径内部边界；测试/合成脚本靠它强制隔离，断言不是全局日志。 |
| 48 | `decisionLogMaxBytes` | `1048576` | 决策日志按字节轮转的内部边界。 |
| 49 | `decisionLogMaxFiles` | `3` | 决策日志保留历史文件数的内部边界。 |
| 50 | `budgetMaxTokensPerSession` | `0` | 会话内 token 预算内部边界（0=不限），由预算闸门读取。 |
| 51 | `budgetMaxTokensPerDay` | `0` | 每日 token 预算内部边界（0=不限），由预算闸门读取。 |
| 52 | `stuckConsecutiveErrorsThreshold` | `2` | 有提醒信号的卡住阈值：连续失败达到阈值才生成 consecutive_errors 提醒候选；本轮冻结默认值。 |
| 53 | `stuckTestFailuresThreshold` | `2` | 有提醒信号的卡住阈值：自测失败达到阈值才生成 test_failures 提醒候选；本轮冻结默认值。 |

</details>

<details>
<summary><b>冻结成常量（仍接受旧键）</b>（0 项）— 值固定为常量，配置里写旧键仍可解析（不报错），但不改变行为；PR 3 清理后已无配置项：auditDepth/auditTemplate 旧键静默忽略，代码恒用 blind/general 常量。</summary>

（本档位在 PR 3 清理后已无配置项；对应旧键静默忽略，不再出现在 `DEFAULTS` 与归一化结果中。）

</details>

<details>
<summary><b>标弃用（仍读不删）</b>（8 项）— 旧覆盖上限三项（maxOutputTokens/maxConversationBytes/maxEvents，仍作为显式覆盖上限保留）与不产生提醒信号的 5 个卡住阈值；标弃用并从新配置引导中淡出，但归一化仍读取以兼容旧配置。</summary>

| # | 配置键 | 默认值 | 理由 |
|---:|---|---|---|
| 54 | `maxOutputTokens` | `4096` | 显式覆盖输出 Token 上限：未显式配置时插件不下发 maxTokens，使用宿主/模型默认（不做声明上限上探或硬顶回退）；宿主 prepareCall 实际生效值记入 hostMaxTokens。显式配置时原样下发；旧版持久化 2048 保留并提示可移除。保留在 DEFAULTS 不动。 |
| 55 | `maxConversationBytes` | `120000` | 显式覆盖外发对话字节硬上限（默认 120000）：显式配置变成硬顶，默认走自适应动态预算；保留在 DEFAULTS 不动。 |
| 56 | `maxEvents` | `4000` | 显式覆盖会话事件窗口（默认 4000）：显式旧值仍读取并提示移除；保留在 DEFAULTS 不动。 |
| 57 | `stuckToolCallsThreshold` | `16` | 无提醒信号阈值：tool_calls 原因从不进入 stuckNudge 文案，不影响实际提醒；标弃用。 |
| 58 | `stuckFileOpsThreshold` | `5` | 无提醒信号阈值：file_churn 原因不进入 stuckNudge 文案；标弃用。 |
| 59 | `stuckElapsedMs` | `180000` | 无提醒信号阈值：stagnation 耗时阈值不进入 stuckNudge 文案；标弃用。 |
| 60 | `stuckMinStepsForElapsed` | `8` | 无提醒信号阈值：仅配合耗时停滞判定，不产生提醒信号；标弃用。 |
| 61 | `stuckNoProgressSteps` | `10` | 无提醒信号阈值：无进展步数停滞不进入 stuckNudge 文案；标弃用。 |

</details>

<details>
<summary><b>冻结待定</b>（0 项）— 无真实收益证据前保持默认关闭/冻结；PR 3 移除 multiBatch 后已无配置项，旧 multiBatch 三键静默忽略。</summary>

（本档位在 PR 3 清理后已无配置项；对应旧键静默忽略，不再出现在 `DEFAULTS` 与归一化结果中。）

</details>

## O6 公开配置面

活跃配置 27 项（主区 16 + 高级 8 + 仅文档部署 3），其余 34 键为历史兼容读取、不出现在公开界面。**旧键只标不删（本轮仅物理移除 9 个明确废弃/退役键）；活跃 27 不等于源码只剩 27 个键，也不代表 34 个兼容键已可删除。**

> 桌面设置页（`client-src/settings-section.js`）目前只呈现四项全局高级配置：`confirmBeforeSend`、`redactBeforeSend`、`privacyTier`、`decisionLogEnabled`。`enabled`、`strategy`、`finalReview` 虽仍在 `DEFAULTS`/`CONFIG_GROUPS.main` 中保留旧键兼容读取，但已从桌面设置页与 DSH Go 原生设置页主区隐藏，日常由顾问胶囊 / DSH Go 面板 / `/advisor` 按对话控制，不再描述为桌面设置页主区字段。

### 主区 16 项（配置模型 / 按对话控制）

| 键 | 默认 | 作用 |
|---|---|---|
| `enabled` | false | 按对话生效的顾问复核总开关（会话投影优先）；已从桌面设置页与 DSH Go 原生设置页主区隐藏，日常由顾问胶囊 / DSH Go 面板 / /advisor 控制当前对话，旧全局键仅保留兼容读取。 |
| `route` | "" | 顾问胶囊 / DSH Go 面板的顾问模型选择器写入的组合路由；与 provider/model 归一化并在冲突时给出警告。 |
| `reasoningEffort` | "" | 顾问胶囊 / DSH Go 面板的推理强度选择；留空走适配器默认。 |
| `strategy` | "minimax" | 按对话生效的协作模式（minimax 节点把关 / breakthrough 疑难会诊 / proactive 定时巡检）；已从 DSH Go 原生设置页隐藏，由顾问胶囊或 /advisor 控制当前对话，旧全局键保留兼容读取。 |
| `finalReview` | true | 旧全局键默认保留 `true`，仅作兼容读取（不会随对话开启静默派发）；本对话收尾复核默认关闭，已从 DSH Go 原生设置页隐藏，需在顾问胶囊 / DSH Go 面板 / `/advisor session finalReview on` 显式开启。 |
| `reviewEverySteps` | 10 | 协作模式为定时巡检时的巡检间隔（1–100 步）。 |
| `scope` | "all" | 生效范围（全部主模型 / 仅指定主模型）。 |
| `mainModels` | [] | 指定主模型清单，与 scope=selected 配合。 |
| `confirmBeforeSend` | false | 桌面设置页四项全局高级配置之一『外发前确认』；新装默认 false（常规单包静默脱敏外发），显式开启后常规外发逐次确认；/advisor audit 独立复核无论开关如何始终强制确认。 |
| `privacyTier` | "full" | 桌面设置页四项全局高级配置之一『隐私档位』：full 完整转发 / summary 只发文字轮次。 |
| `redactBeforeSend` | true | 桌面设置页四项全局高级配置之一『脱敏』，外发前机器标识/凭据处理总闸。 |
| `secretPolicy` | "mask" | 凭据处理策略：mask 打码继续 / block 整包拦截。 |
| `outboundImagesEnabled` | true | 外发图片总开关：关闭后图片一律不外发（正文占位保留）。 |
| `budgetMaxCallsPerSession` | 0 | 会话内调用次数上限（0=不限）。 |
| `budgetMaxCallsPerDay` | 0 | 每日调用次数上限（0=不限）。 |
| `decisionLogEnabled` | true | 桌面设置页四项全局高级配置之一『决策日志』，默认开启（只记元数据，不记正文）。 |

### 高级 8 项

| 键 | 默认 | 作用 |
|---|---|---|
| `auditPolicy` | "explicit" | 显式独立复核总策略（explicit 显式触发 / off 关闭），也只有这两个已实现口径。 |
| `auditFamilyPolicy` | "prefer_different" | 显式独立复核谱系策略（prefer_different 优先不同家族 / require_verified_different 无法核实即拒绝外发）。 |
| `modelContextWindow` | 0 | 明确场景：用户可为上下文窗口未暴露的路由显式声明窗口；0 表示读目录/保守估算。 |
| `contextStrategy` | "smart" | 明确场景：上下文覆盖策略 economy/smart/complete，与三档模式解耦。 |
| `maxOutboundImages` | 4 | 单次外发图片张数上限（0=不限）。 |
| `maxOutboundImageBytes` | 1048576 | 单张图片体积上限（默认 1 MB）。 |
| `budgetMaxTokensPerSession` | 0 | 会话内 token 预算内部边界（0=不限），由预算闸门读取。 |
| `budgetMaxTokensPerDay` | 0 | 每日 token 预算内部边界（0=不限），由预算闸门读取。 |

### 仅文档部署 3 项（不进入普通设置界面）

| 键 | 默认 | 作用 |
|---|---|---|
| `pilotPreset` | "" | 明确场景：没有 agent preset 的部署（如 SDK profile）用空串表示不按 preset 筛选。 |
| `routeTransport` | "" | antigravity 传输选择的内部适配边界（single-dispatch 下要求 cli）。 |
| `routeSandbox` | false | 顾问路由沙箱开关的内部适配边界。 |

### 其余 34 项兼容/隐藏保值

`provider`、`model` 是路由兼容别名，继续读写但不作为独立控件；其余兼容键按上表五档保留读取、默认值与测试覆盖，不进入公开界面。

`provider`、`model`、`maxOutputTokens`、`maxResponseBytes`、`maxConversationBytes`、`maxFocusCodePoints`、`maxEvents`、`confirmationTimeoutMs`、`requestTimeoutMs`、`proactiveTimeoutMs`、`maxConcurrentPerProfile`、`contextMode`、`reviewProfile`、`maxConsultationsPerTurn`、`breakthroughMaxPerTurn`、`strictPhaseContract`、`requireOwnerSource`、`routeContract`、`finalReviewTimeoutMs`、`finalReviewMaxPerTurn`、`finalReviewInterimMode`、`finalReviewProactiveFallback`、`auditTimeoutMs`、`auditMarkTtlMs`、`decisionLogPath`、`decisionLogMaxBytes`、`decisionLogMaxFiles`、`stuckConsecutiveErrorsThreshold`、`stuckToolCallsThreshold`、`stuckFileOpsThreshold`、`stuckElapsedMs`、`stuckMinStepsForElapsed`、`stuckNoProgressSteps`、`stuckTestFailuresThreshold`

### PR 3 清理记录（实现记录）

- **已移除 9 键**：多批 3 键 `multiBatchEnabled` / `maxBatchesPerReview` / `maxChunkRetries`；已删 refinement 3 键 `refineEnabled` / `refineThreshold` / `maxRefinements`；无效历史键 `maxInputTokens`；冻结常量 2 键 `auditDepth` / `auditTemplate`。旧 `cordis.patch.yml` 仍携带这些键时，归一化静默忽略、不报错不崩溃、不产生行为，归一化结果也不再包含它们。
- **保留不动**：`maxOutputTokens`、`maxConversationBytes`、`maxEvents` 仍作为显式覆盖上限被核心链路与测试使用；7 个 `stuck*` 阈值（`stuckConsecutiveErrorsThreshold`、`stuckToolCallsThreshold`、`stuckFileOpsThreshold`、`stuckElapsedMs`、`stuckMinStepsForElapsed`、`stuckNoProgressSteps`、`stuckTestFailuresThreshold`）全部保留且值不变；`/advisor audit` 的 `auditDepth`/`auditTemplate` 固定为 blind / general 常量。
- **分档变化**：keep 29 / keep-internal 24 / freeze-constant-legacy-key 0 / deprecated 8 / freeze-pending 0 = 61（清理前 70：keep 29 / keep-internal 26 / freeze-constant-legacy-key 2 / deprecated 12 / freeze-pending 1）。
- **默认口径**：`confirmBeforeSend` 新装默认 `false`（常规单包默认不弹窗直接脱敏外发）；显式开启后常规外发逐次确认预览；`/advisor audit` 无论开关如何始终强制确认。
