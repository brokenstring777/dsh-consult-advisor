/**
 * 独立复核终态中文映射全覆盖与桌面胶囊弹窗右对齐定位回归：
 * - AUDIT_TERMINAL_LABELS 完整覆盖 AUDIT_TERMINALS 29 码 + failed/dispatch_failed（共 31 码）；
 * - /advisor audit status 与紧凑 /advisor status 永远单层括号、纯中文，不泄漏英文终态码；
 * - 未知终态码与非字符串兜底为中文文案，/advisor diag 详细诊断仍保留原始 audit=<code>；
 * - 桌面胶囊弹窗右边缘与胶囊右对齐（rect.right - pw），左边缘安全钳制到 margin=12。
 */
import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { armAudit } from '../src/audit.js'
import { createAdvisorCommand } from '../src/advisor-command.js'
import { AUDIT_TERMINAL_LABELS, formatAuditTerminalLabel } from '../src/audit-protocol.js'
import { createAdvisorState } from '../src/advisor-state.js'
import { createCordisLikeCtx, createReactHarness, findNodes } from './client-harness.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const EXPECTED_LABELS = {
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
}

function readDecisionAuditTerminals() {
  const source = fs.readFileSync(path.join(ROOT, 'src/decision-log.js'), 'utf8')
  const match = source.match(/const AUDIT_TERMINALS = new Set\(\[([\s\S]*?)\]\)/)
  assert.ok(match, '应能从 src/decision-log.js 提取 AUDIT_TERMINALS')
  return [...match[1].matchAll(/'([^']+)'/g)].map(m => m[1])
}

function singleParenPair(text) {
  assert.ok(!text.includes('已结束（已结束'), `不得出现嵌套「已结束」：${text}`)
  assert.ok(!/（[^（）]*（/.test(text) && !/）[^（）]*）/.test(text), `不得出现双层括号：${text}`)
  assert.equal((text.match(/（/g) || []).length, 1, `应只有一对括号：${text}`)
  assert.equal((text.match(/）/g) || []).length, 1, `应只有一对括号：${text}`)
}

function setupCommandWithAudit(getStatus) {
  const state = createAdvisorState()
  const auditState = { statusOf: () => getStatus() }
  const command = createAdvisorCommand({
    readConfig: () => ({ enabled: true, provider: 'antigravity', model: 'gemini-4-hydrogen-medium', auditPolicy: 'explicit' }),
    readSession: id => state.get(id),
    writeSession: (id, patch) => state.set(id, patch),
    resetSession: id => state.reset(id),
    readAuditStatus: () => getStatus(),
    armAudit: deps => armAudit({ ...deps, auditState }),
  })
  return command
}

test('AUDIT_TERMINAL_LABELS 完整覆盖 29 个终态码与 2 个兼容别名（共 31 项）', () => {
  const terminals = readDecisionAuditTerminals()
  assert.equal(terminals.length, 29)
  const allCodes = [...terminals, 'failed', 'dispatch_failed']
  assert.equal(new Set(allCodes).size, 31)
  assert.deepEqual(Object.keys(AUDIT_TERMINAL_LABELS).sort(), [...allCodes].sort())
  assert.deepEqual({ ...AUDIT_TERMINAL_LABELS }, EXPECTED_LABELS)
  for (const code of allCodes) {
    const label = AUDIT_TERMINAL_LABELS[code]
    assert.equal(typeof label, 'string')
    assert.match(label, /[\u4e00-\u9fff]/, `${code} 标签须含中文`)
    assert.ok(!/[a-zA-Z]/.test(label), `${code} 标签不得含英文字母：${label}`)
    assert.ok(!label.includes('（') && !label.includes('）'), `${code} 标签自身不得带括号：${label}`)
    assert.equal(formatAuditTerminalLabel(code), label)
  }
})

test('/advisor audit status 与紧凑 /advisor status 对全部 31 码纯中文、单层括号且不泄漏英文码', async () => {
  let current = { state: 'closed', terminal: 'invalid_output', template: 'general', unresolved: 0, riskCount: 0 }
  const command = setupCommandWithAudit(() => current)
  const agent = { session: { id: 's-labels' } }

  for (const code of [...readDecisionAuditTerminals(), 'failed', 'dispatch_failed']) {
    current = { state: 'closed', terminal: code, template: 'general', unresolved: 0, riskCount: 0 }
    const expectedLabel = EXPECTED_LABELS[code]

    const detail = await command.handler({ agent, rawInput: ' audit status' })
    assert.equal(detail.kind, 'success')
    assert.equal(detail.text, `独立复核：已结束（${expectedLabel}）。`, `code=${code}`)
    singleParenPair(detail.text)
    assert.ok(!detail.text.includes(code), `audit status 不得泄漏 ${code}：${detail.text}`)

    const compact = await command.handler({ agent, rawInput: ' status' })
    assert.equal(compact.kind, 'success')
    const auditLine = compact.text.split('\n').find(line => line.startsWith('独立复核：'))
    assert.ok(auditLine, `紧凑状态应有独立复核行：${compact.text}`)
    assert.equal(auditLine, `独立复核：${expectedLabel}`, `code=${code}`)
    assert.ok(!compact.text.includes(code), `紧凑 /advisor status 不得泄漏 ${code}：${compact.text}`)
  }

  // 未决计数与 unresolved 终态保持单层括号且不啰嗦
  current = { state: 'closed', terminal: 'unresolved', template: 'general', unresolved: 3, riskCount: 4 }
  const unresolvedCompact = await command.handler({ agent, rawInput: ' status' })
  assert.match(unresolvedCompact.text, /独立复核：仍有未决项（未决 3 项）/m, unresolvedCompact.text)
  assert.ok(!unresolvedCompact.text.includes('unresolved'), unresolvedCompact.text)
})

test('未知未来码与非字符串终态在普通视图兜底为纯中文，/advisor diag 保留原始 audit=<code>', async () => {
  let current = { state: 'closed', terminal: 'future_raw_code', template: 'general', unresolved: 0, riskCount: 0 }
  const command = setupCommandWithAudit(() => current)
  const agent = { session: { id: 's-future' } }

  assert.equal(formatAuditTerminalLabel('future_raw_code'), '原因未归类')
  for (const empty of ['', '   ', undefined, null, 123, {}]) {
    assert.equal(formatAuditTerminalLabel(empty), '原因未知')
  }

  const detail = await command.handler({ agent, rawInput: ' audit status' })
  assert.equal(detail.text, '独立复核：已结束（原因未归类）。')
  singleParenPair(detail.text)
  assert.ok(!detail.text.includes('future_raw_code'))

  const compact = await command.handler({ agent, rawInput: ' status' })
  const auditLine = compact.text.split('\n').find(line => line.startsWith('独立复核：'))
  assert.equal(auditLine, '独立复核：原因未归类')
  assert.ok(!compact.text.includes('future_raw_code'))

  current = { state: 'closed', terminal: undefined, template: 'general', unresolved: 0, riskCount: 0 }
  const noTerminalDetail = await command.handler({ agent, rawInput: ' audit status' })
  assert.equal(noTerminalDetail.text, '独立复核：已结束（原因未知）。')

  current = { state: 'closed', terminal: 'invalid_output', template: 'general', unresolved: 0, riskCount: 0 }
  const diag = await command.handler({ agent, rawInput: ' diag' })
  assert.equal(diag.kind, 'success')
  assert.ok(diag.text.includes('audit=invalid_output'), `/advisor diag 须保留原始排障码：${diag.text}`)
})

function loadBuiltClientWithEnv(react, windowObj, documentObj) {
  let loaded
  const source = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  const sandbox = {
    console,
    Promise,
    setTimeout,
    clearTimeout,
    window: windowObj,
    document: documentObj,
  }
  windowObj.__ModuleLoader__ = { load(entry) { loaded = entry } }
  vm.runInNewContext(source, sandbox, { filename: path.join(ROOT, 'client.js') })
  assert.ok(loaded && typeof loaded.factory === 'function')
  return loaded.factory(specifier => {
    if (specifier === 'react') return react
    throw new Error(`unexpected require: ${specifier}`)
  })
}

test('胶囊弹窗右对齐定位：right-pw 对齐右缘并保留左右边距钳制', async () => {
  const harness = createReactHarness()
  const ctx = createCordisLikeCtx()
  let currentRect = { left: 940, right: 975, top: 495, bottom: 523 }
  const fakeTriggerEl = { getBoundingClientRect: () => currentRect, focus() {}, contains: () => false }
  const fakePopEl = { offsetWidth: 248, offsetHeight: 160, contains: () => false }
  const fakeWrapEl = { contains: () => false }

  const { useState, useEffect } = harness.react
  const react = {
    ...harness.react,
    useRef: initial => useState({ current: initial })[0],
    useLayoutEffect: useEffect,
    createElement(type, props, ...children) {
      if (props && props.ref && typeof props.ref === 'object') {
        const cls = typeof props.className === 'string' ? props.className : ''
        if (cls.split(/\s+/).includes('ca-capsule')) props.ref.current = fakeTriggerEl
        else if (cls.includes('ca-pop')) props.ref.current = fakePopEl
        else props.ref.current = fakeWrapEl
      }
      return harness.react.createElement(type, props, ...children)
    },
  }

  const windowObj = {
    innerWidth: 1280,
    innerHeight: 800,
    location: { origin: 'http://127.0.0.1:3000' },
    addEventListener() {},
    removeEventListener() {},
  }
  const documentObj = {
    querySelector: () => null,
    createElement: () => ({ dataset: {} }),
    head: { appendChild() {} },
    addEventListener() {},
    removeEventListener() {},
  }
  const mod = loadBuiltClientWithEnv(react, windowObj, documentObj)

  ctx.provide('locale', { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => ({ status: 'ready', writable: true, value: {} }),
      subscribe: () => () => {},
      async mutate() {},
    }),
  })
  const groups = [{ id: 'antigravity', name: 'Antigravity', models: [{ id: 'gemini-4-neon', name: 'Gemini 4 Neon' }] }]
  const modelsNamespace = { async catalog() { return { ok: true, value: { groups } } } }
  ctx.provide('remote', { models: modelsNamespace, commands: { async execute() { return { ok: true, value: {} } } } })
  ctx.provide('remote.models', modelsNamespace)
  const registrations = []
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => { registrations.push({ meta, component }); return () => {} },
  })
  mod.apply(ctx)
  const capsuleReg = registrations.find(r => r.meta.name === 'conversation.input.right')
  assert.ok(capsuleReg, '应注册输入框右侧胶囊')

  const props = {
    locked: false,
    sessionId: 'sess-popup-align',
    useSession: selector => selector({ subagent: null }),
    useProjection: key => key === 'consultAdvisorSession'
      ? { enabled: false, strategy: 'breakthrough', provider: 'antigravity', model: 'gemini-4-neon', rev: 1 }
      : undefined,
  }

  const findTrigger = tree => findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
  const findPop = tree => findNodes(tree, n => typeof n.props?.['data-pane'] !== 'undefined' && n.props?.className?.includes?.('ca-pop'))[0]

  const openFreshPopup = async () => {
    let tree = harness.render(capsuleReg.component, props)
    findTrigger(tree).props.onClick()
    tree = harness.rerender()
    tree = harness.rerender()
    return findPop(tree)
  }

  try {
    // 右侧胶囊：left = 975 - 248 = 727，右缘 975 与胶囊对齐（而非旧行为 left=940 外延至 1188）
    let pop = await openFreshPopup()
    assert.ok(pop, '打开后应渲染弹窗')
    assert.equal(pop.props.style.left, '727px')
    assert.equal(parseInt(pop.props.style.left, 10) + fakePopEl.offsetWidth, 975)

    // 靠近左边缘：rect.right = 100 → x = -148 被钳制到 margin = 12
    // 通过点击关闭并重新打开触发 open false→true 的 useLayoutEffect 重新定位
    findTrigger(harness.rerender()).props.onClick()
    harness.rerender()
    currentRect = { left: 65, right: 100, top: 495, bottom: 523 }
    pop = await openFreshPopup()
    assert.ok(pop, '重开后应渲染弹窗')
    assert.equal(pop.props.style.left, '12px')
  } finally {
    harness.unmount()
    ctx.dispose()
  }
})
