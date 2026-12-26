/**
 * 独立复核协议（audit-v1）：契约、解析与主模型处置回执。
 *
 * 与审阅族（`src/advisor-protocol.js`）分开是硬要求
 * ----------------------------------------------------
 * 审阅族回的是散文，结局只有「有建议 / 一切正常」两种语义；独立复核要的是**结构化
 * 的独立判断**：首选判断、最强竞争解释、不可漏风险、关键缺口、可推翻条件与时间窗口。
 * 两者混用会让「顾问沉默」被读成「复核通过」——而未审绝不等于无异议。
 *
 * 三条不能破的口径
 * ----------------
 * 1. **严格解析**：先剥单层围栏再解析 JSON；版本、阶段、枚举、唯一 id、引用是否
 *    属于实际送出的证据集合都要校验。校验不过就是契约不符，单列失败。
 * 2. **不猜**：非空散文或格式异常只给「未结构化意见，复核未完成」，保留可读原意，
 *    不猜 JSON、不静默成功、不自动追加一次修格式请求。空输出单列失败。
 * 3. **缺回执即未决**：主模型必须按 finding id 给出简短公开回执；没有回执的条目
 *    显示「未说明处理」，不用「主模型后来回复了」代替。
 */

import { MAX_BODY_BYTES, sanitizeAdvisorResponse } from './advisor-protocol.js'
import { clipAdvisorOutput } from './output-integrity.js'

/** 协议版本：契约字段变了就换版本，解析侧按版本拒绝。 */
export const AUDIT_PROTOCOL = 'audit-v1'

/** 独立复核的阶段。首版只做盲答（A1），核对阶段（A2）属后续。 */
export const AUDIT_STAGES = Object.freeze(['blind', 'compare'])

/** 风险严重度。 */
export const AUDIT_SEVERITIES = Object.freeze(['blocker', 'concern', 'nit'])

/** 顾问自评的不确定性。 */
export const AUDIT_UNCERTAINTY = Object.freeze(['low', 'medium', 'high', 'unknown'])

/** 模板检查项的结论。 */
export const AUDIT_CHECK_STATES = Object.freeze(['met', 'gap', 'unknown', 'na'])

/** 领域检查清单模板枚举（`general` 保持首版自由泛化行为）。 */
export const AUDIT_TEMPLATES = Object.freeze(['general', 'security', 'architecture', 'release'])

/** 领域检查清单定义（每个领域 5 项，远低于 `AUDIT_CAPACITY.checks = 8`）。 */
export const AUDIT_TEMPLATE_CHECKLISTS = Object.freeze({
  general: Object.freeze([]),
  security: Object.freeze([
    Object.freeze({
      key: 'auth_boundary',
      focus: 'Authentication/authorization boundaries, permission checks, and privilege-escalation surface.',
    }),
    Object.freeze({
      key: 'input_injection',
      focus: 'External input validation and command/SQL/path-traversal/template/prompt injection risks.',
    }),
    Object.freeze({
      key: 'secret_exposure',
      focus: 'Secret, credential, or sensitive-data leakage in code, logs, exceptions, or outbound paths.',
    }),
    Object.freeze({
      key: 'fail_closed_defaults',
      focus: 'Whether error, null/empty, missing-config, or timeout paths fail closed.',
    }),
    Object.freeze({
      key: 'trust_and_supply_chain',
      focus: 'Untrusted cross-boundary data sanitization, external dependencies, and least-privilege execution.',
    }),
  ]),
  architecture: Object.freeze([
    Object.freeze({
      key: 'module_boundaries',
      focus: 'Module responsibility boundaries, dependency direction, and abstraction leaks.',
    }),
    Object.freeze({
      key: 'state_invariants',
      focus: 'State-machine transitions, concurrency races, idempotency, and cleanup/release paths.',
    }),
    Object.freeze({
      key: 'compatibility_contract',
      focus: 'Backward compatibility, data/protocol schema evolution, and degradation semantics.',
    }),
    Object.freeze({
      key: 'failure_isolation',
      focus: 'Error propagation, timeout/cancellation boundaries, and state consistency under partial failure.',
    }),
    Object.freeze({
      key: 'verification_leverage',
      focus: 'Whether key invariants have independent verification hooks rather than brittle implementation checks.',
    }),
  ]),
  release: Object.freeze([
    Object.freeze({
      key: 'version_and_artifacts',
      focus: 'Version numbers, packaged artifact manifest, entry exports, and index consistency.',
    }),
    Object.freeze({
      key: 'rollback_and_migration',
      focus: 'Upgrade migration, persisted-state compatibility, and rollback safety.',
    }),
    Object.freeze({
      key: 'breaking_changes',
      focus: 'Default behavior changes, deprecated key handling, and breaking impact surface.',
    }),
    Object.freeze({
      key: 'ci_and_regression_gates',
      focus: 'Critical regression tests, static checks, security scans, and guard coverage.',
    }),
    Object.freeze({
      key: 'docs_and_changelog',
      focus: 'External documentation and changelog match actual code behavior with no leftover placeholders.',
    }),
  ]),
})

/**
 * 归一化领域检查清单模板名（大小写不敏感）；非法值返回 `undefined`。
 * @param {unknown} value 原始模板名。
 * @returns {'general'|'security'|'architecture'|'release'|undefined} 标准模板名或 undefined。
 */
export function normalizeAuditTemplate(value) {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim().toLowerCase()
  return AUDIT_TEMPLATES.includes(normalized) ? normalized : undefined
}

/** 渲染领域检查清单时的关注优先级：`gap` → `unknown` → `met` → `na`。 */
const CHECK_STATE_ORDER = Object.freeze({ gap: 0, unknown: 1, met: 2, na: 3 })

/** 主模型对一条风险的处置动作。 */
export const AUDIT_DISPOSITION_ACTIONS = Object.freeze(['accept', 'partial', 'maintain', 'defer'])

/** 首版容量：超过就显式 partial，不静默截断成「顾问只说了这些」。 */
export const AUDIT_CAPACITY = Object.freeze({
  alternatives: 3,
  risks: 5,
  missing: 5,
  externalCheck: 5,
  checks: 8,
  fieldChars: 1200,
})

/**
 * 独立复核终态原因码到简短自然中文的映射。
 *
 * 覆盖 `src/decision-log.js` 的 `AUDIT_TERMINALS`（29 项）与兼容别名
 * `failed` / `dispatch_failed`（共 31 项）。文案本身不含括号，便于外层统一包裹。
 */
export const AUDIT_TERMINAL_LABELS = Object.freeze({
  registered: '已登记',
  delivered: '已送达',
  resolved: '已处理完毕',
  unresolved: '仍有未决项',
  revoked: '已撤销',
  expired: '标记已过期，未发送',
  interrupted: '已被中断，未发送',
  cancelled: '已取消',
  superseded: '已被新消息取代',
  timeout: '等待超时，未完成',
  confirmation_timeout: '确认超时，未发送',
  declined: '已选择不发送',
  not_confirmed: '未获确认，未发送',
  blocked_content: '内容被拦截，未发送',
  invalid_output: '顾问输出格式无效',
  insufficient_evidence: '证据不足，未下结论',
  unstructured_output: '顾问输出未按格式返回',
  handoff_failed: '建议未能交回主模型',
  advisor_failed: '顾问调用失败',
  advisor_disabled: '顾问未开启，未执行',
  policy_off: '策略关闭，未执行',
  route_missing: '未配置顾问模型，未执行',
  route_blocked: '顾问路由受限，未执行',
  family_unverified: '无法核验跨谱系，未执行',
  budget_exhausted: '预算已用尽，未执行',
  busy: '已有任务在执行中，未执行',
  no_evidence: '无可复核的证据，未执行',
  not_applicable: '与主模型相同，未执行',
  out_of_scope: '不在复核范围内，未执行',
  failed: '执行失败',
  dispatch_failed: '派发失败',
})

/**
 * 将独立复核终态码格式化为纯中文短语（不拼接英文 raw code、不带括号）。
 * @param {unknown} terminal 终态原因码。
 * @returns {string} 中文终态文案；空值返回「原因未知」，未知码返回「原因未归类」。
 */
export function formatAuditTerminalLabel(terminal) {
  if (typeof terminal !== 'string' || terminal.trim() === '') return '原因未知'
  if (Object.prototype.hasOwnProperty.call(AUDIT_TERMINAL_LABELS, terminal)) return AUDIT_TERMINAL_LABELS[terminal]
  return '原因未归类'
}

/**
 * A1 盲答的阶段尾注（只放转录之后的尾注，不进 system prompt）。
 *
 * 独立给出首选判断及最强竞争解释、支持和反对证据、不可漏风险、关键缺口、
 * 可推翻条件与时间窗口。
 */
export const AUDIT_STAGE_BLIND_NOTE = [
  '[Stage: blind (A1)]',
  'Form the independent judgment now, from this pack alone. Do not try to infer what the main model concluded for this turn; that reply was deliberately withheld.',
  'State your preferred reading and the strongest competing explanation, the evidence for and against each, the risks that must not be missed, the decisive gaps, what would overturn your reading, and any time window or irreversible point that changes what should happen now.',
  'A point the pack cannot settle stays unresolved: say what would settle it instead of guessing.',
].join('\n')

/**
 * 构造 A1 盲答阶段尾注：
 * - `general`（或未指定）逐字返回 `AUDIT_STAGE_BLIND_NOTE`，零变化；
 * - 领域模板（`security` / `architecture` / `release`）在其后追加 `[Domain checklist: <template>]` 段落，
 *   位于 `stage` 槽位中，不触碰 system prompt 前缀缓存且受改稿 `requiredTail` 保护。
 * @param {string} [template='general'] 领域检查模板。
 * @returns {string} 阶段尾注文本。
 */
export function buildAuditStageNote(template = 'general') {
  const normalized = normalizeAuditTemplate(template) ?? 'general'
  if (normalized === 'general') return AUDIT_STAGE_BLIND_NOTE
  const items = AUDIT_TEMPLATE_CHECKLISTS[normalized]
  return [
    AUDIT_STAGE_BLIND_NOTE,
    '',
    `[Domain checklist: ${normalized}]`,
    `Evaluate every one of the ${items.length} required checklist items below and report each in the JSON "checks" array as {key, state:'met'|'gap'|'unknown'|'na', refs:EID[]}:`,
    ...items.map(item => `- ${item.key}: ${item.focus}`),
    'Mark an item "unknown" whenever the evidence pack cannot verify it — never guess "met". Any item marked "gap" must be traceable in "risks" or supported by valid evidence refs from this pack.',
  ].join('\n')
}

/** A1 的输出契约（同样放尾注）：单个 JSON 对象，字段与枚举固定。 */
export const AUDIT_OUTPUT_CONTRACT = [
  '[Output contract: reply with exactly one JSON object and nothing else]',
  "{v:1, stage:'blind', status:'opinion'|'insufficient', judgment:string,",
  " alternatives:[{claim:string, for:EID[], against:EID[], falsifier:string}],",
  " risks:[{id:'R1', severity:'blocker'|'concern'|'nit', consequence:string, refs:EID[], window:string, irreversiblePoint:string, check:string}],",
  " missing:[{item:string, whyItMatters:string}], uncertainty:'low'|'medium'|'high'|'unknown',",
  " externalCheck:string[], checks:[{key:string, state:'met'|'gap'|'unknown'|'na', refs:EID[]}]}",
  `At most ${AUDIT_CAPACITY.alternatives} alternatives, ${AUDIT_CAPACITY.risks} risks and ${AUDIT_CAPACITY.missing} gaps; risk ids are unique and look like R1, R2.`,
  'Every ref must be an evidence id that is actually in this pack. Use status "insufficient" when the pack cannot support a judgment, and say what is missing.',
  'No prose outside the object, no code fence, no extra keys.',
].join('\n')

/** 回执行格式：`[audit-disposition] R1 accept | reason | refs=E2 | check=...`（标记可省）。 */
const DISPOSITION_RE = new RegExp(
  '^\\s*(?:[-*+•·]\\s*)?(?:\\d+[.)]\\s*)?\\[?audit-disposition\\]?\\s*[:：]?\\s*(R\\d+)\\s*[:：\\-–—]?\\s*(accept|partial|maintain|defer)\\b\\s*(.*)$',
  'i',
)
const REFS_RE = /^refs\s*=\s*(.+)$/i
const CHECK_RE = /^(?:check|nextCheck)\s*=\s*(.+)$/i

/**
 * 剥掉包裹整段输出的**单层**代码围栏。
 * @param {string} text 原文。
 * @returns {string} 去围栏后的文本。
 */
function stripSingleFence(text) {
  const trimmed = String(text ?? '').trim()
  if (!trimmed.startsWith('```') || !trimmed.endsWith('```')) return trimmed
  const open = /^```[A-Za-z0-9_-]*\s*\r?\n/.exec(trimmed)
  if (!open) return trimmed
  const inner = trimmed.slice(open[0].length, trimmed.length - 3)
  if (/^```/m.test(inner)) return trimmed
  return inner.trim()
}

/**
 * 读一个字符串字段：超长按上限截并留痕，非字符串按缺失处理。
 * @param {unknown} value 原始值。
 * @param {number} max 字符上限。
 * @returns {{text: string, clipped: boolean, present: boolean}} 结果。
 */
function readField(value, max) {
  if (typeof value !== 'string') return { text: '', clipped: false, present: false }
  const clipped = value.length > max
  const text = sanitizeAdvisorResponse(clipped ? value.slice(0, max) : value)
  return { text, clipped, present: true }
}

/**
 * 读一组证据引用：不属于实际送出集合的引用一律丢弃并计数。
 * @param {unknown} value 原始值。
 * @param {Set<string>} evidenceIds 实际送出的证据号。
 * @returns {{refs: string[], dropped: number}} 结果。
 */
function readRefs(value, evidenceIds) {
  if (!Array.isArray(value)) return { refs: [], dropped: 0 }
  const refs = []
  let dropped = 0
  for (const entry of value) {
    if (typeof entry !== 'string') {
      dropped += 1
      continue
    }
    const id = entry.trim()
    if (!/^E\d+$/.test(id) || !evidenceIds.has(id) || refs.includes(id)) {
      dropped += 1
      continue
    }
    refs.push(id)
  }
  return { refs, dropped }
}

/**
 * 解析顾问在盲答阶段返回的意见。
 *
 * @param {string} text 顾问正文。
 * @param {{evidenceIds?: readonly string[], limits?: Partial<typeof AUDIT_CAPACITY>}} [options]
 *   `evidenceIds` 是实际送出的证据号集合，引用不在其中即丢弃并计入 partial。
 * @returns {{
 *   ok: boolean,
 *   status: 'opinion'|'insufficient'|'unstructured'|'invalid',
 *   reason?: string,
 *   structured: boolean,
 *   opinion?: object,
 *   risks: object[],
 *   partialReasons: string[],
 *   clipped: boolean,
 *   text: string,
 * }} 解析结果。
 */
export function parseAuditOpinion(text, options = {}) {
  const evidenceIds = new Set(
    (Array.isArray(options?.evidenceIds) ? options.evidenceIds : []).filter(id => typeof id === 'string'),
  )
  const template = normalizeAuditTemplate(options?.template) ?? 'general'
  const checklist = AUDIT_TEMPLATE_CHECKLISTS[template] ?? []
  const checklistByLower = new Map(checklist.map(item => [item.key.toLowerCase(), item.key]))
  const limits = { ...AUDIT_CAPACITY, ...(options?.limits ?? {}) }
  const maxBodyBytes = Number.isSafeInteger(options?.maxBodyBytes) && options.maxBodyBytes > 0
    ? options.maxBodyBytes
    : MAX_BODY_BYTES
  const stripped = stripSingleFence(text)
  const outputBytesBefore = Buffer.byteLength(stripped, 'utf8')
  const invalid = reason => ({
    ok: false,
    status: 'invalid',
    reason,
    structured: false,
    template,
    missingChecks: [],
    risks: [],
    partialReasons: [],
    clipped: false,
    text: '',
    outputBytesBefore,
    outputBytesAfter: 0,
    maxBodyBytes,
  })

  if (stripped.length === 0) return invalid('empty_output')
  if (!stripped.startsWith('{')) return unstructured(stripped, maxBodyBytes, template)

  let parsed
  try {
    parsed = JSON.parse(stripped)
  } catch {
    return unstructured(stripped, maxBodyBytes, template)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return unstructured(stripped, maxBodyBytes, template)
  }

  if (parsed.v !== 1) return invalid('bad_version')
  if (parsed.stage !== 'blind') return invalid('bad_stage')
  if (parsed.status !== 'opinion' && parsed.status !== 'insufficient') return invalid('bad_status')

  const partialReasons = new Set()
  let clipped = false
  const markClipped = field => {
    if (field.clipped) clipped = true
    return field
  }

  const judgment = markClipped(readField(parsed.judgment, limits.fieldChars))
  if (!judgment.present || judgment.text.trim() === '') return invalid('empty_judgment')

  const alternatives = []
  const rawAlternatives = Array.isArray(parsed.alternatives) ? parsed.alternatives : []
  for (const entry of rawAlternatives) {
    if (alternatives.length >= limits.alternatives) {
      partialReasons.add('capacity_exceeded')
      break
    }
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return invalid('bad_alternative')
    const claim = markClipped(readField(entry.claim, limits.fieldChars))
    if (!claim.present || claim.text.trim() === '') return invalid('empty_alternative_claim')
    const support = readRefs(entry.for, evidenceIds)
    const against = readRefs(entry.against, evidenceIds)
    if (support.dropped + against.dropped > 0) partialReasons.add('refs_dropped')
    const falsifier = markClipped(readField(entry.falsifier, limits.fieldChars))
    alternatives.push({
      claim: claim.text,
      for: support.refs,
      against: against.refs,
      falsifier: falsifier.present ? falsifier.text : '',
    })
  }

  const risks = []
  const seenIds = new Set()
  const rawRisks = Array.isArray(parsed.risks) ? parsed.risks : []
  for (const entry of rawRisks) {
    if (risks.length >= limits.risks) {
      partialReasons.add('capacity_exceeded')
      break
    }
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return invalid('bad_risk')
    const id = typeof entry.id === 'string' ? entry.id.trim().toUpperCase() : ''
    if (!/^R\d+$/.test(id)) return invalid('bad_risk_id')
    if (seenIds.has(id)) return invalid('duplicate_risk_id')
    if (!AUDIT_SEVERITIES.includes(entry.severity)) return invalid('bad_severity')
    const consequence = markClipped(readField(entry.consequence, limits.fieldChars))
    if (!consequence.present || consequence.text.trim() === '') return invalid('empty_risk_consequence')
    const refs = readRefs(entry.refs, evidenceIds)
    if (refs.dropped > 0) partialReasons.add('refs_dropped')
    seenIds.add(id)
    risks.push({
      id,
      severity: entry.severity,
      consequence: consequence.text,
      refs: refs.refs,
      window: markClipped(readField(entry.window, limits.fieldChars)).text,
      irreversiblePoint: markClipped(readField(entry.irreversiblePoint, limits.fieldChars)).text,
      check: markClipped(readField(entry.check, limits.fieldChars)).text,
    })
  }

  const missing = []
  const rawMissing = Array.isArray(parsed.missing) ? parsed.missing : []
  for (const entry of rawMissing) {
    if (missing.length >= limits.missing) {
      partialReasons.add('capacity_exceeded')
      break
    }
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return invalid('bad_missing')
    const item = markClipped(readField(entry.item, limits.fieldChars))
    if (!item.present || item.text.trim() === '') return invalid('empty_missing_item')
    missing.push({
      item: item.text,
      whyItMatters: markClipped(readField(entry.whyItMatters, limits.fieldChars)).text,
    })
  }

  const uncertainty = AUDIT_UNCERTAINTY.includes(parsed.uncertainty) ? parsed.uncertainty : 'unknown'

  const externalCheck = []
  for (const entry of Array.isArray(parsed.externalCheck) ? parsed.externalCheck : []) {
    if (externalCheck.length >= limits.externalCheck) {
      partialReasons.add('capacity_exceeded')
      break
    }
    const field = markClipped(readField(entry, limits.fieldChars))
    if (field.present && field.text.trim() !== '') externalCheck.push(field.text)
  }

  const checks = []
  const seenCheckKeys = new Set()
  for (const entry of Array.isArray(parsed.checks) ? parsed.checks : []) {
    if (checks.length >= limits.checks) {
      partialReasons.add('capacity_exceeded')
      break
    }
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return invalid('bad_check')
    const key = markClipped(readField(entry.key, limits.fieldChars))
    if (!key.present || key.text.trim() === '') return invalid('empty_check_key')
    if (!AUDIT_CHECK_STATES.includes(entry.state)) return invalid('bad_check_state')
    const lowerKey = key.text.trim().toLowerCase()
    if (seenCheckKeys.has(lowerKey)) continue
    seenCheckKeys.add(lowerKey)
    const canonicalKey = checklistByLower.get(lowerKey) ?? key.text
    const refs = readRefs(entry.refs, evidenceIds)
    if (refs.dropped > 0) partialReasons.add('refs_dropped')
    checks.push({ key: canonicalKey, state: entry.state, refs: refs.refs })
  }

  const missingChecks = []
  if (checklist.length > 0) {
    for (const item of checklist) {
      if (!seenCheckKeys.has(item.key.toLowerCase())) {
        missingChecks.push(item.key)
        checks.push({ key: item.key, state: 'unknown', refs: [], missing: true })
      }
    }
    if (parsed.status === 'opinion' && missingChecks.length > 0) {
      partialReasons.add('checklist_incomplete')
    }
  }

  return {
    ok: true,
    status: parsed.status,
    structured: true,
    template,
    missingChecks,
    opinion: { judgment: judgment.text, alternatives, risks, missing, uncertainty, externalCheck, checks },
    risks,
    partialReasons: [...partialReasons],
    clipped,
    text: '',
    outputBytesBefore,
    bodyBytesAfterClip: outputBytesBefore,
    markerBytes: 0,
    outputBytesAfter: outputBytesBefore,
    maxBodyBytes,
  }
}

/**
 * 未结构化输出：保留可读原意，但**不算完成的复核**。
 * @param {string} text 去围栏后的原文。
 * @param {number} [maxBodyBytes=MAX_BODY_BYTES] 字节上限。
 * @param {string} [template='general'] 领域检查模板。
 * @returns {object} 解析结果。
 */
function unstructured(text, maxBodyBytes = MAX_BODY_BYTES, template = 'general') {
  const body = sanitizeAdvisorResponse(text).trim()
  if (body.length === 0) {
    return {
      ok: false,
      status: 'invalid',
      reason: 'empty_output',
      structured: false,
      template,
      missingChecks: [],
      risks: [],
      partialReasons: [],
      clipped: false,
      text: '',
      outputBytesBefore: 0,
      bodyBytesAfterClip: 0,
      markerBytes: 0,
      outputBytesAfter: 0,
      maxBodyBytes,
    }
  }
  // 字节上限按审阅族同一口径（按 UTF-8 字节对齐并预扣尾注字节）：保留已写部分并注明插件本地裁剪。
  const clipped = clipAdvisorOutput(body, maxBodyBytes)
  return {
    ok: true,
    status: 'unstructured',
    reason: 'unstructured_output',
    structured: false,
    template,
    missingChecks: [],
    risks: [],
    partialReasons: [],
    clipped: clipped.truncated,
    text: clipped.text,
    outputBytesBefore: clipped.outputBytesBefore,
    bodyBytesAfterClip: clipped.bodyBytesAfterClip,
    markerBytes: clipped.markerBytes,
    outputBytesAfter: clipped.outputBytesAfter,
    maxBodyBytes: clipped.maxBodyBytes,
  }
}

/**
 * 把结构化意见渲染成可读正文（审阅行与注入消息共用）。
 * @param {object} parsed `parseAuditOpinion` 的结果（必须是结构化意见）。
 * @param {{template?: string}} [options] 可选渲染选项（默认回退 parsed.template 或 general）。
 * @returns {string} 可读正文。
 */
export function renderAuditOpinionText(parsed, options = {}) {
  const opinion = parsed?.opinion
  if (opinion === undefined || opinion === null) return String(parsed?.text ?? '')
  const template = normalizeAuditTemplate(options?.template ?? parsed?.template) ?? 'general'
  const lines = []
  if (template !== 'general') {
    lines.push(`Audit template: ${template}`)
  }
  lines.push(`Independent judgment: ${opinion.judgment}`)
  if (Array.isArray(opinion.alternatives) && opinion.alternatives.length > 0) {
    lines.push('Competing explanations:')
    for (const alternative of opinion.alternatives) {
      const parts = [`- ${alternative.claim}`]
      if (alternative.for.length > 0) parts.push(`for ${alternative.for.join(', ')}`)
      if (alternative.against.length > 0) parts.push(`against ${alternative.against.join(', ')}`)
      if (alternative.falsifier !== '') parts.push(`overturned by: ${alternative.falsifier}`)
      lines.push(parts.join(' — '))
    }
  }
  if (Array.isArray(opinion.risks) && opinion.risks.length > 0) {
    lines.push('Risks:')
    for (const risk of opinion.risks) {
      const parts = [`- ${risk.id} [${risk.severity}] ${risk.consequence}`]
      if (risk.refs.length > 0) parts.push(`refs ${risk.refs.join(', ')}`)
      if (risk.window !== '') parts.push(`window: ${risk.window}`)
      if (risk.irreversiblePoint !== '') parts.push(`irreversible point: ${risk.irreversiblePoint}`)
      if (risk.check !== '') parts.push(`check: ${risk.check}`)
      lines.push(parts.join(' — '))
    }
  }
  if (Array.isArray(opinion.missing) && opinion.missing.length > 0) {
    lines.push('Gaps:')
    for (const gap of opinion.missing) {
      lines.push(`- ${gap.item}${gap.whyItMatters === '' ? '' : ` — ${gap.whyItMatters}`}`)
    }
  }
  lines.push(`Uncertainty: ${opinion.uncertainty}`)
  if (Array.isArray(opinion.externalCheck) && opinion.externalCheck.length > 0) {
    lines.push(`Checks the main model should run: ${opinion.externalCheck.join('; ')}`)
  }
  if (Array.isArray(opinion.checks) && opinion.checks.length > 0) {
    if (template === 'general') {
      lines.push(`Checklist: ${opinion.checks.map(check => `${check.key}=${check.state}`).join('; ')}`)
    } else {
      const ordered = [...opinion.checks].sort(
        (a, b) => (CHECK_STATE_ORDER[a.state] ?? 99) - (CHECK_STATE_ORDER[b.state] ?? 99),
      )
      lines.push('Checklist:')
      for (const check of ordered) {
        const refsPart = Array.isArray(check.refs) && check.refs.length > 0
          ? ` (refs ${check.refs.join(', ')})`
          : ''
        const omittedPart = check.missing === true ? ' (omitted by advisor)' : ''
        lines.push(`- ${check.key}=${check.state}${refsPart}${omittedPart}`)
      }
    }
  }
  return lines.join('\n')
}

/**
 * 解析主模型对每条风险的**公开处置回执**。
 *
 * 只认按 id 明确写出的有效回执行；「主模型后来回复了」不算处置，没有有效回执的条目
 * 一律留在 `missing` 里（= 未说明处理 = 未决）：
 * - 处置理由为空 → 视为无效回执，留在未决；
 * - 提供了 `refs=` 但其中包含不在实际证据包（`evidenceIds`）内的引用或为空 → 视为无效回执，留在未决。
 *
 * @param {string} text 主模型的回复正文。
 * @param {{riskIds?: readonly string[], evidenceIds?: readonly string[]}} [options] 本轮风险 id 与证据包合法证据号集合。
 * @returns {{receipts: object[], missing: string[], invalid: object[], unresolved: boolean, openDisagreements: number}} 回执结果。
 */
export function parseMainDisposition(text, options = {}) {
  const riskIds = (Array.isArray(options?.riskIds) ? options.riskIds : [])
    .filter(id => typeof id === 'string')
    .map(id => id.toUpperCase())
  const hasEvidenceAllowlist = Array.isArray(options?.evidenceIds)
  const allowedEvidence = hasEvidenceAllowlist
    ? new Set(options.evidenceIds.filter(id => typeof id === 'string').map(id => id.trim()))
    : null
  const receipts = new Map()
  const invalid = new Map()
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = DISPOSITION_RE.exec(line)
    if (match === null) continue
    const id = match[1].toUpperCase()
    const action = match[2].toLowerCase()
    if (!riskIds.includes(id)) continue
    if (receipts.has(id)) continue
    const parts = String(match[3] ?? '').split('|').map(part => part.trim()).filter(part => part !== '')
    let reason = ''
    let refs = []
    let sawRefsField = false
    let check = ''
    for (const part of parts) {
      const refsMatch = REFS_RE.exec(part)
      if (refsMatch !== null) {
        sawRefsField = true
        refs = refsMatch[1].split(',').map(entry => entry.trim()).filter(entry => entry !== '')
        continue
      }
      const checkMatch = CHECK_RE.exec(part)
      if (checkMatch !== null) {
        check = checkMatch[1]
        continue
      }
      if (reason === '') reason = part
    }
    if (reason.trim() === '') {
      if (!invalid.has(id)) invalid.set(id, { id, action, problem: 'empty_reason', refs })
      continue
    }
    if (sawRefsField) {
      const badRefs = refs.length === 0 || refs.some(ref => !/^E\d+$/.test(ref) || (hasEvidenceAllowlist && !allowedEvidence.has(ref)))
      if (badRefs) {
        if (!invalid.has(id)) invalid.set(id, { id, action, problem: 'invalid_refs', refs })
        continue
      }
    }
    invalid.delete(id)
    receipts.set(id, { id, action, reason, refs, check })
  }
  const validList = [...receipts.values()]
  const missing = riskIds.filter(id => !receipts.has(id))
  const openDisagreements = validList.filter(r => r.action === 'maintain' || r.action === 'defer').length
  return {
    receipts: validList,
    missing,
    invalid: [...invalid.values()].filter(entry => !receipts.has(entry.id)),
    unresolved: missing.length > 0,
    openDisagreements,
  }
}

/**
 * 渲染处置回执（回执行用；缺有效回执必须写明「未说明处理」及无效原因，并单列未决分歧数）。
 * @param {{receipts: object[], missing: string[], invalid?: object[]}} disposition 回执结果。
 * @returns {string} 可读正文。
 */
export function renderDispositionText(disposition) {
  const receipts = Array.isArray(disposition?.receipts) ? disposition.receipts : []
  const missing = Array.isArray(disposition?.missing) ? disposition.missing : []
  const invalidList = Array.isArray(disposition?.invalid) ? disposition.invalid : []
  const invalidById = new Map(invalidList.map(item => [item.id, item]))
  const lines = []
  for (const receipt of receipts) {
    const parts = [`- ${receipt.id} ${receipt.action}`]
    if (receipt.reason !== '') parts.push(receipt.reason)
    if (receipt.refs.length > 0) parts.push(`refs ${receipt.refs.join(', ')}`)
    if (receipt.check !== '') parts.push(`check: ${receipt.check}`)
    lines.push(parts.join(' — '))
  }
  for (const id of missing) {
    const rejected = invalidById.get(id)
    if (rejected?.problem === 'empty_reason') {
      lines.push(`- ${id} not addressed — the disposition receipt had an empty reason, so it stays unresolved.`)
    } else if (rejected?.problem === 'invalid_refs') {
      lines.push(`- ${id} not addressed — the disposition receipt cited refs outside the evidence pack, so it stays unresolved.`)
    } else {
      lines.push(`- ${id} not addressed — the main model did not state how it handled this item; it stays unresolved.`)
    }
  }
  const total = receipts.length + missing.length
  const openDisagreements = receipts.filter(r => r.action === 'maintain' || r.action === 'defer').length
  if (openDisagreements > 0) {
    lines.push(`Open disagreements (maintain/defer): ${openDisagreements} of ${total}.`)
  }
  lines.push(`Unresolved: ${missing.length} of ${total}.`)
  return lines.join('\n')
}
