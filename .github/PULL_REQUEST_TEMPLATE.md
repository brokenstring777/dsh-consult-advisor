## 这个 PR 做了什么

<!-- 一两句话说明「为什么改」，不是「改了什么」。 -->

## 类型

- [ ] 修 bug
- [ ] 加功能
- [ ] 文档 / 翻译
- [ ] 评测样本或回归防线
- [ ] 重构（无行为变化）

## 自检

- [ ] `npm run check` 通过（含 `client.js` 与 `client-src/` 同步校验）
- [ ] `npm test` 通过
- [ ] 改动只涉及 `client-src/` 时，已跑 `npm run build:client` 并提交了生成的 `client.js`
- [ ] 没有把对话正文、密钥、token 写进代码、测试或评测样本

## 需要注意的地方

<!--
如果改动触及以下几处，请说明你验证过什么：
- 外发管线 `src/outbound.js`（脱敏 / 凭据策略）
- 对话重建 `src/conversation.js`（工具参数、compact 裁剪）
- 顾问无工具调用边界 `src/advisor-client.js`（`tools: []` 与工具调用硬拦截）
- 系统提示的 `order`（10300，影响前缀缓存）
-->

## 关联 issue

<!-- Closes #123 -->
