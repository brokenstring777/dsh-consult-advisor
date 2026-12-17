/**
 * CA-04：单文件 breakthrough Skill 的入口与隔离回归。
 *
 * 这不是「文本检查脚本」，而是用**真实宿主技能提供方**（`@deepseek-ai/dsh-skill-filesystem`
 * 的 `FileSystemSkillProvider`）与**真实外发管线**（`prepareAdvisorOutbound`）跑出来的证据：
 *
 *   1. 项目根 `.dsh/skills/consult-advisor-workflow/SKILL.md` 能被发现，且
 *      `disable-model-invocation: true` / `user-invocable: true` 解析成
 *      `modelInvocable=false, userInvocable=true`（普通任务零自动加载）；
 *   2. 正文长度在 4000 码点上限内；
 *   3. Skill 正文里写的 `focus` 上限、协议枚举与插件实际定义一致（避免文档漂移）；
 *   4. 6KB 标记正文以 `skill-invocation` 形式注入会话时：用户任务与原始证据保留、
 *      必要项集合与对照完全一致、标记正文不进外发载荷（正文无外发）。
 *
 * 依赖安装版 DSH 的技能提供方；找不到时跳过并显式说明（不让测试假装通过）。
 */

import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { PHASES, normalizeConfig } from '../src/config.js'
import { resolveEffectiveMaxOutputTokensWithMeta, resolveRouteCapacity } from '../src/context-budget.js'
import { buildConversation } from '../src/conversation.js'
import { buildEvidencePack } from '../src/evidence-pack.js'
import { PARTIAL_REASONS } from '../src/advisor-protocol.js'
import { prepareAdvisorOutbound } from '../src/outbound.js'
import { createRuntime } from '../src/runtime.js'
import { createTool } from '../src/tool.js'

const SKILL_DIR = fileURLToPath(new URL('../evaluation/skill-fixture/consult-advisor-workflow', import.meta.url))
const SKILL_FILE = join(SKILL_DIR, 'SKILL.md')
const MARKER = 'CA04_ISOLATION_MARKER_'

/**
 * 载入安装版 DSH 的技能提供方。
 * @returns {Promise<{FileSystemSkillProvider: Function, isModelInvocable: Function, isUserInvocable: Function}|undefined>}
 */
async function loadHostSkills() {
  for (const base of [process.env.DSH_CHECKOUT, 'C:\\Users\\Z\\AppData\\Local\\Programs\\DeepSeek Harness\\resources\\app\\dsh']) {
    if (typeof base !== 'string' || base === '') continue
    try {
      const req = createRequire(join(base, 'noop.cjs'))
      const providerPath = req.resolve('@deepseek-ai/dsh-skill-filesystem')
      const skillPath = req.resolve('@deepseek-ai/dsh-skill')
      const providerModule = await import(pathToFileURL(providerPath).href)
      const skillModule = await import(pathToFileURL(skillPath).href)
      return {
        FileSystemSkillProvider: providerModule.FileSystemSkillProvider,
        isModelInvocable: skillModule.isModelInvocable,
        isUserInvocable: skillModule.isUserInvocable,
      }
    } catch {
      // 换下一个候选根；都不行就由调用方显式跳过。
    }
  }
  return undefined
}

/**
 * 造一个仅供技能提供方使用的假宿主 ctx。
 * @param {string[]} warnings 收集日志。
 * @returns {object} 假 ctx。
 */
function fakeSkillCtx(warnings) {
  return {
    get: () => undefined,
    // 当前宿主 FileSystemSkillProvider 构造器会注册 execHosts 注入与清理副作用；
    // 离线测试注入空实现，让它回退到本地文件扫描路径。
    inject: () => {},
    effect: () => {},
    logger: {
      warn: message => warnings.push(String(message)),
      info: () => {},
    },
  }
}

/**
 * 在隔离目录里铺一个「项目根 + .dsh/skills」的最小工程。
 * @returns {{root: string, cleanup: () => void}} 工程根与清理函数。
 */
function makeProjectFixture() {
  const root = mkdtempSync(join(tmpdir(), 'ca04-skill-'))
  const skillsRoot = join(root, '.dsh', 'skills')
  mkdirSync(skillsRoot, { recursive: true })
  cpSync(SKILL_DIR, join(skillsRoot, 'consult-advisor-workflow'), { recursive: true })
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

/** 造一次会话：一条人工任务 + 一组带工具结果的尝试。 */
function sessionEvents({ skillBody } = {}) {
  let seq = 0
  const events = []
  const push = event => {
    seq += 1
    events.push({ ...event, seq })
  }
  push({
    type: 'user/message',
    data: { source: { kind: 'user' }, content: [{ type: 'text', text: '把 cache 失效逻辑改成按版本号失效，并说明为什么测试仍然偶发失败。' }] },
  })
  if (typeof skillBody === 'string') {
    // DSH 把显式 Skill 加载/注入记成 user/message，source.kind 不是 'user'。
    push({
      type: 'user/message',
      data: { source: { kind: 'skill-invocation', skill: 'consult-advisor-workflow' }, content: [{ type: 'text', text: skillBody }] },
    })
  }
  push({ type: 'tool/call', data: { callId: 'c1', name: 'read', arguments: { path: 'src/cache.js' } } })
  push({
    type: 'tool/result',
    data: { message: { source: { kind: 'tool', callId: 'c1' }, isError: false, content: [{ type: 'text', text: 'export const TTL = 30_000' }] } },
  })
  push({ type: 'tool/call', data: { callId: 'c2', name: 'pwsh', arguments: { command: 'npm test -- cache' } } })
  push({
    type: 'tool/result',
    data: { message: { source: { kind: 'tool', callId: 'c2' }, isError: true, content: [{ type: 'text', text: '1 failing: cache eviction flaky' }] } },
  })
  return events
}

/** 用真实外发管线跑一次，返回载荷与覆盖信息。 */
function runOutbound(events) {
  const { config } = normalizeConfig({ maxConversationBytes: 120_000, maxEvents: 4000, maxOutputTokens: 2048, maxInputTokens: 6000 })
  const routeCapacity = resolveRouteCapacity({ modelInfo: { contextWindow: 1_048_576, maxOutputTokens: 65_536 }, config })
  const budget = resolveEffectiveMaxOutputTokensWithMeta({ config, routeCapacity, channel: 'tool' })
  const conversation = buildConversation(events)
  const outbound = prepareAdvisorOutbound(conversation.messages, {
    channel: 'tool',
    contextMode: config.contextMode,
    contextStrategy: config.contextStrategy,
    routeCapacity,
    maxConversationBytes: config.maxConversationBytes,
    maxConversationBytesExplicit: true,
    maxOutputTokens: budget.maxTokens,
    phase: 'solve',
    advisorMode: 'breakthrough',
    privacyTier: config.privacyTier,
    reviewProfile: config.reviewProfile,
    secretPolicy: config.secretPolicy,
    redactBeforeSend: config.redactBeforeSend,
    sourceMeta: { overflow: false, droppedEvents: 0, droppedHumanMessages: 0, missingCallBackfills: 0 },
  })
  return { outbound, conversation }
}

test('技能入口：项目根 .dsh/skills 能被真实提供方发现，且模型不可自动调用', async () => {
  const host = await loadHostSkills()
  if (host === undefined) {
    // 显式跳过而不是假装通过：安装版 DSH 不可用时这条证据不存在。
    assert.ok(process.env.DSH_CHECKOUT === undefined)
    console.log('skip: 未找到安装版 DSH 技能提供方，技能入口回归未执行')
    return
  }
  const fixture = makeProjectFixture()
  const warnings = []
  const controller = new AbortController()
  const control = { invalidate: () => {}, signal: controller.signal }
  let provider
  try {
    provider = new host.FileSystemSkillProvider(
      fakeSkillCtx(warnings),
      control,
      { includeDefaultRoots: true, customSkillDirs: [] },
    )
    const listed = await provider.list({ cwd: fixture.root })
    const candidates = Array.isArray(listed) ? listed : listed.candidates
    const found = candidates.find(candidate => candidate.name === 'consult-advisor-workflow')
    assert.ok(found, `项目根技能未被发现；警告：${warnings.join(' | ')}`)
    assert.equal(found.source, 'project-dsh')
    // 关键：普通任务零自动加载 = 模型侧不可调用。
    assert.equal(host.isModelInvocable(found), false, 'disable-model-invocation 未生效')
    assert.equal(host.isUserInvocable(found), true, 'user-invocable 未生效')
    assert.equal(found.invocation.modelInvocable, false)
    assert.equal(found.invocation.userInvocable, true)

    const full = await provider.get(found, {})
    assert.ok(full && typeof full.content === 'string' && full.content.length > 0)
    assert.match(full.content, /疑难会诊工作流/)
    assert.equal(warnings.length, 0, `发现过程不应有警告：${warnings.join(' | ')}`)
  } finally {
    // watcher 必须显式关掉，否则测试进程会被文件监听挂住。
    controller.abort()
    if (provider !== undefined) await provider.dispose()
    fixture.cleanup()
  }
})

test('技能正文：长度在上限内，且声明的 focus 上限与协议枚举与插件一致', () => {
  const raw = readFileSync(SKILL_FILE, 'utf8')
  const codepoints = [...raw].length
  assert.ok(codepoints <= 4000, `正文 ${codepoints} 码点超出 4000 上限`)
  const { config } = normalizeConfig({})
  // 文档里写的 focus 上限必须是插件的真实默认值，防止「文档说 2048、插件已改」的漂移。
  assert.equal(config.maxFocusCodePoints, 2048)
  assert.match(raw, /2048/)
  // 正文点名的输出残缺原因必须都是真实枚举，且不含不存在的原因码。
  const mentioned = [...raw.matchAll(/`([a-z_]+)`/g)].map(match => match[1]).filter(token => PARTIAL_REASONS.includes(token))
  assert.ok(mentioned.length > 0, '正文本应点名部分残缺原因码')
  for (const reason of ['max_tokens', 'collection_limit', 'local_clip', 'input_truncated']) {
    assert.ok(PARTIAL_REASONS.includes(reason), `${reason} 必须是真实枚举`)
    assert.match(raw, new RegExp(reason), `正文应点名 ${reason}`)
  }
  // 正文点名的 phase 必须全是插件真实 PHASES 枚举，且不得把 audit 误写成工具 phase 参数。
  for (const phase of ['stuck', 'solve', 'decide', 'final']) {
    assert.ok(PHASES.includes(phase), `${phase} 必须是真实 PHASES 枚举`)
    assert.match(raw, new RegExp(`\`${phase}\``), `正文应点名合法 phase ${phase}`)
  }
  assert.doesNotMatch(raw, /找漏洞用 `audit`/, '不得把 /advisor audit 误写成 consult_advisor 工具参数')
  // 独立复核入口必须指向真实命令，且明确不参与盲审选证。
  assert.match(raw, /\/advisor audit/)
  assert.match(raw, /不代替盲审选证/)
  assert.match(raw, /disable-model-invocation: true/)
  assert.match(raw, /user-invocable: true/)
})

test('隔离回归：6KB skill-invocation 注入不改变必要项集合、正文不外发、同请求盲审包哈希一致', () => {
  const skillBody = `${MARKER}${'x'.repeat(6000)}`
  const control = runOutbound(sessionEvents())
  const injected = runOutbound(sessionEvents({ skillBody }))

  // 用户任务与原始证据保留。
  assert.match(injected.outbound.payloadText, /cache 失效逻辑/)
  assert.match(injected.outbound.payloadText, /cache eviction flaky/)
  // 正文无外发：标记与 6KB 正文都不进载荷。
  assert.ok(!injected.outbound.payloadText.includes(MARKER), 'skill 正文不得外发')
  assert.ok(!injected.outbound.payloadText.includes('x'.repeat(200)), 'skill 正文长串不得外发')
  // 必要项集合稳定：注入前后必需证据的 id 列表完全一致。
  const requiredIds = result => result.outbound.itemBreakdown.filter(item => item.level === 'required_evidence').map(item => item.id).sort()
  assert.deepEqual(requiredIds(injected), requiredIds(control))
  // 注入的那条消息根本不该进入转录。
  assert.equal(injected.conversation.messages.length, control.conversation.messages.length)
  assert.equal(injected.outbound.coverage.status, control.outbound.coverage.status)
  assert.equal(injected.outbound.coverage.requiredTotal, control.outbound.coverage.requiredTotal)

  // 同请求盲审包一致：Skill 正文绝不进入盲审证据包，且包版本哈希完全相等。
  const packControl = buildEvidencePack(control.conversation.messages, { privacyTier: 'full' })
  const packInjected = buildEvidencePack(injected.conversation.messages, { privacyTier: 'full' })
  assert.equal(packInjected.version, packControl.version)
  assert.equal(packInjected.items.length, packControl.items.length)
  assert.ok(!JSON.stringify(packInjected.items).includes(MARKER))
})

test('边界回归：默认 focus 上限 2048 码点放行、2049 码点拒发且零派发', async () => {
  let prepareCalls = 0
  const ctx = {
    get: () => undefined,
    llm: {
      async resolveModelInfo(provider, model) {
        return { provider, id: model, context: { contextWindow: 200_000 } }
      },
      async prepareCall(opts) {
        prepareCalls += 1
        return {
          config: opts,
          stream: async function* () {
            yield { type: 'text-delta', index: 0, text: '1. Verdict: ok' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
    logger: { info() {}, warn() {}, error() {} },
  }
  const { config } = normalizeConfig({
    enabled: true,
    pilotPreset: '',
    requireOwnerSource: false,
    provider: 'custom-claude',
    model: 'claude-opus-5-5',
    confirmBeforeSend: false,
    routeContract: 'allow-unverified',
    decisionLogEnabled: false,
  })
  const runtime = createRuntime()
  const observeTurn = () => ({ turn: 1, overflow: false, events: sessionEvents() })
  const tool = createTool(ctx, () => config, runtime, observeTurn)
  const exec = {
    agent: {
      session: { id: 's-ca04-focus-bound', header: { origin: 'user', delegationDepth: 0, isSeeded: false } },
      model: { current: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) },
    },
    signal: new AbortController().signal,
  }

  const blocked = await tool.execute({ phase: 'solve', focus: '中'.repeat(2049) }, exec)
  assert.equal(blocked.status, 'not_applicable')
  assert.equal(blocked.reason, 'focus_too_long')
  assert.equal(blocked.focusLimit?.actualCodePoints, 2049)
  assert.equal(blocked.focusLimit?.maxCodePoints, 2048)
  assert.equal(blocked.focusLimit?.excessCodePoints, 1)
  assert.equal(prepareCalls, 0, '超限必须零派发')

  const allowed = await tool.execute({ phase: 'solve', focus: '中'.repeat(2048) }, exec)
  assert.equal(allowed.status, 'ok')
  assert.equal(prepareCalls, 1, '恰好 2048 码点应正常放行')
})

test('隔离回归：经 skill 工具加载正文的反例会进入转录（证明确实有两条不同路径）', () => {
  const body = `${MARKER}loaded via tool`
  const events = sessionEvents()
  events.splice(1, 0,
    { type: 'tool/call', seq: 0, data: { callId: 's1', name: 'skill', arguments: { name: 'consult-advisor-workflow' } } },
    {
      type: 'tool/result',
      seq: 0,
      data: { message: { source: { kind: 'tool', callId: 's1' }, isError: false, content: [{ type: 'text', text: body }] } },
    },
  )
  events.forEach((event, index) => { event.seq = index + 1 })
  const loaded = runOutbound(events)
  // 工具加载路径会把正文带进转录：这正是 CA-04 要求「不要把正文当证据粘贴」的原因。
  assert.match(loaded.outbound.payloadText, new RegExp(MARKER))
  const control = runOutbound(sessionEvents())
  assert.ok(loaded.outbound.coverage.requiredTotal >= control.outbound.coverage.requiredTotal)
})

test('0.3 隔离宿主：技能提供方契约源码级一致（项目根 + 同两个 frontmatter 键 + 拒绝旧键）', () => {
  // 0.3.0-rc.1 的提供方构造签名与 0.2 不同（host 注入），无法用同一段代码直接实例化；
  // 所以这里只做**契约级**核对，并明确这是源码证据而不是运行时证据。
  const sandbox = process.env.DSH030_APP ?? 'C:\\Users\\Z\\.dsh\\dsh030-sandbox\\app'
  const providerPath = join(sandbox, 'node_modules', '@deepseek-ai', 'dsh-skill-filesystem', 'lib', 'index.js')
  let source
  try {
    source = readFileSync(providerPath, 'utf8')
  } catch {
    console.log('skip: 未找到 0.3 隔离宿主技能提供方，契约核对未执行')
    return
  }
  assert.match(source, /"\.dsh",\s*"skills"|"\.dsh\/skills"/, '0.3 必须仍从项目根 .dsh/skills 发现技能')
  assert.match(source, /disable-model-invocation/)
  assert.match(source, /user-invocable/)
  // 旧键必须仍被拒绝，否则同名词汇会让两个版本行为分叉。
  assert.match(source, /unsupported; use/i)
})
