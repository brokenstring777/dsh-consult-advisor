import test from 'node:test'
import assert from 'node:assert/strict'

import { createAdvisorCommand, parseAdvisorCommand, renderAdvisorStatus } from '../src/advisor-command.js'
import { createAdvisorState } from '../src/advisor-state.js'

const GLOBAL = { enabled: true, provider: 'antigravity', model: 'gemini-4-hydrogen-medium' }
const session = id => ({ agent: { session: { id } } })

/**
 * 造一份内存里的全局配置 + 命令 io。
 * @param {object} [initial] 初始全局配置。
 * @returns {object} 命令与读写探针。
 */
function harness(initial = GLOBAL) {
  const global = { ...initial }
  const state = createAdvisorState()
  const writes = []
  const command = createAdvisorCommand({
    readConfig: () => global,
    readSession: id => state.get(id),
    writeSession: (id, patch) => state.set(id, patch),
    resetSession: id => state.reset(id),
    writeGlobal: async patch => {
      writes.push(patch)
      Object.assign(global, patch)
      return true
    },
  })
  return { command, state, global, writes }
}

test('解析 /advisor 的各种参数', () => {
  // MiniMax 口径：裸 `/advisor` 就是开开关，不是只读查看。
  assert.deepEqual(parseAdvisorCommand(''), { action: 'on' })
  assert.deepEqual(parseAdvisorCommand('   '), { action: 'on' })
  assert.deepEqual(parseAdvisorCommand(' off '), { action: 'off' })
  assert.deepEqual(parseAdvisorCommand('ON'), { action: 'on' })
  assert.deepEqual(parseAdvisorCommand('none'), { action: 'off' })
  assert.deepEqual(parseAdvisorCommand('status'), { action: 'status' })
  assert.deepEqual(parseAdvisorCommand('reset'), { action: 'reset' })
  assert.deepEqual(parseAdvisorCommand('custom-claude/claude-sonnet-5-5'), {
    action: 'set', provider: 'custom-claude', model: 'claude-sonnet-5-5',
  })
  // 裸模型名一律拒绝，必须写完整 provider/model，避免内存覆盖与会话投影分叉。
  assert.deepEqual(parseAdvisorCommand('gemini-4-neon'), { action: 'bad', text: 'gemini-4-neon' })
  assert.deepEqual(parseAdvisorCommand('a/b c'), { action: 'bad', text: 'a/b c' })
  assert.deepEqual(parseAdvisorCommand('a/b/c'), { action: 'set', provider: 'a', model: 'b/c' })
  assert.equal(parseAdvisorCommand('这是中文乱写').action, 'bad')
})

test('会话覆盖表只存模型，不存开关', () => {
  const state = createAdvisorState()
  assert.deepEqual(state.get('s1'), {})
  state.set('s1', { provider: 'p', model: 'm' })
  assert.deepEqual(state.get('s1'), { provider: 'p', model: 'm' })
  assert.deepEqual(state.get('s2'), {}, '其他会话不受影响')
  state.reset('s1')
  assert.deepEqual(state.get('s1'), {})
  assert.equal(state.size, 0)
})

test('无 sessionId 时不给覆盖，也不崩', () => {
  const state = createAdvisorState()
  state.set(undefined, { model: 'm' })
  assert.deepEqual(state.get(undefined), {})
})

test('/advisor off 写全局开关，on 写回', async () => {
  const { command, writes, global } = harness()
  const off = await command.handler({ ...session('s1'), rawInput: ' off' })
  assert.equal(off.kind, 'success')
  assert.equal(global.enabled, false)
  assert.deepEqual(writes, [{ enabled: false }])

  const on = await command.handler({ ...session('s1'), rawInput: ' on' })
  assert.equal(on.kind, 'success')
  assert.equal(global.enabled, true)
})

test('/advisor 不带参数 = 打开开关（与设置页同一个开关）', async () => {
  const { command, global } = harness({ ...GLOBAL, enabled: false })
  const shown = await command.handler({ ...session('s1'), rawInput: '' })
  assert.equal(shown.kind, 'success')
  assert.equal(global.enabled, true)
  assert.ok(shown.text.includes('antigravity/gemini-4-hydrogen-medium'))
  assert.ok(shown.text.includes('from settings'))
})

test('/advisor provider/model 给本会话换模型并只记会话偏好，不污染全局且受全局硬刹车约束', async () => {
  const { command, state, global, writes } = harness({ ...GLOBAL, enabled: false })
  const result = await command.handler({ ...session('s1'), rawInput: ' custom-claude/claude-sonnet-5-5' })
  assert.equal(result.kind, 'success')
  assert.ok(result.text.includes('custom-claude/claude-sonnet-5-5'))
  assert.match(result.text, /blocked by global/)
  assert.deepEqual(state.get('s1'), { provider: 'custom-claude', model: 'claude-sonnet-5-5', enabled: true })
  assert.equal(global.enabled, false, '本会话开/换模型不得改写全局开关')
  assert.deepEqual(writes, [])

  // 全局打开后本会话固定模型立即生效；随后全局关闭作为硬刹车再次阻断。
  await command.handler({ ...session('s1'), rawInput: ' on' })
  const active = await command.handler({ ...session('s1'), rawInput: ' status' })
  assert.match(active.text, /Advisor: on · custom-claude\/claude-sonnet-5-5 \(this session\)/)
  const braked = await command.handler({ ...session('s1'), rawInput: ' off' })
  assert.match(braked.text, /Advisor: off \(blocked by global switch/)
  assert.match(braked.text, /enabled=off \(blocked by global; session=on\)/)
})

test('/advisor status 只读，不改任何状态', async () => {
  const { command, state, global, writes } = harness()
  state.set('s1', { provider: 'p', model: 'm' })
  const shown = await command.handler({ ...session('s1'), rawInput: ' status' })
  assert.ok(shown.text.includes('p/m'))
  assert.ok(shown.text.includes('this session'))
  assert.deepEqual(writes, [])
  assert.equal(global.enabled, true)
})

test('/advisor reset 清掉会话覆盖，回到全局配置', async () => {
  const { command, state } = harness()
  state.set('s1', { provider: 'x', model: 'y' })
  const result = await command.handler({ ...session('s1'), rawInput: ' reset' })
  assert.deepEqual(state.get('s1'), {})
  assert.ok(result.text.includes('from settings'))
  assert.ok(result.text.includes('antigravity/gemini-4-hydrogen-medium'))
})

test('写全局开关失败时报错，不谎报成功', async () => {
  const state = createAdvisorState()
  const command = createAdvisorCommand({
    readConfig: () => ({ ...GLOBAL, enabled: false }),
    readSession: id => state.get(id),
    writeSession: (id, patch) => state.set(id, patch),
    resetSession: id => state.reset(id),
    writeGlobal: async () => false,
  })
  const result = await command.handler({ ...session('s1'), rawInput: ' on' })
  assert.equal(result.kind, 'error')
})

test('无法识别的参数报错而不是静默忽略', async () => {
  const { command } = harness()
  const result = await command.handler({ ...session('s1'), rawInput: ' 随便写点什么' })
  assert.equal(result.kind, 'error')
  assert.ok(result.text.includes('Unrecognized'))
})

test('renderAdvisorStatus 关闭时给出一句提示', () => {
  assert.ok(renderAdvisorStatus({ ...GLOBAL, enabled: false }).includes('off'))
  assert.ok(renderAdvisorStatus({ enabled: true, provider: '', model: '' }).includes('no advisor model'))
})

test('/advisor models 列出宿主当前支持的模型', async () => {
  const { command } = harness()
  const withCatalog = createAdvisorCommand({
    readConfig: () => GLOBAL,
    readSession: () => ({}),
    writeSession: () => ({}),
    resetSession: () => {},
    writeGlobal: async () => true,
    readCatalog: async () => ({
      groups: [
        { id: 'qoder', name: 'Qoder', models: [{ provider: 'qoder', id: 'mmodel_latest', name: 'MMODEL Latest' }] },
        { id: 'antigravity', name: 'Antigravity', models: [{ provider: 'antigravity', id: 'gemini-4-neon', name: 'Neon' }] },
      ],
    }),
  })
  const result = await withCatalog.handler({ ...session('s1'), rawInput: 'models' })
  assert.equal(result.kind, 'success')
  assert.ok(result.text.includes('qoder'))
  assert.ok(result.text.includes('mmodel_latest'))
  assert.ok(result.text.includes('antigravity'))
  assert.ok(result.text.includes('/advisor <provider>/<model>'))
  // 原来的命令对象没有 readCatalog 时也要给出明确错误而不是崩。
  const without = await command.handler({ ...session('s1'), rawInput: 'models' })
  assert.equal(without.kind, 'error')
})

test('/advisor models 在空目录时给出明确错误', async () => {
  const cmd = createAdvisorCommand({
    readConfig: () => GLOBAL,
    readSession: () => ({}),
    writeSession: () => ({}),
    resetSession: () => {},
    writeGlobal: async () => true,
    readCatalog: async () => ({ groups: [], error: 'empty catalog' }),
  })
  const result = await cmd.handler({ ...session('s1'), rawInput: 'models' })
  assert.equal(result.kind, 'error')
  assert.ok(result.text.includes('empty catalog'))
})

test('renderAdvisorStatus 在显式 maxOutputTokens 低于推理动态目标时给出明确提示', () => {
  const capped = renderAdvisorStatus({
    ...GLOBAL,
    reasoningEffort: 'high',
    maxOutputTokens: 8192,
    maxOutputTokensExplicit: true,
  })
  assert.ok(capped.includes('maxOut=8192 (explicit_config; explicit cap below dynamic target 16384'), capped)
  assert.ok(capped.includes('raise or remove maxOutputTokens'), capped)

  const legacy = renderAdvisorStatus({
    ...GLOBAL,
    reasoningEffort: 'high',
    maxOutputTokens: 2048,
    maxOutputTokensExplicit: true,
  })
  assert.ok(legacy.includes('maxOut=2048 (legacy_persisted_2048; legacy persisted cap (dynamic target 16384)'), legacy)
  assert.ok(legacy.includes('remove maxOutputTokens'), legacy)

  const sufficient = renderAdvisorStatus({
    ...GLOBAL,
    reasoningEffort: 'high',
    maxOutputTokens: 16384,
    maxOutputTokensExplicit: true,
  })
  assert.ok(sufficient.includes('maxOut=16384 (explicit_config; config baseline'), sufficient)
  assert.ok(!sufficient.includes('explicit cap below dynamic target'), sufficient)
})
