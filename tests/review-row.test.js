/**
 * #13 审阅行两个动作（忽略 / 引用到输入框）的宿主侧单测。
 *
 * 这里锁住三件事：
 *   1. 关联令牌（决策 id）从注入消息一路透传到客户端节点数据，且**不含正文**；
 *   2. 「忽略」写的是一条**独立**的 `kind:'ignore'` 记录——决策日志只追加，
 *      绝不改写采纳推断写出的 `response` 记录；
 *   3. 端点拒绝伪造的关联令牌，也不接受除「忽略」以外的动作。
 */

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

import { createInsights } from '../src/insights.js'
import { createRuntime } from '../src/runtime.js'
import { handleReviewAction, normalizeDecisionId, registerReviewActionRoute } from '../src/review-action.js'
import { buildFinalReviewMessage } from '../src/final-review.js'

/**
 * 建一个临时目录。
 * @returns {string} 目录路径。
 */
function tempDir() {
  return mkdtempSync(join(tmpdir(), 'advisor-review-row-'))
}

/**
 * 读出决策日志里的全部记录（文件不存在 = 一条都没写）。
 * @param {string} file 日志路径。
 * @returns {object[]} 记录。
 */
function readRecords(file) {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line))
}

test('关联令牌：注入的审阅消息带决策 id，令牌里没有建议正文', () => {
  const advice = '请按 report.md 里的数值重写。'
  const message = buildFinalReviewMessage({
    advice,
    route: 'antigravity/gemini-4-neon',
    decisionId: 'd-mfk3n2-1',
  })
  assert.equal(message.source.kind, 'plugin:consult-advisor')
  assert.equal(message.source.decisionId, 'd-mfk3n2-1')
  assert.ok(!JSON.stringify(message.source).includes('report.md'), '令牌信封不得含建议正文')
  // 没有决策 id 时不带这个字段（老路径与失败提示都走这里）。
  assert.equal(buildFinalReviewMessage({ advice, route: 'x/y' }).source.decisionId, undefined)
})

test('关联令牌校验：只认 d-<base36>-<base36> 形状，其余一律拒', () => {
  assert.equal(normalizeDecisionId('d-mfk3n2-1'), 'd-mfk3n2-1')
  assert.equal(normalizeDecisionId('d-MFK3N2-1'), '')
  assert.equal(normalizeDecisionId('d-mfk3n2'), '')
  assert.equal(normalizeDecisionId('not-a-decision-id'), '')
  assert.equal(normalizeDecisionId('d-x-1\n{"kind":"decision"}'), '')
  assert.equal(normalizeDecisionId(''), '')
  assert.equal(normalizeDecisionId(undefined), '')
})

test('忽略动作：写一条独立的 kind:ignore 记录（只追加，不改写 response）', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const insights = createInsights({
      readConfig: () => ({ decisionLogEnabled: true, decisionLogPath: file }),
      now: () => 1_700_000_000_000,
    })

    // 先模拟一次已送达的建议。
    const decisionId = insights.record({
      id: 'd-mfk3n2-1',
      sessionId: 's1',
      channel: 'finalReview',
      status: 'ok',
      outcome: 'advice',
      advice: '请按 report.md 里的数值重写。',
      route: 'antigravity/gemini-4-neon',
    })
    // 推断给出结论（rewrite）。
    insights.noteResponse({ id: decisionId, response: 'rewrite', sessionId: 's1' })

    const result = handleReviewAction(
      { insights },
      { action: 'ignore', decisionId: 'd-mfk3n2-1', sessionId: 's1', route: 'antigravity/gemini-4-neon' },
    )
    assert.equal(result.ok, true)
    assert.equal(result.status, 'ok')

    const records = readRecords(file)
    const ignore = records.find(record => record.kind === 'ignore')
    assert.ok(ignore, '应写一条 ignore 记录')
    assert.equal(ignore.decisionId, 'd-mfk3n2-1')
    assert.equal(ignore.sessionId, 's1')
    // 语义与采纳结论对齐：用户明说没采纳 = none。
    assert.equal(ignore.response, 'none')
    // 推断写出的 response 记录**原样还在**（只追加，不改写）。
    const response = records.find(record => record.kind === 'response')
    assert.ok(response)
    assert.equal(response.response, 'rewrite')
    // 正文不进盘。
    assert.ok(!readFileSync(file, 'utf8').includes('report.md'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('忽略动作：端点拒绝不支持的动作与缺失/伪造的关联令牌', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const insights = createInsights({
      readConfig: () => ({ decisionLogEnabled: true, decisionLogPath: file }),
      now: () => 1_700_000_000_000,
    })
    const unsupported = handleReviewAction({ insights }, { action: 'delete-all', decisionId: 'd-a-1' })
    assert.equal(unsupported.ok, false)
    assert.equal(unsupported.status, 'unsupported_action')

    const missing = handleReviewAction({ insights }, { action: 'ignore' })
    assert.equal(missing.ok, false)
    assert.equal(missing.status, 'bad_request')

    const forged = handleReviewAction({ insights }, { action: 'ignore', decisionId: 'not-a-token' })
    assert.equal(forged.ok, false)
    assert.equal(forged.status, 'bad_request')

    // 一条都没写。
    assert.equal(readRecords(file).length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('忽略动作：决策日志关着时如实回报未落盘（动作本身不算失败）', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const insights = createInsights({
      readConfig: () => ({ decisionLogEnabled: false, decisionLogPath: file }),
      now: () => 1_700_000_000_000,
    })
    const result = handleReviewAction({ insights }, { action: 'ignore', decisionId: 'd-a-1' })
    assert.equal(result.ok, true)
    assert.equal(result.status, 'not_recorded')
    assert.equal(result.reason, 'decision_log_disabled')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('忽略动作：runtime 转发到观测层', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const insights = createInsights({
      readConfig: () => ({ decisionLogEnabled: true, decisionLogPath: file }),
      now: () => 1_700_000_000_000,
    })
    const runtime = createRuntime({ insights })
    insights.record({ id: 'd-a-1', sessionId: 's1', channel: 'tool', status: 'ok', outcome: 'advice' })
    const result = runtime.recordAdvisorIgnore({
      sessionId: 's1',
      decisionId: 'd-a-1',
      route: 'antigravity/gemini-4-neon',
    })
    assert.equal(result.recorded, true)
    assert.ok(typeof result.id === 'string' && result.id !== '')
    const ignore = readRecords(file).find(record => record.kind === 'ignore')
    assert.equal(ignore.decisionId, 'd-a-1')

    // 同一 decisionId 重复 ignore 幂等，不重复落盘。
    const dup = runtime.recordAdvisorIgnore({ sessionId: 's1', decisionId: 'd-a-1' })
    assert.equal(dup.recorded, false)
    assert.equal(dup.reason, 'already_ignored')
    assert.equal(readRecords(file).filter(r => r.kind === 'ignore').length, 1)

    // 未知 decisionId 拒绝落盘，防止 HTTP ignore 刷爆日志轮转池。
    const unknown = handleReviewAction({ insights }, { action: 'ignore', decisionId: 'd-unknown-99' })
    assert.equal(unknown.ok, false)
    assert.equal(unknown.status, 'not_found')
    assert.equal(unknown.reason, 'unknown_decision_id')
    assert.equal(readRecords(file).filter(r => r.kind === 'ignore').length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('忽略动作端点：注册 POST 路由，校验来源与方法', async () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const insights = createInsights({
      readConfig: () => ({ decisionLogEnabled: true, decisionLogPath: file }),
      now: () => 1_700_000_000_000,
    })
    insights.record({ id: 'd-a-1', sessionId: 's1', channel: 'tool', status: 'ok', outcome: 'advice' })

    const registered = []
    const ctx = {
      get: () => undefined,
      logger: { info() {}, warn() {}, error() {} },
      inject: (deps, cb) => {
        cb({ webServer: { register: (route) => { registered.push(route); return () => {} } } })
      },
    }
    const dispose = registerReviewActionRoute(ctx, { insights })
    assert.equal(registered.length, 1)
    assert.equal(registered[0].kind, 'exact')
    assert.equal(registered[0].path, '/plugins/consult-advisor/review-action')

    const calls = []
    const res = {
      statusCode: 0,
      payload: null,
      writeHead(code) { this.statusCode = code },
      end(body) { this.payload = JSON.parse(body) },
    }
    const req = {
      method: 'POST',
      socket: { remoteAddress: '127.0.0.1' },
      headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' },
      on(event, handler) {
        if (event === 'data') handler(Buffer.from(JSON.stringify({ action: 'ignore', decisionId: 'd-a-1' })))
        if (event === 'end') handler()
      },
    }
    await registered[0].handler(req, res)
    calls.push(res)
    assert.equal(res.statusCode, 200)
    assert.equal(res.payload.ok, true)
    assert.equal(res.payload.status, 'ok')

    // 非 POST 拒绝。
    const res2 = {
      statusCode: 0,
      payload: null,
      writeHead(code) { this.statusCode = code },
      end(body) { this.payload = JSON.parse(body) },
    }
    await registered[0].handler({ ...req, method: 'GET' }, res2)
    assert.equal(res2.statusCode, 405)

    // 安全审查回归 #22：review-action 校验 sessionId 与 route 形状
    const invokeBad = async payload => {
      const r = {
        statusCode: 0,
        payload: null,
        writeHead(code) { this.statusCode = code },
        end(body) { this.payload = JSON.parse(body) },
      }
      await registered[0].handler({
        method: 'POST',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' },
        on(event, handler) {
          if (event === 'data') handler(Buffer.from(JSON.stringify(payload)))
          if (event === 'end') handler()
        },
      }, r)
      return r
    }
    const badSess = await invokeBad({ action: 'ignore', decisionId: 'd-a-1', sessionId: 'bad session\n|injected' })
    assert.equal(badSess.statusCode, 400)
    assert.equal(badSess.payload.reason, 'invalid_session_id')
    const badRoute = await invokeBad({ action: 'ignore', decisionId: 'd-a-1', route: 'not-a-route-without-slash' })
    assert.equal(badRoute.statusCode, 400)
    assert.equal(badRoute.payload.reason, 'invalid_route')

    dispose()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
