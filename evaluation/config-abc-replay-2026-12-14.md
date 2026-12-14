# CA-03 · 同一批长会话的配置 A/B/C 离线重放

三组配置固定材料、模型、路由与 `maxConversationBytes=120000`，只改旧约束与事件窗口：

| 组 | maxOutputTokens | maxInputTokens | maxEvents |
|---|---|---|---|
| A（现役） | 2048（显式） | 6000（显式） | 2000 |
| B | 自动（按模型/思考自动预留） | 解除 | 2000 |
| C | 同 B | 解除 | 4000（默认） |

> 口径：显式 `maxInputTokens=6000` 是历史兼容约束（只把 `maxOutputTokens` 钳到它以下），与模型窗口无关；
> 离线重放不调用模型，因此「延迟」一栏为空，成本只按外发字节折算估算输入 token。

## 模型：`antigravity/gemini-4-neon`（大窗口（104.9 万 token，思考型））

| 材料 | 组 | 生效 maxOut（来源） | 事件 保留/输入 | 覆盖 | 必要证据覆盖 | 未完整/未保留 | 裁剪原因 | 外发字节 | 估算输入 token |
|---|---|---|---|---|---|---|---|---|---|
| short-control | A | 2048（legacy_persisted_2048） | 24/24 | complete | 6/6（100.0%） | 0 / 0 | 无 | 17726 | 5909 |
| short-control | B | 12288（dynamic_reasoning） | 24/24 | complete | 6/6（100.0%） | 0 / 0 | 无 | 17726 | 5909 |
| short-control | C | 12288（dynamic_reasoning） | 24/24 | complete | 6/6（100.0%） | 0 / 0 | 无 | 17726 | 5909 |
| fit-360 | A | 2048（legacy_persisted_2048） | 360/360 | compacted | 64/64（100.0%） | 0 / 0 | 无 | 120561 | 40187 |
| fit-360 | B | 12288（dynamic_reasoning） | 360/360 | compacted | 64/64（100.0%） | 0 / 0 | 无 | 120561 | 40187 |
| fit-360 | C | 12288（dynamic_reasoning） | 360/360 | compacted | 64/64（100.0%） | 0 / 0 | 无 | 120561 | 40187 |
| mid-1200 | A | 2048（legacy_persisted_2048） | 1200/1200 | partial | 0/210（0.0%） | 210 / 0 | budget_trim | 123625 | 41209 |
| mid-1200 | B | 12288（dynamic_reasoning） | 1200/1200 | partial | 0/210（0.0%） | 210 / 0 | budget_trim | 123625 | 41209 |
| mid-1200 | C | 12288（dynamic_reasoning） | 1200/1200 | partial | 0/210（0.0%） | 210 / 0 | budget_trim | 123625 | 41209 |
| long-800 | A | 2048（legacy_persisted_2048） | 798/798 | partial | 0/127（0.0%） | 127 / 0 | budget_trim | 122265 | 40755 |
| long-800 | B | 12288（dynamic_reasoning） | 798/798 | partial | 0/127（0.0%） | 127 / 0 | budget_trim | 122265 | 40755 |
| long-800 | C | 12288（dynamic_reasoning） | 798/798 | partial | 0/127（0.0%） | 127 / 0 | budget_trim | 122265 | 40755 |
| long-2000 | A | 2048（legacy_persisted_2048） | 1998/1998 | partial | 0/337（0.0%） | 337 / 0 | message_clip+args_clip+budget_trim | 127170 | 42390 |
| long-2000 | B | 12288（dynamic_reasoning） | 1998/1998 | partial | 0/337（0.0%） | 337 / 0 | message_clip+args_clip+budget_trim | 127170 | 42390 |
| long-2000 | C | 12288（dynamic_reasoning） | 1998/1998 | partial | 0/337（0.0%） | 337 / 0 | message_clip+args_clip+budget_trim | 127170 | 42390 |
| long-4200 | A | 2048（legacy_persisted_2048） | 2001/4200 ⚠overflow | partial | 0/322（0.0%） | 322 / 0 | message_clip+args_clip+budget_trim | 126308 | 42103 |
| long-4200 | B | 12288（dynamic_reasoning） | 2001/4200 ⚠overflow | partial | 0/322（0.0%） | 322 / 0 | message_clip+args_clip+budget_trim | 126308 | 42103 |
| long-4200 | C | 12288（dynamic_reasoning） | 4000/4200 ⚠overflow | partial | 0/650（0.0%） | 650 / 0 | message_clip+args_clip+budget_trim | 134449 | 44817 |

## 模型：`provider/medium-32k`（中等窗口（3.28 万 token，非思考型））

| 材料 | 组 | 生效 maxOut（来源） | 事件 保留/输入 | 覆盖 | 必要证据覆盖 | 未完整/未保留 | 裁剪原因 | 外发字节 | 估算输入 token |
|---|---|---|---|---|---|---|---|---|---|
| short-control | A | 2048（legacy_persisted_2048） | 24/24 | complete | 6/6（100.0%） | 0 / 0 | 无 | 17726 | 5909 |
| short-control | B | 4096（default） | 24/24 | complete | 6/6（100.0%） | 0 / 0 | 无 | 17726 | 5909 |
| short-control | C | 4096（default） | 24/24 | complete | 6/6（100.0%） | 0 / 0 | 无 | 17726 | 5909 |
| fit-360 | A | 2048（legacy_persisted_2048） | 360/360 | partial | 0/64（0.0%） | 64 / 0 | budget_trim | 80572 | 26858 |
| fit-360 | B | 4096（default） | 360/360 | partial | 0/64（0.0%） | 64 / 0 | budget_trim | 74424 | 24808 |
| fit-360 | C | 4096（default） | 360/360 | partial | 0/64（0.0%） | 64 / 0 | budget_trim | 74424 | 24808 |
| mid-1200 | A | 2048（legacy_persisted_2048） | 1200/1200 | partial | 0/210（0.0%） | 210 / 0 | budget_trim | 80577 | 26859 |
| mid-1200 | B | 4096（default） | 1200/1200 | partial | 0/210（0.0%） | 210 / 0 | budget_trim | 74388 | 24796 |
| mid-1200 | C | 4096（default） | 1200/1200 | partial | 0/210（0.0%） | 210 / 0 | budget_trim | 74388 | 24796 |
| long-800 | A | 2048（legacy_persisted_2048） | 798/798 | partial | 0/127（0.0%） | 127 / 0 | budget_trim | 80561 | 26854 |
| long-800 | B | 4096（default） | 798/798 | partial | 0/127（0.0%） | 127 / 0 | budget_trim | 74426 | 24809 |
| long-800 | C | 4096（default） | 798/798 | partial | 0/127（0.0%） | 127 / 0 | budget_trim | 74426 | 24809 |
| long-2000 | A | 2048（legacy_persisted_2048） | 1998/1998 | partial | 0/337（0.0%） | 337 / 0 | message_clip+args_clip+budget_trim | 80576 | 26859 |
| long-2000 | B | 4096（default） | 1998/1998 | partial | 0/337（0.0%） | 337 / 0 | message_clip+args_clip+budget_trim | 74404 | 24802 |
| long-2000 | C | 4096（default） | 1998/1998 | partial | 0/337（0.0%） | 337 / 0 | message_clip+args_clip+budget_trim | 74404 | 24802 |
| long-4200 | A | 2048（legacy_persisted_2048） | 2001/4200 ⚠overflow | partial | 0/322（0.0%） | 322 / 0 | message_clip+args_clip+budget_trim | 80574 | 26858 |
| long-4200 | B | 4096（default） | 2001/4200 ⚠overflow | partial | 0/322（0.0%） | 322 / 0 | message_clip+args_clip+budget_trim | 74409 | 24803 |
| long-4200 | C | 4096（default） | 4000/4200 ⚠overflow | partial | 0/650（0.0%） | 650 / 295 | message_clip+args_clip+budget_trim | 73097 | 24366 |

## 组间差值（同一材料内，相对 A）

| 模型 | 材料 | B−A 字节 / token | B−A 必要证据 | C−B 字节 / token | C−B 必要证据 |
|---|---|---|---|---|---|
| gemini-4-neon | short-control | +0 B / 0 tok | 6→6 / 6→6 | +0 B / 0 tok | 6→6 / 6→6 |
| gemini-4-neon | fit-360 | +0 B / 0 tok | 64→64 / 64→64 | +0 B / 0 tok | 64→64 / 64→64 |
| gemini-4-neon | mid-1200 | +0 B / 0 tok | 0→0 / 210→210 | +0 B / 0 tok | 0→0 / 210→210 |
| gemini-4-neon | long-800 | +0 B / 0 tok | 0→0 / 127→127 | +0 B / 0 tok | 0→0 / 127→127 |
| gemini-4-neon | long-2000 | +0 B / 0 tok | 0→0 / 337→337 | +0 B / 0 tok | 0→0 / 337→337 |
| gemini-4-neon | long-4200 | +0 B / 0 tok | 0→0 / 322→322 | +8141 B / 2714 tok | 0→0 / 322→650 |
| medium-32k | short-control | +0 B / 0 tok | 6→6 / 6→6 | +0 B / 0 tok | 6→6 / 6→6 |
| medium-32k | fit-360 | -6148 B / -2050 tok | 0→0 / 64→64 | +0 B / 0 tok | 0→0 / 64→64 |
| medium-32k | mid-1200 | -6189 B / -2063 tok | 0→0 / 210→210 | +0 B / 0 tok | 0→0 / 210→210 |
| medium-32k | long-800 | -6135 B / -2045 tok | 0→0 / 127→127 | +0 B / 0 tok | 0→0 / 127→127 |
| medium-32k | long-2000 | -6172 B / -2057 tok | 0→0 / 337→337 | +0 B / 0 tok | 0→0 / 337→337 |
| medium-32k | long-4200 | -6165 B / -2055 tok | 0→0 / 322→322 | -1312 B / -437 tok | 0→0 / 322→650 |

