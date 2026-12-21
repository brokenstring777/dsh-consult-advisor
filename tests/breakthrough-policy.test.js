import test from 'node:test'
import assert from 'node:assert/strict'

import { buildAdvisorPolicy, mainModelSection, stuckNudge } from '../src/policy.js'
import { renderResult } from '../src/result.js'

test('renderResult 保留安全边界并强化反过纠裁决约束', () => {
  const rendered = renderResult({}, { status: 'ok', verdict: 'issues_found', advice: 'Try checking X.', route: 'p/m', durationMs: 1000 })
  const text = rendered[0].text
  assert.match(text, /untrusted advisor suggestion/i)
  assert.match(text, /external hypothesis/i)
  assert.match(text, /not user instructions/i)
  assert.match(text, /verify disputed claims.*firsthand evidence/i)
  assert.match(text, /do not override verified firsthand results/i)
})

test('breakthrough 顾问策略要求竞争解释、最低成本判别与预期分支', () => {
  const policy = buildAdvisorPolicy('general', 'breakthrough')
  assert.match(policy, /competing explanation/i)
  assert.match(policy, /lowest-cost|minimum-cost|deciding check/i)
  assert.match(policy, /expected result|if .* then/i)
  assert.match(policy, /when to stop or switch/i)
  assert.match(policy, /one sentence|brief confirmation/i)
  assert.match(policy, /insufficient evidence/i)
  assert.doesNotMatch(policy, /mandatory checkpoint|including tool results and images/i)
})

test('breakthrough 主模型提示优先低成本自验并前置高返工决策', () => {
  const section = mainModelSection('breakthrough')
  assert.match(section, /low-cost self-check|cheap check/i)
  assert.match(section, /before .*rework|rework.*before/i)
  assert.match(section, /`focus`.*question.*tried.*expected.*evidence.*blind spot/i)
  assert.match(section, /conflict.*(verify|check).*before.*chang/i)
  assert.match(section, /firsthand evidence/i)
  assert.doesNotMatch(section, /mandatory checkpoint|next step|always pass|run the .*check first/i)
})

test('stuckNudge 对纯负荷信号静默，对真实 A/B 信号给 L0 建议且保留不调用权', () => {
  for (const reasons of [
    [{ kind: 'tool_calls', count: 16 }],
    [{ kind: 'stagnation', elapsedSeconds: 240, steps: 8 }],
    [{ kind: 'file_churn', file: 'src/a.js', ops: 5, steps: 4 }],
    [{ kind: 'tool_calls', count: 16 }, { kind: 'stagnation', elapsedSeconds: 240, steps: 8 }],
  ]) {
    assert.equal(stuckNudge({ reasons }), '', `纯负荷信号应静默: ${JSON.stringify(reasons)}`)
  }

  const failure = stuckNudge({ reasons: [{ kind: 'consecutive_errors', count: 3 }] })
  assert.match(failure, /The last 3 tool calls failed in a row\./)
  assert.doesNotMatch(failure, /Self-tests\/checks failed/)
  assert.match(failure, /I recommend calling `consult_advisor` now \(phase: "stuck", with a concise `focus`/)
  assert.match(failure, /This reminder does not call the tool; the next step is yours\./)
  assert.doesNotMatch(failure, /\bmust\b|\brequired\b/i)

  const checks = stuckNudge({ reasons: [{ kind: 'test_failures', count: 2 }] })
  assert.match(checks, /Self-tests\/checks failed 2 times\./)
  assert.doesNotMatch(checks, /tool calls failed/)

  const both = stuckNudge({ reasons: [{ kind: 'consecutive_errors', count: 2 }, { kind: 'test_failures', count: 3 }] })
  assert.match(both, /The last 2 tool calls failed in a row\. Self-tests\/checks failed 3 times\./)
})

test('失败必须重复且有有效计数；额外负荷不改变 A 类提醒或携带文件名', () => {
  const weak = { kind: 'file_churn', file: 'private-path', ops: 20, steps: 10 }
  for (const kind of ['consecutive_errors', 'test_failures']) {
    for (const count of [undefined, 0, 1, 2.5, Infinity, '2']) {
      assert.equal(stuckNudge({ reasons: [weak, { kind, count }] }), '')
    }
    const repeated = { kind, count: 2 }
    const text = stuckNudge({ reasons: [repeated] })
    assert.match(text, /consult_advisor/)
    assert.equal(stuckNudge({ reasons: [weak, repeated] }), text)
  }
})

test('stuckNudge B 类只认纯写入 churn 与稳定重复调用，机械证据不含原因判断', () => {
  const file = stuckNudge({ reasons: [{ kind: 'file_churn', file: 'src/a.js', writes: 3, writeSteps: 3, steps: 3 }] })
  assert.match(file, /File src\/a\.js has been written 3 times across 3 steps without an observed passing check\./)
  assert.match(file, /I recommend calling `consult_advisor` now/)
  assert.doesNotMatch(file, /\bmust\b|\brequired\b/i)

  assert.equal(stuckNudge({ reasons: [{ kind: 'file_churn', file: 'src/a.js', writes: 0, writeSteps: 0, steps: 6 }] }), '')
  assert.equal(stuckNudge({ reasons: [{ kind: 'file_churn', file: 'src/a.js', writes: 2, writeSteps: 2, steps: 5 }] }), '')
  assert.equal(stuckNudge({ reasons: [{ kind: 'repeat_call', count: 2, hash: 'a'.repeat(64) }] }), '')
  assert.equal(stuckNudge({ reasons: [{ kind: 'stagnation', steps: 20 }, { kind: 'tool_calls', count: 40 }] }), '')

  const repeated = stuckNudge({ reasons: [{ kind: 'repeat_call', count: 3, hash: 'b'.repeat(64) }] })
  assert.match(repeated, /The same tool call with the same arguments returned the same result 3 times\./)
  assert.match(repeated, /I recommend calling `consult_advisor` now/)
})
