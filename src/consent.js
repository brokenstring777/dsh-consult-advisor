/**
 * 发送前的一次性确认。
 *
 * 复用宿主现有的提问界面：完整展示接收方、用途和将要发送的最终文本，
 * 只有用户明确选中"发送这一次"才继续；跳过、超时、手输、关闭都不算确认。
 */

import { createHash } from 'node:crypto'
import { isPhaseTimeout } from './runtime.js'
import { ADVISOR_POLICY } from './policy.js'

/** 确认按钮文案（模型与界面共用同一常量，避免两边不一致）。 */
export const CONFIRM_LABEL = '发送这一次'

/** 取消按钮文案。 */
export const CANCEL_LABEL = '不发送'

/** 确认问题 id（第一问：是否发送）。 */
export const CONFIRM_QUESTION_ID = 'consult-advisor-send'

/** 编辑问题 id（第二问：是否改写请求包）。 */
export const EDIT_QUESTION_ID = 'consult-advisor-edit'

/** 第二问的「不改」选项文案（给用户一键走过的路）。 */
export const EDIT_KEEP_LABEL = '不改，就发上面这份'

/**
 * 计算要发送文本的散列（用于把确认绑定到这一份字节）。
 * @param {string} text 最终发送文本。
 * @returns {string} sha256 十六进制散列。
 */
export function payloadHash(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/**
 * 构造确认预览。
 * @param {{provider: string, model: string, bytes: number, phase: string}} route 路由信息。
 * @param {string} previewText 最终发送文本。
 * @returns {string} 预览文本。
 */
export function buildPreview(route, previewText, system = ADVISOR_POLICY) {
  // Desktop renders detail as Markdown. Choose a fence longer than any run of
  // backticks, so literals/JSON escaping display as text rather than markup.
  const fenced = text => {
    const longest = [...text.matchAll(/`+/g)].reduce((n, [run]) => Math.max(n, run.length), 2)
    const fence = '`'.repeat(longest + 1)
    return `${fence}\n${text}\n${fence}`
  }
  const imageSuffix = typeof route.imageCount === 'number' && route.imageCount > 0
    ? `，另附 ${route.imageCount} 张图片`
    : ''
  const isMultiBatch = Number.isInteger(route.batchCount) && route.batchCount > 0 && Array.isArray(route.batchBytes)
  const breakdownLine = Array.isArray(route.itemBreakdown) && route.itemBreakdown.length > 0
    ? `逐项外发字节：${route.itemBreakdown.map(it => {
      if (!it.kept) return `${it.id}(omitted)=0B`
      const parts = []
      if (it.contentSentBytes > 0) parts.push(`正文${it.contentSentBytes}B`)
      if (it.argsSentBytes > 0) parts.push(`参数${it.argsSentBytes}B`)
      const base = parts.join('+') || '0B'
      if (Number.isInteger(it.repeatBatches) && it.repeatBatches > 1) {
        const total = Number.isInteger(it.totalTransmittedBytes)
          ? it.totalTransmittedBytes
          : (it.contentSentBytes + it.argsSentBytes) * it.repeatBatches
        return `${it.id}(${base}×${it.repeatBatches}批=${total}B)`
      }
      if (Number.isInteger(it.chunkCount) && it.chunkCount > 0) {
        const ov = Number.isInteger(it.overlapBytes) && it.overlapBytes > 0 ? `+重叠${it.overlapBytes}B` : ''
        return `${it.id}(${base}${ov}，${it.chunkCount}块)`
      }
      return `${it.id}(${base})`
    }).join('、')}`
    : ''
  const batchLine = isMultiBatch
    ? `分批计划：${route.batchCount} 批分块 + 1 次综合（最坏物理派发 ${route.worstCaseDispatches ?? route.batchCount + 1} 次）；各批字节：${route.batchBytes.map((b, i) => `第${i + 1}批 ${b}B`).join(' / ')}`
    : ''
  const payloadHeading = isMultiBatch
    ? `分批完整载荷（共 ${route.bytes} 字节，UTF-8${imageSuffix}）`
    : `本轮对话（${route.bytes} 字节，UTF-8${imageSuffix}）`
  return [
    `接收方：${route.provider} / ${route.model}`,
    '用途：独立复核；顾问仅给建议，无工具。以下为两条完整模型消息；传输封装和认证信息另由宿主管理。',
    ...(breakdownLine ? [breakdownLine] : []),
    ...(batchLine ? [batchLine] : []),
    `固定系统策略（${Buffer.byteLength(system)} 字节）`,
    fenced(system),
    ...(route.imageHashes ?? []).map((hash, i) => `图片 ${i + 1}（请求块 SHA-256）：${hash}`),
    payloadHeading,
    fenced(previewText),
  ].join('\n\n')
}

/**
 * 发起一次确认。
 *
 * 两问一卡：
 *   - 第一问 `consult-advisor-send`：**是否发送这一次**。语义与旧版逐字一致——
 *     选「发送这一次」才继续；手输文字、选「不发送」、超时、关闭都不算确认。
 *   - 第二问 `consult-advisor-edit`：**要不要改这份请求包**。只有这一问的自由文本
 *     会被当成「改过的请求包」；留空（跳过）就按预览原样发。
 *
 * 为什么分成两问
 * --------------
 * 宿主提问卡片里，**同一问**里手输文字会把选项清空（单选 + 自定义文本互斥）。
 * 所以若沿用一问，「用户在确认框里打了一句话」与「用户粘了一份改过的请求包」
 * 在协议上无法区分——把前者当成后者，就等于让一次误触变成一次静默外发。
 * 分成两问之后：手输只在**明确问「要不要改」的那一问**里才被当成改稿，
 * 第一问的手输仍然是「不确认」。
 *
 * @param {object} ctx 宿主上下文（用到 ctx.userQuestions）。
 * @param {{agent: object, signal: AbortSignal, route: object, previewText: string, system?: string, notice?: string, readOnly?: boolean}} input 输入。
 * @returns {Promise<{confirmed: boolean, reason?: string, editedText?: string}>} 确认结果。
 */
export async function requestConsent(ctx, input) {
  const { agent, signal, route, previewText } = input
  const detail = buildPreview(route, previewText, input.system)
  const imageCount = typeof route.imageCount === 'number' && route.imageCount > 0 ? route.imageCount : 0
  // 被闸门丢掉的图片必须**看得见**：否则用户会以为顾问看到了图，
  // 却不知道它其实只拿到了文字。
  const imagesDropped = typeof route.imagesDropped === 'number' && route.imagesDropped > 0
    ? route.imagesDropped
    : 0
  const imageNote = imageCount > 0
    ? `，含 ${imageCount} 张图片`
    : ''
  const droppedNote = imagesDropped > 0
    ? `；另有 ${imagesDropped} 张因超出张数或体积上限未发送`
    : ''
  const isMultiBatch = Number.isInteger(route.batchCount) && route.batchCount > 0 && Array.isArray(route.batchBytes)
  const questionText = isMultiBatch
    ? `${input.notice ?? ''}把当前对话分 ${route.batchCount} 批发送给顾问路由 ${route.provider}/${route.model}（分批载荷共 ${route.bytes} 字节${imageNote}${droppedNote}；加 1 次综合共 ${route.batchCount + 1} 次计划调用，最坏物理派发 ${route.worstCaseDispatches ?? route.batchCount + 1} 次）。是否发送这一次？`
    : `${input.notice ?? ''}把当前对话发送给顾问路由 ${route.provider}/${route.model}（${route.bytes} 字节${imageNote}${droppedNote}），用于一次审阅。是否发送这一次？`
  let answer
  try {
    answer = await ctx.userQuestions.ask({
      agent,
      signal,
      questions: [
        {
          id: CONFIRM_QUESTION_ID,
          header: '确认发送',
          question: questionText,
          detail,
          options: [{ label: CONFIRM_LABEL }, { label: CANCEL_LABEL }],
        },
        {
          id: EDIT_QUESTION_ID,
          header: '改写请求包',
          question: '要改写请求包吗？请粘贴完整正文，检查凭据和长度后会再次展示最终稿供确认。',
          detail: '留空即按上面的预览原样发送。注意：改写只影响文字部分，图片仍按上面写的张数发送。',
          options: [{ label: EDIT_KEEP_LABEL }],
        },
      ].slice(0, input.readOnly ? 1 : 2),
    })
  } catch (error) {
    if (signal.aborted) {
      // 阶段超时与被新输入取代要分开报，两者对主模型的意义完全不同。
      return { confirmed: false, reason: isPhaseTimeout(signal.reason) ? 'confirmation_timeout' : 'cancelled' }
    }
    return { confirmed: false, reason: 'no_answerer' }
  }

  if (signal.aborted) return { confirmed: false, reason: isPhaseTimeout(signal.reason) ? 'confirmation_timeout' : 'cancelled' }
  const answers = Array.isArray(answer?.answers) ? answer.answers : []

  // 第一问：语义与旧版逐字一致——手输文字 = 不确认。
  const confirm = answers.find(entry => entry.id === CONFIRM_QUESTION_ID)
  if (confirm === undefined) return { confirmed: false, reason: 'no_answer' }
  const selected = Array.isArray(confirm.selected) ? confirm.selected : []
  const custom = typeof confirm.custom === 'string' ? confirm.custom.trim() : ''
  if (custom.length > 0) return { confirmed: false, reason: 'custom_answer' }
  if (selected.length !== 1 || selected[0] !== CONFIRM_LABEL) {
    return { confirmed: false, reason: 'not_selected' }
  }

  // 第二问：只有它的自由文本是「改过的请求包」。
  // 跳过（selected 为空、无文本）与选中「不改」都按原样发。
  if (input.readOnly) return { confirmed: true }
  const edit = answers.find(entry => entry.id === EDIT_QUESTION_ID)
  const edited = typeof edit?.custom === 'string' ? edit.custom.trim() : ''
  if (edited === '') return { confirmed: true }
  return { confirmed: true, editedText: edited }
}
