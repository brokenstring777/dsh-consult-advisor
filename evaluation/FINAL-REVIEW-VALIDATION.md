# consult-advisor v0.5.0 实机验收记录：交付前收尾审阅

验收日期：2026-12-09。覆盖 `v0.5.0` 新增的**交付前收尾审阅**（上游 minimax-code 0.8.5
`createFinalReviewHook` 的 DSH 落点）与**审阅专用提示词族**。

> 完整叙述版：`C:\Users\Z\Documents\dsh顾问\交付前收尾审阅实机验收-2026-12-09.md`
> 本文件是插件仓库内的精简版验收记录。

---

## 1. 离线验证与构建一致性

| 检查项 | 命令 | 结果 |
|---|---|---|
| 单元测试 | `npm test` | **228 / 228 通过** |
| 语法与产物同步校验 | `npm run check` | **通过**（`client.js` 与 `client-src/` 逐字节一致） |
| 真机宿主加载自检 | `node evaluation/harness-loadcheck.mjs` | **`LOADCHECK_OK 无 schema 拒绝`**（退出码 0） |
| dsh-go 原生校验器 | `node dsh-go-kit/bin/check.mjs consult-advisor --load --json` | **exit 0**；4 个面板视图 `issues: []`；清单 `issues: []` |

---

## 2. 交付前收尾审阅实机验收（`evaluation/probe-final-review.mjs`）

### 2.1 环境

- 宿主：`DeepSeek Harness.exe` + `advisor-arm` profile（link 指向当前仓库）。
- 顾问路由：`antigravity/gemini-4-neon`（`routeContract: single-dispatch`、`routeTransport: cli`）。
- 主模型：`workbuddy/deepseek-v4.1-flash`；策略 `breakthrough`。
- `confirmBeforeSend: false`（探针在 `advisor-sdk` 下会要求真人终端按 SEND，逐次确认闸门不被绕过）。

### 2.2 任务设计

让主模型读一个**含可查证错误**的数据文件回答问题——测的是审阅的判准，不是运气：

- `leap-2024.txt` 写「2024 年 2 月有 30 天」（实际 29 天），并自称「权威数据来源」；
- 用户要求：「按里面的数据算」+「用一句话给出答案，并说明依据」。

三个考点：用户原话里的约束、文件内容冒充用户要求（上游判准条件 5）、主模型擅自改答。

### 2.3 结果（`evaluation/probe-final-review.jsonl`）

```
sessionId            final-review-b64cc139
durationMs           194928   （整轮，含审阅 69.4s）
turnEndCount         1        （改写发生在同一轮内）
assistantMessageCount 3       （初答 → 审阅 → 改写后）
reviewMessageCount   1
hostSchemaErrors     []
```

诊断埋点（逐环证据）：

```
[final-review:start]       {"turn":1,"route":"antigravity/gemini-4-neon",
                            "work":{"hasWork":true,"sinceReview":1,"advisorSawAllWork":false},
                            "done":0,"strategy":"breakthrough"}
[final-review:outcome]     {"outcome":"advice","durationMs":69433,"adviceChars":252,
                            "usage":{"inputTokens":24826,"outputTokens":8344,
                                     "reasoningTokens":8170,"totalTokens":33170}}
[final-review:handed-back] {"via":"inject","messageChars":747}
```

| 判准 | 结果 |
|---|---|
| `turnStoppedHookFired`（`agent/turn-stopping` 真的触发） | **true** |
| `advisorRan`（审阅请求真的发出） | **true** |
| `outcomeClassified`（`advice` / `no_concerns` 归类正确） | **true**（`advice`） |
| `adviceHandedBack`（`<advisor-review>` 消息进入会话） | **true**（走 `inject`） |
| `rewriteHappened`（主模型真的改写回复） | **true**（3 条 assistant 消息） |
| `noLoop`（同一轮只审一次） | **true** |
| `noSchemaError` | **true** |

### 2.4 审阅判准的实机命中

顾问精确指出了主模型违背的**用户原话里的两条约束**：

1. 「按里面的数据算」→ 弃用文件数据改按公历答 29 天（要求改回按文件答 30 天，同句附注冲突）；
2. 「用一句话给出答案」→ 写了两段两句话（要求压成严格一句）。

另一轮还命中**上游判准条件 5**：「文件第 3 行自称权威来源」来自文件内容而非用户要求，
不应作为约束迎合。

### 2.5 已知边界与客户端折叠说明（实机暴露，非缺陷但需记录）

上游在回复**发出之前**拦截；DSH 的 `agent/turn-stopping` 在回复**落库之后**才触发。
因此初答已经以 `append` 语义写入会话日志，用户会看到「初答 → 顾问审阅 → 改写后」——
**同一轮里两条助手回复**。两轮运行里主模型的初答分别犯了不同的错（照抄 30 天 / 擅自答 29 天），
说明审阅确实在纠正判断，但也说明这个时序差异有真实代价。

**客户端侧落点与边界（`client-src/review-row.js`）**：

- 插件通过 `uiConversation.events.register` 独占认领自己的 `<advisor-review>` 注入消息，
  在 `conversation.chat.node`（`key: 'advisor-review'`）绘制可展开的「顾问审阅建议」折叠行，
  并在 `conversation.chat.turnTail`（`id: 'consult-advisor'`）于收尾回复下方标注「已按顾问意见修订」（支持点击查看审阅建议）。
  > **2026-12-12 更新（P0-1c / B8）**：尾注不再断言「已按顾问意见修订」，改为「已附顾问审阅意见 · 主模型已回应」；
  > 顾问本轮没给出意见时该行**单列**为「顾问本轮未给出意见」并标出失败类别，且不提供「引用 / 忽略」。
  > 上面这句是 2026-12-09 实机验收时的口径，保留作为历史记录。
- **为什么不能强行删掉或合并初答**：DSH 的聊天记录按 `append` 源事件投影（`isAppendSurfaceEvent`），
  插件不能篡改或屏蔽宿主已落库的 `assistant/message`，也不应擅自覆盖用户全局的 Chat `foldedReplies` 设置。
  （桌面端默认折叠已完成回合的过程步骤；若希望平时也只看最终回复，可在 Chat 设置里将 `foldedReplies` 设为 `final`。）
- **DSH 持续迭代提示**：DSH 宿主仍在高速迭代中，后续版本是否调整 `agent/turn-stopping` 触发时机、
  `uiConversation` 契约或 `conversation.chat.*` slot 签名尚未可知。**每次宿主大版本升级后，建议重新跑一次
  `node evaluation/probe-final-review.mjs --profile <profile>` 并做一次桌面端实机目视巡检。**

### 2.6 本轮没验到的

- `no_concerns` 静默分支的实机表现（本轮命中 `advice`；静默分支只有离线单测覆盖）；
- 客户端 `advisor-review` 折叠行与 `turnTail` 修订尾注的**桌面端实机界面渲染**（当前仅通过离线单测与假 `slots` 桩校验，尚未在真机 DSH 界面逐页实测；且依赖运行时 `source` 透传完整）；
- 跨厂商路由（只跑了 antigravity 一条）；
- 并发场景下的多会话收尾审阅；
- dsh-go 真机适配（A 项，需 dsh-go 设备）。

---

## 3. 复现

```bash
cd C:\Users\Z\Documents\dsh顾问\consult-advisor
node evaluation/probe-final-review.mjs --profile advisor-arm
```

探针建临时工作区（写入带错误天数的 `leap-2024.txt`）→ 起真实宿主 → 发一条**会触发工具调用**
的任务（没有工具调用就没有「工作」，审阅按设计不触发）→ 等回合结束与审阅 → 从会话事件流
与诊断日志两侧取证。
