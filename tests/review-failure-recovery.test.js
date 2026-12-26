/**
 * 体验优化第 2 项回归：
 * - 8 个 FAILURE_KIND 的中英人话映射（审阅行与尾注，未知码原样回退）；
 * - nextLowerReasoningEffort 的默认阶梯与模型 declaredEfforts 裁剪；
 * - 失败/截断行的恢复动作显隐矩阵；
 * - lower-effort / probe / pick-model 的交互端到端行为。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  collectText,
  createCordisLikeCtx,
  findNodes,
  flush,
  loadClientModule,
} from './client-harness.mjs'

const FAILURE_LABELS = [
  ['rate_limited', '接口限流', 'Rate limited'],
  ['server_error', '上游服务异常', 'Upstream error'],
  ['timeout', '响应超时', 'Timed out'],
  ['route_unavailable', '路由不可用', 'Route unavailable'],
  ['unparsable_output', '输出无法解析', 'Unparsable output'],
  ['truncated_output', '输出被截断', 'Output truncated'],
  ['cancelled', '已取消', 'Cancelled'],
  ['unknown', '调用失败', 'Call failed'],
]

const CATALOG_GROUPS = [
  {
    id: 'p',
    name: 'Provider P',
    models: [
      {
        id: 'm',
        name: 'Model M',
        reasoning: {
          efforts: [
            { id: 'high', name: 'High' },
            { id: 'medium', name: 'Medium' },
            { id: 'low', name: 'Low' },
          ],
        },
      },
      { id: 'm2', name: 'Model M2' },
      { id: 'm3', name: 'Model M3' },
      { id: 'm4', name: 'Model M4' },
      { id: 'm5', name: 'Model M5' },
    ],
  },
]

/**
 * 支持多组件实例的极简 React 驱动器：胶囊与审阅行分属不同根，
 * 但共享同一个模块闭包（控制器表），因此每个 key 维护独立的 hooks 状态。
 */
function createMultiHarness() {
  const active = new Map()
  const retired = new Map()
  let rendering = null
  let stateCursor = 0
  let effectCursor = 0
  let pendingEffects = []

  const createElement = (type, props, ...children) => ({ type, props, children })

  const useState = initial => {
    const inst = rendering
    const idx = stateCursor++
    if (!(idx in inst.states)) inst.states[idx] = initial
    const setState = updater => {
      if (inst.unmounted) {
        inst.lateUpdates += 1
        return
      }
      const prev = inst.states[idx]
      const next = typeof updater === 'function' ? updater(prev) : updater
      if (!Object.is(prev, next)) inst.states[idx] = next
    }
    return [inst.states[idx], setState]
  }

  const useRef = initial => {
    const inst = rendering
    const idx = stateCursor++
    if (!(idx in inst.states)) inst.states[idx] = { current: initial }
    return inst.states[idx]
  }

  const useEffect = (fn, deps) => {
    const inst = rendering
    const idx = effectCursor++
    const prev = inst.effects[idx]
    const changed = prev === undefined
      || deps === undefined
      || deps.length !== prev.deps.length
      || deps.some((dep, i) => !Object.is(dep, prev.deps[i]))
    if (changed) {
      pendingEffects.push({ inst, idx, fn, deps: deps ? [...deps] : undefined })
    }
  }

  const useSyncExternalStore = (_subscribe, getSnapshot) => getSnapshot()

  const react = { createElement, useState, useRef, useEffect, useSyncExternalStore }

  const render = (key, Component, props) => {
    let inst = active.get(key)
    if (!inst) {
      inst = { states: [], effects: [], unmounted: false, lateUpdates: 0 }
      active.set(key, inst)
    }
    rendering = inst
    stateCursor = 0
    effectCursor = 0
    pendingEffects = []
    const tree = Component(props)
    rendering = null
    for (const eff of pendingEffects.splice(0)) {
      const prev = eff.inst.effects[eff.idx]
      if (prev && typeof prev.cleanup === 'function') prev.cleanup()
      const cleanup = eff.fn()
      eff.inst.effects[eff.idx] = { deps: eff.deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined }
    }
    return tree
  }

  const unmount = key => {
    const inst = active.get(key)
    if (!inst) return
    inst.unmounted = true
    retired.set(key, inst)
    active.delete(key)
    for (const eff of inst.effects) {
      if (eff && typeof eff.cleanup === 'function') eff.cleanup()
    }
  }

  const lateUpdates = key => {
    const inst = retired.get(key)
    return inst ? inst.lateUpdates : 0
  }

  return { react, render, unmount, lateUpdates }
}

function jsonResponse(data, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: key => headers[String(key).toLowerCase()] ?? null },
    async json() { return data },
  }
}

function createSetup(options = {}) {
  const harness = createMultiHarness()
  const calls = { fetch: [], execute: [], submit: [], quote: [] }
  const customFetch = options.fetchImpl
  const fetchImpl = async (url, init) => {
    const href = String(url)
    calls.fetch.push({
      url: href,
      method: init && typeof init.method === 'string' ? init.method : 'GET',
      body: init && typeof init.body === 'string' ? JSON.parse(init.body) : null,
    })
    if (href.includes('/plugins/consult-advisor/stats')) {
      return jsonResponse({ ok: true, session: null, global: null })
    }
    if (customFetch) return customFetch(url, init)
    if (href.includes('/plugins/consult-advisor/test')) {
      return jsonResponse({ ok: true, status: 'ok', durationMs: 320 })
    }
    return jsonResponse({ ok: false }, 404)
  }
  const mod = loadClientModule(harness.react, { fetch: fetchImpl })
  const ctx = createCordisLikeCtx()
  const registrations = []
  ctx.provide('locale', { getSnapshot: () => ({ active: options.locale || 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('uiConversation', { events: { register: () => () => {} } })
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => { registrations.push({ meta, component }); return () => {} },
  })
  const modelsNamespace = { catalog: async () => ({ ok: true, value: { groups: CATALOG_GROUPS } }) }
  const commandsNamespace = options.noCommands
    ? null
    : {
        execute(sessionId, line) {
          calls.execute.push({ sessionId, line })
          if (typeof options.executeImpl === 'function') return options.executeImpl(sessionId, line)
          return Promise.resolve({ ok: true, value: {} })
        },
      }
  ctx.provide('remote', commandsNamespace
    ? { models: modelsNamespace, commands: commandsNamespace }
    : { models: modelsNamespace })
  ctx.provide('remote.models', modelsNamespace)
  if (commandsNamespace) ctx.provide('remote.commands', commandsNamespace)
  mod.apply(ctx)
  const capsule = registrations.find(r => r.meta.name === 'conversation.input.right')
  const nodeReg = registrations.find(r => r.meta.name === 'conversation.chat.node' && r.meta.key === 'advisor-review')
  const tailReg = registrations.find(r => r.meta.name === 'conversation.chat.turnTail' && r.meta.id === 'consult-advisor')
  assert.ok(capsule, '应注册输入栏胶囊')
  assert.ok(nodeReg && tailReg, '应注册审阅行与尾注')
  return {
    harness,
    mod,
    calls,
    capsule,
    nodeReg,
    tailReg,
    projection: {
      value: {
        enabled: false,
        provider: 'p',
        model: 'm',
        reasoningEffort: 'high',
        strategy: 'breakthrough',
        ...(options.sessionProjection || {}),
      },
    },
    capsuleProps: null,
  }
}

function defaultCapsuleProps(setup, overrides = {}) {
  return {
    locked: false,
    sessionId: 'sess-1',
    useSession: selector => selector({ subagent: null }),
    useProjection: key => (key === 'consultAdvisorSession' ? setup.projection.value : null),
    ...overrides,
  }
}

async function mountCapsule(setup, overrides = {}) {
  setup.capsuleProps = defaultCapsuleProps(setup, overrides)
  let tree = setup.harness.render('capsule', setup.capsule.component, setup.capsuleProps)
  await flush()
  tree = setup.harness.render('capsule', setup.capsule.component, setup.capsuleProps)
  await flush()
  tree = setup.harness.render('capsule', setup.capsule.component, setup.capsuleProps)
  return tree
}

function rerenderCapsule(setup, overrides = {}) {
  setup.capsuleProps = { ...setup.capsuleProps, ...overrides }
  return setup.harness.render('capsule', setup.capsule.component, setup.capsuleProps)
}

function makeNode(outcome, extra = {}) {
  const id = extra.id || 'node-1'
  return {
    key: 'key-' + id,
    kind: 'advisor-review',
    anchorSeq: 1,
    data: { id, seq: 1, route: 'p/m', outcome, advice: '', ...extra },
  }
}

function makeInputActions(calls) {
  return {
    insertQuote(text) {
      calls.quote.push(text)
      return true
    },
    submit(...args) {
      calls.submit.push(args)
      return Promise.resolve()
    },
  }
}

function renderRow(setup, props, key = 'row') {
  return setup.harness.render(key, setup.nodeReg.component, props)
}

function openRow(setup, props, key = 'row') {
  let tree = renderRow(setup, props, key)
  const toggle = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-reviewRowBtn')[0]
  assert.ok(toggle, '审阅行应有展开按钮')
  toggle.props.onClick()
  tree = renderRow(setup, props, key)
  return tree
}

function renderTail(setup, node, key) {
  const snapshot = {
    locations: { getTurn: turn => (turn === 1 ? [node.key] : []) },
    nodes: new Map([[node.key, node]]),
  }
  return setup.harness.render(key, setup.tailReg.component, {
    turn: { turn: 1 },
    seq: 2,
    openFile: () => {},
    useChat: selector => selector(snapshot),
  })
}

function recoveryIds(tree) {
  return findNodes(tree, n => n.type === 'button' && n.props?.['data-advisor-recovery-action'] !== undefined)
    .map(n => n.props['data-advisor-recovery-action'])
}

function recoveryContainers(tree) {
  return findNodes(tree, n => n.props?.['data-advisor-recovery-actions'] === 'true')
}

function recoveryButton(tree, id) {
  return findNodes(tree, n => n.type === 'button' && n.props?.['data-advisor-recovery-action'] === id)[0]
}

function recoveryNoticeOf(tree) {
  return findNodes(tree, n => n.props?.['data-advisor-recovery-notice'] !== undefined)[0]
}

test('失败类别：8 类 FAILURE_KIND 中英人话映射 1:1，未知码原样回退（行与尾注）', () => {
  const zhSetup = createSetup({ locale: 'zh-CN' })
  const enSetup = createSetup({ locale: 'en-US' })
  for (const [kind, zhLabel, enLabel] of FAILURE_LABELS) {
    assert.equal(zhSetup.mod.__reviewRow.formatFailureKindLabel(zhSetup.mod.__text.zh, kind), zhLabel)
    assert.equal(enSetup.mod.__reviewRow.formatFailureKindLabel(enSetup.mod.__text.en, kind), enLabel)
    assert.equal(zhSetup.mod.__reviewRow.formatFailureKindLabel(zhSetup.mod.__text.en, kind), enLabel)

    // 行：中文与英文都显示人话标签，data 属性与 title 保留原始机器码。
    for (const [setup, locale, sep, label] of [
      [zhSetup, 'zh', '原因：', zhLabel],
      [enSetup, 'en', 'Reason: ', enLabel],
    ]) {
      const node = makeNode('failed', { id: 'row-' + locale + '-' + kind, failureKind: kind, advice: '' })
      const row = renderRow(setup, { node }, 'map-' + locale + '-' + kind)
      const rowKind = findNodes(row, n => n.props?.['data-advisor-review-failure-kind'] !== undefined)[0]
      assert.ok(rowKind, `${locale} 行失败类别节点应存在`)
      const visible = collectText(row).join(' ')
      assert.ok(visible.includes(sep + label), `${locale} 行应显示人话标签 ${sep}${label}，实际：${visible}`)
      assert.ok(!visible.includes(kind), `${locale} 行不应把机器码 ${kind} 直接展示给用户`)
      assert.equal(rowKind.props['data-advisor-review-failure-kind'], kind)
      assert.equal(rowKind.props.title, kind)

      // 尾注：同一口径。
      const tail = renderTail(setup, node, 'tail-' + locale + '-' + kind)
      const tailKind = findNodes(tail, n => n.props?.['data-advisor-review-failure-kind'] !== undefined)[0]
      assert.ok(tailKind, `${locale} 尾注失败类别节点应存在`)
      const tailVisible = collectText(tail).join(' ')
      assert.ok(tailVisible.includes(sep + label), `${locale} 尾注应显示人话标签 ${sep}${label}，实际：${tailVisible}`)
      assert.ok(!tailVisible.includes(kind), `${locale} 尾注不应把机器码 ${kind} 直接展示给用户`)
      assert.equal(tailKind.props['data-advisor-review-failure-kind'], kind)
      assert.equal(tailKind.props.title, kind)
    }
  }

  // 未知失败码：映射函数与界面都原样保留，未来新增枚举不会消失。
  assert.equal(zhSetup.mod.__reviewRow.formatFailureKindLabel(zhSetup.mod.__text.zh, 'future_kind'), 'future_kind')
  assert.equal(zhSetup.mod.__reviewRow.formatFailureKindLabel(zhSetup.mod.__text.en, 'future_kind'), 'future_kind')
  assert.equal(zhSetup.mod.__reviewRow.formatFailureKindLabel(zhSetup.mod.__text.zh, ''), '')
  const unknownNode = makeNode('failed', { id: 'future-1', failureKind: 'future_kind', advice: '' })
  const unknownRow = renderRow(zhSetup, { node: unknownNode }, 'map-unknown-row')
  assert.ok(collectText(unknownRow).join(' ').includes('原因：future_kind'))
  const unknownKind = findNodes(unknownRow, n => n.props?.['data-advisor-review-failure-kind'] !== undefined)[0]
  assert.equal(unknownKind.props['data-advisor-review-failure-kind'], 'future_kind')
  assert.equal(unknownKind.props.title, 'future_kind')
  const unknownTail = renderTail(zhSetup, unknownNode, 'map-unknown-tail')
  assert.ok(collectText(unknownTail).join(' ').includes('原因：future_kind'))
})

test('nextLowerReasoningEffort：默认阶梯、max/xhigh 回落 high、声明列表裁剪与边界', () => {
  const setup = createSetup()
  const next = setup.mod.__catalog.nextLowerReasoningEffort
  assert.equal(typeof next, 'function')

  // 当前为空（默认档）：优先 low，其次 medium，否则空串。
  assert.equal(next(''), 'low')
  assert.equal(next(undefined), 'low')
  assert.equal(next(null), 'low')
  assert.equal(next('', []), 'low')
  assert.equal(next('', ['bogus', 'unknown']), 'low', '声明列表过滤后为空回退默认阶梯')
  assert.equal(next('', ['low', 'high']), 'low')
  assert.equal(next('', ['medium', 'high']), 'medium')
  assert.equal(next('', ['high']), '')
  assert.equal(next('', ['minimal', 'off']), '')

  // 未声明具体列表：max / xhigh 直接步降 high；high→medium→low 后停止。
  assert.equal(next('max'), 'high')
  assert.equal(next('xhigh'), 'high')
  assert.equal(next('high'), 'medium')
  assert.equal(next('medium'), 'low')
  assert.equal(next('low'), '')
  assert.equal(next('minimal'), '')
  assert.equal(next('off'), '')
  assert.equal(next(' HIGH '), 'medium')
  assert.equal(next('turbo'), '')

  // 声明列表：忽略空串/未知/重复，大小写与对象 id 归一化后取严格更低的最近一档。
  assert.equal(next('high', ['bogus', '', 'high', 'medium', 'low', 'medium']), 'medium')
  assert.equal(next('medium', ['low', 'medium', 'high', 'off']), 'low')
  assert.equal(next('high', ['low', 'off', 42, null, {}]), 'low')
  assert.equal(next('high', ['high', 'xhigh', 'max']), '')
  assert.equal(next('low', ['minimal', 'off', 'low']), 'minimal')
  assert.equal(next('minimal', ['off', 'minimal']), 'off')
  assert.equal(next('off', ['off']), '')
  assert.equal(next('high', [{ id: 'medium' }, { id: ' LOW ' }, { id: 'bogus' }]), 'medium')
  assert.equal(next('max', ['max', 'xhigh', 'high', 'medium', 'low']), 'xhigh')
  assert.equal(next('xhigh', ['max', 'high', 'medium']), 'high')
  assert.equal(next('HIGH', ['MEDIUM']), 'medium')
  assert.equal(next('turbo', ['low', 'medium']), '')
})

test('恢复动作显隐矩阵：失败类别 / 展开态 / sessionId / 正常行 / 截断 partial', async () => {
  const setup = createSetup()
  await mountCapsule(setup)
  const inputActions = makeInputActions(setup.calls)

  const matrix = [
    ['truncated_output', ['lower-effort', 'pick-model']],
    ['rate_limited', ['probe', 'pick-model']],
    ['server_error', ['probe', 'pick-model']],
    ['route_unavailable', ['probe', 'pick-model']],
    ['timeout', ['lower-effort', 'probe', 'pick-model']],
    ['unparsable_output', ['lower-effort']],
    ['unknown', ['probe', 'pick-model']],
    ['cancelled', []],
  ]
  for (const [kind, expected] of matrix) {
    const node = makeNode('failed', { id: 'matrix-' + kind, failureKind: kind, advice: '本轮没有给出意见。' })
    const tree = openRow(setup, { node, sessionId: 'sess-1', inputActions }, 'matrix-' + kind)
    assert.deepEqual(recoveryIds(tree), expected, `${kind} 的恢复按钮应为 ${expected.join(',') || '无'}`)
    // 失败行依然不渲染旧的 quote/ignore 动作区。
    assert.equal(findNodes(tree, n => n.props?.['data-advisor-review-actions'] === 'true').length, 0, `${kind} 不得出现旧动作区`)
    assert.equal(findNodes(tree, n => n.props?.['data-advisor-review-action'] !== undefined).length, 0, `${kind} 不得出现旧动作按钮`)
    if (expected.length === 0) {
      assert.equal(recoveryContainers(tree).length, 0, `${kind} 不应渲染空的恢复容器`)
    } else {
      assert.equal(recoveryContainers(tree).length, 1)
      assert.equal(recoveryContainers(tree)[0].props.className, 'ca-reviewActions')
      for (const btn of findNodes(tree, n => n.props?.['data-advisor-recovery-action'] !== undefined)) {
        assert.equal(btn.props.className, 'ca-reviewActionBtn')
      }
    }
  }

  // truncated_output：降档按钮文案取当前思考深度（capsule 当前 high，声明含 medium）与换模型文案。
  const truncatedNode = makeNode('failed', { id: 'matrix-label', failureKind: 'truncated_output', advice: '本轮没有给出意见。' })
  const labeled = openRow(setup, { node: truncatedNode, sessionId: 'sess-1', inputActions }, 'matrix-label')
  assert.equal(collectText(recoveryButton(labeled, 'lower-effort')).join(''), '降为 medium 思考')
  assert.equal(collectText(recoveryButton(labeled, 'pick-model')).join(''), '切换顾问模型')
  assert.equal(collectText(recoveryButton(openRow(setup, {
    node: makeNode('failed', { id: 'matrix-rate-label', failureKind: 'rate_limited', advice: '本轮没有给出意见。' }),
    sessionId: 'sess-1',
    inputActions,
  }, 'matrix-rate-label'), 'probe')).join(''), '测试连通')

  // 折叠态（open !== true）不渲染恢复动作区。
  const collapsed = renderRow(setup, { node: truncatedNode, sessionId: 'sess-1', inputActions }, 'matrix-collapsed')
  assert.equal(recoveryContainers(collapsed).length, 0)
  assert.deepEqual(recoveryIds(collapsed), [])

  // 无 sessionId：0 个恢复按钮（孤立 { node } 渲染保持干净）。
  const noSession = openRow(setup, { node: truncatedNode, inputActions }, 'matrix-nosession')
  assert.equal(recoveryContainers(noSession).length, 0)
  assert.deepEqual(recoveryIds(noSession), [])
  const noSessionRate = openRow(setup, {
    node: makeNode('failed', { id: 'matrix-nosession-rate', failureKind: 'rate_limited', advice: '本轮没有给出意见。' }),
    inputActions,
  }, 'matrix-nosession-rate')
  assert.deepEqual(recoveryIds(noSessionRate), [])

  // 胶囊挂在 sess-1：其他会话没有控制器，不显示换模型。
  const otherSession = openRow(setup, {
    node: makeNode('failed', { id: 'matrix-other', failureKind: 'rate_limited', advice: '本轮没有给出意见。' }),
    sessionId: 'sess-other',
    inputActions,
  }, 'matrix-other')
  assert.deepEqual(recoveryIds(otherSession), ['probe'])

  // audit 正常行：不显示恢复动作，仍保留引用/忽略。
  const auditTree = openRow(setup, {
    node: makeNode('audit', { id: 'matrix-audit', advice: '审查建议 output_truncated max_tokens', decisionId: 'd-audit-1', unresolved: 1 }),
    sessionId: 'sess-1',
    inputActions,
  }, 'matrix-audit')
  assert.deepEqual(recoveryIds(auditTree), [])
  assert.equal(recoveryContainers(auditTree).length, 0)
  assert.equal(findNodes(auditTree, n => n.props?.['data-advisor-review-actions'] === 'true').length, 1)

  // disposition 正常行：不显示恢复动作，也不显示引用/忽略。
  const dispTree = openRow(setup, {
    node: makeNode('disposition', { id: 'matrix-disp', advice: '处置回执', unresolved: 0 }),
    sessionId: 'sess-1',
    inputActions,
  }, 'matrix-disp')
  assert.deepEqual(recoveryIds(dispTree), [])
  assert.equal(recoveryContainers(dispTree).length, 0)
  assert.equal(findNodes(dispTree, n => n.props?.['data-advisor-review-actions'] === 'true').length, 0)

  // partial 截断行：保留 quote/ignore，同时给出降档按钮。
  const partialTree = openRow(setup, {
    node: makeNode('partial', {
      id: 'matrix-partial',
      advice: '[Partial review: output_truncated]\n请补上边界检查。',
      decisionId: 'd-part-1',
    }),
    sessionId: 'sess-1',
    inputActions,
  }, 'matrix-partial')
  assert.deepEqual(recoveryIds(partialTree), ['lower-effort'])
  assert.equal(findNodes(partialTree, n => n.props?.['data-advisor-review-actions'] === 'true').length, 1)
  assert.equal(findNodes(partialTree, n => n.props?.['data-advisor-review-action'] === 'quote').length, 1)
  assert.equal(findNodes(partialTree, n => n.props?.['data-advisor-review-action'] === 'ignore').length, 1)
  assert.equal(recoveryContainers(partialTree).length, 1)

  const partialMaxTokens = openRow(setup, {
    node: makeNode('partial', {
      id: 'matrix-partial-max',
      advice: '[Partial review: max_tokens]\n建议压短。',
      decisionId: 'd-part-2',
    }),
    sessionId: 'sess-1',
    inputActions,
  }, 'matrix-partial-max')
  assert.deepEqual(recoveryIds(partialMaxTokens), ['lower-effort'])

  // partial 但没有截断标记：不显示降档（也不显示测活/换模型）。
  const partialInput = openRow(setup, {
    node: makeNode('partial', {
      id: 'matrix-partial-input',
      advice: '[Partial review: input_truncated]\n建议补全上下文。',
      decisionId: 'd-part-3',
    }),
    sessionId: 'sess-1',
    inputActions,
  }, 'matrix-partial-input')
  assert.deepEqual(recoveryIds(partialInput), [])
  assert.equal(recoveryContainers(partialInput).length, 0)
  assert.equal(findNodes(partialInput, n => n.props?.['data-advisor-review-actions'] === 'true').length, 1)
})

test('恢复动作显隐矩阵：无胶囊控制器 / 无命令通道时的降级', async () => {
  // 没有胶囊挂载：换模型不可用；降档（默认档）与测活仍在。
  const bare = createSetup()
  const inputActionsBare = makeInputActions(bare.calls)
  const bareTruncated = openRow(bare, {
    node: makeNode('failed', { id: 'bare-trunc', failureKind: 'truncated_output', advice: '本轮没有给出意见。' }),
    sessionId: 'sess-1',
    inputActions: inputActionsBare,
  }, 'bare-trunc')
  assert.deepEqual(recoveryIds(bareTruncated), ['lower-effort'])
  assert.equal(collectText(recoveryButton(bareTruncated, 'lower-effort')).join(''), '降为 low 思考')
  const bareRate = openRow(bare, {
    node: makeNode('failed', { id: 'bare-rate', failureKind: 'rate_limited', advice: '本轮没有给出意见。' }),
    sessionId: 'sess-1',
    inputActions: inputActionsBare,
  }, 'bare-rate')
  assert.deepEqual(recoveryIds(bareRate), ['probe'])

  // 有胶囊但没有 commands 通道：canExecuteCommand=false，不显示降档；测活与换模型不受影响。
  const noCmd = createSetup({ noCommands: true })
  await mountCapsule(noCmd)
  const inputActionsNoCmd = makeInputActions(noCmd.calls)
  const noCmdTruncated = openRow(noCmd, {
    node: makeNode('failed', { id: 'nocmd-trunc', failureKind: 'truncated_output', advice: '本轮没有给出意见。' }),
    sessionId: 'sess-1',
    inputActions: inputActionsNoCmd,
  }, 'nocmd-trunc')
  assert.deepEqual(recoveryIds(noCmdTruncated), ['pick-model'])
  const noCmdRate = openRow(noCmd, {
    node: makeNode('failed', { id: 'nocmd-rate', failureKind: 'rate_limited', advice: '本轮没有给出意见。' }),
    sessionId: 'sess-1',
    inputActions: inputActionsNoCmd,
  }, 'nocmd-rate')
  assert.deepEqual(recoveryIds(noCmdRate), ['probe', 'pick-model'])
})

test('lower-effort：只下发 /advisor session reasoningEffort，绝不提交输入框或自动重试', async () => {
  const setup = createSetup()
  await mountCapsule(setup)
  const node = makeNode('failed', {
    id: 'lower-ok',
    failureKind: 'truncated_output',
    advice: '顾问输出在长度上限处被截断，本轮没有给出意见。',
  })
  const props = { node, sessionId: 'sess-1', inputActions: makeInputActions(setup.calls) }
  let tree = openRow(setup, props, 'lower-ok')
  const button = recoveryButton(tree, 'lower-effort')
  assert.equal(collectText(button).join(''), '降为 medium 思考')
  button.props.onClick()
  tree = renderRow(setup, props, 'lower-ok')
  let notice = recoveryNoticeOf(tree)
  assert.equal(notice.props['data-advisor-recovery-notice'], 'pending')
  assert.equal(collectText(notice).join(''), '处理中…')
  assert.equal(recoveryButton(tree, 'lower-effort').props.disabled, true, '命令在途时禁用防连点')

  await flush()
  tree = renderRow(setup, props, 'lower-ok')
  notice = recoveryNoticeOf(tree)
  assert.equal(notice.props['data-advisor-recovery-notice'], 'ok')
  assert.equal(notice.props.role, 'status')
  assert.equal(collectText(notice).join(''), '已切至 medium，下次调用生效')
  assert.equal(recoveryButton(tree, 'lower-effort').props.disabled, false)
  assert.deepEqual(setup.calls.execute, [{ sessionId: 'sess-1', line: '/advisor session reasoningEffort medium' }])
  assert.equal(setup.calls.submit.length, 0, '绝不触发 inputActions.submit')
  assert.equal(setup.calls.quote.length, 0, '绝不向输入框插入内容')
  assert.equal(setup.calls.fetch.filter(c => c.url.includes('/plugins/consult-advisor/test')).length, 0, '降档不触发测活')

  await flush()
  assert.equal(setup.calls.execute.length, 1, '绝不自动重试')
})

test('lower-effort：命令失败显示行内错误，不重试；英文文案同步', async () => {
  const setup = createSetup({ executeImpl: async () => ({ ok: false, reason: 'denied' }) })
  await mountCapsule(setup)
  const node = makeNode('failed', { id: 'lower-fail', failureKind: 'truncated_output', advice: '截断，本轮没有给出意见。' })
  const props = { node, sessionId: 'sess-1', inputActions: makeInputActions(setup.calls) }
  let tree = openRow(setup, props, 'lower-fail')
  recoveryButton(tree, 'lower-effort').props.onClick()
  await flush()
  tree = renderRow(setup, props, 'lower-fail')
  const notice = recoveryNoticeOf(tree)
  assert.equal(notice.props['data-advisor-recovery-notice'], 'error')
  assert.equal(notice.props.role, 'alert')
  assert.equal(collectText(notice).join(''), '命令执行失败，请查看 /advisor status。')
  assert.equal(setup.calls.execute.length, 1)
  assert.equal(setup.calls.submit.length, 0)
  await flush()
  assert.equal(setup.calls.execute.length, 1, '失败后也不自动重试')

  // 英文界面：按钮与成功提示都走英文词典。
  const enSetup = createSetup({ locale: 'en-US' })
  await mountCapsule(enSetup)
  const enProps = {
    node: makeNode('failed', { id: 'lower-en', failureKind: 'truncated_output', advice: 'Output truncated; no advice was given this turn.' }),
    sessionId: 'sess-1',
    inputActions: makeInputActions(enSetup.calls),
  }
  let enTree = openRow(enSetup, enProps, 'lower-en')
  assert.equal(collectText(recoveryButton(enTree, 'lower-effort')).join(''), 'Lower thinking to medium')
  recoveryButton(enTree, 'lower-effort').props.onClick()
  await flush()
  enTree = renderRow(enSetup, enProps, 'lower-en')
  assert.equal(collectText(recoveryNoticeOf(enTree)).join(''), 'Lowered to medium; takes effect on the next call')
  assert.equal(enSetup.calls.submit.length, 0)

  // 英文界面的测活与换模型按钮标签也来自词典。
  const enRate = openRow(enSetup, {
    node: makeNode('failed', { id: 'en-rate-labels', failureKind: 'rate_limited', advice: 'Rate limited; no advice was given this turn.' }),
    sessionId: 'sess-1',
    inputActions: makeInputActions(enSetup.calls),
  }, 'en-rate-labels')
  assert.equal(collectText(recoveryButton(enRate, 'probe')).join(''), 'Test connection')
  assert.equal(collectText(recoveryButton(enRate, 'pick-model')).join(''), 'Switch advisor model')
})

test('probe：只带 sessionId 调用测活端点，成功展示耗时，加载态禁用防连点', async () => {
  const setup = createSetup()
  const node = makeNode('failed', {
    id: 'probe-ok',
    failureKind: 'rate_limited',
    advice: '顾问服务限流或配额用尽（429），本轮没有给出意见。',
  })
  const props = { node, sessionId: 'sess-1', inputActions: makeInputActions(setup.calls) }
  let tree = openRow(setup, props, 'probe-ok')
  const button = recoveryButton(tree, 'probe')
  assert.equal(collectText(button).join(''), '测试连通')
  button.props.onClick()
  tree = renderRow(setup, props, 'probe-ok')
  const busyButton = recoveryButton(tree, 'probe')
  assert.equal(busyButton.props.disabled, true, '测活中按钮禁用')
  assert.equal(busyButton.props['aria-busy'], 'true')
  let notice = recoveryNoticeOf(tree)
  assert.equal(notice.props['data-advisor-recovery-notice'], 'pending')
  assert.equal(collectText(notice).join(''), '测试中…')
  busyButton.props.onClick()

  await flush()
  tree = renderRow(setup, props, 'probe-ok')
  notice = recoveryNoticeOf(tree)
  assert.equal(notice.props['data-advisor-recovery-notice'], 'ok')
  assert.equal(notice.props.role, 'status')
  assert.equal(collectText(notice).join(''), '已连通 · 320ms')
  assert.equal(recoveryButton(tree, 'probe').props.disabled, false)

  const probeCalls = setup.calls.fetch.filter(c => c.url.includes('/plugins/consult-advisor/test'))
  assert.equal(probeCalls.length, 1, '加载态防连点，只发一次')
  assert.equal(probeCalls[0].url, 'http://127.0.0.1:3000/plugins/consult-advisor/test')
  assert.equal(probeCalls[0].method, 'POST')
  assert.deepEqual(probeCalls[0].body, { sessionId: 'sess-1' })
  assert.equal(setup.calls.execute.length, 0)
  assert.equal(setup.calls.submit.length, 0)
})

test('probe：限流与鉴权错误复用共享人话映射', async () => {
  const rateSetup = createSetup({
    fetchImpl: async () => jsonResponse(
      { ok: false, status: 'rate_limited', reason: 'rate_limited' },
      429,
      { 'retry-after': '15' },
    ),
  })
  const rateProps = {
    node: makeNode('failed', { id: 'probe-rate', failureKind: 'server_error', advice: '上游错误，本轮没有给出意见。' }),
    sessionId: 'sess-1',
    inputActions: makeInputActions(rateSetup.calls),
  }
  let tree = openRow(rateSetup, rateProps, 'probe-rate')
  recoveryButton(tree, 'probe').props.onClick()
  await flush()
  tree = renderRow(rateSetup, rateProps, 'probe-rate')
  let notice = recoveryNoticeOf(tree)
  assert.equal(notice.props['data-advisor-recovery-notice'], 'error')
  assert.equal(notice.props.role, 'alert')
  assert.equal(collectText(notice).join(''), '触发限流，请 15 秒后重试')
  assert.equal(recoveryButton(tree, 'probe').props.disabled, false, '失败后恢复可点')

  const authSetup = createSetup({
    fetchImpl: async () => jsonResponse(
      { ok: false, status: 'forbidden', reason: 'route_not_allowed' },
      403,
    ),
  })
  const authProps = {
    node: makeNode('failed', { id: 'probe-auth', failureKind: 'route_unavailable', advice: '路由不可用，本轮没有给出意见。' }),
    sessionId: 'sess-1',
    inputActions: makeInputActions(authSetup.calls),
  }
  tree = openRow(authSetup, authProps, 'probe-auth')
  recoveryButton(tree, 'probe').props.onClick()
  await flush()
  tree = renderRow(authSetup, authProps, 'probe-auth')
  notice = recoveryNoticeOf(tree)
  assert.equal(notice.props['data-advisor-recovery-notice'], 'error')
  assert.equal(collectText(notice).join(''), '测活路由与当前对话配置不一致（route_not_allowed）')
  assert.equal(recoveryButton(tree, 'probe').props.disabled, false)
})

test('probe：组件卸载后忽略过期回包（防竞态）', async () => {
  let resolveProbe
  const probePromise = new Promise(resolve => { resolveProbe = resolve })
  const setup = createSetup({ fetchImpl: async () => probePromise })
  const props = {
    node: makeNode('failed', { id: 'probe-race', failureKind: 'timeout', advice: '顾问调用超时，本轮没有给出意见。' }),
    sessionId: 'sess-1',
    inputActions: makeInputActions(setup.calls),
  }
  let tree = openRow(setup, props, 'probe-race')
  recoveryButton(tree, 'probe').props.onClick()
  tree = renderRow(setup, props, 'probe-race')
  assert.equal(recoveryNoticeOf(tree).props['data-advisor-recovery-notice'], 'pending')

  setup.harness.unmount('probe-race')
  resolveProbe(jsonResponse({ ok: true, status: 'ok', durationMs: 500 }))
  await flush()
  await flush()
  assert.equal(setup.harness.lateUpdates('probe-race'), 0, '卸载后不得再对已卸载组件 setState')
})

test('pick-model：直接把同会话胶囊打开并切到模型面板，清空搜索与旧错', async () => {
  const setup = createSetup({ executeImpl: async () => ({ ok: false, reason: 'boom' }) })
  let tree = await mountCapsule(setup)
  const trigger = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
  trigger.props.onClick()
  tree = rerenderCapsule(setup)

  // 先在胶囊里制造一条旧命令错误。
  const toggle = findNodes(tree, n => n.props?.['data-action'] === 'toggle-enabled')[0]
  assert.ok(toggle, '胶囊主屏应有启用开关')
  toggle.props.onClick()
  await flush()
  tree = rerenderCapsule(setup)
  assert.equal(findNodes(tree, n => n.props?.['data-command-error'] !== undefined).length, 1, '先制造旧错')

  // 进入选模型面板并输入搜索词（目录 > 4 个模型时显示搜索框）。
  const modelRow = findNodes(tree, n => n.props?.['data-action'] === 'pick-advisor')[0]
  modelRow.props.onClick()
  tree = rerenderCapsule(setup)
  let search = findNodes(tree, n => n.type === 'input' && n.props?.className === 'ca-menuSearch')[0]
  assert.ok(search, '模型数超过 4 个时应显示搜索框')
  search.props.onChange({ target: { value: 'M2' } })
  tree = rerenderCapsule(setup)
  search = findNodes(tree, n => n.type === 'input' && n.props?.className === 'ca-menuSearch')[0]
  assert.equal(search.props.value, 'M2')

  // 折叠胶囊后再点审阅行的「切换顾问模型」。
  const openTrigger = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
  assert.equal(openTrigger.props['aria-expanded'], true)
  openTrigger.props.onClick()
  tree = rerenderCapsule(setup)
  assert.equal(findNodes(tree, n => n.props?.className?.includes?.('ca-popSingle')).length, 0, '胶囊已折叠')

  const node = makeNode('failed', {
    id: 'pick-model-row',
    failureKind: 'rate_limited',
    advice: '顾问服务限流或配额用尽（429），本轮没有给出意见。',
  })
  const rowTree = openRow(setup, { node, sessionId: 'sess-1', inputActions: makeInputActions(setup.calls) }, 'pick-model-row')
  const pickButton = recoveryButton(rowTree, 'pick-model')
  assert.ok(pickButton)
  pickButton.props.onClick()
  tree = rerenderCapsule(setup)

  const pop = findNodes(tree, n => n.type === 'div' && typeof n.props?.className === 'string' && n.props.className.includes('ca-popSingle'))[0]
  assert.ok(pop, '点击后胶囊应处于打开状态')
  assert.equal(pop.props['data-pane'], 'model', '应直接切到选模型面板')
  const reopenedSearch = findNodes(pop, n => n.type === 'input' && n.props?.className === 'ca-menuSearch')[0]
  assert.ok(reopenedSearch)
  assert.equal(reopenedSearch.props.value, '', '打开选模型面板应清空搜索')
  assert.equal(findNodes(pop, n => n.props?.['data-command-error'] !== undefined).length, 0, '打开选模型面板应清空旧错')
  assert.equal(setup.calls.submit.length, 0)
})

test('capsuleControllers：切换 sessionId 与卸载胶囊都会注销旧控制器', async () => {
  const setup = createSetup()
  await mountCapsule(setup)
  const node = makeNode('failed', { id: 'capsule-clean', failureKind: 'rate_limited', advice: '限流，本轮没有给出意见。' })
  const inputActions = makeInputActions(setup.calls)

  let tree = openRow(setup, { node, sessionId: 'sess-1', inputActions }, 'capsule-clean-1')
  assert.deepEqual(recoveryIds(tree), ['probe', 'pick-model'], 'sess-1 有已挂载胶囊')

  rerenderCapsule(setup, { sessionId: 'sess-2' })
  const oldSessionTree = openRow(setup, { node, sessionId: 'sess-1', inputActions }, 'capsule-clean-2')
  assert.deepEqual(recoveryIds(oldSessionTree), ['probe'], '切会话后旧 sessionId 的控制器应被注销')
  const newSessionTree = openRow(setup, { node, sessionId: 'sess-2', inputActions }, 'capsule-clean-3')
  assert.deepEqual(recoveryIds(newSessionTree), ['probe', 'pick-model'], '新 sessionId 的控制器应已登记')

  setup.harness.unmount('capsule')
  const unmountedTree = openRow(setup, { node, sessionId: 'sess-2', inputActions }, 'capsule-clean-4')
  assert.deepEqual(recoveryIds(unmountedTree), ['probe'], '胶囊卸载后不应残留控制器')
})

// ---- 修复 2（P2-1 / P2-2）回归 ----

function ignoreButton(tree) {
  return findNodes(tree, n => n.type === 'button' && n.props?.['data-advisor-review-action'] === 'ignore')[0]
}

function reviewNoticeOf(tree) {
  return findNodes(tree, n => n.props && typeof n.props === 'object' && 'data-advisor-review-notice' in n.props && n.props['data-advisor-recovery-notice'] === undefined)[0]
}

function ignorableProps(setup, id, sessionId = 'sess-1') {
  return {
    node: makeNode('advice', { id, decisionId: 'dec-' + id, advice: '建议把判空提前。' }),
    sessionId,
    inputActions: makeInputActions(setup.calls),
  }
}

test('ignore：组件卸载后忽略过期回包（防竞态）', async () => {
  let resolveIgnore
  const pending = new Promise(resolve => { resolveIgnore = resolve })
  const setup = createSetup({ fetchImpl: async () => pending })
  const props = ignorableProps(setup, 'ignore-race')
  let tree = openRow(setup, props, 'ignore-race')
  const btn = ignoreButton(tree)
  assert.ok(btn, '带 decisionId 的建议行应有忽略按钮')
  btn.props.onClick()
  tree = renderRow(setup, props, 'ignore-race')
  assert.equal(ignoreButton(tree).props.disabled, true, '在途时按钮禁用')
  assert.equal(ignoreButton(tree).props['aria-busy'], 'true')
  assert.equal(reviewNoticeOf(tree).props['data-advisor-review-notice'], 'pending')

  setup.harness.unmount('ignore-race')
  resolveIgnore(jsonResponse({ ok: true, status: 'ok', id: 'dec-ignore-race' }))
  await flush()
  await flush()
  assert.equal(setup.harness.lateUpdates('ignore-race'), 0, '卸载后不得再对已卸载组件 setState')
})

test('ignore：在途时重复点击只发一次请求；成功后恢复可点并显示已忽略', async () => {
  let resolveIgnore
  const pending = new Promise(resolve => { resolveIgnore = resolve })
  const setup = createSetup({ fetchImpl: async () => pending })
  const props = ignorableProps(setup, 'ignore-dup')
  let tree = openRow(setup, props, 'ignore-dup')
  ignoreButton(tree).props.onClick()
  tree = renderRow(setup, props, 'ignore-dup')
  ignoreButton(tree).props.onClick() // 第二次点击应被 busy 守卫吞掉
  ignoreButton(tree).props.onClick()
  const sent = setup.calls.fetch.filter(c => c.url.includes('/review-action'))
  assert.equal(sent.length, 1, 'busy 守卫下只应发出一次 review-action 请求')
  assert.deepEqual(sent[0].body, { action: 'ignore', decisionId: 'dec-ignore-dup', sessionId: 'sess-1', route: 'p/m' })
  assert.equal(JSON.stringify(sent[0].body).includes('建议把判空提前'), false, '请求体不得带建议正文')

  resolveIgnore(jsonResponse({ ok: true, status: 'ok', id: 'dec-ignore-dup' }))
  await flush()
  tree = renderRow(setup, props, 'ignore-dup')
  assert.equal(ignoreButton(tree).props.disabled, false, '成功后恢复可点')
  assert.equal(reviewNoticeOf(tree).props['data-advisor-review-notice'], 'ignored')
  assert.equal(collectText(reviewNoticeOf(tree)).join(''), '已忽略')
})

test('ignore：切会话后旧会话的在途回包被作废，不写入新会话', async () => {
  let resolveIgnore
  const pending = new Promise(resolve => { resolveIgnore = resolve })
  const setup = createSetup({ fetchImpl: async () => pending })
  let props = ignorableProps(setup, 'ignore-switch', 'sess-1')
  let tree = openRow(setup, props, 'ignore-switch')
  ignoreButton(tree).props.onClick()

  props = ignorableProps(setup, 'ignore-switch', 'sess-2')
  renderRow(setup, props, 'ignore-switch') // 触发 [sessionId] effect（作废序号 + 复位 busy）
  await flush()
  tree = renderRow(setup, props, 'ignore-switch') // effect 的 state 更新需再渲染一次才会进树
  assert.equal(ignoreButton(tree).props.disabled, false, '切会话后 busy 复位')

  resolveIgnore(jsonResponse({ ok: true, status: 'ok' }))
  await flush()
  tree = renderRow(setup, props, 'ignore-switch')
  assert.equal(reviewNoticeOf(tree), undefined, '旧会话回包不得写入新会话的 notice')
})

test('postReviewAction 404 语义：服务端结构化 not_found 透传并显示专属文案；空体 404 仍为 no_endpoint', async () => {
  // 服务端 404 + JSON body（status: not_found / reason: unknown_decision_id）
  const nf = createSetup({ fetchImpl: async () => jsonResponse({ ok: false, status: 'not_found', reason: 'unknown_decision_id' }, 404) })
  let props = ignorableProps(nf, 'ignore-404-json')
  let tree = openRow(nf, props, 'ignore-404-json')
  ignoreButton(tree).props.onClick()
  await flush()
  tree = renderRow(nf, props, 'ignore-404-json')
  let notice = reviewNoticeOf(tree)
  assert.equal(notice.props['data-advisor-review-notice'], 'not_found', '结构化 404 不得被折叠为 no_endpoint/failed')
  assert.equal(collectText(notice).join(''), '该建议记录已过期或不可忽略')
  assert.equal(ignoreButton(tree).props.disabled, false)

  // 英文文案对称
  const nfEn = createSetup({ locale: 'en-US', fetchImpl: async () => jsonResponse({ ok: false, status: 'not_found', reason: 'unknown_decision_id' }, 404) })
  props = ignorableProps(nfEn, 'ignore-404-json-en')
  tree = openRow(nfEn, props, 'ignore-404-json-en')
  ignoreButton(tree).props.onClick()
  await flush()
  tree = renderRow(nfEn, props, 'ignore-404-json-en')
  notice = reviewNoticeOf(tree)
  assert.equal(notice.props['data-advisor-review-notice'], 'not_found')
  assert.equal(collectText(notice).join(''), 'This advice record has expired or can no longer be ignored')

  // 空体 404（路由不存在）：仍是 no_endpoint → 行内显示通用失败，不冒充「记录过期」
  const empty = createSetup({ fetchImpl: async () => ({ ok: false, status: 404, headers: { get: () => null }, json: async () => { throw new Error('empty body') } }) })
  props = ignorableProps(empty, 'ignore-404-empty')
  tree = openRow(empty, props, 'ignore-404-empty')
  ignoreButton(tree).props.onClick()
  await flush()
  tree = renderRow(empty, props, 'ignore-404-empty')
  notice = reviewNoticeOf(tree)
  assert.equal(notice.props['data-advisor-review-notice'], 'failed')
  assert.equal(collectText(notice).join(''), '操作失败')

  // 已忽略幂等态不受影响
  const again = createSetup({ fetchImpl: async () => jsonResponse({ ok: true, status: 'already_ignored', id: 'x' }, 200) })
  props = ignorableProps(again, 'ignore-already')
  tree = openRow(again, props, 'ignore-already')
  ignoreButton(tree).props.onClick()
  await flush()
  tree = renderRow(again, props, 'ignore-already')
  assert.equal(reviewNoticeOf(tree).props['data-advisor-review-notice'], 'ignored')
})
