import test from 'node:test'
import assert from 'node:assert/strict'
import { Worker, isMainThread, parentPort } from 'node:worker_threads'

import * as redaction from '../src/redaction.js'
import {
  SYNTHETIC_BASIC_AUTH_B64,
  SYNTHETIC_BASIC_AUTH_VALUE,
  SYNTHETIC_TAIL_CLOSED_TOKEN,
  SYNTHETIC_TAIL_FLOOD_PASSWORD,
} from './fixtures/synthetic-secrets.mjs'

const HARD_TIMEOUT_MS = 500
const TOTAL_BUDGET_MS = 3000

if (!isMainThread) {
  parentPort.on('message', ({ id, op, input }) => {
    try {
      let result
      switch (op) {
        case 'maskSecrets':
          result = redaction.maskSecrets(input)
          break
        case 'scrubText':
          result = redaction.scrubText(input)
          break
        case 'sanitizeText':
          result = redaction.sanitizeText(input)
          break
        case 'scanHighConfidenceSecrets':
          result = redaction.scanHighConfidenceSecrets(input)
          break
        case 'scanTruncatedTailSecrets':
          result = redaction.scanTruncatedTailSecrets(input)
          break
        case 'maskTruncatedTailSecrets':
          result = redaction.maskTruncatedTailSecrets(input)
          break
        case 'scanStructuredSecrets':
          result = redaction.scanStructuredSecrets(input)
          break
        case 'sanitizeStructuredValue':
          result = redaction.sanitizeStructuredValue(input)
          break
        default:
          throw new Error(`unknown redaction worker op: ${op}`)
      }
      parentPort.postMessage({ id, ok: true, result })
    } catch (error) {
      parentPort.postMessage({ id, ok: false, error: String(error?.stack ?? error) })
    }
  })
} else {
  /**
   * 单个复用 Worker：正常路径只启动一次；若某个用例触发硬超时，立即终止并重建，
   * 防止病态正则阻塞主测试进程或污染后续用例。
   */
  class ReusableRedactionWorker {
    constructor() {
      this.worker = null
      this.nextId = 1
      this.pending = new Map()
    }

    spawn() {
      const worker = new Worker(new URL(import.meta.url), { execArgv: [] })
      this.worker = worker
      worker.on('message', message => {
        const pending = this.pending.get(message.id)
        if (!pending) return
        this.pending.delete(message.id)
        clearTimeout(pending.timer)
        if (message.ok) pending.resolve(message.result)
        else pending.reject(new Error(message.error))
      })
      const failAll = error => {
        if (this.worker === worker) this.worker = null
        for (const [id, pending] of this.pending) {
          clearTimeout(pending.timer)
          this.pending.delete(id)
          pending.reject(error)
        }
      }
      worker.on('error', error => failAll(error))
      worker.on('exit', code => {
        if (this.worker === worker) {
          this.worker = null
          failAll(new Error(`redaction worker exited early with code ${code}`))
        }
      })
      return worker
    }

    async run(op, input, timeoutMs = HARD_TIMEOUT_MS) {
      if (!this.worker) this.spawn()
      const worker = this.worker
      const id = this.nextId++
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const pending = this.pending.get(id)
          if (!pending) return
          this.pending.delete(id)
          if (this.worker === worker) {
            this.worker = null
            worker.terminate().catch(() => {})
          }
          pending.reject(new Error(`redaction worker hard timeout: ${op} 超过 ${timeoutMs}ms`))
        }, timeoutMs)
        this.pending.set(id, { resolve, reject, timer })
        try {
          worker.postMessage({ id, op, input })
        } catch (error) {
          clearTimeout(timer)
          this.pending.delete(id)
          reject(error)
        }
      })
    }

    async close() {
      const worker = this.worker
      this.worker = null
      for (const [id, pending] of this.pending) {
        clearTimeout(pending.timer)
        this.pending.delete(id)
        pending.reject(new Error('redaction worker closed'))
      }
      if (worker) await worker.terminate()
    }
  }

  test('redaction ReDoS / O(N^2) 病理输入回归（Worker 硬超时）', async t => {
    const client = new ReusableRedactionWorker()
    const startedAt = performance.now()
    const run = (op, input, timeoutMs = HARD_TIMEOUT_MS) => client.run(op, input, timeoutMs)

    try {
      await t.test('病理输入均在硬超时内完成，且不误报、不泄漏', async () => {
        const cnBomb = `密码是${' '.repeat(30000)}!`
        assert.equal(await run('maskSecrets', cnBomb), cnBomb)
        assert.deepEqual(await run('scanStructuredSecrets', { note: cnBomb }), [])
        assert.deepEqual(await run('sanitizeStructuredValue', { note: cnBomb }), { note: cnBomb })

        const xmlFlood = `${'<password>'.repeat(2500)}${'a'.repeat(80000)}</password>`
        assert.equal(await run('scanTruncatedTailSecrets', xmlFlood), false)
        assert.equal(await run('maskTruncatedTailSecrets', xmlFlood), xmlFlood)
        // 放大洪泛：旧实现会在循环内对剩余全文做 slice / new RegExp，二次复杂度更易触发硬超时。
        const scaledXmlFlood = `${'<password>'.repeat(8000)}${'a'.repeat(80000)}</password>`
        assert.equal(await run('scanTruncatedTailSecrets', scaledXmlFlood), false)

        const normalJson78k = `{"note":"${'a'.repeat(78000)}","tail":"\\u0041"}`
        assert.equal(await run('maskSecrets', normalJson78k), normalJson78k)
        assert.deepEqual(await run('scanHighConfidenceSecrets', normalJson78k), [])

        const unclosed40Escapes = `"${'\\u0041'.repeat(40)}`
        assert.equal(await run('maskSecrets', unclosed40Escapes), unclosed40Escapes)
        assert.equal(await run('scanTruncatedTailSecrets', unclosed40Escapes), false)

        const assign100kEscapes = `note: ${'x'.repeat(100000)}${'\\u0041'.repeat(20)}`
        assert.equal(await run('maskSecrets', assign100kEscapes), assign100kEscapes)
        assert.equal(await run('scanTruncatedTailSecrets', assign100kEscapes), false)

        const deepPathSpaces = `path: ${'C:\\'.repeat(20000)}${' '.repeat(30000)}x`
        assert.equal(await run('maskSecrets', deepPathSpaces), deepPathSpaces)
        const deepPathScrubbed = await run('scrubText', deepPathSpaces)
        assert.ok(deepPathScrubbed.includes('[路径已省略]'))
        assert.ok(!deepPathScrubbed.includes('C:\\'))
        assert.equal(await run('sanitizeText', deepPathSpaces), deepPathScrubbed)
        const unclosedPath = `path="${'a'.repeat(100000)}`
        assert.equal(await run('maskSecrets', unclosedPath), unclosedPath)
        assert.equal(await run('scanTruncatedTailSecrets', unclosedPath), false)
        assert.equal(await run('maskTruncatedTailSecrets', unclosedPath), unclosedPath)
        assert.equal(await run('scrubText', unclosedPath), unclosedPath)
        assert.equal(await run('sanitizeText', unclosedPath), unclosedPath)

        const pem = `-----BEGIN PRIVATE KEY-----\n${'A'.repeat(100000)}`
        assert.equal(await run('maskSecrets', pem), '[私钥已脱敏]')
        assert.deepEqual(await run('scanHighConfidenceSecrets', pem), ['private-key'])

        const dsnClosed = 'postgres://admin:Sup3rSecret99@db.internal:5432/prod'
        assert.deepEqual(await run('scanHighConfidenceSecrets', dsnClosed), ['dsn-password'])
        assert.equal(await run('maskSecrets', dsnClosed), 'postgres://admin:[凭据已脱敏]@db.internal:5432/prod')
        const dsnTail = `redis://:${'S'.repeat(100000)}`
        assert.equal(await run('scanTruncatedTailSecrets', dsnTail), true)
        assert.equal(await run('maskTruncatedTailSecrets', dsnTail), 'redis://:[凭据已脱敏]')

        const email = `contact: ${'a'.repeat(50000)}@example.com`
        assert.equal(await run('maskSecrets', email), email)
        assert.deepEqual(await run('scanHighConfidenceSecrets', email), [])
        assert.equal(await run('scrubText', email), 'contact: [邮箱已省略]')
        assert.equal(await run('sanitizeText', email), 'contact: [邮箱已省略]')

        const longGroupedNumber = '138 0013 8000 '.repeat(3000).trim()
        assert.equal(await run('maskSecrets', longGroupedNumber), longGroupedNumber)
        const groupedScrubbed = await run('scrubText', longGroupedNumber)
        assert.equal((groupedScrubbed.match(/\[编号已省略\]/g) ?? []).length, 3000)
        assert.ok(!groupedScrubbed.includes('138 0013 8000'))
        assert.equal(await run('sanitizeText', longGroupedNumber), groupedScrubbed)

        const cookie = `Cookie: session=${'A'.repeat(100000)}`
        assert.equal(await run('maskSecrets', cookie), 'Cookie: [凭据已脱敏]')
        assert.deepEqual(await run('scanHighConfidenceSecrets', cookie), ['cookie-header'])
        const cookieUnclosed = `Cookie: "${'A'.repeat(100000)}`
        assert.equal(await run('scanTruncatedTailSecrets', cookieUnclosed), true)
        assert.equal(await run('maskTruncatedTailSecrets', cookieUnclosed), 'Cookie: "[凭据已脱敏]')

        const yamlBlock = `password: |\n  ${'S'.repeat(100000)}`
        assert.equal(await run('maskSecrets', yamlBlock), 'password: |\n  [凭据已脱敏]')
        assert.deepEqual(await run('scanHighConfidenceSecrets', yamlBlock), ['assigned-credential'])
        const yamlInline = `password: ${'S'.repeat(100000)}`
        assert.equal(await run('maskSecrets', yamlInline), 'password: [凭据已脱敏]')
      })

      await t.test('P1-1 unclosed-tail-credential：候选洪泛与超长未闭合值均线性完成且不误报', async () => {
        // 大量「凭据键 + 开引号」候选，值被换行打断：逐行扫描后 4000 行全部被打码，且不得退化为二次回溯。
        const manyCandidates = `password="${SYNTHETIC_TAIL_FLOOD_PASSWORD}\n`.repeat(4000)
        const manyMasked = await run('maskSecrets', manyCandidates)
        assert.ok(manyMasked.endsWith('password="[凭据已脱敏]\n'), '末尾的未闭合候选值应被打码')
        assert.equal((manyMasked.match(/\[凭据已脱敏\]/g) ?? []).length, 4000, '4000 行未闭合候选值应全部打码')
        assert.ok(!manyMasked.includes(SYNTHETIC_TAIL_FLOOD_PASSWORD), '打码后不得残留任何合成口令')

        // 多行 Markdown 行内反引号洪泛：2000 行均含未闭合凭据，全部精确收口在闭合反引号前且线性完成。
        const btSecretFlood = `写入 \`{"name":"Authorization","value":"${SYNTHETIC_BASIC_AUTH_VALUE}\` 后文\n`.repeat(2000)
        const btSecretMasked = await run('maskSecrets', btSecretFlood)
        assert.equal((btSecretMasked.match(/\[凭据已脱敏\]/g) ?? []).length, 2000, '2000 行反引号内未闭合凭据应全部打码')
        assert.ok(!btSecretMasked.includes(SYNTHETIC_BASIC_AUTH_B64), '打码后不得残留任何 Basic 载荷')
        assert.equal((btSecretMasked.match(/` 后文\n/g) ?? []).length, 2000, '闭合反引号与后文应全部保留')
        // 无凭据的多行反引号普通文本洪泛：零误报、不改写且线性完成。
        const btBenignFlood = '参考 `key=value` 与 `foo="bar"` 后文说明\n'.repeat(4000)
        assert.deepEqual(await run('scanHighConfidenceSecrets', btBenignFlood), [])
        assert.equal(await run('maskSecrets', btBenignFlood), btBenignFlood)

        // 候选全部闭合（值后紧跟闭合引号）：新规则不介入，交回主规则，且无泄漏。
        const allClosed = `{"token":"${SYNTHETIC_TAIL_CLOSED_TOKEN}"}`.repeat(4000)
        assert.deepEqual(await run('scanHighConfidenceSecrets', allClosed), ['assigned-credential'])
        assert.ok(!(await run('maskSecrets', allClosed)).includes(SYNTHETIC_TAIL_CLOSED_TOKEN))

        // name/value 容器洪泛：不误报、不改写。
        const containerFlood = `{"name":"Authorization","value":"${SYNTHETIC_BASIC_AUTH_VALUE}"}`.repeat(2000)
        const containerMasked = await run('maskSecrets', containerFlood)
        assert.ok(!containerMasked.includes(SYNTHETIC_BASIC_AUTH_B64), '闭合容器值由主规则打码')

        // 单个超长未闭合值（延伸到物理末尾）：必须命中并整段打码，耗时随长度线性。
        const hugeUnclosed = `password="${'A'.repeat(400000)}`
        const hugeMasked = await run('maskSecrets', hugeUnclosed)
        assert.equal(hugeMasked, 'password="[凭据已脱敏]')
        assert.ok((await run('scanHighConfidenceSecrets', hugeUnclosed)).includes('unclosed-tail-credential'))

        // 键名正好 64 字符上限且本身是凭据键：{0,64} 边界不得触发指数回溯，且仍须打码。
        const maxLenKey = `${'x'.repeat(58)}_token` // 64 chars, 以 _token 结尾 → 命中 CREDENTIAL_KEY_CORE
        assert.equal(maxLenKey.length, 64)
        const longKeyPrefix = `${maxLenKey}="${'B'.repeat(300000)}`
        assert.ok((await run('maskSecrets', longKeyPrefix)).endsWith('="[凭据已脱敏]'))
        assert.ok(!(await run('maskSecrets', longKeyPrefix)).includes('BBBBBBBBBB'))

        // 尾部空白：先剥空白再匹配，仍须命中并保留尾部空白。
        const trailingWs = `password="${'C'.repeat(200000)}${' '.repeat(50000)}`
        const wsMasked = await run('maskSecrets', trailingWs)
        assert.ok(wsMasked.startsWith('password="[凭据已脱敏]'))
        assert.ok(!wsMasked.includes('CCCCCCCCCC'))

        // 纯 Unicode 转义洪泛：低信息量，不误报、不改写。
        const escapeFlood = `"password": "${'\\u0041'.repeat(50000)} ...`
        assert.deepEqual(await run('scanHighConfidenceSecrets', escapeFlood), [])
        assert.equal(await run('maskSecrets', escapeFlood), escapeFlood)

        // 边界（开引号分派原子）：大量「闭合短值 + 后文」候选，每个候选都要被尝试并在闭合引号处停下，
        // 不得把后文吞成未闭合值，也不得退化为二次回溯。
        const closedFlood = 'token="abcdefgh" trailing text here '.repeat(4000)
        // 已闭合的 token="abcdefgh" 由主规则 assigned-credential 处理（正确）；本规则不得把后文吞成未闭合值。
        assert.ok(!(await run('scanHighConfidenceSecrets', closedFlood)).includes('unclosed-tail-credential'))
        assert.ok(!(await run('maskSecrets', closedFlood)).includes('trailing text here ' + '[凭据已脱敏]'))
        const btClosedFlood = 'token=`abcdefgh` hello world '.repeat(4000)
        assert.ok(!(await run('scanHighConfidenceSecrets', btClosedFlood)).includes('unclosed-tail-credential'))
        assert.ok(!(await run('maskSecrets', btClosedFlood)).includes('hello world [凭据已脱敏]'))
        // 单层转义 JSON：已闭合短值 + 下一个键值对，不得被当成未闭合值吞到末尾。
        const jsonEscFlood = '\\"token\\":\\"abc\\",\\"other\\":\\"def '.repeat(2000)
        assert.deepEqual(await run('scanHighConfidenceSecrets', jsonEscFlood), [])
        // 转义引号洪泛：值内大量合法 \" 转义，延伸到末尾 → 必须命中且整段打码，耗时线性。
        const escapedFlood = 'password="' + 'abc\\"'.repeat(50000)
        assert.equal(await run('maskSecrets', escapedFlood), 'password="[凭据已脱敏]')
        assert.ok((await run('scanHighConfidenceSecrets', escapedFlood)).includes('unclosed-tail-credential'))
        // 逆序：value 与 name 完全相同、超长，indices 必须精确落在 value 上（lastIndexOf 会定位到 name）。
        // name 必须是凭据键才会命中（非凭据 name 按设计放过）；value 超长且含 name 子串，indices 仍须精确落在 value。
        const sameLong = '{"value":"' + 'Authorization'.repeat(8000) + '","name":"Authorization'
        const sameMasked = await run('maskSecrets', sameLong)
        assert.ok(sameMasked.startsWith('{"value":"[凭据已脱敏]","name":"Authorization'), '打码必须落在 value，name 原样保留')
        assert.equal((sameMasked.match(/\[凭据已脱敏\]/g) ?? []).length, 1)
      })

      await t.test('核心语义：中文自然语言凭据全写法正确检出并打码', async () => {
        const cases = [
          ['密码是Abc12345678', '密码是[凭据已脱敏]'],
          ['密码是 Abc12345678', '密码是 [凭据已脱敏]'],
          ['密码是:Abc12345678', '密码是:[凭据已脱敏]'],
          ['密码 是 ： "Abc12345678"', '密码 是 ： "[凭据已脱敏]"'],
          ['口令为：Abc12345678', '口令为：[凭据已脱敏]'],
          ['密码: Abc12345678', '密码: [凭据已脱敏]'],
          ['密码：Abc12345678', '密码：[凭据已脱敏]'],
          ['密码=Abc12345678', '密码=[凭据已脱敏]'],
        ]
        for (const [input, expected] of cases) {
          assert.ok(
            (await run('scanHighConfidenceSecrets', input)).includes('assigned-credential'),
            `应检出中文自然语言凭据：${input}`,
          )
          const masked = await run('maskSecrets', input)
          assert.equal(masked, expected, `应精确打码：${input}`)
          assert.deepEqual(
            await run('scanHighConfidenceSecrets', masked),
            [],
            `打码后应清零：${input}`,
          )
        }
      })

      await t.test('核心语义：带点号命名空间 XML 标签判定精确', async () => {
        const closed = '<a.b:password>ok</a.b:password>'
        assert.equal(await run('scanTruncatedTailSecrets', closed), false)
        assert.equal(await run('maskTruncatedTailSecrets', closed), closed)
        const unclosed = '<a.b:password>secret1234'
        assert.equal(await run('scanTruncatedTailSecrets', unclosed), true)
        assert.equal(await run('maskTruncatedTailSecrets', unclosed), '<a.b:password>[凭据已脱敏]')
      })

      await t.test('核心语义：Unicode 转义与二次转义凭据键仍正确检出并打码', async () => {
        const cases = [
          [
            String.raw`{"pass\u0077ord":"SyntheticRealPass99"}`,
            String.raw`{"pass\u0077ord":"[凭据已脱敏]"}`,
          ],
          [
            String.raw`\"pass\\u0077ord\":\"SyntheticRealPass99\"`,
            String.raw`\"pass\\u0077ord\":\"[凭据已脱敏]\"`,
          ],
        ]
        for (const [input, expected] of cases) {
          assert.ok(
            (await run('scanHighConfidenceSecrets', input)).includes('assigned-credential'),
            `应检出 Unicode 转义凭据键：${input}`,
          )
          const masked = await run('maskSecrets', input)
          assert.equal(masked, expected, `应精确打码 Unicode 转义键：${input}`)
          assert.deepEqual(
            await run('scanHighConfidenceSecrets', masked),
            [],
            `打码后应清零 Unicode 转义键：${input}`,
          )
        }

        const truncatedCases = [
          String.raw`{"pass\u0077ord":"SyntheticRealPass99`,
          String.raw`\"pass\\u0077ord\":\"SyntheticRealPass99`,
          String.raw`{"p\u0061ss\u0077ord":"SyntheticRealPass99`,
        ]
        for (const input of truncatedCases) {
          assert.equal(await run('scanTruncatedTailSecrets', input), true, `截断尾应命中：${input}`)
          const masked = await run('maskTruncatedTailSecrets', input)
          assert.ok(masked.endsWith('[凭据已脱敏]'), `截断尾应打码：${input}`)
          assert.ok(!masked.includes('SyntheticRealPass99'), `截断尾不得泄漏：${input}`)
        }
      })

      const elapsedMs = performance.now() - startedAt
      assert.ok(
        elapsedMs < TOTAL_BUDGET_MS,
        `全部回归用例应在 ${TOTAL_BUDGET_MS}ms 内完成，实测 ${elapsedMs.toFixed(1)}ms`,
      )
    } finally {
      await client.close()
    }
  })
}
