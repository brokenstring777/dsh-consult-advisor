/**
 * 第三批收口改造离线回归：
 * 1) 确认预览卡「本轮对话 + 图片哈希」前置、「固定系统策略」后置且完整保留；
 * 2) DSH 0.3.0-rc.5 新增 13 个 LLM_FAILURE_CODES 精确映射与 isClientErrorFailure；
 * 3) check-host-contracts 对 HOST_REGISTRY_ONLY_FAILURE_CODES 免 warn，对未知新码仍 warn。
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  HOST_REGISTRY_ONLY_FAILURE_CODES,
  createDirReader,
  verifyHostContracts,
} from '../scripts/check-host-contracts.mjs'
import { buildPreview } from '../src/consent.js'
import {
  FAILURE_KIND,
  classifyFailure,
  formatFailureText,
  isClientErrorFailure,
} from '../src/failure.js'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('buildPreview：外发对话与图片哈希排在固定系统策略之前，字节统计、完整正文与防逃逸围栏均保留', () => {
  const previewText = '第一段对话\n\`\`\`js\nconsole.log(1)\n\`\`\`\n结尾'
  const system = '系统策略正文\n\`\`\`\`\`\n策略尾部'
  const route = {
    provider: 'openai',
    model: 'gpt-test',
    bytes: Buffer.byteLength(previewText),
    imageCount: 2,
    imageHashes: ['hash-aaa', 'hash-bbb'],
    itemBreakdown: [{ id: 'turn-1', kept: true, contentSentBytes: 8, argsSentBytes: 4 }],
  }
  const detail = buildPreview(route, previewText, system)

  const recipientIdx = detail.indexOf('接收方：openai / gpt-test')
  const purposeIdx = detail.indexOf('用途：独立复核；顾问仅给建议，无工具。')
  const breakdownIdx = detail.indexOf('逐项外发字节：turn-1(正文8B+参数4B)')
  const hash1Idx = detail.indexOf('图片 1（请求块 SHA-256）：hash-aaa')
  const hash2Idx = detail.indexOf('图片 2（请求块 SHA-256）：hash-bbb')
  const payloadHeading = `本轮对话（${route.bytes} 字节，UTF-8，另附 2 张图片）`
  const payloadIdx = detail.indexOf(payloadHeading)
  const systemHeading = `固定系统策略（${Buffer.byteLength(system)} 字节）`
  const systemIdx = detail.indexOf(systemHeading)

  for (const idx of [recipientIdx, purposeIdx, breakdownIdx, hash1Idx, hash2Idx, payloadIdx, systemIdx]) {
    assert.ok(idx >= 0, '所有预览段落都必须存在')
  }
  assert.ok(
    recipientIdx < purposeIdx
    && purposeIdx < breakdownIdx
    && breakdownIdx < hash1Idx
    && hash1Idx < hash2Idx
    && hash2Idx < payloadIdx
    && payloadIdx < systemIdx,
    '段落顺序：接收方 → 用途 → 逐项字节 → 图片哈希 → 本轮对话 → 固定系统策略',
  )

  // 完整正文 + 字节统计不删减。
  assert.ok(detail.includes(previewText))
  assert.ok(detail.includes(system))

  // 围栏防逃逸：3 个反引号升格为 4 个，5 个反引号升格为 6 个；围栏闭合处仍在系统策略标题之前。
  const payloadFence = '`'.repeat(4) + '\n' + previewText + '\n' + '`'.repeat(4)
  const systemFence = '`'.repeat(6) + '\n' + system + '\n' + '`'.repeat(6)
  const payloadFenceIdx = detail.indexOf(payloadFence)
  const systemFenceIdx = detail.indexOf(systemFence)
  assert.ok(payloadFenceIdx >= 0 && payloadFenceIdx < systemIdx, '本轮对话使用 4 反引号围栏且位于策略之前')
  assert.ok(systemFenceIdx > systemIdx, '系统策略使用 6 反引号围栏完整展示在末尾')

  // 无逐项外发字节与无图片哈希时同样后置系统策略。
  const minimal = buildPreview({ provider: 'p', model: 'm', bytes: 3 }, 'abc', 'sys')
  const minPayloadIdx = minimal.indexOf('本轮对话（3 字节，UTF-8）')
  const minSystemIdx = minimal.indexOf(`固定系统策略（${Buffer.byteLength('sys')} 字节）`)
  assert.ok(minPayloadIdx >= 0 && minPayloadIdx < minSystemIdx)
  assert.ok(!minimal.includes('逐项外发字节：'))
  assert.ok(!minimal.includes('请求块 SHA-256'))
})

const NEW_CODE_CASES = [
  ['FILES_API', FAILURE_KIND.SERVER_ERROR],
  ['PI_AI_ERROR', FAILURE_KIND.SERVER_ERROR],
  ['NO_CREDENTIAL_STORE', FAILURE_KIND.ROUTE_UNAVAILABLE],
  ['INVALID_MODEL_CONTEXT', FAILURE_KIND.ROUTE_UNAVAILABLE],
  ['INVALID_MODEL_INFO', FAILURE_KIND.ROUTE_UNAVAILABLE],
  ['INVALID_MODEL_MAX_TOKENS', FAILURE_KIND.ROUTE_UNAVAILABLE],
  ['INVALID_MODEL_REASONING', FAILURE_KIND.ROUTE_UNAVAILABLE],
  ['INVALID_PREPARED_CALL', FAILURE_KIND.ROUTE_UNAVAILABLE],
  ['CLIENT_UPGRADE_REQUIRED', FAILURE_KIND.UNKNOWN],
  ['INVALID_REPLAY_STATE', FAILURE_KIND.UNKNOWN],
  ['REQUEST_EXTENSION', FAILURE_KIND.UNKNOWN],
  ['REQUEST_HEADERS', FAILURE_KIND.UNKNOWN],
  ['MODEL_SWITCH_COMPACTION_FAILED', FAILURE_KIND.UNKNOWN],
]

test('failure.js：13 个新增 LLM_FAILURE_CODES 精确映射，UNKNOWN 组走客户端错误且保留 code= 短码尾注', () => {
  for (const [code, expectedKind] of NEW_CODE_CASES) {
    // 双路检查：顶层 code 与 failure.code。
    assert.equal(classifyFailure({ code }), expectedKind, code)
    assert.equal(classifyFailure({ failure: { code, message: 'adapter detail without http status' } }), expectedKind, 'failure.code: ' + code)

    const expectedClientError = expectedKind === FAILURE_KIND.UNKNOWN
    assert.equal(isClientErrorFailure({ code }), expectedClientError, 'isClientErrorFailure(code): ' + code)
    assert.equal(isClientErrorFailure({ failure: { code, message: 'adapter detail' } }), expectedClientError, 'isClientErrorFailure(failure.code): ' + code)

    if (expectedClientError) {
      assert.match(formatFailureText(expectedKind, { failureCode: code }), new RegExp('code=' + code))
    }

    // 优先级不变量：阶段超时与显式 HTTP 状态码优先于机器码映射。
    assert.equal(classifyFailure({ code, phaseTimeout: true }), FAILURE_KIND.TIMEOUT, 'phaseTimeout priority: ' + code)
    assert.equal(classifyFailure({ code, httpStatus: 429 }), FAILURE_KIND.RATE_LIMITED, 'HTTP 429 priority: ' + code)
  }
  assert.equal(classifyFailure({ code: 'NO_CREDENTIAL_STORE', httpStatus: 503 }), FAILURE_KIND.SERVER_ERROR)
  assert.equal(classifyFailure({ code: 'PI_AI_ERROR', httpStatus: 401 }), FAILURE_KIND.UNKNOWN)
})

const MAPPED_42 = [
  'ABORTED', 'ACCOUNT_QUOTA', 'ACCOUNT_SIGN_IN_REQUIRED', 'ACCOUNT_TOKEN_INVALID', 'AUTH', 'CLIENT_UPGRADE_REQUIRED', 'CONTENT_REFUSED', 'CONTEXT_WINDOW_EXCEEDED', 'EMPTY_RESPONSE', 'FILES_API', 'INVALID_ADAPTER', 'INVALID_CONFIG', 'INVALID_CREDENTIAL', 'INVALID_MODEL_CONTEXT', 'INVALID_MODEL_INFO', 'INVALID_MODEL_MAX_TOKENS', 'INVALID_MODEL_REASONING', 'INVALID_PREPARED_CALL', 'INVALID_REPLAY_STATE', 'INVALID_REQUEST', 'INVALID_RESPONSE', 'INVALID_TOOL_ARGUMENTS', 'MALFORMED_RESPONSE', 'MISSING_CREDENTIAL', 'MODEL_SWITCH_COMPACTION_FAILED', 'MODEL_UNSUPPORTED', 'NO_ADAPTER', 'NO_CREDENTIAL_STORE', 'PI_AI_ERROR', 'QUOTA', 'RATE_LIMIT', 'REGISTRATION_DISPOSED', 'REQUEST_EXTENSION', 'REQUEST_HEADERS', 'SERVER', 'STREAM_CLOSED', 'TIMEOUT', 'TRANSPORT', 'UNKNOWN_MODEL', 'UNSUPPORTED_CONTENT', 'UNSUPPORTED_OPTION', 'UNSUPPORTED_REASONING_EFFORT',
]

function writeLlmFixture(dir, hostCodes) {
  const files = {
    'dsh-llm/src/types.ts': [
      'export interface LlmFailure {',
      '  readonly message: string',
      '  readonly code: string',
      '  readonly status?: number',
      '  readonly providerRetryAfterMs?: number',
      '  readonly offloadImages?: number',
      '}',
      '',
    ].join('\n'),
    'dsh-llm/src/error.ts': [
      'export const LLM_FAILURE_CODES = {',
      ...hostCodes.map(code => `  ${code}: {},`),
      '} as const',
      '',
    ].join('\n'),
  }
  for (const [rel, content] of Object.entries(files)) {
    const filePath = join(dir, 'node_modules', '@deepseek-ai', rel)
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, content, 'utf8')
  }
}

function llmFailureCheck(hostCodes) {
  const dir = mkdtempSync(join(tmpdir(), 'consult-advisor-batch3-codes-'))
  try {
    writeLlmFixture(dir, hostCodes)
    const checks = verifyHostContracts(createDirReader(dir), REPO_ROOT)
    return checks.find(check => check.id === 'llm-failure-codes')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('check-host-contracts：10 个注册/发现期内部码不触发 warn，未知新码仍精确 warn，删映射仍 fail', () => {
  assert.equal(HOST_REGISTRY_ONLY_FAILURE_CODES.size, 10)
  const base54 = [...MAPPED_42, 'IMAGE_OFFLOAD_REQUIRED', 'UNKNOWN', ...HOST_REGISTRY_ONLY_FAILURE_CODES]

  const clean = llmFailureCheck(base54)
  assert.equal(clean.status, 'pass', clean.details)
  assert.match(clean.details, /registry-only 10/)

  for (const newCode of ['NEW_PROVIDER_RATE_CAP', 'BRAND_NEW_FUTURE_CODE']) {
    const drifted = llmFailureCheck([...base54, newCode])
    assert.equal(drifted.status, 'warn', drifted.details)
    assert.match(drifted.details, new RegExp(newCode))
  }

  const stale = llmFailureCheck(base54.filter(code => code !== 'STREAM_CLOSED'))
  assert.equal(stale.status, 'fail', stale.details)
  assert.match(stale.details, /STREAM_CLOSED/)
})
