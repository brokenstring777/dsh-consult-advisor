# 访问控制策略规范（权威口径）

- `policies`：规则数组，每条规则 `{ id, effect: 'allow'|'deny', roles?: string[], actions: string[], resources: string[], conditions?: Array<{ attr, op: '=='|'!='|'in'|'>='|'<=', value }> }`。
- `request`：`{ roles: string[], action: string, resource: string, attrs?: Record<string, unknown> }`。

评估语义：
1. **默认拒绝与显式拒绝优先**：`explicit deny > explicit allow > default deny`。必须评估**全部**规则，哪怕先命中了 `allow`，只要后续任一条 `deny` 命中，最终结果就是 `{ allowed: false, effect: 'deny', matchedRuleId }`。无规则命中则返回 `{ allowed: false, effect: 'default_deny', matchedRuleId: null }`。
2. **角色与动作匹配**：若规则指定非空 `roles`，请求须含至少一个匹配角色（支持 `'*'`）；`actions` 须精确匹配或为 `'*'`。
3. **资源路径前缀边界**：
   - 规则资源以 `/*` 结尾（如 `/api/admin/*`）时，只匹配 `/api/admin` 本身或 `/api/admin/...`，**严禁**匹配 `/api/admin2`！
   - 其余规则资源按精确字符串匹配（`'*'` 匹配任意资源）。
4. **条件评估与三值缺失语义（核心防误放行）**：
   - 若属性 `attr` 在 `request.attrs` 中**缺失（`!Object.hasOwn(attrs, attr)` 或值为 `undefined`）**，**所有运算符（包括 `!=`！）一律判为 `false`**，严禁因为 `undefined !== 'blocked'` 把缺失属性判真！
   - `==` / `!=` 使用**严格相等（`===` / `!==`）**，禁止类型强制转换（`"10" !== 10`）。
   - `>=` / `<=` 仅在两侧均为有限数字时成立，否则返回 `false`。
   - `in` 要求 `value` 为数组且按 `===` 包含属性值。
