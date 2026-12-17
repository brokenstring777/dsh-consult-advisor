/**
 * 测试用合成凭据夹具——全部是编造的字面量，不对应任何真实账号、密钥或服务。
 *
 * 为什么单独成文件：密钥扫描器（gitleaks）会把这些「长得像凭据」的字符串当成真实
 * 泄露报警。集中到这一个文件后，`.gitleaks.toml` 只需按路径豁免本文件，其余测试
 * 文件保持干净，CI 安全门禁也不会被几十条误报噪声淹没。
 *
 * 约定：
 * - 这里只放**会被扫描器命中**的合成凭据；普通占位值（例如 `hunter2hunter2`）仍留在测试里。
 * - 新增夹具请保持「一眼看出是假的」：固定字母序列、无真实熵、不绑定任何真实账号。
 * - 改动这里等于改动脱敏规则的输入样本，务必跑 `npm test`。
 */

/** 20 位假 API key（十六进制风格）。 */
export const SYNTHETIC_API_KEY_20 = 'abcdef1234567890abcd'

/** 24 位假 API key（十六进制风格）。 */
export const SYNTHETIC_API_KEY_24 = 'abcdef1234567890abcdef'

/** 32 位假十六进制串（敏感键下的值）。 */
export const SYNTHETIC_HEX_32 = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4'

/** 带版本前缀的假不透明令牌。 */
export const SYNTHETIC_OPAQUE_TOKEN = 'v1.a9f3e2c8b7d64109f2a3'

/** 假 `sk-` 前缀令牌（字母数字混合后缀）。 */
export const SYNTHETIC_SK_TOKEN = 'sk-1234567890abcdef1234'

/** 假 `sk-` 前缀令牌（纯数字后缀）。 */
export const SYNTHETIC_SK_TOKEN_NUMERIC = 'sk-1234567890123456789'

/** 假 PEM 私钥头（RSA）。 */
export const SYNTHETIC_PEM_RSA_HEADER = '-----BEGIN RSA PRIVATE KEY-----'

/** 二次转义 JSON 里的截断假私钥（无 END 段）。 */
export const SYNTHETIC_ESCAPED_JSON_PEM = '{\\"key\\":\\"-----BEGIN RSA PRIVATE KEY-----\\\\nMIIEowIBAAKCAQEA\\",\\"other\\":\\"keep-me\\"}'

/**
 * 高置信扫描样例表：`[名称, 样本, 打码后不得残留的凭据片段]`。
 * 每一条都必须命中 `scanHighConfidenceSecrets`，且打码后满足单源不变量。
 */
export const SYNTHETIC_CREDENTIAL_SAMPLES = [
  ['json-password', '{"password":"hunter2hunter2"}', 'hunter2hunter2'],
  ['json-api-key', '{"api_key":"abcdef1234567890abcd"}', 'abcdef1234567890abcd'],
  ['json-pgpassword', '{"PGPASSWORD":"P@ssw0rd!2024#"}', 'P@ssw0rd!2024#'],
  ['env-special', 'password=P@ssw0rd!2024#', 'P@ssw0rd!2024#'],
  ['cn-key', '密码: P@ssw0rd!2024#', 'P@ssw0rd!2024#'],
  ['dsn', 'postgres://admin:Sup3rSecret@10.0.0.5/prod', 'Sup3rSecret'],
  ['pem-key', '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----', 'MIIEowIBAAKCAQEA'],
  ['pgp-key', '-----BEGIN PGP PRIVATE KEY BLOCK-----\nlQOYBG...\n-----END PGP PRIVATE KEY BLOCK-----', 'lQOYBG'],
  ['openai', 'sk-proj-1234567890abcdef123456', '1234567890abcdef'],
  ['stripe', 'sk_live_51H1234567890abcdef1234', '51H1234567890abcdef'],
  ['github', 'ghp_1234567890abcdefghij1234567890', '1234567890abcdefghij'],
  ['gitlab', 'glpat-1234567890abcdefghij', '1234567890abcdefghij'],
  ['slack', 'xoxb-1234567890-abcdefghij', '1234567890-abcdefghij'],
  ['google', 'AIzaSyD-1234567890abcdef1234567890abcde', 'AIzaSyD'],
  ['npm', 'npm_1234567890abcdef1234567890abcdef', 'npm_1234567890'],
  ['aws', 'AKIAIOSFODNN7EXAMPLE', 'AKIAIOSFODNN7EXAMPLE'],
  ['aliyun', 'LTAI5tAbCdEfGhIjKlMnOp', 'LTAI5tAbCdEfGhIj'],
  ['tencent', 'AKID1234567890abcdef1234567890abcd', 'AKID1234567890'],
  ['jwt', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6y', 'eyJhbGciOiJIUzI1NiJ9'],
  ['bearer', 'Authorization: Bearer abcdef1234567890abcdef==', 'abcdef1234567890abcdef'],
  ['basic', 'Authorization: Basic dXNlcjpwYXNzd29yZA==', 'dXNlcjpwYXNzd29yZA=='],
  ['cookie', 'Cookie: session=abcdef1234567890; theme=dark', 'abcdef1234567890'],
]

/**
 * 文本侧敏感键样例表：`{ input, secret }`。
 * 覆盖引号键 + 无引号值、复数键、非路径 pwd、URL query 与二次转义 JSON。
 */
export const SYNTHETIC_TEXT_SAMPLES = [
  { input: 'token: abcdef1234567890abcdef', secret: 'abcdef1234567890abcdef' },
  { input: 'secret=abcdef1234567890abcdef', secret: 'abcdef1234567890abcdef' },
  { input: 'tokens=abcdef1234567890abcdef', secret: 'abcdef1234567890abcdef' },
  { input: 'secrets: abcdef1234567890abcdef', secret: 'abcdef1234567890abcdef' },
  { input: '"password": hunter2hunter2', secret: 'hunter2hunter2' },
  { input: 'pwd=hunter2hunter2', secret: 'hunter2hunter2' },
  { input: '{"pwd":"hunter2hunter2"}', secret: 'hunter2hunter2' },
  { input: 'GET https://api.example.com/v1?token=abcdef1234567890abcdef', secret: 'abcdef1234567890abcdef' },
  { input: 'curl -d \'{\\"password\\":\\"hunter2hunter2\\",\\"token\\":\\"abcdef1234567890abcdef\\"}\'', secret: 'hunter2hunter2' },
]

/**
 * 截断 PEM 全形态样例表：`[标签, 样本, 打码后不得残留的正文片段]`。
 * 覆盖 git diff / 日志缩进 / 引用 / 管道 / 制表符 / 空格与 base64url / 超长行 / 同行尾随 / 单行粘贴。
 */
export const SYNTHETIC_TRUNCATED_PEM_CASES = [
  ['git-diff-minus', '-key = -----BEGIN RSA PRIVATE KEY-----\n-MIIEowIBAAKCAQEA0Z1abcdefghijklmnop\n-QRSTUVWXYZ0123456789+/=', 'MIIEowIBAAKCAQEA'],
  ['git-diff-plus', '+-----BEGIN OPENSSH PRIVATE KEY-----\n+b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ==', 'b3BlbnNzaC1rZXktdjE'],
  ['log-indent', '-----BEGIN OPENSSH PRIVATE KEY-----\n  b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ==', 'b3BlbnNzaC1rZXktdjE'],
  ['quote-prefix', '> -----BEGIN PRIVATE KEY-----\n> MIIEowIBAAKCAQEA0Z1abcdefghijklmnop', 'MIIEowIBAAKCAQEA'],
  ['pipe-prefix', '| -----BEGIN PRIVATE KEY-----\n| MIIEowIBAAKCAQEA0Z1abcdefghijklmnop', 'MIIEowIBAAKCAQEA'],
  ['tab-prefix', '\t-----BEGIN PRIVATE KEY-----\n\tMIIEowIBAAKCAQEA0Z1abcdefghijklmnop', 'MIIEowIBAAKCAQEA'],
  ['spaces-base64url', '-----BEGIN PRIVATE KEY-----\nMIIE ow-IBAA_KCAQEA0Z1abcdefghijklmnop', 'KCAQEA0Z1'],
  ['over-4096-line', `-----BEGIN RSA PRIVATE KEY-----\n${'A'.repeat(5000)}ENDPART`, 'ENDPART'],
  ['same-line-trailing', '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA0Z1abcdef [truncated]', 'MIIEowIBAAKCAQEA'],
  ['single-line-pem', '-----BEGIN RSA PRIVATE KEY-----MIIEowIBAAKCAQEA0Z1abcdef', 'MIIEowIBAAKCAQEA'],
]

/** 安全 P1-1：XML 命名空间未闭合凭据标签（合成字面量）。 */
export const SYNTHETIC_XML_UNCLOSED_CREDENTIAL = '<ns:apiKey>UnclosedXmlSecret7766'

/** 安全 P1-2：自然语言 api key 标签 + 假 sk_live 令牌（合成字面量）。 */
export const SYNTHETIC_SK_LIVE_KEY_SAMPLE = 'api key: sk_live_abc12345678'

/** 脱敏两档：XML 命名空间未闭合凭据标签变体（合成字面量）。 */
export const SYNTHETIC_UNCLOSED_XML_VARIANT = '<ns:apiKey>SyntheticUnclosedXmlSecret77'

/** 脱敏两档：自然语言 api key 标签 + 合成 sk_live 令牌（合成字面量）。 */
export const SYNTHETIC_API_KEY_LABEL_SAMPLE = 'api key: synthetic_live_abc12345678'
