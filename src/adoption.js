/**
 * 建议后的行为证据：一次操作只关联最近建议，明确回执则按决策 id 定位。
 * 修改、回复、同验证器失败→通过都只是观察，不能推出主模型采纳了建议。
 * 回合结束统一结清，每条建议只落一条结论；用户忽略由独立日志覆盖。
 */

import { isExplicitArtifactMutation } from './delivery.js'

export const RESPONSE = Object.freeze({
  WRITE: 'write',
  REWRITE: 'rewrite',
  NONE: 'none',
  VERIFIED_AFTER_ADVICE: 'verified_after_advice',
  MUTATED_UNVERIFIED: 'mutated_unverified',
  REPLY_ONLY: 'reply_only',
  EXPLICIT_DISPOSITION: 'explicit_disposition',
  UNOBSERVED: 'unobserved',
  IGNORED: 'ignored',
})

export const CHANNEL = Object.freeze({
  TOOL: 'tool',
  PROACTIVE: 'proactive',
  FINAL_REVIEW: 'finalReview',
})

/** 每回合有界，仅内存持有调用 id、验证器摘要及失败基线。 */
const MAX_VERIFIERS = 128
export const DISPOSITIONS = Object.freeze(['accept', 'partial', 'maintain', 'defer'])

export function createPendingDecision(input) {
  return {
    id: input?.id ?? '',
    channel: input?.channel ?? CHANNEL.TOOL,
    adviceHash: input?.adviceHash ?? '',
    turn: input?.turn,
    responded: false,
    response: RESPONSE.UNOBSERVED,
  }
}

export function createAdoptionTracker(options = {}) {
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const pending = new Map()
  const checks = new Map()

  const listOf = sessionId => {
    if (typeof sessionId !== 'string' || sessionId === '') return []
    return pending.get(sessionId) ?? []
  }

  const note = (sessionId, decision) => {
    if (typeof sessionId !== 'string' || sessionId === '') return
    const record = createPendingDecision(decision)
    if (record.id === '') return
    record.deliveredAt = now()
    const list = pending.get(sessionId) ?? []
    list.push(record)
    pending.set(sessionId, list)
  }

  // 在调用发起时锁定归属和失败基线，避免异步返回认领更晚的建议。
  const observeToolCall = (sessionId, name, args, { callId, verifierKey } = {}) => {
    const record = listOf(sessionId).at(-1)
    if (sessionId && callId && verifierKey) {
      const state = checks.get(sessionId) ?? { calls: new Map(), latest: new Map(), sequence: 0 }
      checks.set(sessionId, state)
      if (state.calls.size >= MAX_VERIFIERS) state.calls.delete(state.calls.keys().next().value)
      state.calls.set(callId, { verifierKey, record, sequence: ++state.sequence, baseline: state.latest.get(verifierKey) })
      return []
    }
    if (record && !record.responded && record.response !== RESPONSE.MUTATED_UNVERIFIED && isExplicitArtifactMutation(name, args)) {
      record.response = RESPONSE.MUTATED_UNVERIFIED
      return [record]
    }
    return []
  }

  const observeToolResult = (sessionId, { callId, outcome }) => {
    const state = checks.get(sessionId)
    const call = state?.calls.get(callId)
    if (!call) return
    state.calls.delete(callId)
    if (outcome !== 'passed' && outcome !== 'failed') return
    const { verifierKey, record, baseline, sequence } = call
    const previous = state.latest.get(verifierKey)
    // 按发起顺序排除迟到的结果；只有复验开始时已看到的失败才是有效基线。
    if (previous && previous.sequence > sequence) return
    state.latest.delete(verifierKey)
    state.latest.set(verifierKey, { outcome, sequence })
    if (state.latest.size > MAX_VERIFIERS) state.latest.delete(state.latest.keys().next().value)
    if (outcome === 'passed' && previous === baseline && baseline?.outcome === 'failed' && record && !record.disposition) {
      record.responded = true
      record.response = RESPONSE.VERIFIED_AFTER_ADVICE
      record.respondedAt = now()
    }
  }

  const observeDisposition = (sessionId, source) => {
    const { decisionId, disposition } = source ?? {}
    if (!decisionId || !DISPOSITIONS.includes(disposition)) return []
    const target = listOf(sessionId).find(record => record.id === decisionId)
    if (!target) return []
    target.response = RESPONSE.EXPLICIT_DISPOSITION
    target.disposition = disposition
    target.responded = true
    target.respondedAt = now()
    return [target]
  }

  const observeAssistantMessage = (sessionId, options) => {
    if (options?.decisionId && DISPOSITIONS.includes(options.disposition)) return observeDisposition(sessionId, options)
    const record = listOf(sessionId).at(-1)
    if (options?.hasText === true && record?.response === RESPONSE.UNOBSERVED) {
      record.response = RESPONSE.REPLY_ONLY
      return [record]
    }
    return []
  }

  const settle = sessionId => {
    checks.delete(sessionId)
    const list = listOf(sessionId)
    pending.delete(sessionId)
    return list
  }

  const pendingOf = sessionId => listOf(sessionId).slice()
  const hasCheck = (sessionId, callId) => checks.get(sessionId)?.calls.has(callId) === true
  return { note, observeToolCall, observeToolResult, observeAssistantMessage, observeDisposition, settle, pendingOf, hasCheck }
}
