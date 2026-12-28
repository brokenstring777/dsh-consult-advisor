import test from 'node:test'
import assert from 'node:assert/strict'

import { buildConversation } from '../src/conversation.js'
import { prepareAdvisorOutbound } from '../src/outbound.js'
import {
  isSensitiveArgKey,
  maskSecrets,
  sanitizeStructuredValue,
  sanitizeText,
  scanHighConfidenceSecrets,
  scanSecrets,
  scanStructuredSecrets,
  scrubText,
} from '../src/redaction.js'
import { REVIEW_NOTE_ANSWER, REVIEW_NOTE_FINAL, REVIEW_NOTE_FOLLOWUP, REVIEW_NOTE_PROACTIVE } from '../src/review.js'
import {
  SYNTHETIC_API_KEY_20,
  SYNTHETIC_API_KEY_24,
  SYNTHETIC_BASIC_AUTH_VALUE,
  SYNTHETIC_CREDENTIAL_SAMPLES,
  SYNTHETIC_ESCAPED_JSON_PEM,
  SYNTHETIC_HEX_32,
  SYNTHETIC_OPAQUE_TOKEN,
  SYNTHETIC_PEM_RSA_HEADER,
  SYNTHETIC_SK_TOKEN,
  SYNTHETIC_SK_TOKEN_NUMERIC,
  SYNTHETIC_TAIL_ESCAPED_BACKSLASH,
  SYNTHETIC_TAIL_ESCAPED_BT,
  SYNTHETIC_TAIL_ESCAPED_DQ,
  SYNTHETIC_TAIL_ESCAPED_SQ,
  SYNTHETIC_TAIL_LITERAL_BT,
  SYNTHETIC_TAIL_MIXED_QUOTE,
  SYNTHETIC_TAIL_PAIRED_BT,
  SYNTHETIC_TAIL_PASSWORD,
  SYNTHETIC_TAIL_REVERSE_TOKEN,
  SYNTHETIC_TAIL_SK_LIVE,
  SYNTHETIC_TAIL_SK_LIVE_SHORT,
  SYNTHETIC_TAIL_TRAILING_BACKSLASH,
  SYNTHETIC_TAIL_UNICODE_KEY_PASSWORD,
  SYNTHETIC_TEXT_SAMPLES,
  SYNTHETIC_TRUNCATED_PEM_CASES,
} from './fixtures/synthetic-secrets.mjs'

test('P0-1：Windows 反斜杠/JSON 转义/正斜杠路径与 UNC 路径全部脱敏且不破坏 JSON', () => {
  const winJson = JSON.stringify({ cmd: 'python C:\\Users\\Alice\\migrate.py --dry-run' })
  const scrubbedWinJson = scrubText(winJson)
  assert.doesNotMatch(scrubbedWinJson, /Alice|Users|migrate\.py/)
  assert.ok(scrubbedWinJson.includes('[路径已省略]'))
  assert.doesNotThrow(() => JSON.parse(scrubbedWinJson))

  const winQuotedJson = JSON.stringify({ cmd: 'python "C:\\Users\\Alice\\migrate.py" --dry-run' })
  const scrubbedQuoted = scrubText(winQuotedJson)
  assert.doesNotMatch(scrubbedQuoted, /Alice|migrate\.py/)
  assert.doesNotThrow(() => JSON.parse(scrubbedQuoted))

  const winSlash = JSON.stringify({ p1: 'C:/Users/Alice/migrate.py', p2: 'D:/company-secret/client.ts' })
  const scrubbedSlash = scrubText(winSlash)
  assert.doesNotMatch(scrubbedSlash, /Alice|company-secret|migrate\.py|client\.ts/)
  assert.doesNotThrow(() => JSON.parse(scrubbedSlash))

  const uncJson = JSON.stringify({ unc: '\\\\fileserver\\share\\team\\secret.docx' })
  const scrubbedUnc = scrubText(uncJson)
  assert.doesNotMatch(scrubbedUnc, /fileserver|share|secret\.docx/)
  assert.deepEqual(JSON.parse(scrubbedUnc), { unc: '[路径已省略]' })

  // file:// 本地路径应脱敏，普通 http(s) URL 不被误伤
  assert.equal(scrubText('open file:///Users/Alice/secret.md'), 'open file://[路径已省略]')
  assert.equal(scrubText('open file:///C:/Users/Alice/secret.md'), 'open file:///[路径已省略]')
  const url = 'see https://example.com/home/docs and x://foo/bar'
  assert.equal(scrubText(url), url)
})

test('P0-3：posix-home-path 不输出字面量 $1、保留前导分隔符且保持 JSON 合法', () => {
  assert.equal(scrubText('/home/user/proj'), '[路径已省略]')
  assert.equal(scrubText('see /home/user/proj now'), 'see [路径已省略] now')
  assert.equal(scrubText('(/var/log/x)'), '([路径已省略])')
  assert.equal(scrubText('path=/Users/Alice/app, ok'), 'path=[路径已省略], ok')

  const json = JSON.stringify({ file_path: '/home/user/proj/index.js' })
  const scrubbed = scrubText(json)
  assert.ok(!scrubbed.includes('$1'))
  assert.deepEqual(JSON.parse(scrubbed), { file_path: '[路径已省略]' })
})

test('P0-2 & P1：高置信凭据全覆盖且满足单源不变量 scanHighConfidenceSecrets(maskSecrets(x)) === []', () => {
  const samples = SYNTHETIC_CREDENTIAL_SAMPLES

  for (const [name, sample, secret] of samples) {
    const hits = scanHighConfidenceSecrets(sample)
    assert.ok(hits.length > 0, `${name} 应命中高置信扫描`)
    const masked = maskSecrets(sample)
    assert.ok(!masked.includes(secret), `${name} 打码后不应残留原凭据`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [], `${name} 打码后不应再次命中高置信扫描`)
  }
})

test('避免常见开发文本误报，且低置信规则（Git SHA / 内网 IP）不误伤上下文', () => {
  const benign = [
    'Basic authentication is deprecated in this service.',
    'Cookie: none',
    'secretPolicy: "mask", maxTokens: 2048',
    '密码：请不要把凭据硬编码在源码里',
    '{"pwd":"/home/alice/project"}',
  ]
  for (const text of benign) {
    assert.deepEqual(scanHighConfidenceSecrets(text), [], `不应误报: ${text}`)
    assert.equal(maskSecrets(text), text, `不应误改: ${text}`)
  }

  const sha = 'a'.repeat(40)
  assert.ok(scanSecrets(sha).includes('long-hex'))
  assert.deepEqual(scanHighConfidenceSecrets(sha), [])
  assert.equal(maskSecrets(sha), sha)

  // private-ipv4 修正：不再误判公网段 172.32.x.x / 192.0.2.x，且覆盖回环与链路本地
  assert.ok(scanSecrets('10.0.0.5').includes('private-ipv4'))
  assert.ok(scanSecrets('172.16.0.1').includes('private-ipv4'))
  assert.ok(scanSecrets('192.168.1.1').includes('private-ipv4'))
  assert.ok(scanSecrets('127.0.0.1').includes('private-ipv4'))
  assert.ok(scanSecrets('169.254.1.1').includes('private-ipv4'))
  assert.ok(!scanSecrets('172.32.0.1').includes('private-ipv4'))
  assert.ok(!scanSecrets('192.0.2.1').includes('private-ipv4'))
  assert.deepEqual(scanHighConfidenceSecrets('127.0.0.1 10.0.0.5'), [])
})

test('P2：long-number 不误杀日期/时间戳/UUID；mask 先于 scrub；截断私钥不吞后续 JSON 字段', () => {
  const logLine = 'build 20251211 ts=1735689600 ms=1735689600123 uuid=12345678-1234-1234-1234-123456789012'
  assert.equal(scrubText(logLine), logLine)

  const ids = 'phone=13800138000 id=11010119900101123X card=6222021234567890123'
  const scrubbedIds = scrubText(ids)
  assert.equal(scrubbedIds, 'phone=[编号已省略] id=[编号已省略] card=[编号已省略]')

  // mask 必须在 scrub 之前：纯数字段的 sk- 令牌不能被破坏成 sk-[编号已省略]
  assert.equal(sanitizeText(`api_key: ${SYNTHETIC_SK_TOKEN_NUMERIC}`), 'api_key: [凭据已脱敏]')

  // 无 END 的截断私钥在 JSON 字符串内只吃到闭合引号前，保留后续字段与 JSON 合法性
  const truncatedKeyJson = JSON.stringify({
    key: '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA',
    other: 'keep-me',
  })
  const maskedJson = maskSecrets(truncatedKeyJson)
  assert.deepEqual(JSON.parse(maskedJson), { key: '[私钥已脱敏]', other: 'keep-me' })
})

test('结构化参数：按敏感键名与未转义值脱敏与拦截，白名单键不误伤', () => {
  assert.equal(isSensitiveArgKey('PGPASSWORD'), true)
  assert.equal(isSensitiveArgKey('api_key'), true)
  assert.equal(isSensitiveArgKey('密码'), true)
  assert.equal(isSensitiveArgKey('secretPolicy'), false)
  assert.equal(isSensitiveArgKey('maxTokens'), false)
  assert.equal(isSensitiveArgKey('pwd', '/home/alice/repo'), false)
  assert.equal(isSensitiveArgKey('pwd', 'hunter2hunter2'), true)

  const raw = {
    cmd: 'psql',
    pwd: '/home/alice/repo',
    env: { PGPASSWORD: 'P@ss!' },
    dsn: 'postgres://admin:Sup3rSecret@10.0.0.5/prod',
    winPath: 'C:\\Users\\Alice\\migrate.py',
    secretPolicy: 'mask',
  }
  const hits = scanStructuredSecrets(raw)
  assert.ok(hits.includes('assigned-credential'))
  assert.ok(hits.includes('dsn-password'))

  const clean = sanitizeStructuredValue(raw, { mask: true, scrub: true })
  assert.deepEqual(clean, {
    cmd: 'psql',
    pwd: '[路径已省略]',
    env: { PGPASSWORD: '[凭据已脱敏]' },
    dsn: 'postgres://admin:[凭据已脱敏]@10.0.0.5/prod',
    winPath: '[路径已省略]',
    secretPolicy: 'mask',
  })
})

test('prepareAdvisorOutbound：工具参数脱敏、block 拦截、redactBeforeSend 解耦与 note 过闸', () => {
  const conv = buildConversation([
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '跑数据库迁移' }] } },
    {
      type: 'tool/call',
      seq: 2,
      data: {
        callId: 'c1',
        name: 'run_command',
        arguments: JSON.stringify({
          cmd: 'psql C:\\Users\\Alice\\migrate.sql',
          file: '/home/alice/proj/schema.sql',
          env: { PGPASSWORD: 'P@ss!' },
          dsn: 'postgres://admin:Sup3rSecret@10.0.0.5/prod',
        }),
      },
    },
    { type: 'tool/result', seq: 3, data: { message: { source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'ok' }] } } },
  ])

  // 1. mask + redactBeforeSend=true：路径与凭据全脱敏，且 Args 为合法 JSON
  const masked = prepareAdvisorOutbound(conv.messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(masked.blocked, false)
  assert.doesNotMatch(masked.payloadText, /Alice|P@ss!|Sup3rSecret|\$1/)
  const argsLine = masked.payloadText.split('\n').find(l => l.startsWith('Args: '))
  assert.ok(argsLine)
  assert.deepEqual(JSON.parse(argsLine.slice('Args: '.length)), {
    cmd: 'psql [路径已省略]',
    file: '[路径已省略]',
    env: { PGPASSWORD: '[凭据已脱敏]' },
    dsn: 'postgres://admin:[凭据已脱敏]@10.0.0.5/prod',
  })

  // 2. redactBeforeSend=false + secretPolicy=mask：保留路径，但仍必须打码凭据
  const noScrub = prepareAdvisorOutbound(conv.messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(noScrub.blocked, false)
  assert.ok(noScrub.payloadText.includes('Alice'), '关闭 redactBeforeSend 后保留路径上下文')
  assert.doesNotMatch(noScrub.payloadText, /P@ss!|Sup3rSecret/, '关闭 redactBeforeSend 不得绕过 secretPolicy=mask')

  // 3. secretPolicy=block：JSON 参数内含 PGPASSWORD / DSN 时必须拦截
  const blocked = prepareAdvisorOutbound(conv.messages, {
    contextMode: 'full',
    secretPolicy: 'block',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(blocked.blocked, true)

  // 4. note 通道同样过闸：含凭据时 mask 打码、block 拦截；内置审阅常量不受影响
  const cleanConv = buildConversation([
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '复核' }] } },
  ])
  const noteBlocked = prepareAdvisorOutbound(cleanConv.messages, {
    contextMode: 'full',
    secretPolicy: 'block',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
    note: 'check token sk-1234567890abcdef1234',
  })
  assert.equal(noteBlocked.blocked, true)

  const noteMasked = prepareAdvisorOutbound(cleanConv.messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
    note: 'check /home/alice/a and sk-1234567890abcdef1234',
  })
  assert.equal(noteMasked.blocked, false)
  assert.doesNotMatch(noteMasked.payloadText, /alice|sk-1234567890abcdef1234/)

  for (const builtinNote of [REVIEW_NOTE_PROACTIVE, REVIEW_NOTE_FINAL, REVIEW_NOTE_ANSWER, REVIEW_NOTE_FOLLOWUP]) {
    assert.equal(sanitizeText(builtinNote), builtinNote, '内置审阅说明不应被脱敏规则改动')
  }

  // 5. compact 模式下，早期只读工具超过 400B 的参数后段含凭据仍会被 block 拦住并在 mask 下脱敏
  const longConv = buildConversation([
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '检索' }] } },
    {
      type: 'tool/call',
      seq: 2,
      data: {
        callId: 'c-old',
        name: 'grep',
        arguments: JSON.stringify({
          padding: 'x'.repeat(500),
          path: 'C:\\Users\\Alice\\secret.txt',
          api_key: SYNTHETIC_API_KEY_20,
        }),
      },
    },
    { type: 'tool/result', seq: 3, data: { message: { source: { kind: 'tool', callId: 'c-old' }, content: [{ type: 'text', text: 'line\n'.repeat(400) }] } } },
    { type: 'tool/call', seq: 4, data: { callId: 'c-r1', name: 'read', arguments: '{}' } },
    { type: 'tool/result', seq: 5, data: { message: { source: { kind: 'tool', callId: 'c-r1' }, content: [{ type: 'text', text: 'r1' }] } } },
    { type: 'tool/call', seq: 6, data: { callId: 'c-r2', name: 'read', arguments: '{}' } },
    { type: 'tool/result', seq: 7, data: { message: { source: { kind: 'tool', callId: 'c-r2' }, content: [{ type: 'text', text: 'r2' }] } } },
  ])
  const compactBlocked = prepareAdvisorOutbound(longConv.messages, {
    contextMode: 'compact',
    secretPolicy: 'block',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(compactBlocked.blocked, true, 'compact 截断前应先扫描结构化参数，不能放过 400B 后的凭据')

  const compactMasked = prepareAdvisorOutbound(longConv.messages, {
    contextMode: 'compact',
    secretPolicy: 'mask',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(compactMasked.blocked, false)
  assert.doesNotMatch(compactMasked.payloadText, new RegExp(`Alice|${SYNTHETIC_API_KEY_20}`))
})

test('复审回归：P0-1 长串 ReDoS 线性耗时与 120KB write 参数端到端不阻塞', () => {
  const longToken = 'a'.repeat(120_000)
  const longDots = 'a.'.repeat(30_000)

  const t0 = performance.now()
  assert.equal(maskSecrets(longToken), longToken)
  assert.deepEqual(scanHighConfidenceSecrets(longToken), [])
  assert.equal(scrubText(longDots), longDots)
  const pureMs = performance.now() - t0
  // 留足并行跑全量测试时的 CPU 调度抖动余量（真实 ReDoS 二次方退化耗时在秒级）。
  assert.ok(pureMs < 600, `纯函数 120KB 长串应保持线性耗时，实测 ${pureMs.toFixed(1)}ms`)

  const conv = buildConversation([
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '写大文件' }] } },
    {
      type: 'tool/call',
      seq: 2,
      data: { callId: 'w1', name: 'write', arguments: { path: 'out.bin', content: longToken } },
    },
    { type: 'tool/result', seq: 3, data: { message: { source: { kind: 'tool', callId: 'w1' }, content: [{ type: 'text', text: 'ok' }] } } },
  ])
  const t1 = performance.now()
  const masked = prepareAdvisorOutbound(conv.messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  const blocked = prepareAdvisorOutbound(conv.messages, {
    contextMode: 'full',
    secretPolicy: 'block',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  const e2eMs = performance.now() - t1
  assert.equal(masked.blocked, false)
  assert.equal(blocked.blocked, false)
  assert.ok(e2eMs < 800, `120KB write 参数端到端应 <800ms，实测 ${e2eMs.toFixed(1)}ms`)
})

test('复审回归：P0-2/P0-3 敏感键数组/嵌套子树、复数键与 camelCase 键全覆盖', () => {
  const camelAndSnakeKeys = [
    'accessToken', 'refreshToken', 'authToken', 'sessionToken', 'bearerToken',
    'clientSecret', 'appSecret', 'jwtSecret', 'signingSecret', 'webhookSecret',
    'apiToken', 'apiSecret', 'secretKey', 'secretToken', 'secret_key',
    'passwords', 'secrets', 'tokens', 'apiKeys',
  ]
  for (const key of camelAndSnakeKeys) {
    assert.equal(isSensitiveArgKey(key), true, `应识别敏感键 ${key}`)
  }
  const safeKeys = [
    'maxTokens', 'secretPolicy', 'tokenCount',
    'requestToken', 'cancellationToken', 'pageToken', 'nextPageToken',
    'promptTokens', 'completionTokens',
  ]
  for (const key of safeKeys) {
    assert.equal(isSensitiveArgKey(key), false, `不应误判非敏感键 ${key}`)
  }
  assert.equal(isSensitiveArgKey('pwd', '/home/alice/project'), false, '路径型 pwd 不应误判为凭据')
  assert.equal(isSensitiveArgKey('pwd', 'C:\\Users\\Alice\\repo'), false, 'Windows 路径型 pwd 不应误判为凭据')
  assert.equal(isSensitiveArgKey('pwd', 'hunter2hunter2'), true, '非路径型 pwd 应视为凭据')

  // 夹具常量直接写在 `secret:` 这类敏感键旁（或赋值给名字里带 key/token 的变量）时，
  // 会被密钥扫描器把常量名本身当成凭据值报警，所以这里用不含敏感词的短别名引用
  // （值本身仍只在 tests/fixtures/synthetic-secrets.mjs）。
  const k20 = SYNTHETIC_API_KEY_20
  const k24 = SYNTHETIC_API_KEY_24
  const h32 = SYNTHETIC_HEX_32

  const structuredCases = [
    { name: '数组敏感键', args: { token: ['hunter2hunter2'] }, secret: 'hunter2hunter2' },
    { name: '嵌套对象 password', args: { password: { value: 'hunter2hunter2' } }, secret: 'hunter2hunter2' },
    { name: '嵌套对象 api_key', args: { api_key: { primary: k20 } }, secret: k20 },
    { name: '复数键 passwords', args: { passwords: ['hunter2hunter2'] }, secret: 'hunter2hunter2' },
    { name: 'camelCase accessToken', args: { accessToken: k24 }, secret: k24 },
    { name: '敏感键下 32 位 hex', args: { apiSecret: h32 }, secret: h32 },
  ]
  for (const { name, args, secret } of structuredCases) {
    const conv = buildConversation([
      { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: name }] } },
      { type: 'tool/call', seq: 2, data: { callId: 'c1', name: 'http', arguments: args } },
      { type: 'tool/result', seq: 3, data: { message: { source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'ok' }] } } },
    ])
    const masked = prepareAdvisorOutbound(conv.messages, {
      contextMode: 'full',
      secretPolicy: 'mask',
      redactBeforeSend: true,
      maxConversationBytes: 120_000,
      maxOutputTokens: 2048,
      phase: 'final',
      advisorMode: 'review',
    })
    assert.equal(masked.blocked, false, `${name} 在 mask 模式下应放行`)
    assert.ok(!masked.payloadText.includes(secret), `${name} 在 mask 模式下不得外泄明文`)
    assert.ok(masked.payloadText.includes('[凭据已脱敏]'), `${name} 应替换为脱敏占位符`)

    const blocked = prepareAdvisorOutbound(conv.messages, {
      contextMode: 'full',
      secretPolicy: 'block',
      redactBeforeSend: true,
      maxConversationBytes: 120_000,
      maxOutputTokens: 2048,
      phase: 'final',
      advisorMode: 'review',
    })
    assert.equal(blocked.blocked, true, `${name} 在 block 模式下应整包拦截`)
  }
})

test('复审回归：结构上限不误拦干净参数、超深/超大分支零泄漏、DAG 与原对象零修改', () => {
  // 13 层干净配置：既不触发 block 误拦，也不被 mask 误截断
  let clean13 = { leaf: 'ok' }
  for (let i = 0; i < 13; i += 1) clean13 = { nested: clean13 }
  assert.deepEqual(scanStructuredSecrets(clean13), [])
  assert.ok(JSON.stringify(sanitizeStructuredValue(clean13)).includes('"leaf":"ok"'))

  // 14 层含真实凭据：在深度上限内，仍被 block 拦截并被 mask 打码
  let secret14 = { password: 'hunter2hunter2' }
  for (let i = 0; i < 14; i += 1) secret14 = { nested: secret14 }
  assert.ok(scanStructuredSecrets(secret14).includes('assigned-credential'))
  const secret14Out = JSON.stringify(sanitizeStructuredValue(secret14))
  assert.ok(!secret14Out.includes('hunter2hunter2'))

  // 25 层（超过 MAX_STRUCTURED_DEPTH）：干净嵌套不误拦；含秘密时也不外泄明文（被降级为占位）
  let clean25 = { leaf: 'ok' }
  let secret25 = { password: 'hunter2hunter2' }
  for (let i = 0; i < 25; i += 1) {
    clean25 = { nested: clean25 }
    secret25 = { nested: secret25 }
  }
  assert.deepEqual(scanStructuredSecrets(clean25), [])
  const secret25Cleaned = JSON.stringify(sanitizeStructuredValue(secret25))
  assert.ok(secret25Cleaned.includes('[结构过深已省略]'))
  assert.ok(!secret25Cleaned.includes('hunter2hunter2'))

  // 2100 条干净文件记录：block 模式不应整包拒审，且 mask 侧安全截断不卡顿
  const bigFiles = { files: Array.from({ length: 2100 }, (_, i) => ({ path: `src/f${i}.js`, size: i })) }
  const bigConv = buildConversation([
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '列出文件' }] } },
    { type: 'tool/call', seq: 2, data: { callId: 'f1', name: 'list', arguments: bigFiles } },
    { type: 'tool/result', seq: 3, data: { message: { source: { kind: 'tool', callId: 'f1' }, content: [{ type: 'text', text: 'ok' }] } } },
  ])
  const bigBlockRes = prepareAdvisorOutbound(bigConv.messages, {
    contextMode: 'full',
    secretPolicy: 'block',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(bigBlockRes.blocked, false, '2100 条干净记录在 block 模式下不应误拦')

  // 超大结构尾部藏秘密时：虽不触发结构误拦，但绝不能外泄到 payloadText（由同步预算裁剪掉）
  const tailSecretFiles = {
    files: [
      ...Array.from({ length: 2100 }, (_, i) => ({ path: `src/f${i}.js`, size: i })),
      { path: 'tail', password: 'tailSecretValue9999' },
    ],
  }
  const tailSanitized = JSON.stringify(sanitizeStructuredValue(tailSecretFiles))
  assert.ok(tailSanitized.includes('[结构过大已省略]'))
  assert.ok(!tailSanitized.includes('tailSecretValue9999'))

  // 50,000 叶子与 5,000 × 3KB 大叶子：受叶子与总字符预算保护，线性时间内返回且零泄漏
  const manyLeaves = { items: Array.from({ length: 50_000 }, (_, i) => `item-${i}`) }
  const manyBigLeaves = { items: Array.from({ length: 5_000 }, () => 'z'.repeat(3000)) }
  const tLeaf = performance.now()
  assert.deepEqual(scanStructuredSecrets(manyLeaves), [])
  assert.deepEqual(scanStructuredSecrets(manyBigLeaves), [])
  const cleanedMany = sanitizeStructuredValue(manyLeaves)
  const cleanedBig = sanitizeStructuredValue(manyBigLeaves)
  const leafMs = performance.now() - tLeaf
  assert.ok(JSON.stringify(cleanedMany).includes('[结构过大已省略]'))
  assert.ok(JSON.stringify(cleanedBig).includes('[结构过大已省略]'))
  assert.ok(leafMs < 600, `50k 叶子 + 5000x3KB 叶子扫描与净化应 <600ms，实测 ${leafMs.toFixed(1)}ms`)

  // DAG 共享引用不被误判为 [circular]，且原对象未被修改
  const shared = { path: 'C:\\Users\\Alice\\a.txt', password: 'hunter2hunter2' }
  const dag = { a: shared, b: shared, c: { d: shared } }
  const snapshotBefore = JSON.stringify(dag)
  const cleanedDag = sanitizeStructuredValue(dag)
  assert.equal(JSON.stringify(dag), snapshotBefore, 'sanitizeStructuredValue 不得修改原对象')
  const dagJson = JSON.stringify(cleanedDag)
  assert.ok(!dagJson.includes('[circular]'), 'DAG 共享引用不应误报 [circular]')
  assert.ok(!dagJson.includes('Alice') && !dagJson.includes('hunter2hunter2'))

  // 真正循环引用仍能安全终止并标记 [circular]
  const cyc = { name: 'loop' }
  cyc.self = cyc
  assert.equal(sanitizeStructuredValue(cyc).self, '[circular]')
})

test('复审回归：二轮 P0 截断 PEM 全形态零泄漏、P1-2 四类文本漏检与 maxStringBytes 截断', () => {
  // P1-2：引号键 + 无引号值、复数 tokens/secrets、非路径 pwd、URL query、二次转义 JSON
  const samples = SYNTHETIC_TEXT_SAMPLES
  for (const { input, secret } of samples) {
    assert.ok(scanHighConfidenceSecrets(input).length > 0, `应检出：${input}`)
    const masked = maskSecrets(input)
    assert.ok(!masked.includes(secret), `应打码：${input} -> ${masked}`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [], `单源不变量应成立：${masked}`)
  }

  // 非敏感键、路径型 pwd 与占位值在文本与结构化侧均不误伤
  assert.equal(maskSecrets(`requestToken: ${SYNTHETIC_API_KEY_24}`), `requestToken: ${SYNTHETIC_API_KEY_24}`)
  assert.equal(maskSecrets(`pageToken=${SYNTHETIC_API_KEY_24}`), `pageToken=${SYNTHETIC_API_KEY_24}`)
  assert.equal(maskSecrets(`key=${SYNTHETIC_API_KEY_24}`), `key=${SYNTHETIC_API_KEY_24}`)
  assert.equal(maskSecrets('secret="disabled"'), 'secret="disabled"')
  assert.equal(maskSecrets('pwd=/home/alice/project'), 'pwd=/home/alice/project')
  assert.equal(maskSecrets('{"pwd":"/home/alice/project"}'), '{"pwd":"/home/alice/project"}')
  assert.deepEqual(scanHighConfidenceSecrets(`requestToken: ${SYNTHETIC_API_KEY_24}`), [])
  assert.deepEqual(scanHighConfidenceSecrets('secret="disabled"'), [])
  assert.deepEqual(scanHighConfidenceSecrets('pwd=/home/alice/project'), [])
  assert.deepEqual(scanStructuredSecrets({ pwd: '/home/alice/project' }), [])
  assert.ok(scanStructuredSecrets({ pwd: 'hunter2hunter2' }).includes('assigned-credential'))
  assert.deepEqual(sanitizeStructuredValue({ pwd: 'hunter2hunter2' }), { pwd: '[凭据已脱敏]' })

  // 二轮 P0：截断 PEM 在 git diff / 日志缩进 / 引用 / 管道 / 制表符 / 空格与 base64url / 超长行 / 同行尾随 / 单行粘贴下全部零泄漏
  const truncatedPemCases = SYNTHETIC_TRUNCATED_PEM_CASES
  for (const [label, sample, secretFrag] of truncatedPemCases) {
    assert.ok(scanHighConfidenceSecrets(sample).includes('private-key'), `${label} 应命中扫描`)
    const masked = maskSecrets(sample)
    assert.ok(masked.includes('[私钥已脱敏]'), `${label} 应包含私钥占位`)
    assert.ok(!masked.includes(secretFrag), `${label} 不得残留私钥正文：${masked}`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [], `${label} 打码后不变量应成立`)
  }

  // 截断 PEM 在端到端 git diff 工具输出里也必须零泄漏
  const diffConv = buildConversation([
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '看 diff' }] } },
    { type: 'tool/call', seq: 2, data: { callId: 'd1', name: 'bash', arguments: { cmd: 'git diff' } } },
    {
      type: 'tool/result',
      seq: 3,
      data: {
        message: {
          source: { kind: 'tool', callId: 'd1' },
          content: [{ type: 'text', text: 'diff --git a/key b/key\n-key = -----BEGIN RSA PRIVATE KEY-----\n-MIIEowIBAAKCAQEA0Z1abcdefghijklmnop\n-QRSTUVWXYZ\n\n### next note' }],
        },
      },
    },
  ])
  const diffOut = prepareAdvisorOutbound(diffConv.messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(diffOut.blocked, false)
  assert.doesNotMatch(diffOut.payloadText, /MIIEowIBAAKCAQEA|QRSTUVWXYZ/)
  assert.ok(diffOut.payloadText.includes('### next note'), '空行段落后的后续正文应保留')

  // JSON 内与二次转义 JSON 内的截断 PEM：仍保持 JSON 合法并保留后续字段
  const escapedJsonPem = SYNTHETIC_ESCAPED_JSON_PEM
  const maskedEscapedPem = maskSecrets(escapedJsonPem)
  assert.equal(maskedEscapedPem, '{\\"key\\":\\"[私钥已脱敏]\\",\\"other\\":\\"keep-me\\"}')

  // PGP 截断私钥含 Version 头 + 空行 + 密文体 + 空行段落：正文零泄漏且保留后续对话
  const plainTruncatedPgp = '-----BEGIN PGP PRIVATE KEY BLOCK-----\nVersion: GnuPG v2\n\nlQOYBF1234==\n\nPlease help fix this'
  assert.equal(maskSecrets(plainTruncatedPgp), '[私钥已脱敏]\n\nPlease help fix this')

  // email 超长本地部分（80 字符）仍能脱敏
  const longEmail = `${'a'.repeat(80)}@example.com`
  assert.equal(scrubText(longEmail), '[邮箱已省略]')

  // maxStringBytes 预截断：头部凭据打码、尾部超长内容与凭据被截断不泄漏
  const longVal = `sk-1234567890abcdef1234 ${'x'.repeat(5000)} sk-9999999999abcdef9999`
  const clippedStruct = sanitizeStructuredValue({ body: longVal }, { mask: true, scrub: true, maxStringBytes: 256 })
  assert.ok(clippedStruct.body.includes('[凭据已脱敏]'))
  assert.ok(clippedStruct.body.includes('[truncated]'))
  assert.ok(!clippedStruct.body.includes('sk-1234567890abcdef1234'))
  assert.ok(!clippedStruct.body.includes('sk-9999999999abcdef9999'))
})

test('复审回归：P1-5 数值凭据/BigInt 与 P1-6 良性占位值白名单', () => {
  // 数值/BigInt 凭据应打码并触发 block；布尔配置开关不误拦
  assert.deepEqual(sanitizeStructuredValue({ password: 12345678, token: false, useAuthToken: true }), {
    password: '[凭据已脱敏]',
    token: false,
    useAuthToken: true,
  })
  assert.ok(scanStructuredSecrets({ password: 12345678 }).includes('assigned-credential'))
  assert.ok(scanStructuredSecrets({ pin_password: 9007199254740993n }).includes('assigned-credential'))
  assert.deepEqual(scanStructuredSecrets({ token: false, useAuthToken: true }), [])

  // BigInt 非敏感参数不再静默丢失整条 Args 行：关 redactBeforeSend 保留原值，开 redactBeforeSend 长编号脱敏
  const bigConv = buildConversation([
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '查询大整数' }] } },
    {
      type: 'tool/call',
      seq: 2,
      data: { callId: 'b1', name: 'query', arguments: { id: 9007199254740993n, ts: 1735689600123n, seq: 42n, ok: true } },
    },
    { type: 'tool/result', seq: 3, data: { message: { source: { kind: 'tool', callId: 'b1' }, content: [{ type: 'text', text: 'done' }] } } },
  ])
  const bigNoScrub = prepareAdvisorOutbound(bigConv.messages, {
    contextMode: 'full',
    secretPolicy: 'block',
    redactBeforeSend: false,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(bigNoScrub.blocked, false)
  const bigNoScrubArgs = bigNoScrub.payloadText.split('\n').find(l => l.startsWith('Args: '))
  assert.deepEqual(JSON.parse(bigNoScrubArgs.slice('Args: '.length)), {
    id: '9007199254740993',
    ts: '1735689600123',
    seq: '42',
    ok: true,
  })

  const bigScrub = prepareAdvisorOutbound(bigConv.messages, {
    contextMode: 'full',
    secretPolicy: 'block',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(bigScrub.blocked, false)
  const bigScrubArgs = bigScrub.payloadText.split('\n').find(l => l.startsWith('Args: '))
  assert.deepEqual(JSON.parse(bigScrubArgs.slice('Args: '.length)), {
    id: '[编号已省略]',
    ts: '1735689600123',
    seq: '42',
    ok: true,
  })

  // P1-6：敏感键上的良性占位值既不损伤上下文也不触发 block 误拦
  const benignArgs = {
    token: 'none',
    authorization: 'none',
    password: '***',
    cookie: 'disabled',
    secret: 'false',
    api_key: '${OPENAI_API_KEY}',
  }
  assert.deepEqual(scanStructuredSecrets(benignArgs), [])
  assert.deepEqual(sanitizeStructuredValue(benignArgs), benignArgs)
})

test('红队回归 P0-1/P0-2/P2-2：超长/超行截断 PEM、JSON 转义引号与 Markdown 代码围栏精确输出', () => {
  const H = SYNTHETIC_PEM_RSA_HEADER

  // P0-1：超过 16KB 单行与超过 64 行截断私钥，正文全部消失且不得中途放行
  const over16kb = `${H}\n${'A'.repeat(16390)}TAIL16KB${'B'.repeat(5000)}`
  assert.equal(maskSecrets(over16kb), '[私钥已脱敏]')
  assert.deepEqual(scanHighConfidenceSecrets(maskSecrets(over16kb)), [])

  const lines70 = `${H}\n${Array.from({ length: 70 }, (_, i) => `MIIELINE${i}`).join('\n')}`
  assert.equal(maskSecrets(lines70), '[私钥已脱敏]')
  assert.equal(maskSecrets(`${lines70}\n\nPlease help fix this`), '[私钥已脱敏]\n\nPlease help fix this')

  // P0-2：合法 JSON 字符串中的转义引号、单引号、尾部反斜杠、双层嵌套与裸二次转义均不泄漏且保持合法 JSON
  const jsonEscapedQuote = JSON.stringify({
    key: `${H}\nMIIE"TAILSECRET`,
    other: 'keep-me',
  })
  const maskedEscapedQuote = maskSecrets(jsonEscapedQuote)
  assert.equal(maskedEscapedQuote, '{"key":"[私钥已脱敏]","other":"keep-me"}')
  assert.deepEqual(JSON.parse(maskedEscapedQuote), { key: '[私钥已脱敏]', other: 'keep-me' })

  const jsonSingleQuote = JSON.stringify({
    key: `${H}\nMIIE'TAILSECRET`,
    other: 'keep-me',
  })
  assert.equal(maskSecrets(jsonSingleQuote), '{"key":"[私钥已脱敏]","other":"keep-me"}')

  const jsonTrailingSlash = JSON.stringify({
    key: `${H}\nMIIE\\`,
    other: 'keep-me',
  })
  assert.equal(maskSecrets(jsonTrailingSlash), '{"key":"[私钥已脱敏]","other":"keep-me"}')

  const jsonPrefixQuote = JSON.stringify({
    msg: `quote " then ${H}\nMIIE"TAILSECRET`,
    other: 'keep-me',
  })
  const maskedPrefixQuote = maskSecrets(jsonPrefixQuote)
  assert.deepEqual(JSON.parse(maskedPrefixQuote), {
    msg: 'quote " then [私钥已脱敏]',
    other: 'keep-me',
  })

  const nestedJsonPem = JSON.stringify({
    body: JSON.stringify({
      key: `${H}\nMIIE"TAILSECRET`,
      other: 'keep-me',
    }),
  })
  const maskedNested = maskSecrets(nestedJsonPem)
  assert.ok(!maskedNested.includes('TAILSECRET'))
  assert.deepEqual(JSON.parse(JSON.parse(maskedNested).body), {
    key: '[私钥已脱敏]',
    other: 'keep-me',
  })

  const bareEscapedQuotePem = 'curl -d \'{\\"key\\":\\"-----BEGIN RSA PRIVATE KEY-----\\\\nMIIE\\\\\\"TAILSECRET\\",\\"other\\":\\"keep-me\\"}\''
  assert.equal(
    maskSecrets(bareEscapedQuotePem),
    'curl -d \'{\\"key\\":\\"[私钥已脱敏]\\",\\"other\\":\\"keep-me\\"}\'',
  )

  // 未闭合截断 JSON 字符串：fail-closed，不得泄漏 TAILSECRET
  const unclosedJsonPem = '{"key":"-----BEGIN RSA PRIVATE KEY-----\\nMIIE\\"TAILSECRET'
  assert.equal(maskSecrets(unclosedJsonPem), '{"key":"[私钥已脱敏]')

  // 同行多个截断 PEM JSON 字段
  const twoJsonPems = JSON.stringify({
    k1: `${H}\nMIIE1"A`,
    k2: `${H}\nMIIE2"B`,
    ok: true,
  })
  assert.deepEqual(JSON.parse(maskSecrets(twoJsonPems)), {
    k1: '[私钥已脱敏]',
    k2: '[私钥已脱敏]',
    ok: true,
  })

  // P2-2：Markdown 代码围栏后的正常正文不得被吞噬
  const fenced = `\`\`\`text\n${H}\nMIIEFENCE\n\`\`\`\nPlease help fix this`
  assert.equal(maskSecrets(fenced), '```text\n[私钥已脱敏]\n```\nPlease help fix this')
})

test('红队回归 P1-1：compact 与 full 在 block/mask 下严格一致，跨 1200B/400B/maxStringBytes 零片段泄漏', () => {
  const run = (messages, contextMode, secretPolicy, redactBeforeSend = true) => prepareAdvisorOutbound(messages, {
    contextMode,
    secretPolicy,
    redactBeforeSend,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })

  // 1. content 跨越 1200B compact 截断点
  const contentCrossing = [
    { role: 'user', content: 'start' },
    { role: 'tool', name: 'grep', content: `${'x'.repeat(1185)} sk-1234567890abcdef1234` },
    { role: 'tool', name: 'read', content: 'r1' },
    { role: 'tool', name: 'read', content: 'r2' },
  ]
  assert.equal(run(contentCrossing, 'full', 'block').blocked, true)
  assert.equal(run(contentCrossing, 'compact', 'block').blocked, true)
  const compactContentMask = run(contentCrossing, 'compact', 'mask')
  assert.equal(compactContentMask.blocked, false)
  assert.ok(!compactContentMask.payloadText.includes('sk-1234567890'), 'compact+mask 不得残留 sk- 前缀')

  // 2. 裸 args 跨越 400B compact 截断点
  const rawArgsCrossing = [
    { role: 'user', content: 'start' },
    { role: 'tool', name: 'grep', args: `${'x'.repeat(390)} token=${SYNTHETIC_API_KEY_24}`, content: 'ok' },
    { role: 'tool', name: 'read', content: 'r1' },
    { role: 'tool', name: 'read', content: 'r2' },
  ]
  assert.equal(run(rawArgsCrossing, 'full', 'block').blocked, true)
  assert.equal(run(rawArgsCrossing, 'compact', 'block').blocked, true)
  const compactArgsMask = run(rawArgsCrossing, 'compact', 'mask')
  assert.equal(compactArgsMask.blocked, false)
  assert.ok(!compactArgsMask.payloadText.includes('abcdefg') && !compactArgsMask.payloadText.includes('abcdef1234'))

  // 3. 邮箱/长编号/路径跨越 1200B compact 截断点也不残留片段
  const piiCrossing = [
    { role: 'user', content: 'start' },
    { role: 'tool', name: 'grep', content: `${'x'.repeat(1190)} alice@secret.com` },
    { role: 'tool', name: 'read', content: 'r1' },
    { role: 'tool', name: 'read', content: 'r2' },
  ]
  const compactPiiMask = run(piiCrossing, 'compact', 'mask', true)
  assert.ok(!compactPiiMask.payloadText.includes('alice@'))

  // 4. sanitizeStructuredValue 的 maxStringBytes 跨边界凭据不残留前缀
  const nearCut = `${'x'.repeat(246)} sk-1234567890abcdef1234 ${'y'.repeat(500)}`
  const clipped = sanitizeStructuredValue({ body: nearCut }, { mask: true, scrub: true, maxStringBytes: 256 })
  assert.ok(!clipped.body.includes('sk-123456'), `跨 maxStringBytes 不得残留凭据前缀: ${clipped.body}`)
  assert.ok(clipped.body.includes('[truncated]'))
})

test('红队回归 P1-2：含 JSON 反斜杠/转义引号/Unicode 转义的口令全检出并精确打码', () => {
  const cases = [
    ['json-backslash', String.raw`{"password":"abcde\\fghijklmnop"}`, '{"password":"[凭据已脱敏]"}'],
    ['json-escaped-quote', String.raw`{"password":"abcde\"fghijklmnop"}`, '{"password":"[凭据已脱敏]"}'],
    ['json-unicode-escape', String.raw`{"password":"abcde\u0021fghijklmnop"}`, '{"password":"[凭据已脱敏]"}'],
    ['json-trailing-backslash', String.raw`{"password":"abcdefgh\\"}`, '{"password":"[凭据已脱敏]"}'],
    ['json-single-quote-in-double', '{"password":"abcde\'fghijklmnop"}', '{"password":"[凭据已脱敏]"}'],
    ['single-quoted-escape', String.raw`password='abcde\'fghijklmnop'`, "password='[凭据已脱敏]'"],
    [
      'double-escaped-json-backslash',
      '{\\"password\\":\\"abcde\\\\\\\\fghijklmnop\\",\\"other\\":\\"ok\\"}',
      '{\\"password\\":\\"[凭据已脱敏]\\",\\"other\\":\\"ok\\"}',
    ],
    [
      'double-escaped-json-quote',
      '{\\"password\\":\\"abcde\\\\\\"fghijklmnop\\",\\"other\\":\\"ok\\"}',
      '{\\"password\\":\\"[凭据已脱敏]\\",\\"other\\":\\"ok\\"}',
    ],
    [
      'double-escaped-trailing-slash',
      '{\\"password\\":\\"abcdefgh\\\\\\\\\\",\\"other\\":\\"ok\\"}',
      '{\\"password\\":\\"[凭据已脱敏]\\",\\"other\\":\\"ok\\"}',
    ],
  ]

  for (const [label, input, expected] of cases) {
    assert.deepEqual(scanHighConfidenceSecrets(input), ['assigned-credential'], `${label} 应命中 assigned-credential`)
    const masked = maskSecrets(input)
    assert.equal(masked, expected, `${label} 精确打码输出不符`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [], `${label} 打码后单源不变量应成立`)
  }

  // 端到端：content 中含反斜杠转义口令，block 拦截、mask 清除
  const escapedMsg = [{ role: 'user', content: String.raw`{"password":"abcde\\fghijklmnop"}` }]
  const e2eBlock = prepareAdvisorOutbound(escapedMsg, {
    contextMode: 'full',
    secretPolicy: 'block',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(e2eBlock.blocked, true)
  const e2eMask = prepareAdvisorOutbound(escapedMsg, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.ok(!e2eMask.payloadText.includes('fghijklmnop'))
  assert.ok(e2eMask.payloadText.includes('{"password":"[凭据已脱敏]"}'))
})

test('红队回归 P1-3/P2-3/P2-4：带空格路径、正斜杠 UNC、家目录 ~/ 与超长本地部分邮箱精确脱敏', () => {
  const winSpaceJson = JSON.stringify({ path: 'C:\\Users\\Alice Smith\\migrate.py' })
  assert.equal(scrubText(winSpaceJson), '{"path":"[路径已省略]"}')
  assert.deepEqual(sanitizeStructuredValue(JSON.parse(winSpaceJson), { scrub: true }), { path: '[路径已省略]' })

  const winSpaceFilename = { path: 'C:\\Users\\Alice Smith\\My Document.docx' }
  assert.deepEqual(sanitizeStructuredValue(winSpaceFilename, { scrub: true }), { path: '[路径已省略]' })
  assert.equal(scrubText(JSON.stringify(winSpaceFilename)), '{"path":"[路径已省略]"}')

  const posixSpaceJson = JSON.stringify({ path: '/Users/Alice Smith/My Project/app.js' })
  assert.equal(scrubText(posixSpaceJson), '{"path":"[路径已省略]"}')
  assert.deepEqual(sanitizeStructuredValue(JSON.parse(posixSpaceJson), { scrub: true }), { path: '[路径已省略]' })

  const exactScrubCases = [
    ['quoted-win-space-cmd', 'python "C:\\Users\\Alice Smith\\migrate.py" --dry-run', 'python "[路径已省略]" --dry-run'],
    ['unquoted-win-space-cmd', 'python C:\\Users\\Alice Smith\\migrate.py --dry-run', 'python [路径已省略] --dry-run'],
    ['escaped-posix-space', 'cat /Users/Alice\\ Smith/migrate.py', 'cat [路径已省略]'],
    ['slash-unc', '//fileserver/share/team/secret.docx', '[路径已省略]'],
    ['slash-unc-space', '//fileserver/My Share/team/secret.docx', '[路径已省略]'],
    ['tilde-posix', '~/project/secret.txt', '[路径已省略]'],
    ['tilde-space-quoted', '{"p":"~/My Project/secret.txt"}', '{"p":"[路径已省略]"}'],
    ['tilde-win', 'ls ~\\Documents\\secret.docx', 'ls [路径已省略]'],
    ['long-email-129', `${'a'.repeat(129)}@example.com`, '[邮箱已省略]'],
    ['long-email-500-period', `contact ${'a'.repeat(500)}@sub.example.com.`, 'contact [邮箱已省略].'],
    // 反向防误伤用例
    ['keep-https', 'https://example.com/a/b/c', 'https://example.com/a/b/c'],
    ['keep-js-comment', '// comment about foo/bar/baz', '// comment about foo/bar/baz'],
    ['keep-prose-after-path', 'see /home/user/proj now', 'see [路径已省略] now'],
    ['keep-and-or', 'check /home/alice/app and/or tests', 'check [路径已省略] and/or tests'],
    ['keep-two-posix-paths', 'cp /home/alice/a.txt /home/bob/b.txt', 'cp [路径已省略] [路径已省略]'],
    ['keep-win-prose', 'C:\\Users\\Alice\\a.py is the file we edited', '[路径已省略] is the file we edited'],
    ['keep-json-escaped-quote-after-path', '{"msg":"/home/alice/a.txt said \\"hi\\""}', '{"msg":"[路径已省略] said \\"hi\\""}'],
  ]
  for (const [label, input, expected] of exactScrubCases) {
    assert.equal(scrubText(input), expected, `${label} 脱敏结果不符`)
  }
})

test('红队回归 P1-4/P2-1/P2-5：结构化长编号脱敏、*pwd 路径豁免与 JSON 文本长编号保持合法 JSON', () => {
  // P1-4：结构化数字/BigInt 长编号脱敏，保留时间戳/小数/短整数原类型
  const argsData = {
    id: 110101199001011234n,
    card: 6222021234567890123n,
    phone: 13800138000,
    tsMs: 1735689600123,
    tsSec: 1735689600,
    pi: 3.141592653589793,
    small: 42n,
  }
  assert.deepEqual(sanitizeStructuredValue(argsData, { scrub: true }), {
    id: '[编号已省略]',
    card: '[编号已省略]',
    phone: '[编号已省略]',
    tsMs: 1735689600123,
    tsSec: 1735689600,
    pi: 3.141592653589793,
    small: 42n,
  })
  assert.deepEqual(sanitizeStructuredValue({ id: 110101199001011234n }, { scrub: false }), {
    id: 110101199001011234n,
  })

  // P2-1：db_pwd / database_pwd 等所有以 pwd 结尾的键在路径值时不误判为凭据，非路径值仍拦截打码
  assert.deepEqual(scanStructuredSecrets({ db_pwd: '/fake/path', database_pwd: 'C:\\Users\\Alice\\db', projectPwd: '~/proj' }), [])
  assert.deepEqual(sanitizeStructuredValue({ db_pwd: '/fake/path' }), { db_pwd: '/fake/path' })
  assert.deepEqual(scanHighConfidenceSecrets('{"db_pwd":"/fake/path"}'), [])
  assert.equal(maskSecrets('db_pwd=/fake/path'), 'db_pwd=/fake/path')
  assert.deepEqual(scanStructuredSecrets({ db_pwd: 'hunter2hunter2' }), ['assigned-credential'])
  assert.deepEqual(sanitizeStructuredValue({ db_pwd: 'hunter2hunter2' }), { db_pwd: '[凭据已脱敏]' })

  const dbPwdOut = prepareAdvisorOutbound(
    [{ role: 'tool', name: 'bash', argsData: { db_pwd: '/fake/path' }, content: 'ok' }],
    {
      contextMode: 'full',
      secretPolicy: 'block',
      redactBeforeSend: true,
      maxConversationBytes: 120_000,
      maxOutputTokens: 2048,
      phase: 'final',
      advisorMode: 'review',
    },
  )
  assert.equal(dbPwdOut.blocked, false)

  // P2-5：long-number 作用于 JSON 文本时替换为合法 JSON 字符串，且不破坏普通文本与浮点数
  const jsonNumberCases = [
    ['obj-num', '{"card":6222021234567890123}', { card: '[编号已省略]' }],
    ['obj-neg-num', '{"card":-6222021234567890123}', { card: '[编号已省略]' }],
    ['arr-nums', '{"cards":[6222021234567890123, 13800138000, 42]}', { cards: ['[编号已省略]', '[编号已省略]', 42] }],
    ['top-arr', '[6222021234567890123]', ['[编号已省略]']],
    ['already-quoted', '{"card":"6222021234567890123"}', { card: '[编号已省略]' }],
    ['inside-json-string-brackets', '{"a":"items: [6222021234567890123]"}', { a: 'items: [[编号已省略]]' }],
    ['inside-json-string-escaped-key', '{"a":"say \\"k\\": 6222021234567890123, ok"}', { a: 'say "k": [编号已省略], ok' }],
    ['float-preserved', '{"pi":3.141592653589793}', { pi: 3.141592653589793 }],
  ]
  for (const [label, input, expectedObj] of jsonNumberCases) {
    const out = scrubText(input)
    assert.deepEqual(JSON.parse(out), expectedObj, `${label} 输出应为合法 JSON 且值精确匹配：${out}`)
  }
  assert.equal(scrubText('numbers: 1, 13800138000, 2'), 'numbers: 1, [编号已省略], 2')
})

test('红队回归 P2-6：对抗输入近似线性扩展（30KB vs 120KB 无二次方退化）', () => {
  const measure = fn => {
    // 预热一次降低 JIT 抖动，再取 3 次中位数。
    fn()
    const samples = []
    for (let i = 0; i < 3; i += 1) {
      const t0 = performance.now()
      fn()
      samples.push(performance.now() - t0)
    }
    samples.sort((a, b) => a - b)
    return samples[1]
  }

  const generators = [
    ['unseparated', n => 'a'.repeat(n)],
    ['quote-backslash', n => '\\"'.repeat(n / 2)],
    ['dot-email-fail', n => 'a.'.repeat(n / 2)],
    ['space-path-fail', n => `C:\\${'a '.repeat(n / 2)}`],
    ['posix-space-path-fail', n => `/home/${'a '.repeat(n / 2)}`],
    ['dsn-at-fail', n => `postgres://user:${'@'.repeat(n)}`],
  ]
  for (const [label, make] of generators) {
    const s30 = make(30_000)
    const s120 = make(120_000)
    const t30 = measure(() => {
      scanHighConfidenceSecrets(s30)
      maskSecrets(s30)
      scrubText(s30)
    })
    const t120 = measure(() => {
      scanHighConfidenceSecrets(s120)
      maskSecrets(s120)
      scrubText(s120)
    })
    // 4 倍输入长度的线性扩展应远低于 16 倍（二次方），并设保守绝对兜底上限避免并发跑全量测试时短基准抖动假红。
    assert.ok(
      t120 < Math.max(t30 * 12, 200),
      `${label} 疑似非线性退化：30KB=${t30.toFixed(2)}ms, 120KB=${t120.toFixed(2)}ms`,
    )
  }

  // 3,000 个 BEGIN（单行 JSON 与多行、无 END 与末尾 1 个 END）均须在线性时间内安全终止
  const H = SYNTHETIC_PEM_RSA_HEADER
  const multiBegins = `${H}\n`.repeat(3000)
  const jsonBegins = `[${Array.from({ length: 3000 }, () => `"${H}"`).join(',')}]`
  const tPem = measure(() => {
    const m1 = maskSecrets(multiBegins)
    assert.deepEqual(scanHighConfidenceSecrets(m1), [])
    const m2 = maskSecrets(jsonBegins)
    assert.deepEqual(scanHighConfidenceSecrets(m2), [])
    assert.equal(JSON.parse(m2).length, 3000)
    const m3 = maskSecrets(`${multiBegins}-----END RSA PRIVATE KEY-----`)
    assert.deepEqual(scanHighConfidenceSecrets(m3), [])
  })
  assert.ok(tPem < 600, `3,000 个 BEGIN 对抗集耗时应 <600ms，实测 ${tPem.toFixed(2)}ms`)
})

test('复审回归 4.1：超长引号凭据在 maxStringBytes / full / compact 截断路径零前缀泄漏', () => {
  const longSecret = 'S'.repeat(4000)
  const makeMsg = prefix => ([
    { role: 'user', content: '检查请求体' },
    { role: 'tool', name: 'read', argsData: { body: `${prefix}{"password":"${longSecret}"}` }, content: 'ok' },
    { role: 'tool', name: 'read', content: 'r1' },
    { role: 'tool', name: 'read', content: 'r2' },
  ])

  for (const contextMode of ['full', 'compact']) {
    for (const prefix of ['', 'A'.repeat(2500)]) {
      const masked = prepareAdvisorOutbound(makeMsg(prefix), {
        contextMode,
        secretPolicy: 'mask',
        redactBeforeSend: true,
        maxConversationBytes: 120_000,
        maxOutputTokens: 2048,
        phase: 'final',
        advisorMode: 'review',
      })
      assert.equal(masked.blocked, false, `${contextMode} mask 应放行`)
      assert.ok(!masked.payloadText.includes('SSSS'), `${contextMode} mask 不得泄漏长凭据前缀`)
      assert.deepEqual(scanHighConfidenceSecrets(masked.payloadText), [])

      const blocked = prepareAdvisorOutbound(makeMsg(prefix), {
        contextMode,
        secretPolicy: 'block',
        redactBeforeSend: true,
        maxConversationBytes: 120_000,
        maxOutputTokens: 2048,
        phase: 'final',
        advisorMode: 'review',
      })
      assert.equal(blocked.blocked, true, `${contextMode} block 应整包拦截`)
    }
  }

  for (const maxStringBytes of [128, 1024, 3024, 3536]) {
    const cleaned = sanitizeStructuredValue(
      { body: `{"password":"${longSecret}"}` },
      { mask: true, scrub: true, maxStringBytes },
    )
    assert.equal(cleaned.body, '{"password":"[凭据已脱敏]"}', `maxStringBytes=${maxStringBytes} 应精确打码且零泄漏`)
  }
})

test('复审回归 4.2 & 4.6：正常代码表达式与常见占位符不误伤，真实凭据仍全检出', () => {
  const benignCodeLines = [
    'const token = getToken()',
    'export const GITHUB_TOKEN = process.env.GITHUB_TOKEN',
    'const password = generatePassword()',
    "api_key = os.environ['API_KEY']",
    "const secret = config.get('secret')",
    "const apiKey = process.env.API_KEY || 'none'",
    "const token = localStorage.getItem('token')",
    'token = request.headers.authorization',
    'const token = req.cookies.token',
    "password = document.getElementById('password').value",
    'password: z.string().min(8)',
    'const token = req?.headers?.authorization',
    'const token = defaultAuthToken',
    'const password = getPasswordV2()',
    'const token = "CHANGE_ME"',
    'const token = "REPLACE_ME"',
    'const token = "$PASSWORD"',
    'const token = "%PASSWORD%"',
    'const token = "{{ API_TOKEN }}"',
    'const token = "<YOUR_SECRET>"',
    'const token = "NOT_SET"',
    'const token = "TODO"',
  ]
  for (const line of benignCodeLines) {
    assert.deepEqual(scanHighConfidenceSecrets(line), [], `不应误报：${line}`)
    assert.equal(maskSecrets(line), line, `不应误改：${line}`)
    const outBlock = prepareAdvisorOutbound([{ role: 'user', content: line }], {
      contextMode: 'full',
      secretPolicy: 'block',
      redactBeforeSend: true,
      maxConversationBytes: 120_000,
      maxOutputTokens: 2048,
      phase: 'final',
      advisorMode: 'review',
    })
    assert.equal(outBlock.blocked, false, `block 模式不应误拦正常代码：${line}`)
    const outMask = prepareAdvisorOutbound([{ role: 'user', content: line }], {
      contextMode: 'full',
      secretPolicy: 'mask',
      redactBeforeSend: true,
      maxConversationBytes: 120_000,
      maxOutputTokens: 2048,
      phase: 'final',
      advisorMode: 'review',
    })
    assert.ok(outMask.payloadText.includes(line), `mask 模式不应改写正常代码：${line}`)
  }

  // 反向安全断言：真实裸凭据、带引号纯字母口令、混合大小写含数字 `$` 口令仍须拦截并打码
  const realSecrets = [
    ['bare-alnum-token', `token=${SYNTHETIC_API_KEY_24}`, SYNTHETIC_API_KEY_24],
    ['bare-dotted-opaque', `token=${SYNTHETIC_OPAQUE_TOKEN}`, 'a9f3e2c8b7d64109f2a3'],
    ['quoted-alpha-pass', 'const password = "supersecretpassword"', 'supersecretpassword'],
    ['dollar-mixed-pass', 'const token = "$MyP4ssw0rd99"', '$MyP4ssw0rd99'],
  ]
  for (const [label, sample, secret] of realSecrets) {
    assert.ok(scanHighConfidenceSecrets(sample).length > 0, `${label} 应命中扫描`)
    const masked = maskSecrets(sample)
    assert.ok(!masked.includes(secret), `${label} 不得泄漏原值：${masked}`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [], `${label} 单源不变量应成立`)
  }
})

test('复审回归 4.3/4.4/4.5/4.7/4.8/4.9：无引号 POSIX 空格路径、PEM 切分、长 JSON 数组、键后缀、DSN 特殊口令与 __proto__', () => {
  // 4.3：无引号 POSIX 路径与 ~/ 路径含空格精确脱敏，同时保留防误伤边界
  const posixSpaceCases = [
    ['cat-home-space', 'cat /home/alice/my project/src/index.ts', 'cat [路径已省略]'],
    ['file-uri-space', 'file:///home/user/my project/file.txt', 'file://[路径已省略]'],
    ['tilde-space', 'cat ~/my project/file.txt', 'cat [路径已省略]'],
    ['multi-space-dirs', 'cat /Users/Alice Smith/My Project/sub dir/app.js --flag', 'cat [路径已省略] --flag'],
    ['two-spaced-paths', 'cat /home/alice/my project/a.txt && ls /home/bob/other dir/b.txt', 'cat [路径已省略] && ls [路径已省略]'],
    ['paren-second-path', 'see /home/alice/a.txt (/home/bob/b.txt)', 'see [路径已省略] ([路径已省略])'],
    ['bare-tilde-keep', 'cd ~/ && ls', 'cd ~/ && ls'],
  ]
  for (const [label, input, expected] of posixSpaceCases) {
    assert.equal(scrubText(input), expected, `${label} 脱敏输出不符`)
  }

  // 4.4：截断 PEM 被空行/围栏/标题/diff 切分后仍不泄漏 Base64 续段，而正常围栏后正文仍保留
  const H = SYNTHETIC_PEM_RSA_HEADER
  const splitPemCases = [
    ['blank-split', `${H}\nMIIEowIBAAKCAQEA\n\nASNBgkqhkiG9w0BAQEFAASCAn8\nTAIL`],
    ['fence-split', `${H}\nMIIEowIBAAKCAQEA\n\`\`\`\nASNBgkqhkiG9w0BAQEFAASCAn8\nTAIL`],
    ['tilde-fence-split', `${H}\nMIIEowIBAAKCAQEA\n~~~\nASNBgkqhkiG9w0BAQEFAASCAn8\nTAIL`],
    ['heading-split', `${H}\nMIIEowIBAAKCAQEA\n### fake\nASNBgkqhkiG9w0BAQEFAASCAn8\nTAIL`],
    ['diff-split', `${H}\nMIIEowIBAAKCAQEA\ndiff --git a b\nASNBgkqhkiG9w0BAQEFAASCAn8\nTAIL`],
  ]
  for (const [label, sample] of splitPemCases) {
    const masked = maskSecrets(sample)
    assert.equal(masked, '[私钥已脱敏]', `${label} 不得泄漏切分后的私钥正文：${masked}`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [])
  }
  assert.equal(
    maskSecrets(`${H}\nMIIEowIBAAKCAQEA\n\nASNBgkqhkiG9w0BAQEFAASCAn8\n\nPlease help fix this`),
    '[私钥已脱敏]\n\nPlease help fix this',
  )
  assert.equal(
    maskSecrets(`\`\`\`text\n${H}\nMIIEFENCE\n\`\`\`\nPlease help fix this`),
    '```text\n[私钥已脱敏]\n```\nPlease help fix this',
  )

  // 4.5：超长 JSON 数组（> 512 字符）中的长编号替换后仍为合法 JSON
  const longArrJson = `{"cards":[${Array.from({ length: 200 }, (_, i) => i).join(',')},6222021234567890123]}`
  const scrubbedLongArr = scrubText(longArrJson)
  const parsedLongArr = JSON.parse(scrubbedLongArr)
  assert.equal(parsedLongArr.cards.length, 201)
  assert.equal(parsedLongArr.cards[200], '[编号已省略]')

  const nestedLongArrJson = `{"groups":[{"id":1,"note":"a;b"},[${Array.from({ length: 500 }, (_, i) => i).join(',')},6222021234567890123,13800138000]]}`
  const parsedNestedLongArr = JSON.parse(scrubText(nestedLongArrJson))
  assert.equal(parsedNestedLongArr.groups[1][500], '[编号已省略]')
  assert.equal(parsedNestedLongArr.groups[1][501], '[编号已省略]')

  // 4.7：敏感键名后缀变体在结构化与文本两条路径全检出并打码
  for (const key of ['password_v2', 'apiKey2', 'token_v2', 'pwd2', 'password_prod', 'secretNew']) {
    assert.equal(isSensitiveArgKey(key), true, `应识别后缀敏感键 ${key}`)
    assert.ok(scanStructuredSecrets({ [key]: 'SuperSecretValue123!' }).includes('assigned-credential'))
    assert.deepEqual(sanitizeStructuredValue({ [key]: 'SuperSecretValue123!' }), { [key]: '[凭据已脱敏]' })
  }
  assert.deepEqual(scanHighConfidenceSecrets('password_v2=hunter2hunter2'), ['assigned-credential'])
  assert.equal(maskSecrets('password_v2=hunter2hunter2'), 'password_v2=[凭据已脱敏]')
  assert.equal(isSensitiveArgKey('pwd2', '/home/alice/proj'), false, '路径型 pwd2 不应误判')
  assert.equal(isSensitiveArgKey('pageToken2'), false, '非敏感分页键后缀不应误判')
  assert.equal(isSensitiveArgKey('maxTokens2'), false, '非敏感统计键后缀不应误判')

  // 4.8：DSN 口令含反斜杠或 @ 时全检出并精确打码
  const dsnCases = [
    ['backslash', 'postgres://user:pa\\ss@host/db', 'postgres://user:[凭据已脱敏]@host/db'],
    ['at-in-pass', 'postgresql://user:p@ssw0rd@host/db', 'postgresql://user:[凭据已脱敏]@host/db'],
    ['both-and-port', 'postgres://user:p@ss\\w0rd@host:5432/db', 'postgres://user:[凭据已脱敏]@host:5432/db'],
    ['json-backslash', String.raw`{"dsn":"postgres://user:pa\\ss@host/db"}`, '{"dsn":"postgres://user:[凭据已脱敏]@host/db"}'],
    ['json-at', '{"dsn":"postgresql://user:p@ssw0rd@host/db"}', '{"dsn":"postgresql://user:[凭据已脱敏]@host/db"}'],
  ]
  for (const [label, input, expected] of dsnCases) {
    assert.deepEqual(scanHighConfidenceSecrets(input), ['dsn-password'], `${label} 应命中 dsn-password`)
    const masked = maskSecrets(input)
    assert.equal(masked, expected, `${label} 打码结果不符`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [], `${label} 单源不变量应成立`)
  }
  assert.deepEqual(scanHighConfidenceSecrets('https://example.com:8080/user@example.com'), [])

  // 4.9：__proto__ 自有键完整保留且子树脱敏、不污染原型
  const protoObj = JSON.parse(`{"password":"__proto__","__proto__":{"secret":"${SYNTHETIC_SK_TOKEN}"}}`)
  const protoCleaned = sanitizeStructuredValue(protoObj, { mask: true, scrub: true })
  assert.equal(Object.getPrototypeOf(protoCleaned), Object.prototype)
  assert.equal(Object.prototype.hasOwnProperty.call(protoCleaned, '__proto__'), true)
  assert.equal(
    JSON.stringify(protoCleaned),
    '{"password":"[凭据已脱敏]","__proto__":{"secret":"[凭据已脱敏]"}}',
  )
})

test('终审回归 P0-1：buildConversation 预截断（2KB rawArgs / 24KB content）在 8 策略组合下零半截凭据泄漏', () => {
  const secretTail = 'S'.repeat(64)
  const rawArg = `{"password":"${'A'.repeat(1970)}${secretTail}"} trailing-non-json`
  assert.deepEqual(scanHighConfidenceSecrets(rawArg), ['assigned-credential'])

  const longContent = `${'A'.repeat(23980)} password="${secretTail}"`
  assert.deepEqual(scanHighConfidenceSecrets(longContent), ['assigned-credential'])

  const rawArgEvents = [
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '排查' }] } },
    { type: 'tool/call', seq: 2, data: { callId: 'c1', name: 'read', arguments: rawArg } },
    { type: 'tool/result', seq: 3, data: { message: { source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'ok' }] } } },
    { type: 'tool/call', seq: 4, data: { callId: 'c2', name: 'read', arguments: '{}' } },
    { type: 'tool/result', seq: 5, data: { message: { source: { kind: 'tool', callId: 'c2' }, content: [{ type: 'text', text: 'r1' }] } } },
    { type: 'tool/call', seq: 6, data: { callId: 'c3', name: 'read', arguments: '{}' } },
    { type: 'tool/result', seq: 7, data: { message: { source: { kind: 'tool', callId: 'c3' }, content: [{ type: 'text', text: 'r2' }] } } },
  ]
  const contentEventsList = [
    ['user-24kb', [
      { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: longContent }] } },
    ]],
    ['assistant-24kb', [
      { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] } },
      { type: 'assistant/message', seq: 2, data: { message: { content: [{ type: 'text', text: longContent }] } } },
    ]],
    ['tool-result-24kb', [
      { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] } },
      { type: 'tool/call', seq: 2, data: { callId: 't1', name: 'read', arguments: '{}' } },
      { type: 'tool/result', seq: 3, data: { message: { source: { kind: 'tool', callId: 't1' }, content: [{ type: 'text', text: longContent }] } } },
    ]],
    ['notice-24kb', [
      { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] } },
      { type: 'user/message', seq: 2, data: { source: { kind: 'webhook' }, content: [{ type: 'text', text: longContent }] } },
    ]],
  ]

  const allCases = [['raw-args-2kb', rawArgEvents], ...contentEventsList]
  for (const [label, events] of allCases) {
    const built = buildConversation(events)
    for (const secretPolicy of ['mask', 'block']) {
      for (const redactBeforeSend of [true, false]) {
        for (const contextMode of ['full', 'compact']) {
          const out = prepareAdvisorOutbound(built.messages, {
            contextMode,
            secretPolicy,
            redactBeforeSend,
            maxConversationBytes: 120_000,
            maxOutputTokens: 2048,
            phase: 'final',
            advisorMode: 'review',
          })
          const tag = `${label} [${secretPolicy}/${redactBeforeSend}/${contextMode}]`
          if (secretPolicy === 'block') {
            assert.equal(out.blocked, true, `${tag} 必须整包拦截`)
          } else {
            assert.equal(out.blocked, false, `${tag} mask 模式应放行`)
            assert.ok(!out.payloadText.includes('SSSSSSSS'), `${tag} 不得残留任何连续秘密片段`)
            assert.deepEqual(scanHighConfidenceSecrets(out.payloadText), [], `${tag} 净化后单源不变量应成立`)
          }
        }
      }
    }
  }
})

test('终审回归 P0-2/P0-3/P1-1/P1-2：your_ 白名单收窄、纯字母裸口令、DSN \\n/\\r 与 toJSON/TOCTOU 防护', () => {
  const SK = 'sk-1234567890abcdef1234'

  // P0-2：真实口令不得借 your_ 或模板壳绕过，标准占位短语仍放行
  const bypassSecrets = [
    'password="your_S3cureRealPass99"',
    'password="YOUR_S3cureRealPass99"',
    'password="your_real_secret_pass"',
    'password="${S3cureRealPass99}"',
    'password="<S3cureRealPass99>"',
  ]
  for (const sample of bypassSecrets) {
    assert.ok(scanHighConfidenceSecrets(sample).length > 0, `必须命中扫描：${sample}`)
    const masked = maskSecrets(sample)
    assert.ok(masked.includes('[凭据已脱敏]'), `必须打码：${sample} -> ${masked}`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [])
  }
  assert.deepEqual(scanStructuredSecrets({ password: 'your_S3cureRealPass99' }), ['assigned-credential'])
  assert.deepEqual(sanitizeStructuredValue({ password: 'your_S3cureRealPass99' }), { password: '[凭据已脱敏]' })
  for (const okPlaceholder of ['YOUR_API_KEY', 'your_token_here', '${OPENAI_API_KEY}', '<YOUR_TOKEN>', '%PASSWORD%', '$PASSWORD']) {
    assert.deepEqual(scanStructuredSecrets({ password: okPlaceholder }), [], `合法占位符不应误拦：${okPlaceholder}`)
    assert.deepEqual(sanitizeStructuredValue({ password: okPlaceholder }), { password: okPlaceholder })
  }

  // P0-3 & 四轮 P2：.env / INI / YAML / Shell（含 local/readonly）/ .properties 点分键 / Query 中的纯字母与点分裸口令必须拦截打码；明确代码语法仍保留
  const bareAlphaSecrets = [
    ['dotenv', 'password=supersecretpassword', 'supersecretpassword'],
    ['ini-spaces', 'password = supersecretpassword', 'supersecretpassword'],
    ['yaml', 'password: supersecretpassword', 'supersecretpassword'],
    ['shell-export', 'export PASSWORD=supersecretpassword', 'supersecretpassword'],
    ['shell-local-upper', 'local PASSWORD=supersecretpassword', 'supersecretpassword'],
    ['shell-local-lower', 'local password=supersecretpassword', 'supersecretpassword'],
    ['shell-readonly-upper', 'readonly PASSWORD=supersecretpassword', 'supersecretpassword'],
    ['shell-readonly-lower', 'readonly password=supersecretpassword', 'supersecretpassword'],
    ['props-user', 'user.password=supersecretpassword', 'supersecretpassword'],
    ['props-config', 'config.password=supersecretpassword', 'supersecretpassword'],
    ['props-session', 'session.token=supersecrettoken', 'supersecrettoken'],
    ['props-dotted-val', 'user.password=alpha.beta.gamma', 'alpha.beta.gamma'],
    ['url-query', 'GET https://api.example.com/v1?token=supersecrettoken', 'supersecrettoken'],
  ]
  for (const [label, sample, secret] of bareAlphaSecrets) {
    assert.deepEqual(scanHighConfidenceSecrets(sample), ['assigned-credential'], `${label} 应命中扫描`)
    const masked = maskSecrets(sample)
    assert.ok(!masked.includes(secret), `${label} 不得残留明文：${masked}`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [])
    for (const secretPolicy of ['mask', 'block']) {
      const out = prepareAdvisorOutbound([{ role: 'user', content: sample }], {
        contextMode: 'full',
        secretPolicy,
        redactBeforeSend: true,
        maxConversationBytes: 120_000,
        maxOutputTokens: 2048,
        phase: 'final',
        advisorMode: 'review',
      })
      if (secretPolicy === 'block') {
        assert.equal(out.blocked, true, `${label} block 应拦截`)
      } else {
        assert.equal(out.blocked, false)
        assert.ok(!out.payloadText.includes(secret), `${label} mask 外发不得残留明文`)
      }
    }
  }
  const codeBareKeep = [
    'const token = defaultAuthToken',
    'export const token = defaultAuthToken',
    'let password = currentPassword',
    'local password = someVar',
    'readonly password = defaultPassword',
    'public readonly token = incomingToken',
    'this.token = incomingToken',
    'this.password = incomingToken',
    'self.password = raw_password',
    'user.password = hashedPassword',
    'password: PasswordSchema | undefined',
  ]
  for (const line of codeBareKeep) {
    assert.deepEqual(scanHighConfidenceSecrets(line), [], `正常代码不应误报：${line}`)
    assert.equal(maskSecrets(line), line, `正常代码不应误改：${line}`)
  }

  // P1-1：裸 DSN 含 \n / \r 两字符序列全检出打码，同时 JSON 跨行日志保持合法且不吞下一行
  const dsnEscCases = [
    ['raw-bs-n', 'postgres://user:pa\\nss@host/db', 'postgres://user:[凭据已脱敏]@host/db'],
    ['raw-bs-r', 'postgres://user:pa\\rss@host/db', 'postgres://user:[凭据已脱敏]@host/db'],
    ['quoted-shell-bs-n', 'echo "postgres://user:pa\\nss@host/db"', 'echo "postgres://user:[凭据已脱敏]@host/db"'],
    ['raw-at-and-bs-n', 'postgres://user:p@ss\\nw0rd@host:5432/db', 'postgres://user:[凭据已脱敏]@host:5432/db'],
    ['json-double-bs-n', String.raw`{"dsn":"postgres://user:pa\\nss@host/db"}`, '{"dsn":"postgres://user:[凭据已脱敏]@host/db"}'],
    ['json-multiline-log', String.raw`{"log":"postgres://user:pass1234@host\nalice@example.com"}`, String.raw`{"log":"postgres://user:[凭据已脱敏]@host\nalice@example.com"}`],
  ]
  for (const [label, input, expected] of dsnEscCases) {
    assert.deepEqual(scanHighConfidenceSecrets(input), ['dsn-password'], `${label} 应命中 dsn-password`)
    const masked = maskSecrets(input)
    assert.equal(masked, expected, `${label} 打码输出不符`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [])
  }
  assert.deepEqual(JSON.parse(maskSecrets(String.raw`{"log":"postgres://user:pass1234@host\nalice@example.com"}`)), {
    log: 'postgres://user:[凭据已脱敏]@host\nalice@example.com',
  })

  // P1-2：自有 toJSON、原型继承 toJSON 与 TOCTOU getter 在 8 策略组合下均零秘密泄漏
  const ownToJson = { safe: 'ok', toJSON() { return { token: SK } } }
  class CustomArg {
    constructor() { this.safe = 'ok' }
    toJSON() { return { token: SK } }
  }
  const protoToJson = new CustomArg()

  for (const [label, argObj] of [['own-toJSON', ownToJson], ['proto-toJSON', protoToJson]]) {
    const built = buildConversation([
      { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: label }] } },
      { type: 'tool/call', seq: 2, data: { callId: 'c1', name: 'http', arguments: argObj } },
      { type: 'tool/result', seq: 3, data: { message: { source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'ok' }] } } },
    ])
    assert.ok(!String(built.messages[1].args ?? '').includes(SK), `${label} 在 buildConversation 阶段也不得触发 toJSON`)
    for (const secretPolicy of ['mask', 'block']) {
      for (const redactBeforeSend of [true, false]) {
        for (const contextMode of ['full', 'compact']) {
          const out = prepareAdvisorOutbound(built.messages, {
            contextMode,
            secretPolicy,
            redactBeforeSend,
            maxConversationBytes: 120_000,
            maxOutputTokens: 2048,
            phase: 'final',
            advisorMode: 'review',
          })
          assert.equal(out.blocked, false)
          assert.ok(!out.payloadText.includes(SK), `${label} [${secretPolicy}/${redactBeforeSend}/${contextMode}] 绝不得借 toJSON 泄漏秘密`)
          assert.ok(out.payloadText.includes('"safe":"ok"'))
        }
      }
    }
  }

  // TOCTOU getter：snapshotStructuredArgs 只读取一次属性，扫描与脱敏看到一致快照
  let reads = 0
  const toctouArg = {
    get a() {
      reads += 1
      return reads === 1 ? 'benign' : SK
    },
  }
  const toctouOut = prepareAdvisorOutbound(
    [{ role: 'tool', name: 'http', argsData: toctouArg, content: 'ok' }],
    {
      contextMode: 'full',
      secretPolicy: 'block',
      redactBeforeSend: true,
      maxConversationBytes: 120_000,
      maxOutputTokens: 2048,
      phase: 'final',
      advisorMode: 'review',
    },
  )
  assert.equal(reads, 1, 'getter 在单次外发管线内最多只应读取一次，消除 TOCTOU')
  assert.equal(toctouOut.blocked, false)
  assert.ok(!toctouOut.payloadText.includes(SK))
})

test('安全审查回归 #1：带空格/非 ASCII/重音/emoji/反引号口令与文本 vs 结构化同值同判', () => {
  const secretValues = [
    ['spaced-passphrase', 'correct horse battery staple'],
    ['cjk-digits', '合成口令甲乙丙丁123'],
    ['cjk-spaced', '合成 口令 甲乙丙丁 123'],
    ['accented', 'café_résumé_über_99'],
    ['emoji', '🔑🔐secret-emoji-99'],
    ['mixed-symbols', 'P@ss w0rd! #2026'],
  ]
  for (const [label, val] of secretValues) {
    const structObj = { password: val }
    const jsonText = JSON.stringify(structObj)
    const singleQuoted = `password='${val}'`
    const backtickQuoted = `password=\`${val}\``

    // 结构化通道
    assert.ok(scanStructuredSecrets(structObj).includes('assigned-credential'), `结构化 scan 应命中 ${label}`)
    assert.deepEqual(sanitizeStructuredValue(structObj), { password: '[凭据已脱敏]' }, `结构化 mask 应脱敏 ${label}`)

    // 文本通道（JSON 双引号 / 单引号 / 反引号）与结构化同判
    for (const [fmt, sample] of [['json', jsonText], ['single', singleQuoted], ['backtick', backtickQuoted]]) {
      assert.ok(scanHighConfidenceSecrets(sample).length > 0, `${label}/${fmt} 文本 scan 应命中`)
      const masked = maskSecrets(sample)
      assert.ok(!masked.includes(val), `${label}/${fmt} 文本 mask 不得残留明文: ${masked}`)
      assert.ok(masked.includes('[凭据已脱敏]'), `${label}/${fmt} 应写入占位符`)
      assert.deepEqual(scanHighConfidenceSecrets(masked), [], `${label}/${fmt} 脱敏后应满足单源不变量`)

      const outBlock = prepareAdvisorOutbound([{ role: 'user', content: sample }], {
        contextMode: 'full',
        secretPolicy: 'block',
        redactBeforeSend: true,
        maxConversationBytes: 120_000,
        maxOutputTokens: 2048,
        phase: 'final',
        advisorMode: 'review',
      })
      assert.equal(outBlock.blocked, true, `${label}/${fmt} block 必须拦截`)
    }
  }

  // 裸值非 ASCII（含中文、重音、emoji）停在中文标点前
  for (const [label, sample, secret, expected] of [
    ['bare-cjk', 'password=合成口令甲乙丙丁123，请保密', '合成口令甲乙丙丁123', 'password=[凭据已脱敏]，请保密'],
    ['bare-accent', 'password=café_résumé_99', 'café_résumé_99', 'password=[凭据已脱敏]'],
    ['bare-emoji', 'password=🔑🔐secret1234', '🔑🔐secret1234', 'password=[凭据已脱敏]'],
  ]) {
    assert.deepEqual(scanHighConfidenceSecrets(sample), ['assigned-credential'], `${label} 裸值应命中`)
    assert.equal(maskSecrets(sample), expected, `${label} 裸值应精确脱敏`)
    assert.deepEqual(scanHighConfidenceSecrets(maskSecrets(sample)), [])
  }

  // 良性对照：文本与结构化同判不误伤
  const benignPairs = [
    ['password', 'YOUR_PASSWORD'],
    ['password', '${DB_PASSWORD}'],
    ['password', 'disabled'],
    ['auth', 'oauth2'],
    ['auth', 'basic'],
    ['auth', 'scram-sha-256'],
  ]
  for (const [k, v] of benignPairs) {
    assert.deepEqual(scanStructuredSecrets({ [k]: v }), [], `结构化良性不应误报 ${k}=${v}`)
    assert.deepEqual(sanitizeStructuredValue({ [k]: v }), { [k]: v }, `结构化良性不应误改 ${k}=${v}`)
    assert.deepEqual(scanHighConfidenceSecrets(`${k}: ${v}`), [], `文本良性不应误报 ${k}: ${v}`)
    assert.equal(maskSecrets(`${k}: ${v}`), `${k}: ${v}`, `文本良性不应误改 ${k}: ${v}`)
  }
})

test('安全审查回归 #2：DSN 空用户名与通用 scheme://userinfo@ 形态（不经 scrub 保留主机名，排除无 authority 形态）', () => {
  const cases = [
    ['redis-empty-user', 'redis://:secretpass123@redis.internal:6379/0', 'redis://:[凭据已脱敏]@redis.internal:6379/0', 'redis.internal:6379'],
    ['ws-pass', 'ws://alice:wsSecret999@ws.example.com/stream', 'ws://alice:[凭据已脱敏]@ws.example.com/stream', 'ws.example.com'],
    ['wss-empty-user', 'wss://:wsSecret999@wss.example.com/stream', 'wss://:[凭据已脱敏]@wss.example.com/stream', 'wss.example.com'],
    ['nats-pass', 'nats://svc:natsPass888@nats.internal:4222', 'nats://svc:[凭据已脱敏]@nats.internal:4222', 'nats.internal:4222'],
    ['ldap-pass', 'ldap://cn=admin:ldapPass777@ldap.corp.local:389', 'ldap://cn=admin:[凭据已脱敏]@ldap.corp.local:389', 'ldap.corp.local:389'],
    ['ssh-pass', 'ssh://deploy:sshPass666@10.20.30.40:22', 'ssh://deploy:[凭据已脱敏]@10.20.30.40:22', '10.20.30.40:22'],
  ]
  for (const [label, input, expected, host] of cases) {
    assert.deepEqual(scanHighConfidenceSecrets(input), ['dsn-password'], `${label} 应命中 dsn-password`)
    const masked = maskSecrets(input)
    assert.equal(masked, expected, `${label} 仅经 maskSecrets 须打码且保留主机名`)
    assert.ok(masked.includes(host), `${label} 须保留主机名 ${host}`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [], `${label} 单源不变量应成立`)
  }
  // 排除 mailto 等无 authority 形态
  assert.deepEqual(scanHighConfidenceSecrets('mailto:user:pass1234@example.com'), [])
  assert.deepEqual(scanHighConfidenceSecrets('mailto://user:pass1234@example.com'), [])
  assert.deepEqual(scanHighConfidenceSecrets('redis://redis.internal:6379/0'), [])
})

test('安全审查回归 #7：全角冒号、Unicode 转义键、Authorization: Token、无 = Cookie 与 pass/auth/credential/sessionId 长值', () => {
  // 全角冒号
  assert.deepEqual(scanHighConfidenceSecrets('密码：合成口令甲乙丙丁123'), ['assigned-credential'])
  assert.equal(maskSecrets('密码：合成口令甲乙丙丁123'), '密码：[凭据已脱敏]')
  assert.deepEqual(scanHighConfidenceSecrets('密码：请不要把凭据硬编码在源码里'), [])

  // Unicode 转义键
  const uniJson = String.raw`{"pass\u0077ord":"correct horse battery staple","ok":1}`
  assert.deepEqual(scanHighConfidenceSecrets(uniJson), ['assigned-credential'])
  assert.equal(maskSecrets(uniJson), String.raw`{"pass\u0077ord":"[凭据已脱敏]","ok":1}`)
  assert.deepEqual(scanHighConfidenceSecrets(maskSecrets(uniJson)), [])

  // Authorization: Token
  const authTok = 'Authorization: Token 9944b09199c62bcf9418ad846dd0e4bbdfc6ee4b'
  assert.ok(scanHighConfidenceSecrets(authTok).length > 0)
  assert.equal(maskSecrets(authTok), 'Authorization: Token [凭据已脱敏]')
  assert.deepEqual(scanHighConfidenceSecrets(maskSecrets(authTok)), [])

  // 无 = 的 Cookie
  const opaqueCookie = 'Cookie: opaqueSessionToken987654321'
  assert.ok(scanHighConfidenceSecrets(opaqueCookie).length > 0)
  assert.equal(maskSecrets(opaqueCookie), 'Cookie: [凭据已脱敏]')
  assert.deepEqual(scanHighConfidenceSecrets(maskSecrets(opaqueCookie)), [])
  assert.deepEqual(scanHighConfidenceSecrets('Cookie: none'), [])

  // pass / auth / credential / sessionId 长值（文本与结构化共用键表，良性对照 auth: oauth2 不误伤）
  const longKeyCases = [
    ['pass', 'myPassSecret99'],
    ['auth', 'prod_auth_secret_9f8e7d6c'],
    ['credential', 'cred_live_9876543210ab'],
    ['sessionId', 'sid_9a8b7c6d5e4f3a2b'],
  ]
  for (const [k, v] of longKeyCases) {
    assert.ok(scanStructuredSecrets({ [k]: v }).includes('assigned-credential'), `结构化 ${k} 长值应命中`)
    assert.deepEqual(sanitizeStructuredValue({ [k]: v }), { [k]: '[凭据已脱敏]' }, `结构化 ${k} 长值应脱敏`)
    assert.ok(scanHighConfidenceSecrets(`${k}: ${v}`).includes('assigned-credential'), `文本 ${k} 长值应命中`)
    assert.equal(maskSecrets(`${k}: ${v}`), `${k}: [凭据已脱敏]`, `文本 ${k} 长值应脱敏`)
  }
  assert.deepEqual(scanHighConfidenceSecrets('auth: oauth2'), [])
  assert.equal(maskSecrets('auth: oauth2'), 'auth: oauth2')
  assert.deepEqual(scanStructuredSecrets({ auth: 'oauth2', pass: 630, sessionId: 's-1' }), [])
  assert.deepEqual(sanitizeStructuredValue({ auth: 'oauth2', pass: 630, sessionId: 's-1' }), {
    auth: 'oauth2',
    pass: 630,
    sessionId: 's-1',
  })
})

test('安全审查回归 #8/#9/#10：参数键名脱敏与冲突处理、扩展路径、相对路径、分组编号与国际化邮箱', () => {
  // #8：工具参数键名含路径/邮箱/编号/凭据时扫描与脱敏，并解决打码后键名冲突
  const keyObj = {
    '/Users/alice/a.txt': 'first',
    '/Users/bob/b.txt': 'second',
    'alice@example.com': 'mail',
    '13800138000': 'phone',
    'sk-1234567890abcdef1234': 'secret-in-key',
  }
  assert.ok(scanStructuredSecrets(keyObj).includes('openai-style-key'))
  const cleanedKeys = sanitizeStructuredValue(keyObj, { mask: true, scrub: true })
  assert.deepEqual(cleanedKeys, {
    '[路径已省略]': 'first',
    '[路径已省略]#2': 'second',
    '[邮箱已省略]': 'mail',
    '[编号已省略]': 'phone',
    '[凭据已脱敏]': 'secret-in-key',
  })

  // #9：扩展 POSIX 根表、环境变量路径、smb://、带主机 file://、明确前缀相对路径、结构化相对路径/裸文件名
  const pathCases = [
    ['data-root', 'cat /data/customer/dump.sql', 'cat [路径已省略]'],
    ['srv-root', 'ls /srv/www/app/config.yml', 'ls [路径已省略]'],
    ['volumes-root', 'open /Volumes/CorpDrive/plan.pdf', 'open [路径已省略]'],
    ['media-root', 'ls /media/usb/backup.tar', 'ls [路径已省略]'],
    ['storage-root', 'ls /storage/emulated/0/DCIM/a.jpg', 'ls [路径已省略]'],
    ['win-env', 'type %USERPROFILE%\\Documents\\secret.txt', 'type [路径已省略]'],
    ['posix-env', 'cat $HOME/projects/secret.env', 'cat [路径已省略]'],
    ['posix-env-brace', 'cat ${HOME}/projects/secret.env', 'cat [路径已省略]'],
    ['smb-uri', 'open smb://fileserver/finance/q4.xlsx', 'open [路径已省略]'],
    ['file-host-uri', 'open file://fileserver/share/secret.docx', 'open file://[路径已省略]'],
    ['explicit-rel-dot', 'cat ./secrets/prod.env', 'cat [路径已省略]'],
    ['explicit-rel-dotdot', 'cat ../private/client.csv', 'cat [路径已省略]'],
  ]
  for (const [label, input, expected] of pathCases) {
    assert.equal(scrubText(input), expected, `${label} 路径脱敏不符`)
  }
  assert.deepEqual(
    sanitizeStructuredValue({
      path: 'src/client/payroll.csv',
      filename: 'alice-tax-2025.pdf',
      dir: './secrets/keys',
      file: '/data/dump.sql',
    }, { scrub: true }),
    {
      path: '[路径已省略].csv',
      filename: '[路径已省略].pdf',
      dir: '[路径已省略]',
      file: '[路径已省略]',
    },
  )

  // #10：分组编号、全角数字与国际化邮箱 + 良性对照（日期/剂量/版本号）
  assert.equal(scrubText('tel 138 0013 8000 and 138-0013-8000'), 'tel [编号已省略] and [编号已省略]')
  assert.equal(scrubText('全角 １３８００１３８０００ 与 １３８ ００１３ ８０００'), '全角 [编号已省略] 与 [编号已省略]')
  assert.equal(scrubText('id 110101 19900101 123X card 6222 0212 3456 7890'), 'id [编号已省略] card [编号已省略]')
  assert.equal(scrubText('card2 6222-0212-3456-7890-123'), 'card2 [编号已省略]')
  assert.equal(scrubText('mail alice＠example.com 张三@example.com alice@例子.中国'), 'mail [邮箱已省略] [邮箱已省略] [邮箱已省略]')
  assert.equal(scrubText('发给alice@example.com吧'), '发给[邮箱已省略]吧')

  const benignNumbers = [
    'date 2026-12-13 09:17:51',
    'dose 500 mg, range 10-20 mg, 100-200-300',
    'version v0.10.0 and 1.2.3.4 and 2026.12.13',
  ]
  for (const text of benignNumbers) {
    assert.equal(scrubText(text), text, `良性数字不应误伤: ${text}`)
  }
})

test('复核回归 #2 & 良性状态词：Cookie 无 = 后跟属性、裸 Authorization 与全角冒号头全覆盖，token 状态词不误伤', () => {
  const secretHeaders = [
    ['cookie-opaque-with-path', 'Cookie: opaqueSessionToken987654321; Path=/; HttpOnly', 'Cookie: [凭据已脱敏]; Path=/; HttpOnly'],
    ['cookie-fullwidth-colon', 'Cookie：opaqueSessionToken987654321; Path=/', 'Cookie：[凭据已脱敏]; Path=/'],
    ['set-cookie-second-pair', 'Set-Cookie: a=1; session=realSecretValue987654; Path=/; Secure', 'Set-Cookie: a=1; [凭据已脱敏]; Path=/; Secure'],
    ['auth-bare-opaque', 'Authorization: opaqueDirectHeaderSecret9876', 'Authorization: [凭据已脱敏]'],
    ['auth-fullwidth-bare', 'Authorization：opaqueDirectHeaderSecret9876', 'Authorization：[凭据已脱敏]'],
    ['auth-fullwidth-token', 'Authorization：Token 9944b09199c62bcf9418ad846dd0e4bb', 'Authorization：Token [凭据已脱敏]'],
    ['auth-fullwidth-basic', 'Authorization：Basic dXNlcjpwYXNzMTIzNDU2', 'Authorization：Basic [凭据已脱敏]'],
  ]
  for (const [label, input, expected] of secretHeaders) {
    assert.ok(scanHighConfidenceSecrets(input).length > 0, `${label} scan 不得漏检`)
    const masked = maskSecrets(input)
    assert.equal(masked, expected, `${label} mask 结果不符`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [], `${label} 打码后不得再命中`)
  }

  // 良性状态词：token: negative/positive/required 不打码也不阻断
  for (const benign of [
    'token: negative',
    'token: positive',
    'token: required',
    '{"token":"negative","status":"positive","auth":"required"}',
    'Cookie: none; Path=/',
    'Authorization: none',
  ]) {
    assert.deepEqual(scanHighConfidenceSecrets(benign), [], `良性状态词不应被判高置信: ${benign}`)
    assert.equal(maskSecrets(benign), benign, `良性状态词不应被误打码: ${benign}`)
  }
})

test('回归 #40：未闭合引号 + 26–28 个 \\uXXXX 的凭据脱敏在毫秒级完成，普通键不误扫', () => {
  const TIME_LIMIT_MS = 100
  const measureMask = input => {
    const startedAt = performance.now()
    const output = maskSecrets(input)
    return { output, elapsedMs: performance.now() - startedAt }
  }
  const cases = []
  for (const n of [26, 27, 28]) {
    const escapes = '\\u0041'.repeat(n)
    const closed = `"note":"${escapes}"`
    cases.push(
      {
        label: `普通键未闭合 n=${n}（UNICODE_KEY_DOUBLE_QUOTED_RE 外层误扫）`,
        input: `"k": "${escapes} ...`,
        expected: `"k": "${escapes} ...`,
      },
      {
        label: `普通键已闭合 n=${n}（回调拒绝但不得误伤）`,
        input: closed,
        expected: closed,
      },
      {
        label: `凭据键未闭合 n=${n}（ASSIGNED_DOUBLE_QUOTED_RE 共享值模式）`,
        input: `"password": "${escapes} ...`,
        expected: `"password": "${escapes} ...`,
      },
      {
        label: `name/value 正序未闭合 n=${n}（JSON_KV_PAIR_FORWARD_RE）`,
        input: `{"name":"password","value":"${escapes}`,
        expected: `{"name":"password","value":"${escapes}`,
      },
      {
        label: `value/name 逆序未闭合 n=${n}（JSON_KV_PAIR_REVERSE_RE）`,
        input: `{"value":"${escapes}`,
        expected: `{"value":"${escapes}`,
      },
    )
  }
  for (const { label, input, expected } of cases) {
    const { output, elapsedMs } = measureMask(input)
    assert.equal(output, expected, `${label} 输出不符`)
    assert.ok(
      elapsedMs < TIME_LIMIT_MS,
      `${label} 应毫秒级完成（<${TIME_LIMIT_MS}ms），实测 ${elapsedMs.toFixed(2)}ms`,
    )
  }

  // 合法闭合的 Unicode 转义值仍须正常脱敏（正序 / 逆序 / 直接赋值）。
  const escapes = '\\u0041'.repeat(8)
  assert.equal(
    maskSecrets(`{"name":"password","value":"${escapes}"}`),
    '{"name":"password","value":"[凭据已脱敏]"}',
  )
  assert.equal(
    maskSecrets(`{"value":"${escapes}","name":"password"}`),
    '{"value":"[凭据已脱敏]","name":"password"}',
  )
  assert.equal(maskSecrets(`"password": "${escapes}"`), '"password": "[凭据已脱敏]"')
})

// P1-1 回归：文本物理末尾未闭合的凭据值（被截断的 .env / JSON / K8s Secret / Header dump）。
// 新规则 `unclosed-tail-credential` 以高置信规则接入，mask 打码、block 拦截、打码后复扫清零；
// 与回归 #40 的边界：纯 Unicode 转义重复 + 省略号等低信息量尾部不视为凭据，回归 #40 原断言保持不变。
test('P1-1：物理末尾未闭合凭据值作为高置信规则检出、打码、复扫清零，且只打码值区间', () => {
  const cases = [
    ['container', `{"name":"Authorization","value":"${SYNTHETIC_BASIC_AUTH_VALUE}`, '{"name":"Authorization","value":"[凭据已脱敏]'],
    ['json-token', `{"token":"${SYNTHETIC_TAIL_SK_LIVE}`, '{"token":"[凭据已脱敏]'],
    ['double-quote', `password="${SYNTHETIC_TAIL_PASSWORD}`, 'password="[凭据已脱敏]'],
    ['single-quote', `password='${SYNTHETIC_TAIL_PASSWORD}`, "password='[凭据已脱敏]"],
    ['backtick', 'password=`' + SYNTHETIC_TAIL_PASSWORD, 'password=`[凭据已脱敏]'],
    ['escaped-quote', String.raw`{"pass\u0077ord":"${SYNTHETIC_TAIL_UNICODE_KEY_PASSWORD}`, String.raw`{"pass\u0077ord":"[凭据已脱敏]`],
    ['after-prefix', `前文正文 {"name":"Authorization","value":"${SYNTHETIC_BASIC_AUTH_VALUE}`, '前文正文 {"name":"Authorization","value":"[凭据已脱敏]'],
    ['trailing-ws', `password="${SYNTHETIC_TAIL_PASSWORD}\n\n`, 'password="[凭据已脱敏]\n\n'],
    // 逆序：value 已闭合 + name 未闭合在末尾（含前面有其他 pair 的情况）→ 打码 value 区间。
    ['reverse-unclosed-name', `{"value":"${SYNTHETIC_BASIC_AUTH_VALUE}","name":"Authorization`, '{"value":"[凭据已脱敏]","name":"Authorization'],
    ['reverse-after-pair', `{"kind":"Secret","value":"${SYNTHETIC_BASIC_AUTH_VALUE}","name":"Authorization`, '{"kind":"Secret","value":"[凭据已脱敏]","name":"Authorization'],
    ['reverse-api-key', `{"value":"${SYNTHETIC_TAIL_SK_LIVE}","name":"X-Api-Key`, '{"value":"[凭据已脱敏]","name":"X-Api-Key'],
  ]
  for (const [label, input, expected] of cases) {
    assert.ok(scanHighConfidenceSecrets(input).includes('unclosed-tail-credential'), `${label}: 应检出 unclosed-tail-credential`)
    assert.equal(maskSecrets(input), expected, `${label}: 打码结果不符（只打码值区间，保留键名与结构）`)
    assert.deepEqual(scanHighConfidenceSecrets(expected), [], `${label}: 打码后不得再命中`)
  }

  // 低信息量 / 良性 / 非凭据键尾部：不检出、不改写。
  for (const benign of [
    '"password": "' + '\\u0041'.repeat(26) + ' ...',
    'password="' + '\\u0041'.repeat(40),
    'password="********',
    'token="${OPENAI_API_KEY}',
    'token="optional',
    'password="[凭据已脱敏]',
    'note="This is just an unclosed string',
    'path="C:\\Users\\someone\\',
    // 容器分支必须校验 name 的值是凭据键：K8s / HTTP dump 里普通 name/value 对不得被误伤。
    '{"name":"hostname","value":"web-01.example.com',
    '{"name":"port","value":"8080808080',
    '{"name":"image","value":"nginx:1.25-alpine',
    '{"name":"replicas","value":"0000000000',
    // 逆序分支同理：非凭据 name 不触发。
    '{"value":"web-01.example.com","name":"hostname',
    // 裸 value（无 name）证据不足，不触发。
    `{"value":"${SYNTHETIC_BASIC_AUTH_VALUE}`,
  ]) {
    assert.deepEqual(scanHighConfidenceSecrets(benign), [], `良性尾部不应判高置信: ${benign}`)
    assert.equal(maskSecrets(benign), benign, `良性尾部不应被改写: ${benign}`)
  }
  // 已闭合的值不走本规则（交回主规则），结果仍是打码且带闭合引号。
  assert.equal(maskSecrets(`{"name":"Authorization","value":"${SYNTHETIC_BASIC_AUTH_VALUE}"}`), '{"name":"Authorization","value":"[凭据已脱敏]"}')
})

// 边界回归：开引号按类型分派互斥原子；逆序分支用 indices 取精确区间。
test('P1-1 边界：转义引号 / 反斜杠 / 另一种引号的未闭合值命中，闭合短值与后文不误判，逆序重合区间精确', () => {
  // 必须命中：值内含合法转义（\"、\\、\'、\`）或另一种引号，且延伸到文本末尾。
  const samples = [
    `password="${SYNTHETIC_TAIL_ESCAPED_DQ}`,
    `password="${SYNTHETIC_TAIL_ESCAPED_BACKSLASH}`,
    `password="${SYNTHETIC_TAIL_MIXED_QUOTE}`,
    `password='${SYNTHETIC_TAIL_ESCAPED_SQ}`,
    'password=`' + SYNTHETIC_TAIL_ESCAPED_BT,
    '{"value":"Authorization","name":"Authorization',
    `{"value":"${SYNTHETIC_TAIL_REVERSE_TOKEN}","name":"token`,
    `{"value":"${SYNTHETIC_TAIL_SK_LIVE_SHORT}","name":"X-Api-Key`,
  ]
  for (const s of samples) {
    assert.ok(scanHighConfidenceSecrets(s).includes('unclosed-tail-credential'), `应检出：${JSON.stringify(s)}`)
    const masked = maskSecrets(s)
    // 普通赋值形态：打码到末尾；逆序形态：打码落在 value，name 保留在其后。
    assert.ok(masked.includes('[凭据已脱敏]'), `应落打码占位：${JSON.stringify(masked)}`)
    if (s.startsWith('{"value":')) assert.ok(masked.startsWith('{"value":"[凭据已脱敏]","name":"'), `逆序应打码 value：${JSON.stringify(masked)}`)
    else assert.ok(masked.endsWith('[凭据已脱敏]'), `应打码到末尾：${JSON.stringify(masked)}`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [], `打码后复扫清零：${JSON.stringify(masked)}`)
  }
  // 只打码值区间：键名、开引号与结构保留。
  assert.equal(maskSecrets(`password="${SYNTHETIC_TAIL_ESCAPED_DQ}`), 'password="[凭据已脱敏]')
  assert.equal(maskSecrets(`password='${SYNTHETIC_TAIL_ESCAPED_SQ}`), "password='[凭据已脱敏]")
  // 逆序重合：value 与 name 相同 / value 包含 name，打码必须落在 value 上，name 原样保留。
  assert.equal(maskSecrets('{"value":"Authorization","name":"Authorization'), '{"value":"[凭据已脱敏]","name":"Authorization')
  assert.equal(maskSecrets(`{"value":"${SYNTHETIC_TAIL_REVERSE_TOKEN}","name":"token`), '{"value":"[凭据已脱敏]","name":"token')
  // 不得误判：已闭合短值 + 后文（三种引号）、单层转义 JSON 的已闭合短值。
  for (const s of ["token=`abc` hello world", "token=\"abc\" hello world", "token='abc' hello world", "\\\"token\\\":\\\"abc\\\",\\\"other\\\":\\\"def", "password=\"Short\""]) {
    assert.deepEqual(scanHighConfidenceSecrets(s), [], `不应判为未闭合凭据：${JSON.stringify(s)}`)
    assert.equal(maskSecrets(s), s, `不应改写：${JSON.stringify(s)}`)
  }
})

// 逆序边界回归：value 以转义反斜杠（实际字符 `\\`）结尾时，值原子的最后一个转义对以反斜杠收尾；
// 闭合引号前若保留 `(?<!\\)` 会把它误判成「引号被转义」而漏检整段 value。去掉后应照常命中并只打码 value。
test('P1-1 逆序边界：value 以转义反斜杠结尾时仍须检出并只打码 value', () => {
  const input = `{"value":"${SYNTHETIC_TAIL_TRAILING_BACKSLASH}","name":"Authorization`
  assert.ok(scanHighConfidenceSecrets(input).includes('unclosed-tail-credential'), 'value 以 \\\\ 结尾的逆序样例应被检出')
  assert.equal(maskSecrets(input), '{"value":"[凭据已脱敏]","name":"Authorization', '打码必须落在 value，name 原样保留')
  assert.deepEqual(scanHighConfidenceSecrets('{"value":"[凭据已脱敏]","name":"Authorization'), [], '打码后复扫应清零')
})

test('多行未闭合引号凭据与 Markdown 行内反引号收口（含防提前截断与零误报反例）', () => {
  const exactCases = [
    [
      'tool-output-bytes-tail',
      `{"name":"Authorization","value":"${SYNTHETIC_BASIC_AUTH_VALUE}\n\nbytes=51`,
      '{"name":"Authorization","value":"[凭据已脱敏]\n\nbytes=51',
    ],
    [
      'tool-output-exit-code-tail',
      `{"name":"Authorization","value":"${SYNTHETIC_BASIC_AUTH_VALUE}\nexit_code=0`,
      '{"name":"Authorization","value":"[凭据已脱敏]\nexit_code=0',
    ],
    [
      'markdown-fence',
      `\`\`\`text\n{"name":"Authorization","value":"${SYNTHETIC_BASIC_AUTH_VALUE}\n\`\`\`\nnext turn`,
      '```text\n{"name":"Authorization","value":"[凭据已脱敏]\n```\nnext turn',
    ],
    [
      'mixed-multiline-crlf',
      `{"name":"Authorization","value":"${SYNTHETIC_BASIC_AUTH_VALUE}\r\npassword="${SYNTHETIC_TAIL_PASSWORD}\r\n{"value":"${SYNTHETIC_TAIL_SK_LIVE}","name":"X-Api-Key\r\nok`,
      '{"name":"Authorization","value":"[凭据已脱敏]\r\npassword="[凭据已脱敏]\r\n{"value":"[凭据已脱敏]","name":"X-Api-Key\r\nok',
    ],
    [
      'reverse-trailing-backslash-multiline',
      `{"value":"${SYNTHETIC_TAIL_TRAILING_BACKSLASH}","name":"Authorization\nnext`,
      '{"value":"[凭据已脱敏]","name":"Authorization\nnext',
    ],
    [
      'reverse-same-name-multiline',
      '{"value":"Authorization","name":"Authorization\nnext',
      '{"value":"[凭据已脱敏]","name":"Authorization\nnext',
    ],
    [
      'inline-backtick-single-line',
      `2. 写入 \`{"name":"Authorization","value":"${SYNTHETIC_BASIC_AUTH_VALUE}\` 并用工具读取。`,
      '2. 写入 `{"name":"Authorization","value":"[凭据已脱敏]` 并用工具读取。',
    ],
    [
      'inline-backtick-multiline',
      `2. 写入 \`{"name":"Authorization","value":"${SYNTHETIC_BASIC_AUTH_VALUE}\` 并用工具读取。\n3. 下一步`,
      '2. 写入 `{"name":"Authorization","value":"[凭据已脱敏]` 并用工具读取。\n3. 下一步',
    ],
    [
      'inline-backtick-two-spans-same-line',
      `第一处 \`{"name":"Authorization","value":"${SYNTHETIC_BASIC_AUTH_VALUE}\` 中间正文 \`password="${SYNTHETIC_TAIL_PASSWORD}\` 末尾正文`,
      '第一处 `{"name":"Authorization","value":"[凭据已脱敏]` 中间正文 `password="[凭据已脱敏]` 末尾正文',
    ],
    [
      'inline-backtick-reverse-container',
      `写入 \`{"value":"${SYNTHETIC_BASIC_AUTH_VALUE}","name":"Authorization\` 并用工具读取。`,
      '写入 `{"value":"[凭据已脱敏]","name":"Authorization` 并用工具读取。',
    ],
    [
      'inline-backtick-after-benign-span',
      `先看 \`{"name":"hostname","value":"web-01.example.com\` 再看 \`{"name":"Authorization","value":"${SYNTHETIC_BASIC_AUTH_VALUE}\` 结束`,
      '先看 `{"name":"hostname","value":"web-01.example.com` 再看 `{"name":"Authorization","value":"[凭据已脱敏]` 结束',
    ],
    [
      'anti-truncation-single-literal-backtick',
      `password="${SYNTHETIC_TAIL_LITERAL_BT}\nnext`,
      'password="[凭据已脱敏]\nnext',
    ],
    [
      'anti-truncation-paired-literal-backticks',
      `password="${SYNTHETIC_TAIL_PAIRED_BT}\nnext`,
      'password="[凭据已脱敏]\nnext',
    ],
  ]

  for (const [label, input, expected] of exactCases) {
    assert.ok(scanHighConfidenceSecrets(input).includes('unclosed-tail-credential'), `${label}: 应检出 unclosed-tail-credential`)
    const masked = maskSecrets(input)
    assert.equal(masked, expected, `${label}: 打码结果与预期不符`)
    assert.deepEqual(scanHighConfidenceSecrets(masked), [], `${label}: 打码后复扫必须清零`)
  }

  // 防提前截断反例额外断言：反引号后半段字面内容不得残留。
  assert.ok(!maskSecrets(`password="${SYNTHETIC_TAIL_LITERAL_BT}\nnext`).includes('def123456'))
  assert.ok(!maskSecrets(`password="${SYNTHETIC_TAIL_PAIRED_BT}\nnext`).includes('123456'))

  // 良性多行反例：非凭据容器 name、闭合短值、回归 #40 多行低信息量尾部均零误报、不改写。
  for (const benign of [
    '{"name":"hostname","value":"web-01.example.com\nnext',
    'token="abc" hello\nnext',
    "token='abc' hello\nnext",
    'token=`abc` hello\nnext',
    '\\"token\\":\\"abc\\",\\"other\\":\\"def\nnext',
    '"password": "' + '\\u0041'.repeat(26) + ' ...\nnext',
  ]) {
    assert.deepEqual(scanHighConfidenceSecrets(benign), [], `良性多行文本不应判高置信: ${JSON.stringify(benign)}`)
    assert.equal(maskSecrets(benign), benign, `良性多行文本不应被改写: ${JSON.stringify(benign)}`)
  }
})
