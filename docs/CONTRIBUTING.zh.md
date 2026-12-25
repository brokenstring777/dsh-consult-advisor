# 参与维护 dsh-consult-advisor

[English](../.github/CONTRIBUTING.md) · [简体中文](CONTRIBUTING.zh.md)

这是 DSH 的顾问模式插件：把任意两个模型组成「主力 + 顾问」搭档，顾问只读对话上下文（受字节预算与压缩模式约束）、只给书面建议。
代码量不大，但**跨厂商路由、脱敏、契约观测、UI 热更新**这几处很容易出回归，所以贡献前请先读这一页。

## 本地开发

```bash
git clone https://github.com/brokenstring777/dsh-consult-advisor.git
cd dsh-consult-advisor
npm install          # 跑全量测试必需：安装 @deepseek-ai/schemastery（peer/runtime 依赖）与 devDependencies
npm test             # 全量离线单测（缺依赖时导入 index.js 的测试文件无法加载）
npm run check        # 前端产物同步校验 + 全文件语法检查
npm run build:client # 改过 client-src/ 之后重新生成 client.js
```

装进本机 profile（开发用 link，不发布）：

```bash
dsh plugin --profile desktop add "link:$PWD"
```

## 代码结构

| 位置 | 职责 |
|---|---|
| `index.js` | Host 侧入口：注册工具、斜杠命令、系统提示段、定时巡检、测活与统计路由 |
| `src/` | 全部逻辑模块（配置归一、对话重建、脱敏、路由契约、状态、运行时） |
| `client-src/` | 浏览器侧 7 个源码模块（文案 / 样式 / 目录 / 模型浏览器 / 胶囊单页 / 审阅行 / 入口；不注册设置页） |
| `client.js` | **生成产物**，由 `npm run build:client` 从 `client-src/` 拼出，不要手改 |
| `scripts/build-client.mjs` | 零依赖前端打包器；`--check` 用于校验产物与源码同步 |
| `evaluation/` | 评测脚本与历史验收记录，不是运行时的一部分 |

## 硬约束（改代码前务必确认）

1. **`client.js` 是生成物**。只改 `client-src/`，然后跑 `npm run build:client`；`npm run check` 会挡住漏构建的提交。
2. **顾问没有工具、没有执行权**。顾问只拿到重建出来的对话文本和一份系统提示，任何新能力都不能给它加工具。
3. **外发必须走 `src/outbound.js`**。脱敏（`redactBeforeSend`）与凭据策略（`secretPolicy`）在共享管线里执行，不要在别的模块里另抄一份。
4. **UTF-8 截断必须 O(1)**。用 `src/redaction.js` 里的 `cutToBytes` / `cutToBytesKeepingEnds`，不要写逐字符 `slice` 循环。
5. **系统提示挂在 `order: 10300`**（尾部），避免击穿主力模型的前缀缓存。
6. **顾问侧无工具边界**。顾问侧默认走标准无工具 LLM 路由（`tools: []` 与工具调用硬拦截，`src/advisor-client.js`）；第三方 CLI 桥接插件的沙箱与重试由其自身负责。
7. **`cordis.patch.yml` 保持纯 ASCII**，GBK locale 的 shell 不该把 YAML 引号吃掉。

## 提 PR 之前

```bash
npm run check
npm test
```

提交信息用祈使句首行（`Fix: ...` / `Feat: ...` / `Docs: ...`），说明为什么改，而不是只说改了什么。
一个 PR 只做一件事；如果改动触及脱敏、路由契约或对话重建，请在正文里写清你验证过什么。

## 想帮忙但不确定从哪下手

下面几类任务都适合新来的人，随时开 issue 认领：

| 类型 | 说明 |
|---|---|
| 文档 / 翻译 | README 与 `docs/DETAIL.md` 的中英一致性；界面文案补语言 |
| 评测样本 | `evaluation/samples-v3.json` 里加跨场景样本（写作、方案取舍、数据分析） |
| Provider 适配 | 让更多模型路由能当顾问，补齐路由契约的观测分支 |
| UI 体验 | 胶囊单页与模型菜单的可用性、键盘可达性、暗色主题 |
| 回归防线 | 给 `src/redaction.js`、`src/conversation.js` 补边界用例 |

认领方式：在 issue 上留言即可，不需要先分配。

## 行为准则

参与即表示同意 [行为准则](../.github/CODE_OF_CONDUCT.md)（[简体中文](CODE_OF_CONDUCT.zh.md)）。
