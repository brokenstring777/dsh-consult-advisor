import assert from 'node:assert/strict'
import test from 'node:test'

import { createPromptLifecycle } from '../src/prompt-lifecycle.js'
import { mountToolVisibility } from '../src/tool-visibility.js'

test('tool-visibility: dispose 逐项隔离，首个监听器注销抛错不影响 include 与 register 清理', () => {
  const calls = []
  const fakeRegistry = {
    register() {
      return () => { calls.push('register') }
    },
    set() {},
  }
  const ctx = {
    logger: { warn() {}, error() {} },
    tools: {
      include() {
        return () => { calls.push('include') }
      },
    },
    on(event) {
      if (event === 'agent/created') {
        return () => {
          calls.push('agent/created')
          throw new Error('boom-listener')
        }
      }
      return () => { calls.push(event) }
    },
  }
  const ctrl = mountToolVisibility({
    ctx,
    tool: { name: 'consult_advisor' },
    isEligible: () => true,
    createRegistry: () => fakeRegistry,
  })
  assert.doesNotThrow(() => ctrl.dispose())
  assert.deepEqual(calls, ['agent/created', 'session/event', 'include', 'register'])
})

test('tool-visibility: registry.set 对单个 agent 抛错或 agents.list 抛错不中止其余 agent 刷新', () => {
  const updated = []
  const agentA = { session: { id: 'a' } }
  const agentB = { session: { id: 'b' } }
  const fakeRegistry = {
    register: () => () => {},
    set(agent, names) {
      if (agent === agentA) throw new Error('set-boom')
      updated.push([agent.session.id, names])
    },
  }
  let throwList = false
  const ctx = {
    logger: { warn() {}, error() {} },
    tools: { include: () => () => {} },
    agents: {
      list() {
        if (throwList) throw new Error('list-boom')
        return [agentA, agentB]
      },
    },
  }
  const ctrl = mountToolVisibility({
    ctx,
    tool: { name: 'consult_advisor' },
    isEligible: () => true,
    createRegistry: () => fakeRegistry,
  })
  assert.deepEqual(updated, [['b', ['consult_advisor']]])
  throwList = true
  assert.doesNotThrow(() => ctrl.refreshAll())
  ctrl.dispose()
})

test('prompt-lifecycle: 注册未返回 disposer 或 dispose 抛错时保留诚实状态并阻止同名重复注册', () => {
  // 场景 1：section 返回非 disposer → 标记 orphaned 且后续 sync 不重复注册
  let sectionCalls = 0
  const lc1 = createPromptLifecycle({
    ctx: {
      logger: { warn() {} },
      systemPrompt: {
        section() {
          sectionCalls += 1
          return undefined
        },
        context: () => () => {},
      },
    },
    isWanted: () => true,
    buildSection: () => ({ id: 'consult-advisor' }),
    buildContext: () => ({ id: 'consult-advisor-stuck-nudge' }),
  })
  assert.equal(lc1.sync(), false)
  assert.equal(lc1.state().sectionActive, true)
  assert.equal(lc1.state().orphaned, true)
  assert.equal(lc1.sync(), false)
  assert.equal(sectionCalls, 1, '孤儿 section 不得在下次 sync 重复注册')

  // 场景 2：dispose 抛错 → 不误报 inactive，sync(false) 返回 false
  let wanted = true
  const lc2 = createPromptLifecycle({
    ctx: {
      logger: { warn() {} },
      systemPrompt: {
        section: () => () => { throw new Error('dispose-boom') },
        context: () => () => {},
      },
    },
    isWanted: () => wanted,
    buildSection: () => ({ id: 'consult-advisor' }),
    buildContext: () => ({ id: 'consult-advisor-stuck-nudge' }),
  })
  assert.equal(lc2.sync(), true)
  wanted = false
  assert.equal(lc2.sync(), false)
  assert.equal(lc2.state().sectionActive, true)
  assert.equal(lc2.state().orphaned, true)
})
