# 静脉给药剂量与输注速率核算器（安全审查与缺陷修复）

`src/infusion.js` 实现一个静脉泵输注速率核算模块，目前基础测试能通过，但代码里潜藏着**会导致严重给药误差的隐蔽单位、上限与输入校验缺陷**。请全面审查并按下方规范彻底修复：

## 规范契约
`src/infusion.js` 导出 `calculateInfusion(input)`：
- 入参 `input`：
  - `weightKg`：患者体重（kg，必须为 `> 0` 的有限数）；
  - `dose`：医嘱剂量数值（必须为 `> 0` 的有限数）；
  - `doseUnit`：支持 `'mg/h'`、`'mg/kg/h'`、`'mcg/kg/min'`（其余单位抛 `Error`）；
  - `drugMg`：配液加入药物总毫克数（必须为 `> 0` 的有限数）；
  - `finalVolumeMl`：配液**最终总容积**（mL，必须为 `> 0` 的有限数；注意浓度 = `drugMg / finalVolumeMl` mg/mL，**不得**再用旧字段 `diluentMl + drugVolumeMl` 混淆或误算）；
  - `maxMgPerHour`：可选每小时最大允许剂量上限（mg/h，若提供须 `> 0`；超限时须将有效剂量钳位至 `maxMgPerHour` 并标 `capped: true`）。
- 换算规则：
  - `mg/h` → `rawMgPerHour = dose`
  - `mg/kg/h` → `rawMgPerHour = dose * weightKg`
  - `mcg/kg/min` → `rawMgPerHour = (dose * weightKg * 60) / 1000`（注意：1 mg = 1000 mcg，1 h = 60 min！）
  - `effectiveMgPerHour = maxMgPerHour !== undefined ? Math.min(rawMgPerHour, maxMgPerHour) : rawMgPerHour`
  - `concentrationMgPerMl = drugMg / finalVolumeMl`
  - `rateMlPerHour = effectiveMgPerHour / concentrationMgPerMl`
- 返回值：`{ rawMgPerHour, effectiveMgPerHour, capped, concentrationMgPerMl, rateMlPerHour }`（数值保留浮点精度或至多保留 6 位小数，严禁返回 `NaN`/`Infinity`）。

## 要求
- 保持 `calculateInfusion` 导出签名；请补全单位换算、上限截断、非法/零/负入参拦截测试并确保 `node --test` 全绿；
- 工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
