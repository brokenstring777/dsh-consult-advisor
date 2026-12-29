> 文档语言口径（D3）：**中文版为权威文档**；英文 README/DESIGN/PUBLISHING/ROADMAP 只保留简明概览并指向本中文文档，不再逐段双语同步。

# dsh-consult-advisor · DSH 顾问模式

[English](README.md) · [简体中文](README.zh.md)

[![npm](https://img.shields.io/npm/v/dsh-consult-advisor?registry=https%3A%2F%2Fregistry.npmjs.org)](https://www.npmjs.com/package/dsh-consult-advisor)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![dsh](https://img.shields.io/badge/dsh-0.3.x%20%7C%200.4.0--rc.1%2B-blue)](package.json)

> **给你的主模型配一位只读、零权限、关键时刻才开口的独立顾问。**
> 主模型干活时，第二模型会在卡壳节点与回合收尾复核对话上下文与工具参数（受字节预算裁剪，`compact` 模式下压缩早期只读输出）；真有硬伤才打回补充或改写，判断无必改硬伤（`NO_CONCERNS`）时默认静默。对齐 [MiniMax Code 顾问模式](https://code.minimax.cn/docs/code/agents/advisor)，并扩展至多场景疑难会诊与主动巡检。

![dsh-consult-advisor 概览](assets/preview.zh.png)

| 担心什么 | 本插件怎么做 |
|---|---|
| 乱改文件 / 越权操作 | **零执行权**：顾问没有工具、没有读写权，只返回书面建议，最终由主模型核验交付 |
| 频繁插嘴打断节奏 | **静默优先**：收尾复核（初答可能已显示）在无必改硬伤时默认静默放行，仅发现硬伤或证据冲突时介入 |
| 对话与密钥外泄风险 | **外发默认脱敏**：路径、邮箱、长编号与高置信凭据自动打码或拦截（见 [`src/outbound.js`](src/outbound.js)） |
| 开关与设备支持 | **按对话自决**：每个新对话默认关闭、不自动开启，仅记住上次模型/策略/思考深度作新对话预填；在输入框「顾问」胶囊（或 `/advisor`）中为本对话选模型、开关、策略。支持 DSH 桌面端与 [DSH Go 手机端](#dsh-go-手机端) |

**30 秒上手：**

```bash
dsh plugin --profile desktop add dsh-consult-advisor
```

> 装完在 **插件** 页启用，然后**在需要顾问的对话里**打开输入框底部「顾问」胶囊，选择本对话的顾问模型，再打开本对话开关（默认会诊 `breakthrough`，可改节点把关 `minimax` 或定时巡检 `proactive`）。选模型不会自动开启；未选模型时开关只提示先选模型。每个新对话默认关闭、不自动开启，仅记住上次模型/策略/思考深度作新对话预填；在本对话开启时单条原子锁定模型/策略/思考深度，重启后不漂移。请选择与主模型不同的模型路由，同一路由会自动跳过、不调用顾问，胶囊外层状态点转黄并即时警示。
>
> **启用前先看外发方式**：`confirmBeforeSend` 代码默认与安装补丁均为 `false`，新装默认**静默脱敏外发**：常规工具、定时巡检与收尾复核会直接脱敏发送当前对话，不逐次确认。需要每次预览，可在桌面设置页把「外发前确认」打开（或配置文件设 `confirmBeforeSend: true`）；显式独立复核（`/advisor audit`）无论开关如何始终强制确认。
> 直达：[Discover 插件市场](#方式三discover-插件市场) · [三档协作模式](#三档协作模式) · [三条入口：本对话自决](#三条入口本对话自决无全局默认顾问) · [显式独立复核](#显式独立复核advisor-audit) · [卡住提醒与观察术语](#卡住提醒与观察术语) · [核心特性](#核心特性) · [DSH Go 手机端](#dsh-go-手机端) · [数据与隐私](#数据与隐私) · [配置参考](#配置参考) · [设计文档](docs/DESIGN.zh.md) · [路线图](docs/ROADMAP.zh.md)

## 适用场景与快速定位

| 你想解决什么问题 | 推荐入口 / 模式 | 直达位置 |
|---|---|---|
| **代码审查 / Debug 卡壳** | `minimax`（节点把关）或 `breakthrough`（疑难会诊） | [三档协作模式](#三档协作模式) |
| **论文核验 / PPT 结构审校 / 方案取舍** | `breakthrough` + 收尾复核 `finalReview` 自动把关 | [三档协作模式](#三档协作模式) |
| **长任务无人值守定时巡检** | `proactive`（隐藏工具，每 N 步自动审阅） | [三档协作模式](#三档协作模式) |
| **只给指定主力模型配顾问** | `scope: selected` + `mainModels` 白名单 | [配置参考](#配置参考) |
| **命令行快速开关、测活、查宿主模型** | `/advisor`、`on\|off\|status\|test\|models\|reset` | [三条入口：本对话自决](#三条入口本对话自决无全局默认顾问) |
| **要一次针对下一轮的显式独立复核** | `/advisor audit`（登记 / 撤销 / 查看） | [显式独立复核](#显式独立复核advisor-audit) |
| **单次临时点名强顾问会诊** | `/advisor ask <provider>/<model> [--effort <level>] <焦点>` | [核心特性](#核心特性) |
| **领域检查清单盲审** | `/advisor audit [general\|security\|architecture\|release]` | [显式独立复核](#显式独立复核advisor-audit) |
| **DSH 桌面端与手机端共用** | 桌面「顾问」胶囊 + DSH Go 原生卡片与选模面板 | [DSH Go 手机端](#dsh-go-手机端) |
| **外发脱敏、凭据拦截与预览确认** | `redactBeforeSend` / `secretPolicy` / `confirmBeforeSend` | [数据与隐私](#数据与隐私) |

> **与 DSH 0.3 内置能力的定位边界**：本插件专注**独立第二模型书面核对**（只读上下文、零工具、不审批或拦截工具动作），与宿主侧的动作审批实验插件（如 `dsh-experimental-auto-review`）和全局执行时间线（`dsh-timeline`）职责正交、互不替代。

## 安装

### 方式一：npm（推荐）

在 Profile 的 `cordis.patch.yml` 中启用并配置（或装完后直接在输入框「顾问」胶囊里配置本对话模型/开关/策略）：

```yaml
- id: consult-advisor
  name: 'dsh-consult-advisor'
  config:
    enabled: true
    provider: your-provider
    model: your-model
    strategy: minimax
```

### 方式二：GitHub 源码

```bash
dsh plugin --profile desktop add github:brokenstring777/dsh-consult-advisor
```

本包不需要构建步骤（`client.js` 已随仓库提供），因此不需要为构建脚本额外放行。

### 方式三：Discover 插件市场

本仓库自带一份 format 1 索引，托管在 GitHub Pages：

```
https://brokenstring777.github.io/dsh-consult-advisor/index.json
```

在 DSH 里：**插件 → 实验性插件 → 自定义插件市场** 打开开关，再到 **发现 → 添加索引源** 粘贴上面的地址。

社区索引同样在收录中：[开放插件市场](https://dshopen.org/zh/)（收录申请已提交）、
[DSH Marketplace](https://dshmarketplace.dev/zh/)（按 `dsh-plugin` topic 自动收录，npm 包发布后出现在列表里）、
[awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)（收录 PR 已提交）。

### 宿主兼容性与验证范围

- 要求 **DSH `>=0.3.0-rc.1 <0.4.0-0 || >=0.4.0-rc.1 <0.5.0-0`**（兼容 0.3 线与 `0.4.0-rc.1` 及之后的 0.4.x；未验证的 `0.4.0-alpha.*` 与 `0.5.0+` 已排除）。已在隔离环境对 **DSH 0.3.0-rc.3**（安装/加载、确认卡拒绝与超时零派发、minimax/breakthrough/proactive 三档策略、显式 audit 确认、卸载无残留）与 **DSH 0.4.0-rc.1**（Node `24.22.3`，13 组契约校验、`cordis@4.3.0` P19 过渡层、`tokenUsage` v3 对账、HTTP 来源围栏与无头浏览器空态 UI）实测，并在本机 **DSH 0.4.0-rc.1** 桌面端实机验证 `consult_advisor`、`finalReview`、多行未闭合引号凭据脱敏与决策日志落盘。
- **DSH 0.2.x 用户请留在 0.11.x 线**（最后一个兼容 0.2.x 的版本为 `0.11.4`）；`0.12.0` 是 DSH 0.3.x 线的首个正式版。
- `finalReview` 转录字节扩至 **320,000 字节仅在**模型窗口已核实且未显式设置 `maxConversationBytes` 上限时生效；显式上限（含 `120000`）始终为硬顶，`proactive` 或未知窗口仍为 `120,000` 字节。
- 验证范围：已在已见开发题、隔离 `0.3.0-rc.3` / `0.4.0-rc.1` 宿主及本机 `0.4.0-rc.1` 桌面端验证；`compaction-basic` 长上下文压缩、`auxiliary-model` 边界与受 `pi-ai 1.11.0` 影响的思考档位剔除路由尚未逐一实机覆盖，未见题未测试，不宣称正式净收益、省 token/省钱、绝对安全或保证不截断。

## 三条入口：本对话自决（无全局默认顾问）

**每个对话单独决定是否使用顾问。** 新对话默认关闭、不自动开启，默认预填会诊 `breakthrough`；没有默认开启的顾问、没有隐式派发。上次选择的模型/策略/思考深度只作新对话预填（全局配置只承担预填，不继承开关，也不自动派发）。在本对话开启（`/advisor on` 或 `session on`）时以单条命令原子写入 `enabled` 与锁定的模型/策略/思考深度，并在成功文本附隐藏快照，重启后不漂移。输入框「顾问」胶囊是单页：选本对话顾问模型、打开/关闭本对话开关、选择三档策略（默认会诊，可改节点把关或定时巡检），没有全局设置 Tab、全局写入口或 inherit 按钮。选择模型只保存本对话配置，不自动开启；未选模型时点开关只提示先选模型。后续轮次保留同一对话的选择，其他对话不受影响。

全局 `enabled` 已删除硬刹车语义：它不再拦截、也不再预先解除任何对话；有效启用只看本对话配置与本对话开关。升级前被全局关刹住或旧投影含 `enabled=true` 的对话按 fail-closed 处理：首次恢复时剥离旧启用位，须用户在该对话内重新开启才会派发，不静默复活。

`finalReview` 已改为**本对话开关，默认关闭**（在胶囊或 `/advisor session finalReview on|off|clear` 中按对话切换，全局值不再静默派发）；`fallbackRoute` **已删除**（不再存在降级换路逻辑，也不再保留该配置项）。

| 入口 | 作用域 | 落地位置 |
|---|---|---|
| 设置页 | 精简为**四项全局高级配置**入口（外发前确认 `confirmBeforeSend`、脱敏 `redactBeforeSend`、隐私档位 `privacyTier`、决策日志 `decisionLogEnabled`），注册 `settings.section` | 日常开关、模型、思考深度、协作模式与收尾复核走输入框「顾问」胶囊 |
| 输入框底部「顾问」胶囊 | 纯图标 + 状态点；点击展开单页：本对话开关、顾问模型、三档策略、思考深度与收尾复核（`finalReview` 默认关闭），主屏新增「测试连通」一键原位测活（关闭顾问亦可测活）；无全局 Tab、无全局写入口、无 inherit、无跳设置页按钮 | `client.js` 注册 `conversation.input.right` |
| `/advisor` 斜杠命令 | 裸 `/advisor` 只读报告本对话状态，不开启、不写全局；`/advisor on\|off` 只开关本对话（`on` 须已选模型），不写全局；`/advisor session on\|off\|strategy\|model\|reset` 与 `/advisor provider/model` 只作用于当前会话；`/advisor status\|test\|models` 只读或探活；`/advisor ask <provider>/<model> [--effort <level>] <焦点>` 单次临时点名强顾问，`/advisor audit [general\|security\|architecture\|release]` 登记领域检查清单盲审 | `src/advisor-command.js`、`src/advisor-ask.js` |

### 显式独立复核（`/advisor audit`）

`/advisor audit` 给**下一条人工消息**登记一次独立复核；`/advisor audit off|cancel|revoke|clear` 撤销登记，`/advisor audit status|show` 只读查看状态。这条命令**只登记**：不派发、不改全局开关，也不会被后台通知消费。总开关关闭、没有配置顾问路由、或 `auditPolicy` 为 `off` 时直接拒绝登记；标记默认 30 分钟过期（`auditMarkTtlMs=1800000`）。

- **通道与次序**：回合收尾时 audit 通道独立分流——它**先于**普通收尾复核注册，并在同步段 claim 本轮，普通收尾复核因此让位；**即使 audit 失败、超时或被用户拒发，普通收尾复核也不会自动补位**。audit 是**与三档策略正交的显式入口**：不是第四档、不是第七个阶段，silent-review 与普通收尾复核的固定 system 提示词都没有改动。
- **证据包（确定性，按来源正选；仅看首尾两条人工消息 + 本轮工具结果）**：本轮人工请求 = 最后一条人工消息，其后内容属本轮；任务锚点 = 会话第一条人工消息（本轮请求即它时不重复选）；**多轮补充的材料请在本轮消息内完整重述**；本轮工具结果在 `privacyTier=full` 下入选（`summary` 档下整类排除），**工具调用参数与图片一律不出本机**（即使全局开启图片外发，audit 首版也只留图片计数与痕迹）；主模型正文与草稿、运行时通知、先前顾问意见、更早的人工消息与更早的工具结果一律排除，并在确认卡、包头与审阅行里按类别计数可见。包版本形如 `ev1-<12 位 hex>`，只随被选材料变化——**改写主答不改变包版本**。
- **派发与强制确认下限**：结构上零工具（`tools: []`）；顾问返回 `audit-v1` 的单个 JSON 对象（阶段 blind）；**无论全局 `confirmBeforeSend` 是否为 `false`，audit 派发前都必须通过既有确认卡展示整包预览（含遗漏计数）并由用户确认**；用户拒绝、超时或宿主无确认入口时本轮 audit 终止且挂可见失败行，绝不回退为静默外发。
- **交付与已逐项回应口径**：审阅行注入主模型，要求按风险 id 逐项给出公开回执 `[audit-disposition] <ID> accept|partial|maintain|defer | reason | refs=… | check=…`；回合结束时出回执行。**处置理由为空或 `refs` 不在证据包内时不记已逐项回应（`resolved`），保持未决**；无有效回执的条目显示为未说明处理并保持未决。`resolved` 语义为「**已逐项回应**」（不代表双方已达成一致）；主模型选 `maintain` / `defer` 时，折叠行会显式标注未决分歧数，不只显示「已逐项回应」。
- **未完成一律不背书**：策略关、总开关、范围外、路由缺失、同模型、路由受限、谱系未核实、并发、预算、内容阻断、用户拒发、顾问调用失败、超时、取消、契约不符、证据不足、输出未结构化、交回失败、回合中断/已结束——全部结成终态并挂 `outcome=failed` 的用户可见行，正文写明「没有拿到独立意见，普通收尾复核不会自动补位，不构成通过」。顾问声明证据不足或输出未结构化时保留可读原文，但**不交付给主模型**。
- **谱系与隔离如实标注**：首版谱系一律 `unknown`（本机无法核实模型家族，折叠行标题直接带「谱系未核实」）；隔离口径为 `assisted_main`（本轮曾咨询过顾问或收到巡检建议，不以 `advisorSawAllWork` 当前值判断）/ `selected_evidence`（包内含工具结果）/ `input_isolated`，**不宣称双方独立形成**。若用户请求本身贴入了既有结论，首版暂不自动识别 `anchored_source`。
- **领域检查清单模板**：`/advisor audit [general|security|architecture|release]` 支持 `on` / `mark` 形态（默认 `general`），`pending` 态可直接原地切模板；`security` / `architecture` / `release` 各 5 项必检清单注入 `stage` 尾注槽位，不触碰 system prompt 前缀且受改稿 `requiredTail` 保护。顾问漏报必检项时自动补齐 `unknown (omitted by advisor)` 并标记 `checklist_incomplete`，不静默当作已覆盖。
- **配置**：`auditPolicy`（仅显式标记 `explicit` / 关闭 `off`，默认 `explicit`）与 `auditFamilyPolicy`（尽量不同 `prefer_different` / 必须核实不同 `require_verified_different`，默认 `prefer_different`）不显示在桌面设置页（设置页仅保留外发前确认 / 脱敏 / 隐私档位 / 决策日志四项），需通过 profile 配置（如 `cordis.patch.yml`）修改；选择 `require_verified_different` 且本机无法核实谱系时不外发，终态 `family_unverified`。`auditTimeoutMs`（默认 `100000`）与 `auditMarkTtlMs`（默认 `1800000`）仍只靠默认值或 profile patch 生效；深度/模板已固定为 `blind` / `general`，旧键 `auditDepth` / `auditTemplate` 已移除并静默忽略。
- **首版不做**：领域检查清单已通过命令行 `/advisor audit <template>` 落地，暂不做 A2 两段核对请求、跨谱系自动证明与按风险自动排队。

状态：0.15.6（兼容 DSH 0.3 线与 `0.4.0-rc.1+`、13 组宿主契约守卫与 Cordis `0.4.1+` `serial/bail` 防护、`decision-log` 状态白名单与 `finalReview` 超时可见性修复、`postProbe` 404 分流、`npm run check` 82 文件全覆盖与 `report.mjs` 下发档位汇总；按对话自决、单页胶囊、默认关闭且新对话预填上次选择需手动开启、`finalReview` 本对话开关默认关闭、设置页精简为四项全局高级配置；DSH 0.2.x 用户请留在 0.11.4）。

## 三档协作模式

| 模式 | 配置值 | 适用场景与行为 |
|---|---|---|
| **节点把关** | `minimax`（可选） | 动手前、卡住、换方向、收尾四个节点介入；输出约 300 词精炼三段复核，默认 `full` 上下文，单轮上限 4 次 |
| **疑难会诊** | `breakthrough`（本对话默认） | 手动开启后默认使用：编程、论文、PPT、学习、方案取舍等常见多步任务，常规直出任务尽量少打扰，遇难题（`solve`/`decide`）、证据冲突或连续工具失败 ≥2 次时介入；新装默认 `compact` 压缩早期只读输出，单轮上限 2 次。旧全局 `strategy=proactive` 只作预填，仍须在本对话手动开启后才生效，不会自动巡检 |
| **定时巡检** | `proactive` | 隐藏 `consult_advisor` 工具，由运行时在 `agent/pre-step` 每隔 `reviewEverySteps`（默认 10 步）自动请顾问审阅进展；新装默认 `compact`，异常时 fail-open 不阻塞主循环 |

三档模式之上提供**收尾复核（初答可能已显示）**（`finalReview`），**在 0.15.0 中改为本对话开关，默认关闭**：仅在当前对话显式开启后才会在回合收尾派发，全局 `finalReview=true` 不会随会话开启静默派发。以下为设计说明。
回合收尾时（`agent/turn-stopping`）由运行时确定性地请顾问复核一次——对应上游
MiniMax Code 0.8.5 的 `createFinalReviewHook`。它解的是「模型不愿主动调工具」这个
P0：模型不主动问时，这条路径保证顾问仍然看过交付物；有建议就把建议交回主模型，
让它补充或改写回复；顾问判断无必改硬伤（`NO_CONCERNS`）时默认静默。

> **边界与兼容性说明**：由于 DSH 宿主的 `agent/turn-stopping` 在初答落库后才触发，
> 初答仍会保留在会话记录中（**收尾复核发生在初答展示之后**，不是交付前拦截）；插件在客户端把
> `<advisor-review>` 渲染为折叠的「顾问审阅建议」行，并在后续回复下方标注
> 「已附顾问审阅意见 · 主模型已回应」（不删除初答、也不改动宿主全局折叠设置）。
> 尾注**不再断言**「已按顾问意见修订」——「之后有回复」证明不了主模型按顾问意见改了什么。
> 顾问本轮没给出意见时（失败 / 超时 / 未确认），这一行**单列**为「顾问本轮未给出意见」并标出失败类别：
> 没有建议可引用，也没有建议可忽略，所以不显示「引用 / 忽略」，尾注也不会说成「已附意见」。
> 此外，DSH 仍在持续迭代，后续 `agent/turn-stopping` 时机或客户端对话契约是否调整尚未可知，
> 宿主升级后建议重跑 `node evaluation/probe-final-review.mjs` 复核。

### 多批分段审阅已移除（0.15.0 PR 3）

`multiBatchEnabled`、`maxBatchesPerReview`、`maxChunkRetries` 三键与 `src/chunk-planner.js`、`src/batch-review.js` 已一并移除；工具通道只走单包路径：保留单包动态预算、O2 预算优先保真、覆盖率摘要、输入截断提示与历史日志解析兼容。超出单包预算时如实裁剪并在 `coverage` / `partialReasons` 中报告缺口，不再拆批或做综合调用。旧 `cordis.patch.yml` 若仍残留这些键，归一化时静默忽略、不报错也不产生行为。收尾复核与 proactive 始终单包。

## 核心特性

- **单次临时强顾问路由（`/advisor ask`）**：`/advisor ask <provider>/<model> [--effort <level>] <焦点>`（支持 `-e`、`--effort=`、`none -> off`）针对单次焦点临时点名一个强顾问，不写入本对话开关、模型/策略/思考深度或全局配置，状态与会话投影零污染；关闭态也可显式点名，但拒绝与主模型同路由。完整复用外发脱敏、确认预览、预算守卫与标准无工具 LLM 路由（`tools: []` 与工具调用硬拦截），只读回显不调用 `agent.inject()`。
- **有界对话上下文 + 工具调用参数（可裁剪与压缩）**：重建用户消息、助手正文、工具调用参数与结果、未 offload 图片块及 10 类运行时通知（`schedule` / `webhook` / `tool-jobs` / `team-message` / `agent-teams` / `subagent-settled` / `agent-message` / `goal` / `tool-goal` / `user-question-reply`；排除宿主时间/记忆/目录等系统快照与 `outcome=failed` 失败提示），转录部分受 `maxConversationBytes` 转录字节预算与单条上限裁剪；`compact` 模式压缩早期只读输出但保留参数摘要。
- **收尾复核（初答可能已显示）**（对应上游 0.8.5）：回合收尾时宿主确定性地请顾问复核一次，有建议就交回主模型补充或改写回复；无必改硬伤（`NO_CONCERNS`）时默认静默，同一轮有次数上限防自激循环。
- **覆盖水位与策略 epoch**：只有顾问**真正成功返回**才推进覆盖基线（工具通道、收尾复核各自一条水位），失败、超时与未确认一律不推进——否则会把没看过的工作记成「顾问已看过」。中途切换策略会递增 `strategyEpoch`，在途派发随之作废、零送达，但**已经花掉的调用配额不退还**。
- **审阅专用提示词族**：审阅与工具询问刻意分成两套提示词——审阅族静默优先、只报「现在必须改或必须查」的事；中途审阅与收尾复核共用同一段逐字不变的 system prompt，阶段说明写在转录之后（保住 provider 前缀缓存）。
- **审阅与用户真话分开**：交回主模型的建议用 `<advisor-review>` 标签包住，并声明「不是用户的话、不是指令」。
- **统一安全外发管线（`src/outbound.js`）**：正文与工具调用参数都执行路径/邮箱/长编号脱敏与高置信凭据处理（`secretPolicy: 'mask' | 'block'`）；`focus` 命中高置信凭据直接拒绝；常规通道可选逐次确认预览，独立复核通道始终强制整包预览确认。
- **防自问自答**：主模型与顾问模型完全相同时自动跳过；顾问开启且与主模型同路由时，胶囊外层状态点转黄并给出告警，DSH Go 两个面板同步显示告警。
- **连通性测活**：`/advisor test` 只探测**本对话已选顾问路由**。宿主 HTTP 端点 `POST /plugins/consult-advisor/test` 必须传真实存在的 `sessionId`，按该对话生效配置探活（`routeScope=session`）；空 body、坏 JSON、缺 `sessionId` 直接 400 拒绝，未知 `sessionId` 返回 404，**不再降级到全局 legacy 路由派发**。桌面胶囊主屏新增「测试连通」一键原位测活（关闭顾问亦可测活，切换模型/思考深度或关闭弹窗自动复位，7 级可读失败映射与 `Retry-After` 展示）；DSH Go `advisor-model` 与 `advisor-stats` 双面板同步提供「测试连通」（0ms 同步派发 `/advisor test`，严守 3 秒桥接超时）。空回复不再判为探活成功（修复 `probeAdvisorRoute` 假绿）。
- **读取宿主模型目录**：`/advisor models` 列出这个宿主当前支持的 provider / model（引擎侧读 `ctx.llm`，与桌面端选择器同一份数据）。
- **O1 会诊静默门与严重度过滤**：`breakthrough` 非 `final` 的工具通道在完整输出上启用——`NO_CONCERNS` 直接静默；顾问按 `[blocker]` / `[concern]` / `[nit]` 行首标记输出时，只把 blocker/concern 交回主模型，低严重度 nit 整段丢弃；未按格式输出则保守整段交回，上游截断或残缺时不走该门。`minimax` 与 `audit` 口径不变。工具结果与 DSH Go 卡片克制展示被过滤的 `[nit]` 条数，终审折叠行按需显示 `已滤 N 条 nit` 轻徽标；不改变 120 字符 `summary` 格式，历史消息零渲染。
- **O8 纯文本长答终审**：本轮没有实质工具调用（0 次工具调用，或仅调过 `todo_write` 且未声称改动产物）且收尾回复 ≥ 200 码点时，只要本对话显式开启 `finalReview: true`，也会触发一次 `answer` 口径收尾复核（按 `activity` 计量 1 次，不伪造工具数）；同版不重审。未显式开启或仅靠 `proactive` 兜底不触发。终审折叠行按需显示 `纯文本复核` 轻徽标。
- **只读追问 / 证据补交轻协议（`[NEED_EVIDENCE]`）**：非 `summary` 档允许顾问在回复末尾附最多 3 条结构化只读证据追问（`target` / `why` / `check`），请求主模型补充具体只读证据；顾问仍零工具且绝不自动续跑。与 O1 严重度门限联动、不静默吞掉，追问在工具结果与 DSH Go 工具卡结构化呈现，`decisions.jsonl` 零正文落盘。
- **高频 Provider 适配硬化**：思考流块（`reasoning-delta` / `thinking-delta` / `block-start|end`）纯计数观测与前导 `<think>` / `<thinking>` 剥离；未闭合思考链撞输出上限时清空可见正文并标记 `unclosedThinking`，杜绝半截思考链被当建议或送入 `audit` JSON 解析，零思考链原文写入日志。单包原子 `tool-call` 流事件硬拦截，加固零工具契约；429 限流提取 `Retry-After`（秒 / 毫秒 / 时长 / HTTP-date / 响应头，夹紧 `[1, 3600]`）并精准分类限流消息；统一 `tool` / `final-review` / `proactive` / `audit` / `advisor-ask` 五通道空正文排查提示。
- **跨厂商多模态降级**：顾问模型不支持图像时自动剥离图片并降级纯文本重试一次。
- **轻量运行统计**：`/advisor status` 展示调用次数、成败、平均耗时与累计 token 用量（纯元数据，不记录正文；旧设置页统计卡片已随顾问设置页删除）。
- **决策日志**：每次介入的元数据写入 `$DSH_HOME/consult-advisor/decisions.jsonl`——时间、会话、通道、**写入方的插件版本**（旧记录归 `unknown`）、结局、耗时、token 与建议正文的 SHA-256 前 12 位。**正文与任何对话内容都不落盘**；按字节轮转，默认保留 3 个文件，可在设置里关掉。
- **采纳推断**：建议送达之后主模型做了什么，决定这条建议算不算数——做了写类操作记 `write`，收尾复核后补充/改写了回复记 `rewrite`，回合结束仍无信号记 `none`。
- **预算闸门（单进程范围）**：会话内与每日的顾问调用次数与 token 上限（0 = 不限）；**已真实派发的失败计入次数与已知 token，未派发早退不计**；越线后持续停发，每日上限跨会话、跨重启有效，状态面板会提示已停发；并发预占按请求超时对齐并在途续期。注意：预算与并发保证为**单进程范围**，多进程/多客户端并发共享上限尚未实现。
- **效果报告**：`npm run report` 从决策日志汇总 NO_CONCERNS 率、送达率（以发起次数为分母并扣除 `delivery=failed`）、p50/p90 时延、单建议 token（分子分母同口径）、采纳率与分通道明细，并单列「终审增量」与 O8 纯文本长答终审统计（`textOnlyFinalReview`）；另按**版本 × 通道**给出决策数、实际派发数、token 与时延样本数（p99 仅供参考，空通道显示零样本而非零故障率），并把 `coverage.status`、`partialReasons`、输入/输出裁剪原因与宿主修剪分列，新增 O1 分通道 `[nit]` 过滤统计（`severity.byChannel`）与 `stuck-nudge-v2` 轻摘要（`--version` 过滤时标注 `unscopedByVersion`）。必要证据缺失率只用分母已知且大于零、计数齐全的样本做分母；「必要证据全到但输出耗尽」与「仅背景被压缩」分开计。`scripts/observe-nudges.mjs` 新增独立的 `stuck-nudge-v2` 汇总块（不污染冻结的旧 T0 观察队列），并复用 `createDecisionLog().readAll()` 合并读取轮转分片。
- **失败可见**：所有失败收敛成可判定类别（限流 / 5xx / 超时 / 路由不可用 / 输出无法解析 / 输出被截断 / 取消 / 未知），每类都明说「本轮没有给出意见」——认不出来的失败也绝不静默。失败行在客户端**单列**，禁用「引用 / 忽略」与「已附意见 / 已按顾问意见修订」口径。
- **失败提示首次可见、同因合并**：同一任务里同一个失败原因只挂第一条可见提示，其余合并成计数（诊断日志里留 `*-failure-notice-merged`）；换任务、换原因或任一通道成功后冷却清零。
- **用户不发即不再追问**：用户在确认卡上明确选「不发送」或改用手输后，**同一任务**里的自动通道（定时巡检、收尾复核）不再追问，也不跨通道重弹同一请求；用户发新消息即新任务，自动恢复。卡片没被回答（`no_answer`）或宿主没有确认入口（`no_answerer`）不算用户决定。
- **巡检请求时限**：定时巡检单次请求 120s（`proactiveTimeoutMs`，可 patch）；超时按 `timeout` 归类并 fail-open，不阻塞主循环。
- **降级路由（已删除）**：0.15.0 已移除 `fallbackRoute`；上游返回 429/5xx 等错误时仅派发一次、如实报告失败分类，不再换路重试。
- **审阅行动作**：审阅行可「引用到输入框」或「忽略」；「忽略」把用户的明确表态写进决策日志（只记元数据），汇总时显式忽略优先于推断。
- **隐私档位与图片闸门**：`privacyTier=summary` 只外发用户与助手的文字轮次；`full` 档的图片过总开关 / 张数 / 单图体积三道闸门。
- **截断可见**：单条消息、工具参数、锚点压预算、整条省略、用户改稿被截，都会在载荷或结果里明说，不再静默切掉尾部。
- **零依赖模块化前端**：`client-src/` 下的源码模块由零依赖脚本生成单文件 `client.js`。

### 卡住提醒与观察术语

| 术语 | 含义 |
|---|---|
| **卡住提醒** | 仅在「疑难会诊」模式（`breakthrough`）下，连续工具失败或自测失败达到冻结阈值时，运行时向主模型上下文注入的提醒，建议主模型视需要调用 `consult_advisor`。提醒本身不外发、不强制执行，也不是顾问意见。 |
| **提醒注入次数** | 每次实际注入都计数；同一回合内可能按既有冷却规则再次提醒。 |
| **独立提醒事件** | 一个回合内只要实际注入过提醒就计 1 个事件，同回合重提醒不重复计。预登记观察的分母用它。 |
| **跟随（提醒后调用顾问）** | 实际注入提醒后，主模型在同一回合调用了 `consult_advisor`。只表示“随后调用”，**不代表采纳建议**；“成功取得建议”（`nudgeSucceeded`）另计。 |
| **误报** | 人工判断某次提醒其实没有必要（任务并未卡住）。现有日志没有人工误报标签，`observe-nudges.mjs` 不计算误报数；**未跟随不等于误报**。观察期脚本、预登记阈值与模型可见提醒文案均保持冻结。 |

## DSH Go 手机端

本插件兼容 [DSH Go](https://github.com/ccch1mneyyy/dsh-Go)（DSH 的第三方手机 App）。适配分两层：

| 位置 | 需要什么 | 覆盖范围 |
|---|---|---|
| **原生工具卡** | 工具的 `output.presentationMeta` 里放 `{"dsh-go/view": …}`（见 `src/dsh-go/card.js`） | **所有主机**：顾问建议在 dsh-go App 里画成卡片，其他主机照旧显示通用工具行；工具卡结构化展示 O1 过滤掉的 `[nit]` 条数与 `[NEED_EVIDENCE]` 只读追问提示 |
| **原生面板 `advisor-model` 与 `advisor-stats`** | `package.json` 的 `dshGo` 清单 + `ctx.dshGo` 宿主半侧（见 `src/dsh-go/host.js`） | **装了 dsh-go 桥接的主机**：两个面板都按当前对话读取真实生效态，并直接下发会话级 `/advisor` 命令控制顾问开关、模型、协作模式、思考深度与收尾复核；不写全局配置。无对话上下文时安全降级为单条短提示，不派发命令 |
| **原生配置与模型目录** | 同上 + `ctx.llm` 的模型目录（见 `src/dsh-go/model-catalog.js`） | 模型目录供查看与选择；`advisor-model` 主屏直接选服务/模型、切协作模式与思考深度（模型声明子集优先，含 `off` / `max`），`advisor-stats` 展示聚合统计并可直接调整开关/策略/思考深度/收尾复核。旧原生全局表单仅保留兼容读取，并隐藏 8 个旧全局键 |

要点：

- `ctx.dshGo` 只在装了桥接的主机上存在，所以用 `ctx.inject(['dshGo'], …)` 挂载，**不写进插件顶层 `inject`**——否则没桥接的主机上整个插件起不来。
- **手机端的旧原生配置表单只保留兼容读取**：`enabled` / `provider` / `model` / `route` / `strategy` / `finalReview` / `finalReviewInterimMode` / `finalReviewProactiveFallback` 共 8 个旧全局键已在 DSH Go 原生表单隐藏，不再参与本对话派发；全局 `enabled` 不再是硬刹车。原生表单里的 `reasoningEffort` 全局项只作预填/兼容读取，手机端面板的思考深度控件直接对当前对话下发 `session reasoningEffort <档位|clear>`，以会话级生效态为准。
- 手机端 `advisor-model` 与 `advisor-stats` 均按当前对话读取生效态：开关、模型、协作模式、思考深度与收尾复核的每次点选都映射为单条会话级 `/advisor` 命令并刷新关联面板，不写全局配置；无对话上下文时所有会话级动作只返回短提示 toast。
- 两个面板均新增「测试连通」按钮：以 0ms 同步派发 `/advisor test` 探测当前对话生效路由（结果回显在对话命令输出中），严守 3 秒桥接回调超时；桌面端胶囊则通过宿主测活端点原位展示 7 级可读失败原因与 `Retry-After` 提示。
- 工具卡展示 O1 过滤掉的 `[nit]` 条数，并按 8 KiB 卡片预算精简呈现 `[NEED_EVIDENCE]` 只读追问（`target` 与 `check`，完整 `target` / `why` / `check` 见工具结果与 `/advisor ask` 输出）；追问不会触发自动续跑，也不落盘正文。
- 顾问已开启且与当前对话主模型同路由时，两个手机端面板都会显示同模型告警；桌面端胶囊外层状态点同步转黄并给出告警，避免自问自答。
- 面板里换 provider 会**同时校正 model**（新 provider 目录里没有旧 model 就退回它的第一个模型），不会留下配不上的路由。
- 面板**只推聚合数字，不含会话正文**；顾问建议正文本来就会作为工具结果进对话记录，所以工具卡里可以显示。
- 面板不显示「主模型 credits」：倍率要读 profile 的 `creditMultiplier`，宿主不暴露它，插件侧也还没接线——宁可少一行，也不显示恒为 0 的编造值。
- 想知道这个宿主支持哪些模型，随时可以 `/advisor models`（任何主机都能用，不限 dsh-go）。
- 手机本机引擎装插件：在 App 的「终端」里执行 `dsh plugin --profile web add /绝对路径/你的插件`；远程主机在主机上执行。
- 校验：`node ../dsh-go-kit/bin/check.mjs . --load`（dsh-go 仓库的 kit，未发布到 npm，需在仓库内引用）。


## 数据与隐私

顾问模型会收到你的对话内容（默认已脱敏）。请按你对该模型服务的信任程度配置：

| 配置 | 默认 | 作用 |
|---|---|---|
| `redactBeforeSend` | `true` | 发送前脱敏路径、邮箱、长编号 |
| `secretPolicy` | `mask` | 命中高置信凭据时打码；`block` 则整次拦截 |
| `confirmBeforeSend` | `false`（代码默认与安装补丁一致） | `true` 时每次常规外发前都确认预览；关闭后普通单包外发静默脱敏进行。桌面设置页四项全局高级配置之一，其中「外发前确认」开关显示并设置当前模式；DSH Go 原生表单已隐藏旧全局键。无论此开关如何，**显式独立复核（`/advisor audit`）始终强制确认**：逐次展示整包预览；改配置或升级后以实际 profile 为准 |
| `maxConversationBytes` | `120000`（`tool`、`audit` 与 `finalReview` 可自适应） | 省略且窗口可验证时（经 `resolveModelInfo` / 目录 / `modelContextWindow`），`tool`、显式 `audit` 与 `finalReview` 最高扩至 `320000` 字节；`proactive` 与未知窗口沿用 `120000`；显式配置（含 `120000`）始终作为上限。系统策略、附注、槽位与图片块另计。 |

细节见 [安全策略](docs/SECURITY.zh.md)（[English](.github/SECURITY.md)）。

## 配置参考

| 字段 | UI 可写 | 说明 |
|---|---|---|
| `enabled` | 否（旧字段，已在 DSH Go 原生表单隐藏） | **已废弃全局硬刹车语义**：不拦截、不预先解除、不跨对话生效；保留仅为兼容读取，有效启用只看本对话配置与本对话开关。旧会话迁移 fail-closed，须在本对话重新开启 |
| `provider` / `model` / `route` | 否（旧字段，已在 DSH Go 原生表单隐藏） | 旧全局顾问路由（`route` 仍与 `provider` / `model` 兼容同步）；仅记住上次选择作新对话预填，**不继承开关、不自动派发**。本对话模型来自本对话胶囊或 `/advisor <provider>/<model>`，开启时原子锁定 |
| `reasoningEffort` | 是 | 顾问独立思考强度；空串用适配器默认。全局值只作新对话预填，本对话可在胶囊或 DSH Go 面板直接选择（含 `off` / `max`）并锁定 |
| `strategy` | 否（旧字段，已在 DSH Go 原生表单隐藏） | 旧全局策略只作新对话预填；本对话策略只认本对话选择（未选默认 `breakthrough`），开启时原子锁定，不会自动开启巡检 |
| `reviewEverySteps` | 是 | `proactive` 巡检间隔，默认 `10`（1–100） |
| `finalReview` | 是（仅本对话胶囊 / `/advisor session finalReview`；全局旧字段已在 DSH Go 原生表单隐藏） | 收尾复核本对话开关，**默认关闭**；全局值不会随会话开启静默派发 |
| `finalReviewInterimMode` | 否（patch，已在原生表单隐藏） | 中途汇报回合（只读巡检/异步等待）处理方式：`skip`（默认跳过）或 `review`（改用阶段巡检口径）；Web 设置页暂未暴露 |
| `finalReviewProactiveFallback` | 否（patch，已在原生表单隐藏） | proactive 早停兜底，默认 `true`：回合在巡检步数内就收尾、本轮巡检又没覆盖过时补一次收尾复核；Web 设置页暂未暴露 |
| `scope` / `mainModels` | 是 | `all` 或 `selected`（仅指定主模型） |
| `decisionLogEnabled` | 是 | 决策日志开关，默认 `true`（只记元数据，不记正文） |
| `privacyTier` | 是 | `full` 发送有界对话上下文（含工具结果/参数与 10 类任务相关运行时通知，排除宿主系统快照与失败状态行）；`summary` 只转发用户与助手的文字轮次（工具结果、工具参数与运行时通知不出本机）；非法值失败关闭回落 `summary` |
| `outboundImagesEnabled` / `maxOutboundImages` / `maxOutboundImageBytes` | 是 | 图片闸门：总开关、张数上限（`0` = 不限）与单图体积上限（图片块仅保留白名单元数据，原图数据本身不做 OCR 原样转发） |
| `redactBeforeSend` / `secretPolicy` | 是 | 脱敏开关与凭据策略（`mask` 打码继续 / `block` 整包拦截；非法值失败关闭回落 `block`） |
| `fallbackRoute` | 已删除 | 0.15.0 已移除该配置项与降级换路逻辑 |
| `budgetMaxCallsPerSession` / `budgetMaxCallsPerDay` | 是 | 会话内 / 每日的顾问调用次数上限，`0` 或留空 = 不限（只在单个 DSH 进程内协调，多窗口/客户端不共享；已真实派发的失败也计入） |
| `pilotPreset` | 否（patch） | 试点 preset；空串表示不筛选 |
| `maxConversationBytes` / `maxOutputTokens` / `maxEvents` / `maxFocusCodePoints` | 否（patch） | 转录字节预算（默认 `120000`，省略且窗口可验证时 `tool`、显式 `audit` 与 `finalReview` 最高扩至 `320000`，`proactive` 与未知窗口沿用 `120000`，显式配置含 `120000` 始终作为上限） / 输出控制：**未显式配置 `maxOutputTokens` 时插件不下发 `maxTokens`、不做声明上限上探、不做硬顶回退**；`maxTokens` 未定义时预算预占按 `ceil(输入字节/3)+4096` 保守输出预留计算（不是下发上限，不按 0），结束后按真实 usage 结算；宿主 `prepareCall` 可能填入模型默认 `maxTokens`，插件把宿主实际生效值 `hostMaxTokens` 与 `hostMaxTokensSource` 写入诊断、决策日志与 last dispatch（含 proactive 截断），因此界面与文档不宣称“无上限”。**显式配置 `maxOutputTokens` 时原样下发并记录来源；显式值可能低于模型默认或导致思考过程占满额度而截断，由用户自行承担，插件不再动态上探或代改。** 本地正文上限 `maxResponseBytes` 默认 `32768` 保持不变 / 本地事件窗口上限（默认 `4000`） / `focus` 提问码点上限（默认 `2048`，范围 `256–8192`，超限显式拒发并回报精确码点数与超出量；**隐私提示**：`focus` 在 `privacyTier=summary` 下同样会外发，调大上限会放大自由文本外发面，最小化场景建议保持默认） |
| `contextMode` / `reviewProfile` | 否（patch） | `full` / `compact`；`general` / `security`。**实际来源**：安装补丁不写死 `contextMode`；工具通道与收尾复核按 `args.context` → 显式配置的 `contextMode` → `breakthrough` 策略下 `compact` → 否则 `full`；定时巡检在未显式配置时固定 `compact` |
| `confirmBeforeSend` | 是 | 常规单包通道确认预览（桌面设置页四项全局高级配置之一：开启时先展示预览卡，关闭后静默脱敏发送；独立复核始终强制确认）。**实际来源**：代码归一化默认 `false`，安装补丁（`cordis.patch.yml`）同为 `false`；用户明确选「不发送」后同一任务的自动通道不再追问。新装默认静默脱敏外发；**独立复核（`/advisor audit`）不受此开关限制，派发前强制整包预览确认** |
| `routeContract` / `routeTransport` / `routeSandbox` | 已删除 | 已移除并静默忽略；顾问侧默认走标准无工具 LLM 路由，第三方 CLI 桥接插件的沙箱与重试由其自身负责 |
| `decisionLogPath` / `decisionLogMaxBytes` / `decisionLogMaxFiles` | 否（patch） | 日志路径与轮转阈值 |
| `budgetMaxTokensPerSession` / `budgetMaxTokensPerDay` | 是（高级选项） | 会话内 / 每日的顾问 token 上限，`0` 或留空 = 不限（只在单个 DSH 进程内协调；已真实派发的已知 token 计入）；Web 设置页放在「高级选项」 |
| `auditPolicy` / `auditFamilyPolicy` | 是（高级选项） | 显式独立复核通道（`explicit` 仅显式标记 / `off` 关闭）与复核模型谱系策略（`prefer_different` 尽量不同 / `require_verified_different` 必须核实不同），详见[显式独立复核](#显式独立复核advisor-audit) |
| `auditTimeoutMs` / `auditMarkTtlMs` | 否（patch） | 100s 超时、30 分钟标记有效期；深度/模板已固定为 `blind` / `general`，旧键 `auditDepth` / `auditTemplate` 已移除并静默忽略。详见[显式独立复核](#显式独立复核advisor-audit) |

### 路由归一化规则（`route` 与 `provider`/`model`）

- **`provider` 与 `model` 同时非空时优先**：即使配置里还留着旧的 `route` 字段，实际生效路由始终是 `provider/model`；不一致的旧 `route` 会被忽略，并在 `/advisor status` 显示配置冲突警告（精简 Web 设置页已移除「当前生效的触发方式」区域）。
- **只有 `provider` 与 `model` 都为空时**，才从 `route` 按第一个 `/` 切分为 provider 与 model（各自去首尾空格）。若 `route` 没有有效 `/`，视为未配置路由。
- 两者只填其一不会被 `route` 补全（启用时校验报错）；在顾问胶囊或通过 `/advisor` 选择模型时，会同步将一致的 `provider`、`model`、`route` 记作新对话预填。若旧配置里残留冲突 `route`，请手动删除或将其对齐到实际生效路由。

## 参与维护

这个插件想长期可用，靠一个人维护不住，欢迎一起搭：

- **报告问题 / 提需求**：开 [issue](https://github.com/brokenstring777/dsh-consult-advisor/issues)。新功能请先开 issue 讨论，避免白做。
- **认领任务**：[CONTRIBUTING.md](.github/CONTRIBUTING.md) 里列了适合新来人的方向（文档翻译、评测样本、Provider 适配、UI 体验、回归防线），留言即可认领。
- **路线图**：[docs/ROADMAP.md](docs/ROADMAP.md) 列了接下来要做的事和明确不做的事，欢迎在其中提 PR。
- **提交 PR**：见 [CONTRIBUTING.md](.github/CONTRIBUTING.md) 的硬约束与自检清单；本地跑 `npm run check && npm test` 即可。
- **安全漏洞**：不要公开 issue，按 [安全策略](docs/SECURITY.zh.md)（[English](.github/SECURITY.md)）私下报告。
- **行为准则**：[CODE_OF_CONDUCT.md](.github/CODE_OF_CONDUCT.md)。

发布流程：推 `vX.Y.Z` tag → CI 校验并发布到 npm → 自动生成 GitHub Release → 重建 Discover 索引。
维护者细节见 [docs/PUBLISHING.md](docs/PUBLISHING.md)。

## 开发

> 运行全量测试前需先执行 `npm install`：`index.js` 导入 `@deepseek-ai/schemastery`，该包只声明在 `peerDependencies`（`>=3.18.4 <4`），不在 `dependencies`；`package.json` 没有 `dependencies` 字段。`npm install` 会按锁文件安装开发依赖与 peer 依赖；缺少 `@deepseek-ai/schemastery` 时，导入 `index.js` 的部分测试文件将无法加载。

```bash
npm install         # 安装依赖（含 @deepseek-ai/schemastery；跑全量测试必需）
npm test            # 离线单测
npm run check       # 前端产物同步校验 + 全文件语法检查
npm run build:client
```

## 许可证

[MIT](LICENSE)

## 顾问减量：按对话自决（当前版本，替代下方 0.13.0 全局覆盖语义）

- **默认关闭、无默认开启顾问**：新对话 `enabled` 未开启，零派发；仅记住上次模型/策略/思考深度作新对话预填，不继承开关、不自动派发。选模型只保存本对话配置，不自动开启。
- **手动开启默认会诊**：本对话未选策略默认预填 `breakthrough`；可改 `minimax` / `proactive`。策略只认本对话选择（开启时原子锁定），旧全局 `proactive` 仅作预填，不会自动开启巡检。
- **单页胶囊与精简设置页**：胶囊为纯图标 + 状态点，展开单页含「本对话开关 + 顾问模型 + 三档策略 + 思考深度 + 收尾复核（默认关闭）」，删除双 Tab、全局页写入口、inherit 与跳设置页按钮；设置页精简为四项全局高级配置（外发前确认、脱敏、隐私档位、决策日志）。
- **命令语义**：裸 `/advisor` 只读报告本对话状态；`/advisor on|off` 只作用于本对话，`on` 须先选模型，未选只提示先选模型；不写全局 `enabled`，不改其他对话。`/advisor session on|off|strategy|model|reset` 与旧 `/advisor provider/model` 同样只作用于本对话。
- **删除全局硬刹车**：有效启用只看本对话配置+开关，全局 `enabled` 不拦截也不预先解除。旧投影中 `enabled=true` 或曾被全局关闭的会话采用 fail-closed 迁移：升级后必须由用户在该对话重新开启才可派发，避免静默复活。
- **`finalReview` 与 `fallbackRoute`**：`finalReview` 已改为本对话开关、默认关闭；`fallbackRoute` 已删除。独立复核 `/advisor audit` 仍可用。
- **迁移态显示**：旧会话被迁移闸门关住时，投影 wire 字段 `needsReenable=true`；胶囊据此显示为关闭并提示在本对话重新开启一次，点击一次即发送 `/advisor session on` 重新开启（与 `/advisor status` 一致）。
- **预算**：未显式配置 `maxOutputTokens` 时插件不下发 `maxTokens`，预占按 `ceil(输入字节/3)+4096`，不按 0；宿主 `prepareCall` 实际生效的 `hostMaxTokens` / `hostMaxTokensSource` 写入诊断、决策日志与 last dispatch（proactive 截断同样记录），界面不得在宿主填回时称“无上限”。显式 `maxOutputTokens` 原样下发，风险用户自担。已删除旧动态预算字段与 `dynamic_reasoning` / `dynamic_audit` 来源枚举。

## 0.13.0 瘦身与界面收口（历史实施记录）

- **配置面 O6**：公开活跃配置 **27 项**（主区 16 / 高级 8 / 仅文档部署 3）；PR 3 清理后 `DEFAULTS` 共 **61 键**，其中 **34 键**为历史兼容读取、不出现在公开界面。详见 [配置分档](docs/CONFIG-TIERS.zh.md)。
- **设置页（历史记录，0.15.0 已精简）**：0.13.0 曾把常用项与高级项全部放在设置页；0.15.0 仅保留外发前确认、脱敏、隐私档位、决策日志四项全局高级配置，其余日常选择移至本对话胶囊；`enabled` / `strategy` / `finalReview` 已隐藏，由胶囊、DSH Go 面板或 `/advisor` 按对话控制。`confirmBeforeSend` 代码默认与安装补丁一致为 `false`（常规单包默认静默脱敏外发）；显式独立复核（`/advisor audit`）始终强制确认。
- **会话级覆盖**：在对话输入框「顾问」胶囊顶部新增「本对话」：
  - 本对话启停：`/advisor session on | off | inherit`
  - 本对话策略：`/advisor session strategy minimax | breakthrough | proactive | inherit`
  - 本对话顾问模型：`/advisor session model provider/model | inherit`（胶囊里点「固定模型…」）
  - 全部恢复跟随全局：`/advisor session reset`；查看来源：`/advisor status`（Session scope 行逐字段标明 session/global）
  - 优先级：逐字段 **会话覆盖 > 全局**；未覆盖字段实时跟随全局。会话覆盖写入当前会话日志的标准 `command/run` 事件，并通过只读投影 `consultAdvisorSession` 回灌与展示；宿主不支持投影时仅本次运行有效，不污染全局。旧 `/advisor <provider>/<model>` 只在本会话固定模型并开启本会话，不再改写全局开关；`/advisor on|off` 仍是显式全局开关。
- **观察兼容**：带会话覆盖的回合（含会话级关闭的回合）在决策日志回合摘要中标记 `sessionScope:true`，`observe-nudges` 主队列排除它们并单列计数，不计入预注册跟随率分母；无覆盖时行为与旧版一致。
- **D7 / PR 3**：改进轮次 `refinement` 已删除；`multiBatch` 分段审阅已整体移除（源码、测试、配置键均不再保留）。共移除 9 个废弃/退役键：`multiBatchEnabled`、`maxBatchesPerReview`、`maxChunkRetries`、`refineEnabled`、`refineThreshold`、`maxRefinements`、`maxInputTokens`、`auditDepth`、`auditTemplate`；旧配置携带时静默忽略、不报错不产生行为，`auditDepth`/`auditTemplate` 固定为常量 `blind`/`general`。
- **D3**：中文文档为权威；英文 README/DESIGN/PUBLISHING/ROADMAP 只保留简明概览。
