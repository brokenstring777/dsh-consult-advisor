/**
 * 证据包：独立复核（audit）按来源**正选**本轮材料。
 *
 * 为什么是正选而不是「整段转录 + 忽略主答」
 * ------------------------------------------
 * 盲答要的是输入隔离：顾问不能从主模型的正文、草稿、工具入参或先前的顾问意见里
 * 反推主模型这一轮的结论。靠提示词说「请忽略主答」是**指令式排除**——模型仍看得到
 * 那些文字，标题、文件名、旧答引用、检索词这些旁路线索照样会泄出去。
 * 所以这里直接不把它们放进包：顾问看不到的东西，才是真的盲。
 *
 * 确定性
 * ------
 * 同一份会话重建结果必然得到同一个包：选择规则只看消息来源与位置，不看正文语义，
 * 顺序固定，证据号按出现顺序分配。`version` 是「被选内容」的哈希——主模型改写
 * 自己的答复**不会**改变它（主答根本不在包里），而换掉任何一条被选证据会改变它。
 * 这是「替换主答不影响盲包」这条验收的可核验落点。
 *
 * 遗漏可见
 * --------
 * 每一条被排除的东西都按类别计数（`excluded`），由调用方写进包头与审阅行。
 * 「本包没含工具结果」「更早的 N 条人工消息没进包」这类缺口必须是用户看得见的事实，
 * 不能靠顾问自己发现。
 */

import { createHash } from 'node:crypto'

import { OMITTED_MARKER, isHumanMessage } from './conversation.js'

/** 包版本前缀：选择规则或序列化形状变了就换前缀，旧记录不会与新记录混淆。 */
export const PACK_VERSION_PREFIX = 'ev1'

/** 证据来源类别。 */
export const EVIDENCE_KINDS = Object.freeze(['task_anchor', 'user_request', 'tool_result'])

/** 顾问自己先前的意见在重建对话里的工具名（审阅行与工具通道两种）。 */
const PRIOR_ADVICE_NAMES = new Set(['consult_advisor', 'advisor_review'])

/** 给顾问看的来源短标签。 */
const KIND_LABELS = Object.freeze({
  task_anchor: 'original task',
  user_request: 'user request for this turn',
  tool_result: 'tool result',
})

/**
 * 判断一条消息是不是**可审计的人工请求**。
 *
 * 与 `isHumanMessage` 的差别：窗口裁剪留下的占位标记（`OMITTED_MARKER`）也是
 * `role: 'user'`，但它不是任何人说的话，不能当成本轮请求或任务锚点。
 * @param {object} message 重建后的消息。
 * @returns {boolean} 是否可审计的人工消息。
 */
function isAuditableHuman(message) {
  return isHumanMessage(message) && String(message?.content ?? '') !== OMITTED_MARKER
}

/**
 * 按来源正选本轮证据。
 *
 * 范围规则（确定性，不看正文语义）：
 * - 本轮人工请求 = 最后一条人工消息；它之后的内容都属于本轮。
 * - 任务锚点 = 会话第一条人工消息（本轮请求就是它时不再重复选）。
 * - 本轮工具结果入选，但**调用参数一律不入选**（参数里是主模型的假设与检索词）。
 * - 主模型正文与草稿、运行时通知、先前的顾问意见、更早的人工消息与工具结果一律排除。
 *
 * @param {readonly object[]} messages `buildConversation` 重建出的消息。
 * @param {{privacyTier?: 'full'|'summary', toolResults?: boolean, images?: boolean}} [options]
 *   `privacyTier: 'summary'` 时工具原文禁止外发（摘要档的既有硬规则），工具结果整类不进包；
 *   `images` 默认关：独立复核首版不外发图片，只留痕。
 * @returns {{
 *   items: {id: string, kind: string, name?: string, content: string, complete: boolean}[],
 *   messages: object[],
 *   version: string,
 *   tier: 'full'|'summary',
 *   audited: boolean,
 *   counts: {total: number, user: number, tool: number, incomplete: number},
 *   excluded: Record<string, number>,
 *   excludedTotal: number,
 * }} 证据包。
 */
export function buildEvidencePack(messages, options = {}) {
  const list = Array.isArray(messages) ? messages : []
  const tier = options?.privacyTier === 'summary' ? 'summary' : 'full'
  const withToolResults = tier === 'full' && options?.toolResults !== false
  const withImages = options?.images === true

  const excluded = {
    mainReplies: 0,
    toolArguments: 0,
    priorAdvice: 0,
    runtimeNotices: 0,
    earlierUser: 0,
    earlierToolResults: 0,
    tierToolResults: 0,
    images: 0,
  }
  const items = []
  const out = []

  let auditedIndex = -1
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (isAuditableHuman(list[index])) {
      auditedIndex = index
      break
    }
  }
  let anchorIndex = -1
  for (let index = 0; index < list.length; index += 1) {
    if (isAuditableHuman(list[index])) {
      anchorIndex = index
      break
    }
  }

  /**
   * 收下一条证据。
   * @param {object} message 原始消息。
   * @param {string} kind 来源类别。
   */
  const take = (message, kind) => {
    const id = `E${items.length + 1}`
    const isTool = message?.role === 'tool'
    const name = isTool ? (typeof message.name === 'string' && message.name !== '' ? message.name : 'tool') : undefined
    const content = String(message?.content ?? '')
    const fullContent = typeof message?.rawContent === 'string' ? message.rawContent : content
    const images = Array.isArray(message?.images) ? message.images : []
    const offloaded = Number.isFinite(message?.offloadedImages) && message.offloadedImages > 0
      ? Math.floor(message.offloadedImages)
      : 0
    // 独立复核首版默认不发图：去掉图片块，但留痕（`strippedImages` 会让共享管线报「图片未发」）。
    const stripped = withImages ? 0 : images.length
    excluded.images += stripped
    items.push({
      id,
      kind,
      ...(name === undefined ? {} : { name }),
      content,
      fullContent,
      // 动态预算下 `rawContent` 代表完整原文仍在；只有上游明确残缺时才标不完整。
      complete: message?.sourceClipped !== true && message?.scanCapped !== true,
    })
    out.push({
      role: isTool ? 'tool' : 'user',
      ...(isTool ? { name, isError: message?.isError === true } : { human: true }),
      content,
      ...(typeof message?.rawContent === 'string' ? { rawContent: message.rawContent } : {}),
      evidenceId: id,
      evidenceKind: kind,
      ...(stripped > 0 ? { strippedImages: stripped } : {}),
      ...(offloaded > 0 ? { offloadedImages: offloaded } : {}),
      ...(withImages && images.length > 0 ? { images } : {}),
    })
  }

  if (auditedIndex >= 0) {
    for (let index = 0; index < list.length; index += 1) {
      const message = list[index]
      const role = message?.role
      if (role === 'assistant') {
        excluded.mainReplies += 1
        continue
      }
      if (role === 'notice') {
        excluded.runtimeNotices += 1
        continue
      }
      if (role === 'user') {
        if (!isAuditableHuman(message)) {
          excluded.runtimeNotices += 1
          continue
        }
        if (index === auditedIndex) take(message, 'user_request')
        else if (index === anchorIndex) take(message, 'task_anchor')
        else excluded.earlierUser += 1
        continue
      }
      // 工具消息：先分掉「顾问自己的意见」，再按范围与档位决定收不收。
      const name = typeof message?.name === 'string' ? message.name : 'tool'
      if (PRIOR_ADVICE_NAMES.has(name)) {
        excluded.priorAdvice += 1
        continue
      }
      if (message?.args !== undefined || message?.argsData !== undefined || message?.rawArgsText !== undefined) {
        excluded.toolArguments += 1
      }
      if (index < auditedIndex) {
        excluded.earlierToolResults += 1
        continue
      }
      if (!withToolResults) {
        excluded.tierToolResults += 1
        continue
      }
      take(message, 'tool_result')
    }
  }

  const fingerprint = JSON.stringify(items.map(item => [item.id, item.kind, item.name ?? '', item.fullContent]))
  const version = `${PACK_VERSION_PREFIX}-${createHash('sha256').update(fingerprint, 'utf8').digest('hex').slice(0, 12)}`
  const counts = {
    total: items.length,
    user: items.filter(item => item.kind !== 'tool_result').length,
    tool: items.filter(item => item.kind === 'tool_result').length,
    incomplete: items.filter(item => !item.complete).length,
  }
  const excludedTotal = Object.values(excluded).reduce((sum, value) => sum + value, 0)

  return {
    items,
    messages: out,
    version,
    tier,
    audited: auditedIndex >= 0,
    counts,
    excluded,
    excludedTotal,
  }
}

/**
 * 渲染包头（作为外发载荷的一个显式槽位，顾问与预览里都看得到）。
 *
 * 包头只说**本包是什么、不是什么**，绝不透露被排除内容的正文：
 * 计数是事实，结论不是。
 * @param {ReturnType<typeof buildEvidencePack>} pack 证据包。
 * @returns {string} 包头文本。
 */
export function renderPackHeader(pack) {
  const list = Array.isArray(pack?.items) ? pack.items : []
  const excluded = pack?.excluded ?? {}
  const lines = [
    `[Independent audit pack · stage: blind · pack version: ${pack?.version ?? 'unknown'}]`,
    'This pack contains only the materials of the decision under audit, selected by source. It deliberately leaves out the main model\'s own replies and drafts, its tool-call arguments, any earlier advisor opinion, runtime notices and unrelated earlier history, so that your judgment does not depend on the main model\'s conclusion for this turn.',
  ]
  if (list.length === 0) {
    lines.push('Evidence items: none.')
  } else {
    const described = list.map(item => `${item.id} ${KIND_LABELS[item.kind] ?? item.kind}`).join(', ')
    lines.push(`Evidence items: ${list.length} (${described}).`)
  }
  const parts = []
  if (excluded.mainReplies > 0) parts.push(`${excluded.mainReplies} main-model replies`)
  if (excluded.toolArguments > 0) parts.push(`${excluded.toolArguments} tool-call argument sets`)
  if (excluded.priorAdvice > 0) parts.push(`${excluded.priorAdvice} earlier advisor opinions`)
  if (excluded.runtimeNotices > 0) parts.push(`${excluded.runtimeNotices} runtime notices`)
  if (excluded.earlierUser > 0) parts.push(`${excluded.earlierUser} earlier human messages`)
  if (excluded.earlierToolResults > 0) parts.push(`${excluded.earlierToolResults} earlier tool results`)
  if (excluded.tierToolResults > 0) parts.push(`${excluded.tierToolResults} tool results dropped by the summary privacy tier`)
  if (excluded.images > 0) parts.push(`${excluded.images} images`)
  if (parts.length > 0) lines.push(`Not in this pack: ${parts.join(', ')}.`)
  if (Number.isFinite(pack?.counts?.incomplete) && pack.counts.incomplete > 0) {
    lines.push(`${pack.counts.incomplete} of the selected items were cut off at a per-item size limit; their tails are missing.`)
  }
  lines.push('Cite evidence by id. Anything the pack does not contain is unknown to you, not absent from the case.')
  return lines.join('\n')
}

/**
 * 找出**外发管线之后**没能进入载荷的证据号。
 *
 * 证据包是「按来源选了什么」，共享管线还会按窗口、按档位再丢一次。丢掉的必须是
 * 可见事实：复核结论不能建立在「顾问其实没看到某条材料」之上。
 * @param {ReturnType<typeof buildEvidencePack>} pack 证据包。
 * @param {readonly object[]} sent 实际送出的消息（`outbound.trim.messages`）。
 * @returns {string[]} 被丢掉的证据号。
 */
export function droppedEvidenceIds(pack, sent) {
  const items = Array.isArray(pack?.items) ? pack.items : []
  const delivered = new Set(
    (Array.isArray(sent) ? sent : [])
      .map(message => message?.evidenceId)
      .filter(id => typeof id === 'string' && id !== ''),
  )
  return items.map(item => item.id).filter(id => !delivered.has(id))
}
