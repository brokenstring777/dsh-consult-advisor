> 文档语言口径（D3）：**中文版为权威文档**；英文 README/DESIGN/PUBLISHING/ROADMAP 只保留简明概览并指向本中文文档，不再逐段双语同步。

# 配置分档（0.14.0）

> 本文件记录观察期配置分档。**当前版本已替代下方部分口径**：按对话自决，新对话默认关闭、无模型、手动开启默认 `breakthrough`；`enabled` / 全局 `provider` / 全局 `model` / 全局 `strategy` / 全局 `finalReview` 不再作为全局默认或触发开关（`finalReview` 需在本对话通过胶囊或 `/advisor session finalReview on` 显式开启，全局旧值不静默生效）；`fallbackRoute` 已移除。设置页不再暴露全局默认顾问与触发登记入口。保留旧键仅为兼容读取与日志解析。
> 70 项 = `src/config.js` 中 `DEFAULTS` 的全部键；机器可读来源见 [config-tiers.json](config-tiers.json)。

## 总览

| 档位 | 数量 | 说明 |
|---|---:|---|
| 保留——有界面 / 明确场景 | 29 | 用户可直接在设置页/原生表单操作，或对应明确的高级使用场景；本轮不改行为。 |
| 保留——内部边界 | 26 | 不面向普通用户，但承担超时、预算、隔离、轮转、单派发契约等运行边界；本轮保留。 |
| 冻结成常量（仍接受旧键） | 2 | 值固定为常量，配置里写旧键仍可解析（不报错），但不改变行为；本轮不删除键。 |
| 标弃用（仍读不删） | 12 | 旧上限四项、不产生提醒信号的卡住阈值，以及 D7 已删除功能的 refinement 三键；归一化仍读取以兼容旧配置，但不再产生相应行为。 |
| 冻结待定 | 1 | 仅 `multiBatchEnabled`：无真实收益证据前保持默认关闭/冻结；观察期不改默认，不删键，待后续专项评审。 |
| **合计** | **70** | 与 DEFAULTS 键数一致 |

## 分档明细（折叠）

<details>
<summary><b>保留——有界面 / 明确场景</b>（29 项）— 用户可直接在设置页/原生表单操作，或对应明确的高级使用场景；本轮不改行为。</summary>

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
| 22 | `finalReview` | `true` | 设置页『收尾复核』开关，默认开启；本轮不改默认。 |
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
<summary><b>标弃用（仍读不删）</b>（12 项）— 旧上限四项、不产生提醒信号的卡住阈值，以及 D7 已删除功能的 refinement 三键；标弃用并从新配置引导中淡出，但归一化仍读取以兼容旧配置。</summary>

| # | 配置键 | 默认值 | 理由 |
|---:|---|---|---|
| 59 | `maxInputTokens` | `6000` | 历史字段：不参与容量或输出预算钳制，保留读取兼容旧配置。 |
| 60 | `maxOutputTokens` | `4096` | 未显式配置时插件不下发 maxTokens，使用宿主/模型默认（不做声明上限上探或硬顶回退）；宿主 prepareCall 实际生效值记入 hostMaxTokens。显式配置时原样下发；旧版持久化 2048 保留并提示可移除。 |
| 61 | `maxConversationBytes` | `120000` | 旧上限四项之一：显式配置变成硬顶，默认走自适应动态预算；保留旧键读取。 |
| 62 | `maxEvents` | `4000` | 旧上限四项之一：会话事件窗口旧上限；默认 4000，显式旧值仍读取并提示移除。 |
| 63 | `stuckToolCallsThreshold` | `16` | 无提醒信号阈值：tool_calls 原因从不进入 stuckNudge 文案，不影响实际提醒；标弃用。 |
| 64 | `stuckFileOpsThreshold` | `5` | 无提醒信号阈值：file_churn 原因不进入 stuckNudge 文案；标弃用。 |
| 65 | `stuckElapsedMs` | `180000` | 无提醒信号阈值：stagnation 耗时阈值不进入 stuckNudge 文案；标弃用。 |
| 66 | `stuckMinStepsForElapsed` | `8` | 无提醒信号阈值：仅配合耗时停滞判定，不产生提醒信号；标弃用。 |
| 67 | `stuckNoProgressSteps` | `10` | 无提醒信号阈值：无进展步数停滞不进入 stuckNudge 文案；标弃用。 |
| 68 | `refineEnabled` | `false` | D7 决定删除改进轮次：旧键仅兼容读取、不再产生行为；默认值保留用于冻结守卫与旧配置不崩。 |
| 69 | `refineThreshold` | `0.6` | D7 决定删除改进轮次：旧键仅兼容读取、不再产生行为；默认值保留用于冻结守卫与旧配置不崩。 |
| 70 | `maxRefinements` | `3` | D7 决定删除改进轮次：旧键仅兼容读取、不再产生行为；默认值保留用于冻结守卫与旧配置不崩。 |

</details>

<details>
<summary><b>冻结待定</b>（1 项）— 无真实收益证据前保持默认关闭/冻结；观察期不改默认，不删键，待后续专项评审。</summary>

| # | 配置键 | 默认值 | 理由 |
|---:|---|---|---|
| 71 | `multiBatchEnabled` | `false` | 冻结待定：受控多批分块审阅仅作用于主动 tool 通道，默认关闭；无真实收益证据前不动默认。 |

</details>

## 只标不删的边界

- 配置键层面仍保留全部 71 个 `DEFAULTS` 键与默认值（含 D7 删除功能后的三个 refinement 旧键）；未改 `finalReview` 默认（仍为 `true`）、未改 `strategy` 默认（仍为 `minimax`）。
- `auditDepth` / `auditTemplate`：归一化仍接受旧键（不报错），值恒为常量 `blind` / `general`。
- 旧上限四项（`maxInputTokens` / `maxOutputTokens` / `maxConversationBytes` / `maxEvents`）与 5 个无提醒信号阈值标弃用，但归一化与读取路径保留。
- `refineEnabled` / `refineThreshold` / `maxRefinements` 按 D7 已删除对应功能，仅保留旧键兼容读取（不产生行为）；`multiBatchEnabled` 继续冻结待定、默认 `false`。
- 三个提醒上限（2/3/4）是 `src/runtime.js` 内部常量，不在 71 项配置内；七个卡住阈值默认值由 `tests/freeze-guards.test.js` 哈希锁定。

---

## O6 公开配置面（0.13.0 起生效）

> 观察期仍保留 `DEFAULTS` 的 **70 个历史键**与默认值；冻结守卫、旧配置兼容与上表分档不变。以下 **27 项**是公开的活跃配置：普通用户只需要理解主区 16 项；高级 8 项在设置页默认折叠；部署 3 项只在维护者文档出现。其余 **43 项为兼容/隐藏保值**：继续按旧语义读取、不进公开设置、不新增修改入口；观察期结束后再评估物理移除。

### 主区 16 项（默认展开）

| 键 | 默认 | 普通用户文案/作用 |
|---|---|---|
| `enabled` | false | 启用顾问：打开后主模型可随时请顾问复核 |
| `route` | "" | 顾问模型（`provider/model`；`provider`/`model` 为永久兼容别名） |
| `reasoningEffort` | "" | 推理强度；留空用适配器默认 |
| `strategy` | minimax | 协作模式：节点把关 / 疑难会诊 / 定时巡检 |
| `finalReview` | true | 收尾复核：回合收尾时由运行时请顾问复核一次 |
| `reviewEverySteps` | 10 | 巡检间隔：仅定时巡检策略生效 |
| `scope` | all | 生效范围：所有主模型 / 仅指定主模型 |
| `mainModels` | [] | 指定主模型清单（`scope=selected` 时生效） |
| `confirmBeforeSend` | true | 外发前确认：代码默认开启；安装补丁新装默认关闭，设置页明确说明差异与强制确认例外 |
| `privacyTier` | full | 隐私档位：完整 / 仅对话文字摘要 |
| `redactBeforeSend` | true | 外发前脱敏：路径、邮箱、长数字等机器标识 |
| `secretPolicy` | mask | 凭据处理：打码继续 / 整包拦截 |
| `outboundImagesEnabled` | true | 是否允许外发图片 |
| `budgetMaxCallsPerSession` | 0 | 会话内调用次数上限，0 不限 |
| `budgetMaxCallsPerDay` | 0 | 每日调用次数上限，0 不限 |
| `decisionLogEnabled` | true | 决策日志（只记元数据，不记正文） |

### 高级 8 项（设置页默认折叠）

| 键 | 默认 | 作用 |
|---|---|---|
| `auditPolicy` | explicit | 独立复核：仅 `/advisor audit` 显式标记 / 关闭 |
| `auditFamilyPolicy` | prefer_different | 复核模型谱系：尽量不同 / 必须核实不同 |
| `modelContextWindow` | 0 | 手工声明模型窗口 Token；0 自动读取 |
| `contextStrategy` | smart | 上下文覆盖：economy / smart / complete |
| `maxOutboundImages` | 4 | 单次外发图片张数上限（0 不限） |
| `maxOutboundImageBytes` | 1048576 | 单张图片编码字节上限 |
| `budgetMaxTokensPerSession` | 0 | 会话内顾问 Token 上限，0 不限 |
| `budgetMaxTokensPerDay` | 0 | 每日顾问 Token 上限，0 不限 |

### 仅文档部署 3 项（不进入普通设置界面）

| 键 | 默认 | 谁改、为什么 |
|---|---|---|
| `pilotPreset` | "" | 部署者限定试点 preset；空表示所有原生顶层会话 |
| `routeTransport` | "" | antigravity 路由传输契约；仅部署/适配调试，非普通配置 |
| `routeSandbox` | false | 顾问调用传 `agySandbox:true` 的纵深防御；非普通配置 |

### 其余 43 项兼容/隐藏保值

`provider`、`model` 是路由兼容别名，继续读写但不再作为独立控件；其余 41 项按上表五档（keep 中未进活跃者 / keep-internal / freeze-constant / deprecated / freeze-pending）保留读取、默认值与测试覆盖，不进入公开界面。**活跃 28 不等于源码只剩 28 个键，也不代表 43 个旧键已可删除。**


### D7 决定后的分档变化（实现记录）

- **已删除**：`src/refinement.js`、工具内改进轮次/追加额度/自评置信度解析与专属测试；旧配置写 `refineEnabled:true` 也不再产生提示、额度或结果字段。
- `refineEnabled`、`refineThreshold`、`maxRefinements` 保留在 `DEFAULTS`（移除 `fallbackRoute` 后共 70 键），在分档中归为 **deprecated 兼容**；`freeze-pending` 只剩 `multiBatchEnabled`（继续冻结默认关）。
- 新增档位合计：keep 29 / keep-internal 26 / freeze-constant 2 / deprecated 12 / freeze-pending 1 = 70。
