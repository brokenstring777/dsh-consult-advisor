/**
 * 第 3 道底盘防线：零依赖 DSH 宿主契约自动校验器离线回归。
 *
 * 全部使用临时目录中的合成 ASAR / 合成 DSH 源码目录，不读取本机真实 DSH。
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  createAsarReader,
  createDirReader,
  parseLlmFailureCodes,
  readAsarFile,
  satisfiesSemverRange,
  verifyHostContracts,
} from '../scripts/check-host-contracts.mjs'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT_PATH = join(REPO_ROOT, 'scripts', 'check-host-contracts.mjs')
const CHECK_IDS = [
  'image-attachment-ref',
  'image-offload-projection',
  'stream-chunk-and-finish',
  'llm-failure-codes',
  'tool-result-pruner',
  'session-events',
  'client-input-and-slots',
  'manifest-and-host-version',
  'cordis-remote-service-keys',
  'agent-events-and-turn-boundary',
  'session-projection-and-usage',
  'llm-catalog-and-refresh-events',
  'agent-tool-registry',
]

const HOST_FIXTURE = Object.freeze({
  'dsh-attachment/src/types.ts': [
    'export interface ImageAttachmentRef {',
    '  attachmentId: AttachmentId',
    '  mediaType: ImageMediaType',
    '  bytes: number',
    '  width: number',
    '  height: number',
    '  name?: string',
    '  originalDimensions?: {',
    '    width: number',
    '    height: number',
    '  }',
    '}',
    '',
  ].join('\n'),
  'dsh-attachment-local/src/request-image.ts': [
    'export function validateTarget(target: ImageRequestTarget): void {',
    "  if (target === null) throw new AttachmentError('bad target', 'INVALID_ATTACHMENT_REF')",
    '}',
    '',
  ].join('\n'),
  'dsh-llm/src/types.ts': [
    "declare module '@deepseek-ai/cordis' {",
    '  interface Events {',
    "    'llm/adapters-updated'(): void",
    "    'llm/models-updated'(): void",
    '  }',
    '}',
    '',
    'export interface LlmFailure {',
    '  readonly message: string',
    '  readonly code: string',
    '  readonly status?: number',
    '  readonly providerRetryAfterMs?: number',
    '  readonly offloadImages?: number',
    '}',
    '',
    'export interface ImageBlock {',
    "  type: 'image'",
    '  attachment: ImageAttachmentRef',
    '  offloaded?: true',
    '}',
    '',
    'export interface FileBlock {',
    "  type: 'file'",
    '  attachment: FileAttachmentRef',
    '}',
    '',
    'export interface FinishReasonMap {',
    "  'stop': { kind: 'stop' }",
    "  'tool-calls': { kind: 'tool-calls' }",
    "  'max-tokens': { kind: 'max-tokens' }",
    "  'aborted': { kind: 'aborted'; failure: LlmFailure }",
    "  'error': { kind: 'error'; failure: LlmFailure }",
    '}',
    '',
    'export type StreamChunk =',
    "  | { type: 'block-start'; index: number; blockType: ContentBlockType }",
    "  | { type: 'text-delta'; index: number; text: string }",
    "  | { type: 'reasoning-delta'; index: number; text: string }",
    "  | { type: 'tool-call-delta'; index: number; id: ToolCallId; name?: string; argumentsDelta: string }",
    "  | { type: 'block-end'; index: number; block: ContentBlock }",
    "  | { type: 'usage'; usage: TokenUsage }",
    '  | {',
    "    type: 'finish'",
    '    reason: FinishReason',
    '    replayState?: ReplayEnvelope',
    '  }',
    '',
  ].join('\n'),
  'dsh-llm/src/error.ts': [
    'export const LLM_FAILURE_CODES = {',
    '  ABORTED: {},',
    '  ACCOUNT_QUOTA: {},',
    '  ACCOUNT_SIGN_IN_REQUIRED: {},',
    '  ACCOUNT_TOKEN_INVALID: {},',
    '  AUTH: {},',
    '  CLIENT_UPGRADE_REQUIRED: {},',
    '  CONTENT_REFUSED: {},',
    '  CONTEXT_WINDOW_EXCEEDED: {},',
    '  DISCOVERY_FAILED: {},',
    '  DISCOVERY_UNSUPPORTED: {},',
    '  DUPLICATE_ADAPTER: {},',
    '  DUPLICATE_DIRECTORY: {},',
    '  DUPLICATE_DISCOVERY: {},',
    '  EMPTY_RESPONSE: { retryChoice: true },',
    '  FILES_API: {},',
    '  IMAGE_OFFLOAD_REQUIRED: {},',
    '  INVALID_ADAPTER: {},',
    '  INVALID_CATALOG: {},',
    '  INVALID_CONFIG: {},',
    '  INVALID_CREDENTIAL: {},',
    '  INVALID_DIRECTORY: {},',
    '  INVALID_DISCOVERY: {},',
    '  INVALID_MODEL_CONTEXT: {},',
    '  INVALID_MODEL_INFO: {},',
    '  INVALID_MODEL_MAX_TOKENS: {},',
    '  INVALID_MODEL_REASONING: {},',
    '  INVALID_PREPARED_CALL: {},',
    '  INVALID_REPLAY_STATE: {},',
    '  INVALID_REQUEST: {},',
    '  INVALID_RESPONSE: {},',
    '  INVALID_TOOL_ARGUMENTS: { retryChoice: true },',
    '  MALFORMED_RESPONSE: { retryChoice: true },',
    '  MISSING_CREDENTIAL: {},',
    '  MODEL_SWITCH_COMPACTION_FAILED: {},',
    '  MODEL_UNSUPPORTED: {},',
    '  NO_ADAPTER: {},',
    '  NO_CREDENTIAL_STORE: {},',
    '  NO_DISCOVERY: {},',
    '  PI_AI_ERROR: {},',
    '  QUOTA: { retryChoice: true },',
    '  RATE_LIMIT: { retryChoice: true },',
    '  REGISTRATION_DISPOSED: {},',
    '  REQUEST_EXTENSION: {},',
    '  REQUEST_HEADERS: {},',
    '  SERVER: { retryChoice: true },',
    '  STREAM_CLOSED: { retryChoice: true },',
    '  TIMEOUT: { retryChoice: true },',
    '  TRANSPORT: { retryChoice: true },',
    '  UNKNOWN: {},',
    '  UNKNOWN_MODEL: {},',
    '  UNSUPPORTED_CONTENT: {},',
    '  UNSUPPORTED_OPTION: {},',
    '  UNSUPPORTED_REASONING_EFFORT: {},',
    '  UNSTORABLE_PROVIDER_ID: {},',
    '} as const',
    '',
  ].join('\n'),  'dsh-app-boot/package.json': JSON.stringify({ name: '@deepseek-ai/dsh-app-boot', version: '0.4.0-rc.1' }) + '\n',
  'dsh-api-gateway/src/client/index.ts': [
    'function remoteServiceKey(namespace: string): `remote:${string}` {',
    '  return `remote:${namespace}`',
    '}',
    '',
  ].join('\n'),
  'cordis/src/utils.ts': [
    'export function normalizeServiceName(name: string): string {',
    "  return name.includes('.') ? name.replaceAll('.', ':') : name",
    '}',
    '',
  ].join('\n'),
  'dsh-agent/src/runtime-types.ts': [
    'export interface Agent {',
    '  inject(message: UserMessage): void',
    '  steer(message: UserMessage): void',
    '}',
    "declare module '@deepseek-ai/cordis' {",
    '  interface Events {',
    "    'agent/created'(this: unknown, payload: { agent: unknown }): void",
    "    'agent/inbox/inserted'(this: unknown, payload: { agent: unknown; message: unknown }): void",
    "    'agent/pre-step'(this: unknown, payload: { agent: unknown }, next: () => Promise<unknown>): Promise<unknown>",
    "    'agent/turn-stopping'(this: unknown, payload: { agent: unknown; turn: number }): Promise<void> | void",
    "    'agent/request-finish'(this: unknown, payload: { agent: unknown }): Promise<unknown>",
    '  }',
    '}',
    '',
  ].join('\n'),
  'dsh-agent-loop/src/agent.ts': [
    'export class Loop {',
    '  async run(): Promise<void> {',
    "    this.session.append('step/end', { turn, step })",
    "    await this.dispatch.serial('agent/turn-stopping', { turn, signal })",
    "    this.session.append('turn/end', { turn, reason })",
    '  }',
    '}',
    '',
  ].join('\n'),
  'dsh-session-projection/src/index.ts': [
    'export class SessionProjectionRegistry {',
    '  register(definition: unknown): unknown { return definition }',
    '  stateOf(session: unknown): unknown { return session }',
    '}',
    '',
  ].join('\n'),
  'dsh-commands/src/index.ts': [
    'export class CommandRuntime {',
    '  settle(result: unknown): void {',
    "    this.appendLifecycle(agent.session, 'command/run', { commandId, source: { kind: 'user' } })",
    "    this.appendLifecycle(agent.session, 'command/done', { commandId, kind: result.kind })",
    '  }',
    '}',
    '',
  ].join('\n'),
  'dsh-session-store/src/index.ts': [
    'export class LiveSession {',
    '  append(): void {',
    "    throw new Error('session append cannot reenter while another append is being published')",
    '  }',
    '}',
    '',
  ].join('\n'),
  'dsh-token-meter/src/usage-projection.ts': [
    'export const tokenUsageProjectionDefinition = {',
    "  key: 'tokenUsage',",
    '  stateVersion: 3,',
    '  stateSchema: tokenUsageStateSchema,',
    '  init: () => ({ totals: zeroBuckets(), last: null }),',
    '  apply: (state, event) => state,',
    '  wire: { viewSchema: projectionSchema, view: state => state.totals },',
    "} satisfies ProjectionDefinition<'tokenUsage', TokenUsageState>",
    '',
  ].join('\n'),
  'dsh-llm/src/index.ts': [
    'export class LlmRuntime {',
    '  listProviders(): unknown[] { return [] }',
    '  async listModels(provider: string): Promise<unknown[]> { return [] }',
    '  async resolveModelInfo(provider: string, model: string): Promise<unknown> { return undefined }',
    '  async prepareCall(config: unknown): Promise<unknown> { return undefined }',
    '}',
    '',
  ].join('\n'),
  'dsh-credentials/src/types.ts': [
    "declare module '@deepseek-ai/cordis' {",
    '  interface Events {',
    "    'credentials/reference-updated'(ref: unknown): void",
    "    'credentials/record-updated'(key: unknown): void",
    '  }',
    '}',
    '',
  ].join('\n'),
  'dsh-compaction-image-offload/src/projection.ts': [
    'export interface ImageOffloadTarget {',
    '  seq: SessionSeq',
    '  imageIndexes: number[]',
    '}',
    '',
    "declare module '@deepseek-ai/dsh-session/types' {",
    '  interface SessionEventMap {',
    "    'image/offload': { targets: ImageOffloadTarget[] }",
    '  }',
    '}',
    '',
  ].join('\n'),
  'dsh-compaction-tool-result-pruner/src/config.ts': [
    "export const PRUNE_MARKER = '\\n\\n[... tool result middle pruned ...]\\n\\n'",
    '',
  ].join('\n'),
  'dsh-session/src/types.ts': [
    'export interface SessionEventMap {',
    "  'turn/start': { turn: number }",
    "  'turn/end': { turn: number }",
    "  'step/start': { turn: number; step: number }",
    "  'step/end': { turn: number; step: number }",
    "  'user/message': UserMessage",
    "  'assistant/message': { message: AssistantMessage }",
    "  'tool/call': { callId: ToolCallId }",
    "  'tool/result': { message: ToolResultMessage }",
    '}',
    '',
  ].join('\n'),
  'dsh-client-ui-conversation/src/client/contract/input.ts': [
    'export interface InputActions {',
    '  insertQuote(text: string, summary?: QuoteSummary): boolean',
    '  captureInsertion(): TokenSpan',
    '  insertText(text: string, span: TokenSpan): boolean',
    '  setDraft(text: string): void',
    '  persistDraft(): void',
    '  submit(): void',
    '}',
    '',
  ].join('\n'),
  'dsh-client-ui-conversation/src/client/contract/slots.ts': [
    'export interface ConversationSlotPropsMap {',
    "  'conversation.input.right': { kind: 'list'; scope: 'session' }",
    '}',
    '',
  ].join('\n'),
  'dsh-client-ui-chat/src/client/contract/slots.ts': [
    'export interface ChatSlotPropsMap {',
    "  'conversation.chat.node': { kind: 'keyed'; scope: 'session' }",
    "  'conversation.chat.turnTail': { kind: 'list'; scope: 'session' }",
    '}',
    '',
  ].join('\n'),
  'dsh-client-ui-settings/src/client/contract/slots.ts': [
    'export interface SettingsSlotPropsMap {',
    "  'settings.section': { kind: 'list'; scope: 'root' }",
    '}',
    '',
  ].join('\n'),
  'dsh-tools/package.json': JSON.stringify({
    name: '@deepseek-ai/dsh-tools',
    version: '0.4.0-rc.1',
    exports: {
      '.': './lib/index.js',
      './pipeline': './lib/pipeline.js',
    },
  }) + '\n',
  'dsh-tools/src/pipeline.ts': [
    "export { NativeToolRegistry } from './native-registry.ts'",
    "export { AgentToolRegistry } from './agent-tools.ts'",
    '',
  ].join('\n'),
  'dsh-tools/src/agent-tools.ts': [
    "import { NativeToolRegistry } from './native-registry.ts'",
    '',
    'export class AgentToolRegistry extends NativeToolRegistry {',
    '  override get(name: string, scope?: unknown): unknown {',
    '    return super.get(name, scope)',
    '  }',
    '',
    '  override getAll(scope?: unknown): unknown {',
    '    return super.getAll(scope)',
    '  }',
    '',
    '  set(agent: unknown, names: readonly string[]): void {',
    '    this.added.set(agent, new Set(names))',
    '  }',
    '}',
    '',
  ].join('\n'),
  'dsh-tools/src/native-registry.ts': [
    'export class NativeToolRegistry {',
    '  register(tool: unknown): () => void {',
    '    return () => {}',
    '  }',
    '',
    '  get(name: string, scope?: unknown): unknown {',
    '    return undefined',
    '  }',
    '',
    '  getAll(scope?: unknown): readonly unknown[] {',
    '    return []',
    '  }',
    '}',
    '',
  ].join('\n'),
})

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'consult-advisor-host-contracts-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function buildAsar(files, prefix = '') {
  const tree = { files: {} }
  const chunks = []
  let offset = 0
  for (const [relPath, content] of Object.entries(files)) {
    const fullPath = `${prefix}node_modules/@deepseek-ai/${relPath}`
    const parts = fullPath.split('/')
    let node = tree
    for (const part of parts.slice(0, -1)) {
      if (node.files[part] === undefined) node.files[part] = { files: {} }
      node = node.files[part]
    }
    const data = Buffer.from(content, 'utf8')
    node.files[parts.at(-1)] = { size: data.length, offset: String(offset) }
    chunks.push(data)
    offset += data.length
  }

  const jsonBuf = Buffer.from(JSON.stringify(tree), 'utf8')
  const alignedJsonLen = Math.ceil(jsonBuf.length / 4) * 4
  const headerSize = 16 + alignedJsonLen
  const header = Buffer.alloc(headerSize)
  header.writeUInt32LE(4, 0)
  header.writeUInt32LE(headerSize - 8, 4)
  header.writeUInt32LE(alignedJsonLen + 4, 8)
  header.writeUInt32LE(jsonBuf.length, 12)
  jsonBuf.copy(header, 16)
  return Buffer.concat([header, ...chunks])
}

function writeHostDir(rootDir, files, layout) {
  const scope = layout === 'flat'
    ? join(rootDir, '@deepseek-ai')
    : join(rootDir, 'node_modules', '@deepseek-ai')
  for (const [relPath, content] of Object.entries(files)) {
    const [pkgName, ...parts] = relPath.split('/')
    const filePath = join(scope, pkgName, ...parts)
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, content, 'utf8')
  }
}

function checksById(checks) {
  return Object.fromEntries(checks.map(check => [check.id, check]))
}

function runChecker(args, envOverrides = {}) {
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DSH_ASAR_PATH: '',
      DSH_ROOT: '',
      ...envOverrides,
    },
  })
}

test('合成 ASAR 与普通目录：createAsarReader/createDirReader 读取一致，13 组契约全部 pass', () => {
  for (const prefix of ['', 'dsh/']) {
    withTempDir((dir) => {
      const archivePath = join(dir, 'app.asar')
      writeFileSync(archivePath, buildAsar(HOST_FIXTURE, prefix))
      const reader = createAsarReader(archivePath)
      assert.equal(
        reader.readHostFile('dsh-llm', 'src/types.ts'),
        HOST_FIXTURE['dsh-llm/src/types.ts'],
      )
      assert.equal(
        readAsarFile(archivePath, 'dsh-llm', 'src/types.ts'),
        HOST_FIXTURE['dsh-llm/src/types.ts'],
      )
      const literalPath = `${prefix}node_modules/@deepseek-ai/dsh-llm/src/types.ts`
      assert.equal(
        readAsarFile(archivePath, literalPath),
        HOST_FIXTURE['dsh-llm/src/types.ts'],
      )
      const checks = verifyHostContracts(reader, REPO_ROOT)
      assert.deepEqual(checks.map(check => check.id), CHECK_IDS)
      for (const check of checks) {
        assert.equal(check.status, 'pass', `${prefix || '(top-level)'} asar ${check.id}: ${check.details}`)
      }
    })
  }

  for (const layout of ['node_modules', 'flat']) {
    withTempDir((dir) => {
      writeHostDir(dir, HOST_FIXTURE, layout)
      const reader = createDirReader(dir)
      assert.equal(
        reader.readHostFile('@deepseek-ai/dsh-llm', 'src/types.ts'),
        HOST_FIXTURE['dsh-llm/src/types.ts'],
      )
      const checks = verifyHostContracts(reader, REPO_ROOT)
      assert.deepEqual(checks.map(check => check.id), CHECK_IDS)
      for (const check of checks) {
        assert.equal(check.status, 'pass', `${layout} dir ${check.id}: ${check.details}`)
      }
    })
  }
})

test('破坏性漂移：4 处契约破坏分别让对应检查项精确 fail，其余组不受影响', () => {
  const cases = [
    {
      id: 'tool-result-pruner',
      details: /PRUNE_MARKER mismatch/,
      mutate: files => ({
        ...files,
        'dsh-compaction-tool-result-pruner/src/config.ts':
          "export const PRUNE_MARKER = '\\n\\n[... different marker ...]\\n\\n'\n",
      }),
    },
    {
      id: 'client-input-and-slots',
      details: /InputActions missing action\(s\): captureInsertion/,
      mutate: files => ({
        ...files,
        'dsh-client-ui-conversation/src/client/contract/input.ts':
          files['dsh-client-ui-conversation/src/client/contract/input.ts']
            .replace('  captureInsertion(): TokenSpan\n', ''),
      }),
    },
    {
      id: 'llm-failure-codes',
      details: /STREAM_CLOSED/,
      mutate: files => ({
        ...files,
        'dsh-llm/src/error.ts':
          files['dsh-llm/src/error.ts']
            .replace('  STREAM_CLOSED: { retryChoice: true },\n', ''),
      }),
    },
    {
      id: 'stream-chunk-and-finish',
      details: /block-start missing top-level blockType/,
      mutate: files => ({
        ...files,
        'dsh-llm/src/types.ts':
          files['dsh-llm/src/types.ts']
            .replace('; blockType: ContentBlockType', ''),
      }),
    },
  ]

  for (const item of cases) {
    withTempDir((dir) => {
      const archivePath = join(dir, 'drifted.asar')
      writeFileSync(archivePath, buildAsar(item.mutate(HOST_FIXTURE), 'dsh/'))
      const checks = verifyHostContracts(createAsarReader(archivePath), REPO_ROOT)
      const byId = checksById(checks)
      assert.equal(byId[item.id].status, 'fail', `${item.id}: ${byId[item.id].details}`)
      assert.match(byId[item.id].details, item.details)
      for (const other of checks) {
        if (other.id === item.id) continue
        assert.equal(other.status, 'pass', `${item.id} 漂移不应影响 ${other.id}: ${other.details}`)
      }
    })
  }
})

test('宿主新增未映射 LLM_FAILURE_CODES：返回 warn（非 fail），退出汇总仍可放行', () => {
  const fixture = {
    ...HOST_FIXTURE,
    'dsh-llm/src/error.ts':
      HOST_FIXTURE['dsh-llm/src/error.ts']
        .replace('  STREAM_CLOSED: { retryChoice: true },\n', '  NEW_PROVIDER_RATE_CAP: {},\n  STREAM_CLOSED: { retryChoice: true },\n'),
  }
  withTempDir((dir) => {
    writeHostDir(dir, fixture, 'node_modules')
    const checks = verifyHostContracts(createDirReader(dir), REPO_ROOT)
    const byId = checksById(checks)
    assert.equal(byId['llm-failure-codes'].status, 'warn', byId['llm-failure-codes'].details)
    assert.match(byId['llm-failure-codes'].details, /NEW_PROVIDER_RATE_CAP/)
    assert.equal(checks.filter(check => check.status === 'fail').length, 0)
    assert.equal(checks.filter(check => check.status === 'warn').length, 1)
    for (const check of checks) {
      if (check.id === 'llm-failure-codes') continue
      assert.equal(check.status, 'pass', `${check.id}: ${check.details}`)
    }
  })
})

test('parseLlmFailureCodes 解析全部键名，支持数组/Set/对象输入', () => {
  const codes = parseLlmFailureCodes(HOST_FIXTURE['dsh-llm/src/error.ts'])
  assert.equal(codes.length, 54)
  assert.ok(codes.includes('STREAM_CLOSED'))
  assert.ok(codes.includes('IMAGE_OFFLOAD_REQUIRED'))
  assert.ok(codes.has('UNKNOWN'))
  assert.equal(codes.size, 54)
  assert.deepEqual(parseLlmFailureCodes(['A', 'B', 'A']), ['A', 'B'])
  assert.deepEqual(parseLlmFailureCodes({ B: {}, A: {} }), ['B', 'A'])
})

test('CLI 找不到宿主路径：默认输出 SKIP 且退出 0，--strict 退出 1', () => {
  withTempDir((dir) => {
    const missingPath = join(dir, 'not-installed', 'app.asar')

    const normal = runChecker(['--asar', missingPath])
    assert.equal(normal.status, 0, normal.stderr)
    assert.match(normal.stdout, /SKIP/)
    assert.match(normal.stdout, /DSH host not found/)

    const strict = runChecker(['--asar', missingPath, '--strict'])
    assert.equal(strict.status, 1, strict.stderr)
    assert.match(strict.stdout, /SKIP/)

    const envMissing = runChecker([], { DSH_ASAR_PATH: missingPath })
    assert.equal(envMissing.status, 0, envMissing.stderr)
    assert.match(envMissing.stdout, /SKIP/)

    const jsonStrict = runChecker(['--asar', missingPath, '--strict', '--json'])
    assert.equal(jsonStrict.status, 1, jsonStrict.stderr)
    const parsed = JSON.parse(jsonStrict.stdout)
    assert.equal(parsed.status, 'skip')
    assert.equal(parsed.skipped, true)
    assert.equal(parsed.strict, true)
    assert.match(parsed.message, /SKIP/)
  })
})

test('CLI --dsh-root 合成目录：13 组契约全部通过并退出 0', () => {
  withTempDir((dir) => {
    writeHostDir(dir, HOST_FIXTURE, 'node_modules')
    const result = runChecker(['--dsh-root', dir])
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /summary: 13 pass, 0 warn, 0 fail/)
  })
})

// ---- 修复 5（P3-4）回归：Windows 解包布局 resources\app\dsh ----

test('P3-4 win32 自动发现：只有解包目录 resources\\app\\dsh（无 app.asar）也能全绿，且优先于 app.asar', { skip: process.platform !== 'win32' }, () => {
  withTempDir((dir) => {
    const localAppData = join(dir, 'LocalAppData')
    const resources = join(localAppData, 'Programs', 'DeepSeek Harness', 'resources')
    // 场景 A：仅有解包目录，没有 app.asar（本机 purge 后的真实布局）
    writeHostDir(join(resources, 'app', 'dsh'), HOST_FIXTURE, 'node_modules')
    const unpacked = runChecker(['--strict'], { LOCALAPPDATA: localAppData })
    assert.equal(unpacked.status, 0, unpacked.stderr || unpacked.stdout)
    assert.match(unpacked.stdout, /\(dir: .*resources[\\/]app[\\/]dsh\)/)
    assert.match(unpacked.stdout, /summary: 13 pass, 0 warn, 0 fail/)

    // 场景 B：解包目录与 app.asar 并存 → 优先解包目录（dir）
    writeFileSync(join(resources, 'app.asar'), buildAsar(HOST_FIXTURE, 'dsh/'))
    const both = runChecker(['--strict'], { LOCALAPPDATA: localAppData })
    assert.equal(both.status, 0, both.stderr || both.stdout)
    assert.match(both.stdout, /\(dir: .*resources[\\/]app[\\/]dsh\)/)

    // 场景 C：仅有 app.asar（旧版安装器）→ 仍走 asar，不破坏原有机器
    rmSync(join(resources, 'app'), { recursive: true, force: true })
    const asarOnly = runChecker(['--strict'], { LOCALAPPDATA: localAppData })
    assert.equal(asarOnly.status, 0, asarOnly.stderr || asarOnly.stdout)
    assert.match(asarOnly.stdout, /\(asar: .*app\.asar\)/)
    assert.match(asarOnly.stdout, /summary: 13 pass, 0 warn, 0 fail/)
  })
})

test('P3-4 --dsh-root 少一层（指向 resources\\app）：给出可操作提示，而不是一串 missing host file', () => {
  withTempDir((dir) => {
    const app = join(dir, 'resources', 'app')
    // resources\app 下同时有 node_modules\@deepseek-ai（让 dirHasHost 为真）和 dsh\ 子目录（真正的宿主源码）
    mkdirSync(join(app, 'node_modules', '@deepseek-ai', 'cordis'), { recursive: true })
    writeFileSync(join(app, 'node_modules', '@deepseek-ai', 'cordis', 'package.json'), '{}')
    writeHostDir(join(app, 'dsh'), HOST_FIXTURE, 'node_modules')

    const short = runChecker(['--dsh-root', app])
    assert.equal(short.status, 1, '少一层的路径应以非零退出并提示')
    assert.match(short.stderr, /live one level deeper/)
    assert.ok(short.stderr.includes(join(app, 'dsh')), '提示中应给出应传的正确路径')
    assert.doesNotMatch(short.stdout, /missing host file/, '不应再以一串 missing host file 的形式误导')

    const shortJson = runChecker(['--dsh-root', app, '--json'])
    assert.equal(shortJson.status, 1)
    const parsed = JSON.parse(shortJson.stdout)
    assert.equal(parsed.status, 'error')
    assert.match(parsed.error, /live one level deeper/)

    // 按提示传正确路径即全绿
    const fixed = runChecker(['--dsh-root', join(app, 'dsh')])
    assert.equal(fixed.status, 0, fixed.stderr || fixed.stdout)
    assert.match(fixed.stdout, /summary: 13 pass, 0 warn, 0 fail/)
  })
})

test('P3-4 win32 自动发现：resources\\app\\dsh 存在但不是宿主目录（无 @deepseek-ai）时回落 app.asar，不把无关 dsh 目录当宿主', { skip: process.platform !== 'win32' }, () => {
  withTempDir((dir) => {
    const localAppData = join(dir, 'LocalAppData')
    const resources = join(localAppData, 'Programs', 'DeepSeek Harness', 'resources')
    // 一个恰好叫 dsh、但里面没有任何 @deepseek-ai 包的无关目录
    mkdirSync(join(resources, 'app', 'dsh', 'unrelated'), { recursive: true })
    writeFileSync(join(resources, 'app', 'dsh', 'unrelated', 'readme.txt'), 'not a host')
    writeFileSync(join(resources, 'app.asar'), buildAsar(HOST_FIXTURE, 'dsh/'))

    const viaAsar = runChecker(['--strict'], { LOCALAPPDATA: localAppData })
    assert.equal(viaAsar.status, 0, viaAsar.stderr || viaAsar.stdout)
    assert.match(viaAsar.stdout, /\(asar: .*app\.asar\)/, '应回落到 app.asar，而不是把无关 dsh 目录当宿主')
    assert.match(viaAsar.stdout, /summary: 13 pass, 0 warn, 0 fail/)

    // 对照：一旦该目录真的含宿主包，则优先走解包目录
    writeHostDir(join(resources, 'app', 'dsh'), HOST_FIXTURE, 'node_modules')
    const viaDir = runChecker(['--strict'], { LOCALAPPDATA: localAppData })
    assert.equal(viaDir.status, 0, viaDir.stderr || viaDir.stdout)
    assert.match(viaDir.stdout, /\(dir: .*resources[\\/]app[\\/]dsh\)/)
  })
})

test('SemVer 范围助手：0.4 兼容范围与上游 Node 引擎范围判定正确', () => {
  const range = '>=0.3.0-rc.1 <0.4.0-0 || >=0.4.0-rc.1 <0.5.0-0'
  for (const version of ['0.3.0-rc.1', '0.3.0-rc.5', '0.4.0-rc.1', '0.4.0']) {
    assert.equal(satisfiesSemverRange(version, range), true, version)
  }
  for (const version of ['0.4.0-alpha.1', '0.5.0-rc.1']) {
    assert.equal(satisfiesSemverRange(version, range), false, version)
  }
  const nodeRange = '^24.22.3 || >=26.13.1'
  assert.equal(satisfiesSemverRange('24.22.3', nodeRange), true)
  assert.equal(satisfiesSemverRange('24.19.0', nodeRange), false)
  assert.equal(satisfiesSemverRange('26.13.1', nodeRange), true)
})

test('0.3 风格 dot 服务键：即使 Cordis 没有 normalizeServiceName 也兼容通过', () => {
  const fixture = {
    ...HOST_FIXTURE,
    'dsh-api-gateway/src/client/index.ts': [
      'function remoteServiceKey(namespace: string): string {',
      '  return `remote.${namespace}`',
      '}',
      '',
    ].join('\n'),
    'cordis/src/utils.ts': 'export const noNormalizer = true\n',
  }
  withTempDir((dir) => {
    writeHostDir(dir, fixture, 'node_modules')
    const checks = verifyHostContracts(createDirReader(dir), REPO_ROOT)
    const byId = checksById(checks)
    assert.equal(byId['cordis-remote-service-keys'].status, 'pass', byId['cordis-remote-service-keys'].details)
    assert.match(byId['cordis-remote-service-keys'].details, /remote\.<namespace>/)
    assert.equal(checks.filter(check => check.status === 'fail').length, 0)
  })
})

test('0.4 风格 colon 服务键但移除 normalizeServiceName：必须 fail 并提示迁移', () => {
  const fixture = {
    ...HOST_FIXTURE,
    'cordis/src/utils.ts': 'export const noNormalizer = true\n',
  }
  withTempDir((dir) => {
    writeHostDir(dir, fixture, 'node_modules')
    const checks = verifyHostContracts(createDirReader(dir), REPO_ROOT)
    const byId = checksById(checks)
    assert.equal(byId['cordis-remote-service-keys'].status, 'fail', byId['cordis-remote-service-keys'].details)
    assert.match(byId['cordis-remote-service-keys'].details, /normalizeServiceName/)
    for (const other of checks) {
      if (other.id === 'cordis-remote-service-keys') continue
      assert.equal(other.status, 'pass', `${other.id}: ${other.details}`)
    }
  })
})

test('manifest-and-host-version：Host 版本不满足 engines.dsh 必须 fail', () => {
  const manifest = JSON.parse(HOST_FIXTURE['dsh-app-boot/package.json'])
  manifest.version = '0.5.0-rc.1'
  const fixture = {
    ...HOST_FIXTURE,
    'dsh-app-boot/package.json': JSON.stringify(manifest),
  }
  withTempDir((dir) => {
    writeHostDir(dir, fixture, 'node_modules')
    const checks = verifyHostContracts(createDirReader(dir), REPO_ROOT)
    const byId = checksById(checks)
    assert.equal(byId['manifest-and-host-version'].status, 'fail', byId['manifest-and-host-version'].details)
    assert.match(byId['manifest-and-host-version'].details, /engines\.dsh/)
    for (const other of checks) {
      if (other.id === 'manifest-and-host-version') continue
      assert.equal(other.status, 'pass', `${other.id}: ${other.details}`)
    }
  })
})

test('manifest-and-host-version：Host engines.node 高于当前 Node 只 warn 不 fail', () => {
  withTempDir((dir) => {
    writeHostDir(dir, HOST_FIXTURE, 'node_modules')
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      name: '@deepseek-ai/dsh-root',
      version: '0.4.0-rc.1',
      engines: { node: '>=99.0.0' },
    }), 'utf8')
    const checks = verifyHostContracts(createDirReader(dir), REPO_ROOT)
    const byId = checksById(checks)
    assert.equal(byId['manifest-and-host-version'].status, 'warn', byId['manifest-and-host-version'].details)
    assert.match(byId['manifest-and-host-version'].details, /does not satisfy Host engines\.node/)
    assert.equal(checks.filter(check => check.status === 'fail').length, 0)
    for (const other of checks) {
      if (other.id === 'manifest-and-host-version') continue
      assert.equal(other.status, 'pass', `${other.id}: ${other.details}`)
    }
  })
})

test('0.3 兼容：旧 agent/request-error 与缺少 0.4 刷新事件都不 fail', () => {
  const fixture = {
    ...HOST_FIXTURE,
    'dsh-agent/src/runtime-types.ts': HOST_FIXTURE['dsh-agent/src/runtime-types.ts']
      .replace("'agent/request-finish'", "'agent/request-error'"),
    'dsh-llm/src/types.ts': HOST_FIXTURE['dsh-llm/src/types.ts']
      .replace("    'llm/models-updated'(): void\n", ''),
    'dsh-credentials/src/types.ts': HOST_FIXTURE['dsh-credentials/src/types.ts']
      .replace("    'credentials/record-updated'(key: unknown): void\n", ''),
  }
  withTempDir((dir) => {
    writeHostDir(dir, fixture, 'node_modules')
    const checks = verifyHostContracts(createDirReader(dir), REPO_ROOT)
    const byId = checksById(checks)
    assert.equal(byId['agent-events-and-turn-boundary'].status, 'pass', byId['agent-events-and-turn-boundary'].details)
    assert.match(byId['agent-events-and-turn-boundary'].details, /legacy agent\/request-error/)
    assert.equal(byId['llm-catalog-and-refresh-events'].status, 'pass', byId['llm-catalog-and-refresh-events'].details)
    assert.match(byId['llm-catalog-and-refresh-events'].details, /newer refresh events absent/)
    for (const check of checks) assert.equal(check.status, 'pass', `${check.id}: ${check.details}`)
  })
})

test('agent 回合边界顺序破坏：turn-stopping 落到 turn/end 之后必须 fail', () => {
  const fixture = {
    ...HOST_FIXTURE,
    'dsh-agent-loop/src/agent.ts': [
      'export class Loop {',
      '  async run(): Promise<void> {',
      "    this.session.append('step/end', { turn, step })",
      "    this.session.append('turn/end', { turn, reason })",
      "    await this.dispatch.serial('agent/turn-stopping', { turn, signal })",
      '  }',
      '}',
      '',
    ].join('\n'),
  }
  withTempDir((dir) => {
    writeHostDir(dir, fixture, 'node_modules')
    const checks = verifyHostContracts(createDirReader(dir), REPO_ROOT)
    const byId = checksById(checks)
    assert.equal(byId['agent-events-and-turn-boundary'].status, 'fail', byId['agent-events-and-turn-boundary'].details)
    assert.match(byId['agent-events-and-turn-boundary'].details, /turn boundary order/)
    for (const other of checks) {
      if (other.id === 'agent-events-and-turn-boundary') continue
      assert.equal(other.status, 'pass', `${other.id}: ${other.details}`)
    }
  })
})

function assertOnlyGroupFails(fixture, targetId, detailsRegex) {
  withTempDir((dir) => {
    writeHostDir(dir, fixture, 'node_modules')
    const checks = verifyHostContracts(createDirReader(dir), REPO_ROOT)
    assert.deepEqual(checks.map(check => check.id), CHECK_IDS)
    const byId = checksById(checks)
    assert.equal(byId[targetId].status, 'fail', `${targetId}: ${byId[targetId].details}`)
    assert.match(byId[targetId].details, detailsRegex)
    for (const other of checks) {
      if (other.id === targetId) continue
      assert.equal(other.status, 'pass', `${targetId} 漂移不应影响 ${other.id}: ${other.details}`)
    }
  })
}

test('Nit 2 回归：事件名只出现在注释里时必需事件必须 FAIL，extras 不得虚报', () => {
  assertOnlyGroupFails({
    ...HOST_FIXTURE,
    'dsh-llm/src/types.ts': HOST_FIXTURE['dsh-llm/src/types.ts']
      .replace("    'llm/adapters-updated'(): void\n", "    // 'llm/adapters-updated'(): void\n"),
  }, 'llm-catalog-and-refresh-events', /missing llm\/adapters-updated event/)

  assertOnlyGroupFails({
    ...HOST_FIXTURE,
    'dsh-credentials/src/types.ts': HOST_FIXTURE['dsh-credentials/src/types.ts']
      .replace("    'credentials/reference-updated'(ref: unknown): void\n", "    /* 'credentials/reference-updated'(ref: unknown): void */\n"),
  }, 'llm-catalog-and-refresh-events', /missing credentials\/reference-updated event/)

  // extras 仅在注释中出现：检查 PASS（0.3 基线），且 details 不计入 extras
  withTempDir((dir) => {
    const fixture = {
      ...HOST_FIXTURE,
      'dsh-llm/src/types.ts': HOST_FIXTURE['dsh-llm/src/types.ts']
        .replace("    'llm/models-updated'(): void\n", "    // 'llm/models-updated'(): void\n"),
      'dsh-llm/src/index.ts': `${HOST_FIXTURE['dsh-llm/src/index.ts']}/* 'llm/models-updated' */\n`,
      'dsh-credentials/src/types.ts': HOST_FIXTURE['dsh-credentials/src/types.ts']
        .replace("    'credentials/record-updated'(key: unknown): void\n", "    // 'credentials/record-updated'(key: unknown): void\n"),
    }
    writeHostDir(dir, fixture, 'node_modules')
    const checks = verifyHostContracts(createDirReader(dir), REPO_ROOT)
    const byId = checksById(checks)
    const target = byId['llm-catalog-and-refresh-events']
    assert.equal(target.status, 'pass', target.details)
    assert.match(target.details, /newer refresh events absent/)
    assert.doesNotMatch(target.details, /models-updated|record-updated/)
    for (const check of checks) assert.equal(check.status, 'pass', `${check.id}: ${check.details}`)
  })
})

test('Nit 1 回归：agent.ts 顶部日志字面量含 agent/turn-stopping 不误判顺序，真实派发错位仍精确 FAIL', () => {
  const baseLines = [
    "const LOG_TAG = 'agent/turn-stopping'",
    "console.info('agent/turn-stopping')",
    "// await this.dispatch.serial('agent/turn-stopping', {})",
    'export class Loop {',
    '  async run(): Promise<void> {',
    "    this.session.append('step/end', { turn, step })",
  ]
  for (const dispatchLine of [
    "    await this.dispatch.serial('agent/turn-stopping', { turn, signal })",
    "    await this.ctx.emit('agent/turn-stopping', { turn, signal })",
    "    this.dispatch.serial?.('agent/turn-stopping', { turn, signal })",
  ]) {
    const fixture = {
      ...HOST_FIXTURE,
      'dsh-agent-loop/src/agent.ts': [
        ...baseLines,
        dispatchLine,
        "    this.session.append('turn/end', { turn, reason })",
        '  }',
        '}',
        '',
      ].join('\n'),
    }
    withTempDir((dir) => {
      writeHostDir(dir, fixture, 'node_modules')
      const checks = verifyHostContracts(createDirReader(dir), REPO_ROOT)
      const byId = checksById(checks)
      assert.equal(byId['agent-events-and-turn-boundary'].status, 'pass', `${dispatchLine}: ${byId['agent-events-and-turn-boundary'].details}`)
      for (const check of checks) assert.equal(check.status, 'pass', `${check.id}: ${check.details}`)
    })
  }

  assertOnlyGroupFails({
    ...HOST_FIXTURE,
    'dsh-agent-loop/src/agent.ts': [
      "const LOG_TAG = 'agent/turn-stopping'",
      "console.info('agent/turn-stopping')",
      'export class Loop {',
      '  async run(): Promise<void> {',
      "    this.session.append('step/end', { turn, step })",
      "    this.session.append('turn/end', { turn, reason })",
      "    await this.dispatch.serial('agent/turn-stopping', { turn, signal })",
      '  }',
      '}',
      '',
    ].join('\n'),
  }, 'agent-events-and-turn-boundary', /turn boundary order/)

  assertOnlyGroupFails({
    ...HOST_FIXTURE,
    'dsh-agent-loop/src/agent.ts': [
      "const LOG_TAG = 'agent/turn-stopping'",
      'export class Loop {',
      '  async run(): Promise<void> {',
      "    this.session.append('step/end', { turn, step })",
      "    this.session.append('turn/end', { turn, reason })",
      '  }',
      '}',
      '',
    ].join('\n'),
  }, 'agent-events-and-turn-boundary', /missing agent\/turn-stopping dispatch/)
})

test('settings.section 插槽缺失时 client-input-and-slots 精确 FAIL（含文件缺失与仅注释声明）', () => {
  assertOnlyGroupFails({
    ...HOST_FIXTURE,
    'dsh-client-ui-settings/src/client/contract/slots.ts': [
      'export interface SettingsSlotPropsMap {',
      "  'settings.section.view': { kind: 'list'; scope: 'root' }",
      "  // 'settings.section': { kind: 'list'; scope: 'root' }",
      '}',
      '',
    ].join('\n'),
  }, 'client-input-and-slots', /slot declaration missing: settings\.section/)

  const withoutSettings = { ...HOST_FIXTURE }
  delete withoutSettings['dsh-client-ui-settings/src/client/contract/slots.ts']
  assertOnlyGroupFails(withoutSettings, 'client-input-and-slots', /missing host file dsh-client-ui-settings\/src\/client\/contract\/slots\.ts/)
})

test('agent-tool-registry 组：完整 fixture PASS，缺 ./pipeline 导出或 AgentToolRegistry / 方法缺失时精确 FAIL', () => {
  withTempDir((dir) => {
    writeHostDir(dir, HOST_FIXTURE, 'node_modules')
    const checks = verifyHostContracts(createDirReader(dir), REPO_ROOT)
    assert.equal(checks.length, 13)
    const byId = checksById(checks)
    assert.equal(byId['agent-tool-registry'].status, 'pass', byId['agent-tool-registry'].details)
  })

  assertOnlyGroupFails({
    ...HOST_FIXTURE,
    'dsh-tools/package.json': JSON.stringify({
      name: '@deepseek-ai/dsh-tools',
      version: '0.4.0-rc.1',
      exports: { '.': './lib/index.js' },
    }) + '\n',
  }, 'agent-tool-registry', /exports missing "\.\/pipeline"/)

  assertOnlyGroupFails({
    ...HOST_FIXTURE,
    'dsh-tools/src/pipeline.ts': [
      "export { NativeToolRegistry } from './native-registry.ts'",
      "// export { AgentToolRegistry } from './agent-tools.ts'",
      '',
    ].join('\n'),
  }, 'agent-tool-registry', /pipeline\.ts does not export AgentToolRegistry/)

  assertOnlyGroupFails({
    ...HOST_FIXTURE,
    'dsh-tools/src/agent-tools.ts': HOST_FIXTURE['dsh-tools/src/agent-tools.ts']
      .replace('export class AgentToolRegistry extends NativeToolRegistry {', 'export class LocalToolRegistry extends NativeToolRegistry {'),
  }, 'agent-tool-registry', /missing class AgentToolRegistry/)

  assertOnlyGroupFails({
    ...HOST_FIXTURE,
    'dsh-tools/src/agent-tools.ts': HOST_FIXTURE['dsh-tools/src/agent-tools.ts']
      .replace(
        '  set(agent: unknown, names: readonly string[]): void {\n    this.added.set(agent, new Set(names))\n  }\n',
        '  // set(agent: unknown, names: readonly string[]): void {}\n',
      ),
  }, 'agent-tool-registry', /missing method\(s\): set/)

  assertOnlyGroupFails({
    ...HOST_FIXTURE,
    'dsh-tools/src/native-registry.ts': HOST_FIXTURE['dsh-tools/src/native-registry.ts']
      .replace("  register(tool: unknown): () => void {\n    return () => {}\n  }\n", "  // register(tool: unknown): () => void {}\n"),
  }, 'agent-tool-registry', /missing method\(s\): register/)
})
