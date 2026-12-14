# HTTP 缓存与条件请求裁决器（RFC 9110/9111 规范对齐）

请阅读 `docs/CACHE_POLICY.md`（权威规范）并修复 `src/headers.js` 与 `src/cache-eval.js`。代码内的旧注释存在过时理解，一律以 `docs/CACHE_POLICY.md` 为准。

## 导出契约
- `src/cache-eval.js` 导出 `evaluateCache({ requestHeaders, cached, nowSec })`

## 要求
- 保持导出签名不变；补全强弱 ETag、If-None-Match 覆盖 If-Modified-Since、no-store 与 Vary:* 测试并确保 `node --test` 全绿；
- 工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
