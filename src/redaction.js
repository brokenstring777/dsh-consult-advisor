/**
 * 本地敏感信息处理（纯函数）。
 *
 * 两件事，分开做，互不耦合：
 * - mask / scan：凭据、私钥、DSN 口令等高置信秘密（由 `secretPolicy` 控制打码或整包拦截，
 *   不受 `redactBeforeSend` 开关影响）。
 * - scrub：路径、邮箱、长编号等机器/身份标识（由 `redactBeforeSend` 控制，
 *   且必须在凭据打码之后执行，避免破坏凭据特征）。
 *
 * 扫描与打码共用同一份 `SECRET_RULES` 事实源；结构化工具参数另提供按键/按值递归处理。
 */

const UUID_PATTERN = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g

/** 13 位毫秒级 Unix 时间戳（2014–2033），避免误伤日志里的常见时间戳。 */
const EPOCH_MS_PATTERN = /^1[4-9]\d{11}$/

/**
 * 判断匹配区间是否落在 UUID 内部（避免抹掉 UUID 的 12 位尾段）。
 * @param {string} text 原文本。
 * @param {number} start 起始下标。
 * @param {number} end 结束下标。
 * @returns {boolean} 是否位于 UUID 内。
 */
function insideUuid(text, start, end) {
  const windowStart = Math.max(0, start - 24)
  const windowEnd = Math.min(text.length, end + 24)
  const slice = text.slice(windowStart, windowEnd)
  UUID_PATTERN.lastIndex = 0
  let match
  while ((match = UUID_PATTERN.exec(slice)) !== null) {
    const absStart = windowStart + match.index
    const absEnd = absStart + match[0].length
    if (start >= absStart && end <= absEnd) return true
  }
  return false
}

// 目录段允许含空格（每段最多 6 个空格，避免回溯与误吞普通散文）；尾段不含空格。
const WIN_DIR_SEG = '[^\\\\/\\s:*?"<>|\\r\\n]+(?: [^-\\\\/\\s:*?"<>|\\r\\n;&|,"\'`)}\\]][^\\\\/\\s:*?"<>|\\r\\n]*){0,6}'
const WIN_TAIL_SEG = '[^\\\\/\\s:*?"<>|\\r\\n]*'
const POSIX_HOME_ROOTS = '(?:home|Users|root|var|tmp|opt|mnt|private|data|srv|Volumes|media|storage)'
const ENV_PATH_PREFIX_RE = /^(?:%(?:USERPROFILE|APPDATA|LOCALAPPDATA|HOMEPATH|TEMP|TMP)%(?:\\\\|\\|\/)|\$(?:HOME|\{HOME\})(?:\/|\\\\|\\))/i
const URI_PATH_PREFIX_RE = /^(?:smb:\/\/[^\s"'`<>|\r\n]+|file:\/\/[^\s"'`<>|\r\n]+)/i
// POSIX 未加引号路径支持反斜杠转义空格（如 `/Users/Alice\ Smith/app`）与目录段有界空格（每段最多 6 个），
// 同时排除 `and/or` 与 `(/` 等散文或括号分隔形态，避免误吞后续自然语言或多路径。
const POSIX_DIR_ATOM = '(?:\\\\ |[^\\s/"\'`),}\\]\\\\])'
const POSIX_UNQUOTED_TAIL_OPT = '(?:\\\\ |[^\\s/"\'`),}\\]])*'
const POSIX_UNQUOTED_TAIL_REQ = '(?:\\\\ |[^\\s/"\'`),}\\]])+'
const POSIX_SPACE_DIR_SEG = `${POSIX_DIR_ATOM}+(?: (?!and\\/or\\b|[(\\[{]\\/)[^-\\s/"'\`),}\\]\\\\;&|:]${POSIX_DIR_ATOM}*){0,6}`

/**
 * 判断整个字符串本身是否为单行独立绝对/家目录/UNC 路径（用于结构化参数中无引号带空格路径）。
 * @param {string} text 待检文本。
 * @returns {boolean} 是否单行独立可脱敏路径。
 */
function isStandaloneScrubbablePath(text) {
  if (typeof text !== 'string' || text.length === 0 || /[\r\n]/.test(text)) return false
  if (/(?:\s&&\s|\s\|\|\s|\s[;|]\s|\s--?[A-Za-z0-9]|["'`])/.test(text)) return false
  // 禁止空格紧跟路径分隔符（如 `cp /home/a /home/b` 或 `a.txt and /home/b`），避免把多路径合并吞掉。
  if (/\s[\\/]/.test(text)) return false
  // Windows 盘符路径（含 `C:\`、`C:\\`、`C:/`）：要求最后一个分隔符之后无空白，避免误吞 `C:\a.py is ready`。
  if (/^[A-Za-z]:(?:\\\\|\\|\/(?!\/))/.test(text)) {
    if (/\s[A-Za-z]:[\\/]/.test(text)) return false
    const lastSep = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'))
    return lastSep >= 2 && lastSep < text.length - 1 && !/\s/.test(text.slice(lastSep + 1))
  }
  // UNC 路径（`\\server\share`、`\\\\server\\share`、`//server/share/rest`）
  if (/^(?:\\\\\\\\[^\\/\s:*?"<>|]+\\\\\\\\|\\\\[^\\/\s:*?"<>|]+\\|\/\/[A-Za-z0-9][A-Za-z0-9._-]*\/[^/\r\n]+\/)/.test(text)) {
    const lastSep = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'))
    return lastSep >= 2 && lastSep < text.length - 1 && !/\s/.test(text.slice(lastSep + 1))
  }
  // `~/` 或 `~\` 家目录路径：要求最后一个 `/` 或 `\` 之后不含空白，避免误吞 `~/a is ready`
  if (/^~(?:\/|\\\\|\\)/.test(text)) {
    const lastSep = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'))
    return lastSep >= 1 && lastSep < text.length - 1 && !/\s/.test(text.slice(lastSep + 1))
  }
  // 环境变量路径（`%USERPROFILE%\...`、`$HOME/...`、`${HOME}/...`）
  if (ENV_PATH_PREFIX_RE.test(text)) {
    const lastSep = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'))
    return lastSep >= 4 && lastSep < text.length - 1 && !/\s/.test(text.slice(lastSep + 1))
  }
  // `smb://` 共享路径（整段视为可脱敏路径；`file://` 由专用规则保留协议头）
  if (/^smb:\/\/[^/\s"'`<>|\r\n]+\/[^/\r\n]+/i.test(text)) {
    const lastSep = text.lastIndexOf('/')
    return lastSep > 5 && lastSep < text.length - 1 && !/\s/.test(text.slice(lastSep + 1))
  }
  // POSIX 常见敏感根路径：要求存在目录段且最后一段不含空白，避免误吞 `/home/user/proj is ready`
  if (new RegExp(`^\\/${POSIX_HOME_ROOTS}\\/`).test(text)) {
    const lastSlash = text.lastIndexOf('/')
    return lastSlash > 0 && lastSlash < text.length - 1 && !/\s/.test(text.slice(lastSlash + 1))
  }
  return false
}

const UNICODE_LETTER_NUM_RE = /[\p{L}\p{N}]/u
const CJK_CHAR_RE = /[\u3400-\u9fff\uf900-\ufaff]/
const ASCII_ALNUM_RE = /[A-Za-z0-9]/

function isEmailLocalChar(ch) {
  const code = ch.charCodeAt(0)
  if (
    (code >= 48 && code <= 57)
    || (code >= 65 && code <= 90)
    || (code >= 97 && code <= 122)
    || code === 46
    || code === 95
    || code === 37
    || code === 43
    || code === 45
  ) {
    return true
  }
  return code > 127 && UNICODE_LETTER_NUM_RE.test(ch)
}

function isEmailDomainChar(ch) {
  const code = ch.charCodeAt(0)
  if (
    (code >= 48 && code <= 57)
    || (code >= 65 && code <= 90)
    || (code >= 97 && code <= 122)
    || code === 46
    || code === 45
  ) {
    return true
  }
  return code > 127 && UNICODE_LETTER_NUM_RE.test(ch)
}

function isWordChar(code) {
  return (
    (code >= 48 && code <= 57)
    || (code >= 65 && code <= 90)
    || (code >= 97 && code <= 122)
    || code === 95
  )
}

const EMAIL_DOMAIN_RE = /^(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,}$/u

/**
 * 线性时间邮箱脱敏：先定位 `@` / `＠` 再向左右扩展，支持国际化本地名与 IDN 域名，无回溯。
 * 分别缓存 ASCII `@` 与全角 `＠` 的下次命中位置，避免无全角文本对每个 `@` 重复扫到文末（O(n²)）。
 * @param {string} text 原文本。
 * @returns {string} 脱敏后的文本。
 */
function scrubEmails(text) {
  let nextAscii = text.indexOf('@', 0)
  let nextFull = text.indexOf('\uff20', 0)
  const nextAtFrom = from => {
    if (nextAscii !== -1 && nextAscii < from) nextAscii = text.indexOf('@', from)
    if (nextFull !== -1 && nextFull < from) nextFull = text.indexOf('\uff20', from)
    if (nextAscii === -1) return nextFull
    if (nextFull === -1) return nextAscii
    return Math.min(nextAscii, nextFull)
  }
  let at = nextAtFrom(0)
  if (at === -1) return text
  let out = ''
  let cursor = 0
  let lastScanStop = 0
  while (at !== -1) {
    let localStart = at
    let localHasAscii = false
    while (localStart > lastScanStop) {
      const ch = text[localStart - 1]
      if (!isEmailLocalChar(ch)) break
      if (CJK_CHAR_RE.test(ch)) {
        if (localHasAscii) break
      } else if (ASCII_ALNUM_RE.test(ch)) {
        localHasAscii = true
      }
      localStart -= 1
    }
    if (localStart < at) {
      let domainEnd = at + 1
      const domainLimit = Math.min(text.length, at + 1 + 255)
      let labelHasAscii = false
      let labelHasCjk = false
      while (domainEnd < domainLimit) {
        const ch = text[domainEnd]
        if (!isEmailDomainChar(ch)) break
        if (ch === '.') {
          labelHasAscii = false
          labelHasCjk = false
        } else if (CJK_CHAR_RE.test(ch)) {
          // 避免把紧跟在 ASCII 域名后的中文正文（如 `alice@example.com吧`）吞入 TLD。
          if (labelHasAscii) break
          labelHasCjk = true
        } else if (ASCII_ALNUM_RE.test(ch)) {
          if (labelHasCjk) break
          labelHasAscii = true
        }
        domainEnd += 1
      }
      while (domainEnd > at + 1 && (text.charCodeAt(domainEnd - 1) === 46 || text.charCodeAt(domainEnd - 1) === 45)) {
        domainEnd -= 1
      }
      const nextCh = domainEnd < text.length ? text[domainEnd] : ''
      const boundaryOk = domainEnd === text.length
        || (!isWordChar(text.charCodeAt(domainEnd)) && (!labelHasCjk || !UNICODE_LETTER_NUM_RE.test(nextCh)))
      const domain = text.slice(at + 1, domainEnd)
      if (boundaryOk && domain.length <= 255 && EMAIL_DOMAIN_RE.test(domain)) {
        out += `${text.slice(cursor, localStart)}[邮箱已省略]`
        cursor = domainEnd
        lastScanStop = domainEnd
        at = nextAtFrom(domainEnd)
        continue
      }
    }
    lastScanStop = at + 1
    at = nextAtFrom(at + 1)
  }
  if (cursor === 0) return text
  return out + text.slice(cursor)
}

function isLongSensitiveNumber(digits) {
  if (EPOCH_MS_PATTERN.test(digits)) return false
  return /^(?:\d{17}[0-9Xx]|\d{11,})$/.test(digits)
}

function skipWsLeft(text, idx) {
  let i = idx
  while (i >= 0 && (text[i] === ' ' || text[i] === '\t' || text[i] === '\r' || text[i] === '\n')) i -= 1
  return i
}

function skipWsRight(text, idx) {
  let i = idx
  while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\r' || text[i] === '\n')) i += 1
  return i
}

function isJsonArrayStart(text, bracketIdx) {
  const before = skipWsLeft(text, bracketIdx - 1)
  if (before < 0) return true
  const ch = text[before]
  return ch === ':' || ch === ',' || ch === '['
}

/**
 * 判断长数字是否处于 JSON 裸数值位置（对象属性值或任意长度数组元素），以便替换为合法 JSON 字符串。
 * @param {string} full 原文本。
 * @param {number} numStart 数值起始下标（含可选负号）。
 * @param {number} numEnd 数值结束下标。
 * @param {Array<{kind: '['|'{', isJsonArray: boolean, poisoned: boolean}>} containers 当前词法容器栈。
 * @returns {boolean} 是否处于 JSON 裸数值位置。
 */
function isJsonBareNumberContext(full, numStart, numEnd, containers) {
  const leftIdx = skipWsLeft(full, numStart - 1)
  const rightIdx = skipWsRight(full, numEnd)
  const leftCh = leftIdx >= 0 ? full[leftIdx] : ''
  const rightCh = rightIdx < full.length ? full[rightIdx] : ''
  // JSON 对象属性值：`"key": 6222021234567890123`
  if (leftCh === ':' && (rightCh === ',' || rightCh === '}' || rightIdx === full.length)) {
    const beforeColon = skipWsLeft(full, leftIdx - 1)
    if (beforeColon >= 0 && full[beforeColon] === '"') return true
  }
  // JSON 数组元素：`[6222021234567890123]` 或任意长度数组中的 `[0, 1, ..., 6222021234567890123]`
  if ((leftCh === '[' || leftCh === ',') && (rightCh === ',' || rightCh === ']')) {
    if (leftCh === '[') return isJsonArrayStart(full, leftIdx)
    const top = containers.length > 0 ? containers[containers.length - 1] : null
    return top !== null && top.kind === '[' && top.isJsonArray && !top.poisoned
  }
  return false
}

const D = '[0-9\\uff10-\\uff19]'
const DX = '[0-9Xx\\uff10-\\uff19\\uff38\\uff58]'
const LONG_NUMBER_RE = new RegExp(
  `(-?)(?<![0-9\\uff10-\\uff19A-Za-z_])(?:${D}{17}${DX}|${D}{11,})(?![0-9\\uff10-\\uff19A-Za-z_])`,
  'g',
)

// 分组编号（半角或全角数字，使用统一分隔符空格或连字符；排除 `.` `/` `:` 避免误伤日期/版本号/剂量）：
// - 3-4-4 手机号（1[3-9]x xxxx xxxx）
// - 6-8-4 / 6-4-4-4 身份证号（18 位，含校验位 X）
// - 4-4-4-4(/3~4) 银行卡号（15-19 位）
const GROUPED_NUMBER_RE = new RegExp(
  `(?<![0-9\\uff10-\\uff19A-Za-z_.:/-])(`
  + `[1\\uff11][3-9\\uff13-\\uff19]${D}([ \\u3000\\-\\uff0d])${D}{4}\\2${D}{4}`
  + `|${D}{6}([ \\u3000\\-\\uff0d])(?:[1\\uff11][9\\uff19]|[2\\uff12][0\\uff10])${D}{6}\\3${D}{3}${DX}`
  + `|${D}{6}([ \\u3000\\-\\uff0d])(?:[1\\uff11][9\\uff19]|[2\\uff12][0\\uff10])${D}{2}\\4${D}{4}\\4${D}{3}${DX}`
  + `|${D}{4}([ \\u3000\\-\\uff0d])${D}{4}\\5${D}{4}\\5${D}{3,4}(?:\\5${D}{1,4})?`
  + `)(?![0-9\\uff10-\\uff19A-Za-z_.:/-])`,
  'g',
)

function normalizeFullwidthDigits(str) {
  let out = ''
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i)
    if (code >= 0xff10 && code <= 0xff19) out += String.fromCharCode(code - 0xfee0)
    else if (code === 0xff38) out += 'X'
    else if (code === 0xff58) out += 'x'
    else out += str[i]
  }
  return out
}

function scrubLongNumbers(text) {
  let scanPos = 0
  let inDoubleQuote = false
  /** @type {Array<{kind: '['|'{', isJsonArray: boolean, poisoned: boolean}>} */
  const containers = []
  const afterContiguous = text.replace(LONG_NUMBER_RE, (fullMatch, sign, offset, full) => {
    const digits = fullMatch.slice(sign.length)
    const asciiDigits = normalizeFullwidthDigits(digits)
    const isAsciiOnly = asciiDigits === digits
    const digitsStart = offset + sign.length
    const digitsEnd = digitsStart + digits.length
    // 避开浮点数小数部分（如 `3.141592653589793`）。
    if (sign === '' && digitsStart > 1 && full[digitsStart - 1] === '.') {
      const prevCode = full.charCodeAt(digitsStart - 2)
      if (prevCode >= 48 && prevCode <= 57) return fullMatch
    }
    if (EPOCH_MS_PATTERN.test(asciiDigits)) return fullMatch
    if (insideUuid(full, digitsStart, digitsEnd)) return fullMatch
    while (scanPos < offset) {
      const ch = full[scanPos]
      if (inDoubleQuote) {
        if (ch === '\n' || ch === '\r') {
          inDoubleQuote = false
        } else if (ch === '\\') {
          scanPos += 2
          continue
        } else if (ch === '"') {
          inDoubleQuote = false
        }
        scanPos += 1
        continue
      }
      if (ch === '"') {
        inDoubleQuote = true
      } else if (ch === '[') {
        containers.push({ kind: '[', isJsonArray: isJsonArrayStart(full, scanPos), poisoned: false })
      } else if (ch === '{') {
        containers.push({ kind: '{', isJsonArray: false, poisoned: false })
      } else if (ch === ']') {
        if (containers.length > 0 && containers[containers.length - 1].kind === '[') containers.pop()
      } else if (ch === '}') {
        if (containers.length > 0 && containers[containers.length - 1].kind === '{') containers.pop()
      } else if ((ch === ';' || ch === '=') && containers.length > 0) {
        containers[containers.length - 1].poisoned = true
      }
      scanPos += 1
    }
    if (isAsciiOnly && !inDoubleQuote && isJsonBareNumberContext(full, offset, digitsEnd, containers)) {
      return '"[编号已省略]"'
    }
    return `${sign}[编号已省略]`
  })
  return afterContiguous.replace(GROUPED_NUMBER_RE, (fullMatch, _group, _s1, _s2, _s3, _s4, offset, full) => {
    const start = offset
    const end = offset + fullMatch.length
    if (insideUuid(full, start, end)) return fullMatch
    const asciiDigits = normalizeFullwidthDigits(fullMatch).replace(/[ \u3000\-\uff0d]/g, '')
    if (asciiDigits.length < 11 || asciiDigits.length > 19) return fullMatch
    return '[编号已省略]'
  })
}

const SCRUBBERS = [
  {
    // 引号包裹的 JSON 转义 Windows 路径（允许目录/文件名含空格，如 `{"path":"C:\\Users\\Alice Smith\\migrate.py"}`）。
    id: 'windows-quoted-json-path',
    pattern: /(\\")([A-Za-z]:\\\\(?:[^"\\:*?<>|\r\n]|\\\\)+)(\\")|(?<!\\)(")([A-Za-z]:\\\\(?:[^"\\:*?<>|\r\n]|\\\\)+)(")/g,
    replacement: (_full, eOpen, _eBody, eClose, open, _body, close) => (
      eOpen ? `${eOpen}[路径已省略]${eClose}` : `${open}[路径已省略]${close}`
    ),
  },
  {
    // JSON 转义形态的 Windows 路径（含目录空格），优先于普通反斜杠规则，绝不吞掉 JSON 结尾的 `\"`。
    id: 'windows-json-path',
    pattern: new RegExp(
      `(?<![A-Za-z0-9_])[A-Za-z]:\\\\\\\\(?:${WIN_DIR_SEG}(?:\\\\\\\\|\\/))*(?:${WIN_TAIL_SEG})`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // 引号包裹的普通 Windows 路径（支持带空格目录与文件名，如 `"C:\Users\Alice Smith\my doc.py"`）；
    // 禁止把 JSON 字符串内的 `\"` / `\n` 误当作路径收口，保持 JSON 合法。
    id: 'windows-quoted-path',
    pattern: /(?<!\\)(["'`])([A-Za-z]:(?:\/(?!\/)[^"'`\\:*?<>|\r\n]+|\\(?![\\"])(?:[^"'`\\:*?<>|\r\n]|\\(?![\\"nrt]))+))(?<!\\)\1/g,
    replacement: '$1[路径已省略]$1',
  },
  {
    // 普通 Windows 路径（反斜杠与正斜杠，目录段支持空格），排除 `x://` URL 与 `\"` JSON 转义引号。
    id: 'windows-path',
    pattern: new RegExp(
      `(?<![A-Za-z0-9_])[A-Za-z]:(?:\\\\(?![\\\\"])|\\/(?!\\/))(?:${WIN_DIR_SEG}(?:\\\\(?![\\\\"])|\\/))*(?:${WIN_TAIL_SEG})`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // 引号包裹的 JSON 转义 UNC 路径（支持带空格共享名/目录）。
    id: 'unc-quoted-json-path',
    pattern: /(\\")(\\\\\\\\[^"\\/\s:*?<>|\r\n]+\\\\\\\\(?:[^"\\:*?<>|\r\n]|\\\\)+)(\\")|(?<!\\)(")(\\\\\\\\[^"\\/\s:*?<>|\r\n]+\\\\\\\\(?:[^"\\:*?<>|\r\n]|\\\\)+)(")/g,
    replacement: (_full, eOpen, _eBody, eClose, open, _body, close) => (
      eOpen ? `${eOpen}[路径已省略]${eClose}` : `${open}[路径已省略]${close}`
    ),
  },
  {
    // JSON 转义形态的 UNC 路径（如 `\\\\fileserver\\share\\dir\\file`）。
    id: 'unc-json-path',
    pattern: new RegExp(
      `\\\\\\\\\\\\\\\\[^\\\\/\\s:*?"<>|\\r\\n]+\\\\\\\\(?:${WIN_DIR_SEG}\\\\\\\\)*[^\\\\/\\s:*?"<>|\\r\\n]+`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // 引号包裹的普通 UNC 路径（反斜杠与正斜杠，支持空格，不跨 JSON `\"` / `\n` 转义）。
    id: 'unc-quoted-path',
    pattern: /(?<!\\)(["'`])(\\\\[^\\/\s:*?"<>|\r\n]+\\(?:[^"'`\\:*?<>|\r\n]|\\(?![\\"nrt]))+|\/\/[A-Za-z0-9][A-Za-z0-9._-]*\/[^"'`\\/\r\n]+\/[^"'`\\\r\n]+)(?<!\\)\1/g,
    replacement: '$1[路径已省略]$1',
  },
  {
    id: 'unc-path',
    pattern: new RegExp(
      `\\\\\\\\[^\\\\/\\s:*?"<>|\\r\\n]+\\\\(?:${WIN_DIR_SEG}\\\\)*[^\\\\/\\s:*?"<>|\\r\\n]+`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // 正斜杠 UNC 路径（如 `//fileserver/share/team/secret.docx`），排除 `http(s)://`、`file://` 与 `// comment`。
    id: 'unc-slash-path',
    pattern: new RegExp(
      `(?<=^|[\\s("'\`=,[{])\\/\\/[A-Za-z0-9][A-Za-z0-9._-]*\\/(?:${POSIX_SPACE_DIR_SEG}\\/)+[^\\s"'\`),}\\]]+`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // 引号包裹的 POSIX 敏感根路径与 `~/` 家目录路径（允许空格，如 `{"path":"/Users/Alice Smith/app.js"}`，不跨 JSON `\"` / `\n`）。
    id: 'posix-quoted-path',
    pattern: new RegExp(
      `(\\\\["'])(\\/${POSIX_HOME_ROOTS}\\/[^"'\\\\\\r\\n]+|~(?:\\/|\\\\\\\\)[^"'\\\\\\r\\n]+)(\\1)|(?<!\\\\)(["'\`])(\\/${POSIX_HOME_ROOTS}\\/[^"'\`\\\\\\r\\n]+|~(?:\\/[^"'\`\\\\\\r\\n]+|\\\\\\\\(?:[^"'\`\\\\\\r\\n]|\\\\\\\\)+|\\\\(?![\\\\"])(?:[^"'\`\\\\\\r\\n]|\\\\(?![\\\\"nrt]))+))(?<!\\\\)\\4`,
      'g',
    ),
    replacement: (_full, eOpen, _eBody, eClose, open) => (
      eOpen ? `${eOpen}[路径已省略]${eClose}` : `${open}[路径已省略]${open}`
    ),
  },
  {
    // 用 lookbehind 保留前导分隔符/引号与 file:// 前缀，支持有界目录空格，绝不输出 `$1`、不破坏 JSON、不误伤 http(s) URL。
    id: 'posix-home-path',
    pattern: new RegExp(
      `(?<=^|[\\s("'\`=,:]|file:\\/\\/)\\/${POSIX_HOME_ROOTS}\\/(?:${POSIX_SPACE_DIR_SEG}\\/+)*${POSIX_UNQUOTED_TAIL_OPT}`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // JSON 转义反斜杠家目录路径（如 `~\\Documents\\secret.txt`）。
    id: 'tilde-json-path',
    pattern: new RegExp(
      `(?<=^|[\\s("'\`=,:])~\\\\\\\\(?:${WIN_DIR_SEG}(?:\\\\\\\\|\\/))*(?:[^\\\\/\\s:*?"<>|\\r\\n]+)`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // `~/...` 与 `~\...` 家目录路径（支持有界目录空格、反斜杠转义空格与 Windows 目录空格）。
    id: 'tilde-home-path',
    pattern: new RegExp(
      `(?<=^|[\\s("'\`=,:])~(?:\\/(?:(?:${POSIX_SPACE_DIR_SEG}\\/+)+${POSIX_UNQUOTED_TAIL_OPT}|${POSIX_UNQUOTED_TAIL_REQ})|\\\\(?![\\\\"])(?:${WIN_DIR_SEG}(?:\\\\(?![\\\\"])|\\/))*(?:[^\\\\/\\s:*?"<>|\\r\\n]+))`,
      'g',
    ),
    replacement: '[路径已省略]',
  },
  {
    // 带主机的 `file://host/path` URI（如 `file://fileserver/share/a.txt`、`file://localhost/Users/alice/a.txt`），
    // 保留 `file://` 协议前缀；`file:///Users/...` 与 `file:///C:/...` 仍由下方规则处理保持精确兼容。
    id: 'file-host-uri-path',
    // `\/Y+` 等价于 `(?:\/Y+)+`（Y 含 `/`），去掉嵌套量词，避免重叠字符类在回溯时拆分路径段。
    pattern: /(?<=file:\/\/)[A-Za-z0-9._-]+\/[^\s"'`),}\]]+/gi,
    replacement: '[路径已省略]',
  },
  {
    // `smb://` 共享 URI（引号与裸形态）
    id: 'smb-uri-quoted-path',
    pattern: /(?<!\\)(["'`])(smb:\/\/[^"'`\\\r\n]+)(?<!\\)\1/gi,
    replacement: '$1[路径已省略]$1',
  },
  {
    id: 'smb-uri-path',
    pattern: /(?<=^|[\s("'`=,:([{])smb:\/\/[^\s"'`),}\]]+/gi,
    replacement: '[路径已省略]',
  },
  {
    // 环境变量路径（`%USERPROFILE%\...`、`$HOME/...`、`${HOME}/...` 等，引号与裸形态）
    id: 'env-quoted-path',
    pattern: /(?<!\\)(["'`])((?:%(?:USERPROFILE|APPDATA|LOCALAPPDATA|HOMEPATH|TEMP|TMP)%(?:\\\\|\\|\/)|\$(?:HOME|\{HOME\})(?:\/|\\\\|\\))(?:[^"'`\\\r\n]|\\\\|\\(?![\\"nrt]))+)(?<!\\)\1/gi,
    replacement: '$1[路径已省略]$1',
  },
  {
    id: 'env-json-path',
    pattern: new RegExp(
      `%(?:USERPROFILE|APPDATA|LOCALAPPDATA|HOMEPATH|TEMP|TMP)%\\\\\\\\(?:${WIN_DIR_SEG}(?:\\\\\\\\|\\/))*(?:[^\\\\/\\s:*?"<>|\\r\\n]+)`,
      'gi',
    ),
    replacement: '[路径已省略]',
  },
  {
    id: 'env-path',
    pattern: new RegExp(
      `(?:%(?:USERPROFILE|APPDATA|LOCALAPPDATA|HOMEPATH|TEMP|TMP)%(?:\\\\(?![\\\\"])(?:${WIN_DIR_SEG}(?:\\\\(?![\\\\"])|\\/))*(?:[^\\\\/\\s:*?"<>|\\r\\n]+)|\\/(?:${POSIX_SPACE_DIR_SEG}\\/+)*${POSIX_UNQUOTED_TAIL_REQ})|\\$(?:HOME|\\{HOME\\})(?:\\/(?:(?:${POSIX_SPACE_DIR_SEG}\\/+)+${POSIX_UNQUOTED_TAIL_OPT}|${POSIX_UNQUOTED_TAIL_REQ})|\\\\(?![\\\\"])(?:${WIN_DIR_SEG}(?:\\\\(?![\\\\"])|\\/))*(?:[^\\\\/\\s:*?"<>|\\r\\n]+)))`,
      'gi',
    ),
    replacement: '[路径已省略]',
  },
  {
    // 文本侧相对路径：仅在明确前缀（`./`、`../`、`.\`、`..\`）下脱敏，避免误伤 `a/b`、版本号或散文。
    id: 'explicit-relative-quoted-path',
    pattern: /(?<!\\)(["'`])(\.\.?(?:\/[^"'`\\\r\n]+|\\(?![\\"])(?:[^"'`\\\r\n]|\\(?![\\"nrt]))+))(?<!\\)\1/g,
    replacement: '$1[路径已省略]$1',
  },
  {
    id: 'explicit-relative-path',
    pattern: /(?<=^|[\s("'`=,:([{])\.\.?(?:\/[^\s"'`),}\]]+|\\(?![\\"])[^\s"'`),}\]]+)/g,
    replacement: '[路径已省略]',
  },
  {
    id: 'email',
    apply: scrubEmails,
  },
  {
    // 仅脱敏 11 位及以上的长编号（手机号/卡号/身份证号/长账号），避开日期/时间戳/UUID/小数，并在 JSON 数值位保持 JSON 合法。
    id: 'long-number',
    apply: scrubLongNumbers,
  },
]

/** 结构化参数与文本键值对里明确不是凭据的配置/统计/分页键名白名单（归一化小写、去分隔符）。 */
const NON_SENSITIVE_ARG_KEYS = new Set([
  'secretpolicy',
  'maxtokens',
  'maxoutputtokens',
  'maxinputtokens',
  'inputtokens',
  'outputtokens',
  'prompttokens',
  'completiontokens',
  'cachedtokens',
  'totaltokens',
  'reasoningtokens',
  'cachereadtokens',
  'cachewritetokens',
  'budgetmaxtokenspersession',
  'budgetmaxtokensperday',
  'tokencount',
  'tokenscount',
  'requesttoken',
  'cancellationtoken',
  'pagetoken',
  'nextpagetoken',
  'prevpagetoken',
  'continuationtoken',
  'synctoken',
])

/** 凭据字段上常见的非秘密占位值（小写精确匹配），避免对良性默认值过度打码或 block 误拦。 */
const BENIGN_PLACEHOLDER_VALUES = new Set([
  'none',
  'null',
  'nil',
  'undefined',
  'false',
  'true',
  'disabled',
  'enabled',
  'off',
  'on',
  'empty',
  'n/a',
  'na',
  'redacted',
  'omitted',
  'masked',
  'placeholder',
  'changeme',
  'change_me',
  'change-me',
  'replaceme',
  'replace_me',
  'replace-me',
  'replace_this',
  'replace-this',
  'not_set',
  'not-set',
  'notset',
  'not_configured',
  'not-configured',
  'todo',
  'tbd',
  'fixme',
  'set_me',
  'set-me',
  'fill_me',
  'fill-me',
  'insert_here',
  'insert-here',
  'example',
  'sample',
  'dummy',
  'unset',
  'unknown',
  'negative',
  'positive',
  'required',
  '[凭据已脱敏]',
  '[私钥已脱敏]',
])

function isNonSensitiveKeyName(keyName) {
  if (typeof keyName !== 'string') return true
  const trimmed = keyName.trim()
  if (trimmed === '') return true
  if (trimmed.length <= 128) {
    const compactFull = trimmed.toLowerCase().replace(/[_.-]/g, '')
    if (NON_SENSITIVE_ARG_KEYS.has(compactFull)) return true
    const compactFullNoVer = compactFull.replace(/(?:v?\d{1,3})$/, '')
    if (compactFullNoVer !== compactFull && NON_SENSITIVE_ARG_KEYS.has(compactFullNoVer)) return true
  }
  const lastDot = trimmed.lastIndexOf('.')
  const lastSeg = lastDot >= 0 ? trimmed.slice(lastDot + 1) : trimmed
  if (lastSeg.length > 128) return false
  const compactSeg = lastSeg.toLowerCase().replace(/[_-]/g, '')
  if (NON_SENSITIVE_ARG_KEYS.has(compactSeg)) return true
  const compactSegNoVer = compactSeg.replace(/(?:v?\d{1,3})$/, '')
  return compactSegNoVer !== compactSeg && NON_SENSITIVE_ARG_KEYS.has(compactSegNoVer)
}

const BENIGN_NAMED_PLACEHOLDER_RE =
  /^(?:your|example|sample|dummy|fake|placeholder)[_-](?:api[_-]?key|api[_-]?token|api[_-]?secret|access[_-]?key|access[_-]?token|auth[_-]?token|bearer[_-]?token|refresh[_-]?token|session[_-]?token|client[_-]?secret|app[_-]?secret|jwt[_-]?secret|webhook[_-]?secret|signing[_-]?secret|private[_-]?key|secret[_-]?key|secret[_-]?token|secret|token|password|passwd|passphrase|pwd|key|credential|cookie)(?:[_-]here)?$/i

function isLikelySecretTemplateInner(inner) {
  const s = inner.trim()
  if (s.length === 0) return false
  if (/^(?:sk-|rk_|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AIza|npm_|AKIA|ASIA|LTAI|AKID|eyJ)/.test(s)) {
    return true
  }
  // 排除混合大小写且含数字的不透明随机口令（如 `S3cureRealPass99`），
  // 同时允许全大写环境变量（`DB_PASS_2`、`OPENAI_API_KEY`）与无数字驼峰/点分变量（`secrets.apiKey`）。
  if (/[A-Z]/.test(s) && /[a-z]/.test(s) && /\d/.test(s)) return true
  return false
}

function isBenignPlaceholderValue(raw) {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (trimmed.length === 0) return true
  if (BENIGN_PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) return true
  // 全星号/掩码符（如 `***`、`••••••`、`xxxxxx`）
  if (/^[*•·xX\-_]+$/.test(trimmed)) return true
  // 精确的占位短语（如 `YOUR_API_KEY`、`your_token_here`）：仅允许全大写或全小写且命中已知有限短语集，
  // 彻底阻止 `your_S3cureRealPass99` 等真实口令借通配前缀绕过。
  if (
    (trimmed === trimmed.toUpperCase() || trimmed === trimmed.toLowerCase())
    && BENIGN_NAMED_PLACEHOLDER_RE.test(trimmed)
  ) {
    return true
  }
  // 模板/环境变量占位符（如 `${OPENAI_API_KEY}`、`%PASSWORD%`、`{{API_KEY}}`、`<YOUR_TOKEN>`）
  const tplMatch =
    /^(?:\$\{([A-Za-z0-9_.-]+)\}|\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}|%([A-Za-z_][A-Za-z0-9_.-]{1,63})%|<([A-Za-z0-9_.\s-]{2,64})>)$/.exec(trimmed)
  if (tplMatch) {
    const inner = tplMatch[1] ?? tplMatch[2] ?? tplMatch[3] ?? tplMatch[4] ?? ''
    if (!isLikelySecretTemplateInner(inner)) return true
  }
  // Shell 环境变量占位符（仅全大写 `$PASSWORD` / `$API_KEY`，避免放过 `$supersecretpassword` 或 `$MyPass123`）
  if (/^\$[A-Z_][A-Z0-9_]{1,63}$/.test(trimmed)) {
    return true
  }
  return false
}

/** 凭据扩展键（pass/auth/credential/sessionId）上的常见非秘密配置/状态词（小写）。 */
const BENIGN_LONG_KEY_VALUES = new Set([
  'oauth',
  'oauth2',
  'oauth2.0',
  'oauth2-pkce',
  'oidc',
  'saml',
  'saml2',
  'basic',
  'bearer',
  'digest',
  'jwt',
  'ntlm',
  'kerberos',
  'mtls',
  'tls',
  'ssl',
  'sso',
  'ldap',
  'ldaps',
  'apikey',
  'api_key',
  'api-key',
  'token',
  'password',
  'anonymous',
  'public',
  'private',
  'local',
  'default',
  'custom',
  'auto',
  'manual',
  'required',
  'optional',
  'strict',
  'readonly',
  'readwrite',
  'passed',
  'failed',
  'skipped',
  'pending',
  'ok',
  'yes',
  'no',
  'pass',
  'fail',
  'auth',
  'scram-sha-256',
  'md5',
  'trust',
  'peer',
  'ident',
  'cert',
  'aws-iam',
  'iam',
  'sigv4',
  'pkce',
])

const KEY_VERSION_SUFFIX = '(?:[_-]?(?:v\\d{1,3}|\\d{1,3}|new|old|prod|dev|test|staging|local|backup|primary|secondary))?'
const CN_KEY_VERSION_SUFFIX = '(?:[_-]?(?:v\\d{1,3}|\\d{1,3}))?'
const PWD_KEY_RE = new RegExp(`(?:^|[_.-])pwd${KEY_VERSION_SUFFIX}$`, 'i')
const PASS_KEY_RE = new RegExp(`(?:^|[_.-])pass${KEY_VERSION_SUFFIX}$`, 'i')

const STRONG_CREDENTIAL_KEY_RE = new RegExp(
  `(?:^|[_.-])(?:passwords?|passwd|passphrases?|pgpassword|pwd|secrets?|tokens?|api[_-]?keys?|api[_-]?tokens?|api[_-]?secrets?|secret[_-]?keys?|secret[_-]?tokens?|client[_-]?keys?|client[_-]?secrets?|app[_-]?secrets?|jwt[_-]?secrets?|signing[_-]?keys?|signing[_-]?secrets?|consumer[_-]?keys?|consumer[_-]?secrets?|webhook[_-]?secrets?|private[_-]?keys?|access[_-]?keys?|access[_-]?tokens?|auth[_-]?tokens?|refresh[_-]?tokens?|session[_-]?tokens?|bearer[_-]?tokens?|encryption[_-]?keys?|master[_-]?keys?|otp(?:[_-]?(?:codes?|secrets?|tokens?))?|totp[_-]?secrets?|mnemonics?|seed[_-]?phrases?|recovery[_-]?(?:keys?|codes?|phrases?)|authorization|cookies?|set[_-]?cookie|x[_-]?api[_-]?keys?|x[_-]?auth[_-]?tokens?)${KEY_VERSION_SUFFIX}$|(?:密[ _]?码|密[ _]?碼|口[ _]?令|密[ _]?钥|密[ _]?鑰)${CN_KEY_VERSION_SUFFIX}$`,
  'i',
)

const LONG_VALUE_CREDENTIAL_KEY_RE = new RegExp(
  `(?:^|[_.-])(?:pass|auth|credentials?|session[_-]?ids?|sessionids?)${KEY_VERSION_SUFFIX}$`,
  'i',
)

function normalizeArgKey(key) {
  const trimmed = key.trim()
  // 键分类规则均为后缀锚定；截取有界尾窗并消除 ([A-Z]+) 回溯，防止长大写 key 触发二次复杂度。
  const bounded = trimmed.length > 128 ? `~${trimmed.slice(-127)}` : trimmed
  return bounded
    .replace(/\s+/g, '_')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
}

function classifyCredentialKey(keyName) {
  if (typeof keyName !== 'string' || keyName.trim() === '') return null
  if (isNonSensitiveKeyName(keyName)) return null
  const norm = normalizeArgKey(keyName)
  if (STRONG_CREDENTIAL_KEY_RE.test(norm)) return 'strong'
  if (LONG_VALUE_CREDENTIAL_KEY_RE.test(norm)) return 'long-value'
  return null
}

function isPassKey(keyName) {
  if (typeof keyName !== 'string') return false
  return PASS_KEY_RE.test(normalizeArgKey(keyName))
}

function isSensitiveLongKeyValue(keyName, value) {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (trimmed.length === 0) return false
  if (isBenignPlaceholderValue(trimmed)) return false
  if (BENIGN_LONG_KEY_VALUES.has(trimmed.toLowerCase())) return false
  const minLen = isPassKey(keyName) ? 8 : 12
  return trimmed.length >= minLen
}

function isChineseProseHint(value) {
  if (typeof value !== 'string') return false
  if (!/^[\u4e00-\u9fff]+$/.test(value)) return false
  return /(?:请|不要|不能|不可|勿|应该|需要|建议|通过|硬编码|源码|联系|管理员|重置|配置|设置|说明|注意|避免|为空|空的|未设置|无效|已过期|已修改|保存在|存储在|位于)/.test(value)
}

function isPwdKey(keyName) {
  if (typeof keyName !== 'string') return false
  return PWD_KEY_RE.test(normalizeArgKey(keyName))
}

function looksLikeFilePath(raw) {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (trimmed === '' || trimmed === '.' || trimmed === '..') return true
  if (
    trimmed.startsWith('/')
    || trimmed.startsWith('~/')
    || trimmed.startsWith('./')
    || trimmed.startsWith('../')
    || trimmed.startsWith('\\\\')
  ) {
    return true
  }
  return /^[A-Za-z]:[\\/]/.test(trimmed)
}

/** 通用高置信凭据键名片段（与结构化共用键表；排除裸 `key`，非凭据键、路径型 `*pwd` 与长值键良性枚举由共享谓词过滤）。 */
const CREDENTIAL_KEY_CORE =
  `(?:(?:api[_ -]?(?:keys?|tokens?|secrets?)|secret[_ -]?(?:keys?|tokens?)|client[_ -]?(?:keys?|secrets?)|app[_ -]?secrets?|jwt[_ -]?secrets?|signing[_ -]?(?:keys?|secrets?)|consumer[_ -]?(?:keys?|secrets?)|webhook[_ -]?secrets?|private[_ -]?keys?|access[_ -]?(?:keys?|tokens?)|auth[_ -]?tokens?|refresh[_ -]?tokens?|session[_ -]?tokens?|bearer[_ -]?tokens?|encryption[_ -]?keys?|master[_ -]?keys?|otp(?:[_ -]?(?:codes?|secrets?|tokens?))?|totp[_ -]?secrets?|mnemonics?|seed[_ -]?phrases?|recovery[_ -]?(?:keys?|codes?|phrases?)|passphrases?|passwd|passwords?|pgpassword|secrets?|tokens?|pwd|pass|auth|credentials?|session[_ -]?ids?|sessionids?)${KEY_VERSION_SUFFIX}|(?:密[ _]?码|密[ _]?碼|口[ _]?令|密[ _]?钥|密[ _]?鑰)${CN_KEY_VERSION_SUFFIX})`

/** YAML 节点修饰前缀（可选锚点 `&anchor` 或标签 `!!str` / `!secret`，仅匹配同行水平空白）。 */
const YAML_VALUE_DECORATOR = '(?:(?:&[A-Za-z0-9_-]+|![!A-Za-z0-9_./:-]+)[ \\t]+){0,2}'

const ASSIGNED_KEY_PREFIX =
  `((?:\\\\?["'])?(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]{0,64}${CREDENTIAL_KEY_CORE})(?:\\\\?["'])?\\s*[:=\\uff1a\\uff1d]\\s*${YAML_VALUE_DECORATOR})`

/**
 * 双引号内凭据值原子（允许空格、重音、中文、emoji 及 JSON 转义序列；排除闭合双引号、未转义反斜杠与控制字符）。
 * 通用反斜杠分支用 `(?!u)` 与 Unicode 分支互斥，避免 `\uXXXX` 既能整体匹配又能拆成 `\`+`u`+四位十六进制而指数回溯。
 */
const DOUBLE_QUOTED_CRED_VALUE =
  '(?:\\\\(?:u[0-9a-fA-F]{4}|(?!u)[^\\r\\n])|[^"\\\\\\x00-\\x1f]){8,}'

/** name/value（或 value/name）对的值原子：与上条同样保证 `\uXXXX` 只走 Unicode 分支，并排除两种引号。 */
const CONTAINER_PAIR_QUOTED_VALUE =
  '(?:\\\\(?:u[0-9a-fA-F]{4}|(?!u)[^\\r\\n])|[^"\'\\\\\\r\\n]){8,}'

/** 单引号内凭据值原子（允许空格与非 ASCII，排除闭合单引号、未转义反斜杠与控制字符；零回溯）。 */
const SINGLE_QUOTED_CRED_VALUE =
  '(?:\\\\[^\\r\\n]|[^\'\\\\\\x00-\\x1f]){8,}'

/** 反引号内凭据值原子（允许空格与非 ASCII，排除闭合反引号、未转义反斜杠与控制字符；零回溯）。 */
const BACKTICK_QUOTED_CRED_VALUE =
  '(?:\\\\[^\\r\\n]|[^`\\\\\\x00-\\x1f]){8,}'

/**
 * 二次转义 JSON 引号（`\"...\"` / `\'...\'`）内凭据值原子：
 * - `\\\\\\\\`（4 反斜杠）代表内层字面反斜杠；
 * - `\\\\\\["']`（3 反斜杠 + 引号）代表内层转义引号；
 * - `\\\\[^"'\\\\\\r\\n]`（2 反斜杠 + 字符）代表内层 `\n`/`\t`/`\uXXXX` 等；
 * 单个 `\"` 留给闭合定界符，允许空格与非 ASCII，避免吃穿后续字段。
 */
const ESCAPED_QUOTED_CRED_VALUE =
  '(?:\\\\\\\\\\\\\\\\|\\\\\\\\\\\\["\']|\\\\\\\\[^"\'\\\\\\r\\n]|[^"\'\\\\\\x00-\\x1f]){8,}'

/** 未加引号的凭据值（允许非 ASCII、重音、emoji 与常见口令特殊字符，停在空白、引号、括号与中英文分隔标点前）。 */
const BARE_CRED_VALUE =
  '[^\\s\\x00-\\x1f\\x7f"\'`,;:()\\[\\]{}<>\\\\|\\u3000-\\u303f\\uff01-\\uff0f\\uff1a-\\uff20\\uff3b-\\uff40\\uff5b-\\uff65]{8,}'

// 键名前缀带左边界与 64 字符上限，避免长无分隔串触发 O(n^2) 回溯；拆分为双引号/单引号/反引号/二次转义/裸值五条无歧义规则。
const ASSIGNED_DOUBLE_QUOTED_RE = new RegExp(
  `${ASSIGNED_KEY_PREFIX}(?<!\\\\)(")(?!\\[凭据已脱敏\\])(${DOUBLE_QUOTED_CRED_VALUE})"`,
  'gi',
)

const ASSIGNED_SINGLE_QUOTED_RE = new RegExp(
  `${ASSIGNED_KEY_PREFIX}(?<!\\\\)(')(?!\\[凭据已脱敏\\])(${SINGLE_QUOTED_CRED_VALUE})'`,
  'gi',
)

const ASSIGNED_BACKTICK_QUOTED_RE = new RegExp(
  `${ASSIGNED_KEY_PREFIX}(?<!\\\\)(\`)(?!\\[凭据已脱敏\\])(${BACKTICK_QUOTED_CRED_VALUE})\``,
  'gi',
)

const ASSIGNED_ESCAPED_QUOTED_RE = new RegExp(
  `${ASSIGNED_KEY_PREFIX}(\\\\)(["'])(?!\\[凭据已脱敏\\])(${ESCAPED_QUOTED_CRED_VALUE})\\3\\4`,
  'gi',
)

const ASSIGNED_BARE_RE = new RegExp(
  `${ASSIGNED_KEY_PREFIX}(?!\\\\?["'\`])(?!\\[凭据已脱敏\\])(${BARE_CRED_VALUE})`,
  'gi',
)

// Unicode 转义键名（如 `{"pass\u0077ord":"..."}` 或二次转义 `\"pass\\u0077ord\":\"...\"`），仅在文本含 `\u` 时触发。
const UNICODE_KEY_PREFIX =
  '((?:\\\\?["\'])([^"\'\\\\\\r\\n]{0,90}\\\\{1,2}u[0-9a-fA-F]{4}(?:[^"\'\\\\\\r\\n]|\\\\{1,2}u[0-9a-fA-F]{4}){0,90})(?:\\\\?["\'])\\s*[:=\\uff1a\\uff1d]\\s*)'

const UNICODE_KEY_DOUBLE_QUOTED_RE = new RegExp(
  `${UNICODE_KEY_PREFIX}(?<!\\\\)(")(?!\\[凭据已脱敏\\])(${DOUBLE_QUOTED_CRED_VALUE})"`,
  'gi',
)

const UNICODE_KEY_SINGLE_QUOTED_RE = new RegExp(
  `${UNICODE_KEY_PREFIX}(?<!\\\\)(')(?!\\[凭据已脱敏\\])(${SINGLE_QUOTED_CRED_VALUE})'`,
  'gi',
)

const UNICODE_KEY_BACKTICK_QUOTED_RE = new RegExp(
  `${UNICODE_KEY_PREFIX}(?<!\\\\)(\`)(?!\\[凭据已脱敏\\])(${BACKTICK_QUOTED_CRED_VALUE})\``,
  'gi',
)

const UNICODE_KEY_ESCAPED_QUOTED_RE = new RegExp(
  `${UNICODE_KEY_PREFIX}(\\\\)(["'])(?!\\[凭据已脱敏\\])(${ESCAPED_QUOTED_CRED_VALUE})\\3\\4`,
  'gi',
)

const UNICODE_KEY_BARE_RE = new RegExp(
  `${UNICODE_KEY_PREFIX}(?!\\\\?["'\`])(?!\\[凭据已脱敏\\])(${BARE_CRED_VALUE})`,
  'gi',
)

function decodeUnicodeEscapedKey(rawKey) {
  if (typeof rawKey !== 'string' || rawKey.length > 96 || !rawKey.includes('\\u')) return null
  let changed = false
  const decoded = rawKey.replace(/\\{1,2}u([0-9a-fA-F]{4})/g, (_m, hex) => {
    changed = true
    return String.fromCharCode(parseInt(hex, 16))
  })
  return changed ? decoded : null
}

const DOTTED_IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\??\.[A-Za-z_$][A-Za-z0-9_$]*)+$/
const PURE_IDENTIFIER_RE = /^[A-Za-z_]+$/
const CODE_DECL_BEFORE_KEY_RE =
  /(?:^|[;{(\r\n\s])(?:const|let|var|val|final|private|public|protected|static|return)\s+$/
const SHELL_COMPAT_DECL_BEFORE_KEY_RE =
  /(?:^|[;{(\r\n\s])(?:local|readonly)\s+$/
const CODE_RECEIVER_KEY_RE =
  /^(?:this|self|cls|ctx|req|res|request|response|state|props|opts|options|cfg|config|params|headers|session|user|client)\./i
const TS_TYPE_TAIL_RE =
  /^\s*[|&]\s*(?:null|undefined|string|number|boolean|unknown|any|never|[A-Z][A-Za-z0-9_]*)\b/

function hasOpaqueTokenSegment(dottedValue) {
  for (const seg of dottedValue.split(/\??\./)) {
    if (seg.length < 16) continue
    if (/^[A-Z0-9_]+$/.test(seg) && seg.includes('_')) continue
    const digits = (seg.match(/\d/g) ?? []).length
    if (digits >= 3 && /[A-Za-z]/.test(seg)) return true
  }
  return false
}

function isPureIdentifierCodeContext(keyName, bareCtx) {
  const { text, matchStart, prefix, endIndex } = bareCtx
  if (typeof text !== 'string' || typeof matchStart !== 'number' || typeof prefix !== 'string') return false
  // 带引号的键（如 `"password": supersecret`）不属于代码变量声明
  if (prefix.startsWith('"') || prefix.startsWith('\'') || prefix.startsWith('\\')) return false
  if (prefix.includes('=')) {
    const hasSpacedEquals = /\s=\s/.test(prefix)
    // 1. 明确声明关键字前缀（如 `const token = defaultAuthToken`、`export const token = ...`）；
    //    刻意排除裸 `export `，且对同时属于 Shell 字面量赋值的 `local`/`readonly` 要求 `=` 两侧留白
    //    （`local PASSWORD=literal` / `readonly password=literal` 失败关闭，Lua/TS `local password = someVar` 保留）。
    const beforeKey = text.slice(Math.max(0, matchStart - 32), matchStart)
    if (CODE_DECL_BEFORE_KEY_RE.test(beforeKey)) return true
    if (hasSpacedEquals && SHELL_COMPAT_DECL_BEFORE_KEY_RE.test(beforeKey)) return true
    // 2. 代码对象接收器赋值（如 `this.token = incomingToken`、`self.password = raw_password`）；
    //    要求 `=` 两侧留白，确保无空格 `.properties`（如 `user.password=literal`、`config.password=literal`）失败关闭。
    if (hasSpacedEquals && CODE_RECEIVER_KEY_RE.test(keyName)) return true
  } else if (prefix.includes(':') && typeof endIndex === 'number') {
    // 3. 强类型联合/交叉标注（如 `password: PasswordSchema | undefined`）
    const tail = text.slice(endIndex, Math.min(text.length, endIndex + 32))
    if (TS_TYPE_TAIL_RE.test(tail)) return true
  }
  return false
}

const CODE_DOTTED_ROOT_RE =
  /^(?:process|env|os|sys|req|request|res|response|ctx|context|cfg|config|settings|app|client|server|session|user|auth|headers|cookies|params|query|body|state|props|opts|options|this|self|cls|localStorage|sessionStorage|document|window|globalThis|import|Deno|Bun|z)\??\./

function isBareCodeExpression(keyName, value, bareCtx) {
  const { text, prefix, endIndex } = bareCtx
  // 1. 紧跟函数调用 `(`、索引 `[`、泛型 `<`、作用域 `::` 或成员箭头 `->`
  if (typeof text === 'string' && typeof endIndex === 'number' && endIndex < text.length) {
    const nextCh = text[endIndex]
    if (nextCh === '(' || nextCh === '[' || nextCh === '<') return true
    if (nextCh === ':' && text[endIndex + 1] === ':') return true
    if (nextCh === '>' && value.endsWith('-')) return true
  }
  // 2. 点分属性/方法引用（如 `process.env.GITHUB_TOKEN`、`req.cookies.token`、`req?.headers?.authorization`）；
  //    无空格的 `.env` 形态（如 `password=alpha.beta.gamma`）若无已知代码根对象且非代码声明则失败关闭。
  if (DOTTED_IDENTIFIER_RE.test(value) && !hasOpaqueTokenSegment(value)) {
    const hasSpacedAssign = typeof prefix === 'string' && /(?:\s[:=]|[:=]\s)/.test(prefix)
    if (
      value.includes('?.')
      || CODE_DOTTED_ROOT_RE.test(value)
      || isPureIdentifierCodeContext(keyName, bareCtx)
      || hasSpacedAssign
    ) {
      return true
    }
  }
  // 3. 纯字母下划线裸标识符：仅在明确代码语法上下文（声明关键字/对象接收器/类型标注）中豁免，
  //    .env / INI / YAML / Shell / Query 中的纯字母裸口令（如 `password=supersecretpassword`）失败关闭。
  if (PURE_IDENTIFIER_RE.test(value) && isPureIdentifierCodeContext(keyName, bareCtx)) return true
  return false
}

function isSensitiveAssignedPair(keyName, value, bareCtx) {
  const kind = classifyCredentialKey(keyName)
  if (!kind) return false
  if (isPwdKey(keyName) && looksLikeFilePath(value)) return false
  if (isBenignPlaceholderValue(value)) return false
  if (kind === 'long-value' && !isSensitiveLongKeyValue(keyName, value)) return false
  if (bareCtx) {
    if (typeof bareCtx.prefix === 'string' && bareCtx.prefix.includes('\uff1a') && isChineseProseHint(value)) {
      return false
    }
    if (isBareCodeExpression(keyName, value, bareCtx)) return false
  }
  return true
}

const NATURAL_LANGUAGE_EN_PROSE_WORDS = new Set([
  'required', 'optional', 'missing', 'expired', 'invalid', 'unknown',
  'encrypted', 'decrypted', 'hashed', 'salted', 'rotated', 'revoked',
  'configured', 'generated', 'provided', 'injected', 'exported', 'imported',
  'protected', 'restricted', 'disabled', 'enabled', 'verified', 'validated',
  'accepted', 'rejected', 'expected', 'specified', 'included', 'excluded',
  'attached', 'replaced', 'redacted', 'omitted', 'masked', 'hidden',
  'public', 'private', 'internal', 'external', 'default', 'different',
  'identical', 'unchanged', 'deprecated', 'supported', 'mandatory',
  'available', 'unavailable', 'accessible', 'sensitive', 'confidential',
  'compromised', 'leaked', 'exposed', 'incorrect', 'accurate',
  'anything', 'something', 'nothing', 'everything', 'whatever',
  'somewhere', 'anywhere', 'elsewhere', 'automatically', 'manually',
  'currently', 'actually', 'probably', 'possibly', 'typically',
  'normally', 'usually', 'already', 'stored', 'loaded', 'parsed',
  'passed', 'shared', 'copied', 'cached', 'logged', 'printed',
  'checked', 'tested', 'defined', 'declared', 'assigned', 'returned',
  'resolved', 'fetched', 'created', 'updated', 'deleted', 'removed',
  'changed', 'cleared', 'blocked', 'allowed', 'ignored', 'skipped',
  'trimmed', 'clipped', 'truncated', 'wrong', 'correct', 'empty',
  'blank', 'null', 'none', 'secret', 'password', 'token', 'string',
])

const NATURAL_LANGUAGE_CN_PREFIX = '((?:密[ _]?码|密[ _]?碼|口[ _]?令|密[ _]?钥|密[ _]?鑰)\\s*(?:(?:是|为|為)\\s*(?:[:=\\uff1a\\uff1d]\\s*)?|[:=\\uff1a\\uff1d]\\s*))'
const NATURAL_LANGUAGE_EN_KEY =
  '(?:api\\s+(?:key|token|secret)|secret\\s+(?:key|token)|client\\s+(?:key|secret)|signing\\s+(?:key|secret)|consumer\\s+(?:key|secret)|private\\s+key|access\\s+(?:key|token)|auth\\s+token|refresh\\s+token|session\\s+token|master\\s+key|encryption\\s+key|seed\\s+phrase|recovery\\s+(?:key|code|phrase)|totp\\s+secret|otp(?:\\s+(?:code|secret|token))?|passphrase|passwd|password|mnemonic)'
const NATURAL_LANGUAGE_EN_PREFIX =
  `((?<![A-Za-z0-9_.-])(${NATURAL_LANGUAGE_EN_KEY})\\s+is\\s+)`

const NL_CN_QUOTED_RE = new RegExp(
  `${NATURAL_LANGUAGE_CN_PREFIX}(["'\`])(?!\\[凭据已脱敏\\])([^"'\\\`\\r\\n\\\\]{8,})\\2`,
  'g',
)
const NL_CN_BARE_RE = new RegExp(
  `${NATURAL_LANGUAGE_CN_PREFIX}(?!["'\`])(?!\\[凭据已脱敏\\])(${BARE_CRED_VALUE})`,
  'g',
)
const NL_EN_QUOTED_RE = new RegExp(
  `${NATURAL_LANGUAGE_EN_PREFIX}(["'\`])(?!\\[凭据已脱敏\\])([^"'\\\`\\r\\n\\\\]{8,})\\3`,
  'gi',
)
const NL_EN_BARE_RE = new RegExp(
  `${NATURAL_LANGUAGE_EN_PREFIX}(?!["'\`])(?!\\[凭据已脱敏\\])(${BARE_CRED_VALUE})`,
  'gi',
)

function isEnglishNaturalProseValue(value) {
  if (typeof value !== 'string') return false
  const cleaned = value.replace(/[.,!?;:]+$/, '')
  if (cleaned.length < 8) return true
  const lower = cleaned.toLowerCase()
  if (NATURAL_LANGUAGE_EN_PROSE_WORDS.has(lower)) return true
  // 纯英文常见被动/名词化形容词尾，避免把 "password is authenticated / authorization" 等误判为裸凭据。
  if (/^[a-z]+(?:ed|ing|tion|sion|ment|able|ible|ness|ity|less|ious|eous|ally)$/.test(lower)) return true
  return false
}

function hasNaturalLanguageCredential(text) {
  for (const [re, isEn, isBare, valIdx] of [
    [NL_CN_QUOTED_RE, false, false, 3],
    [NL_CN_BARE_RE, false, true, 2],
    [NL_EN_QUOTED_RE, true, false, 4],
    [NL_EN_BARE_RE, true, true, 3],
  ]) {
    re.lastIndex = 0
    let match
    while ((match = re.exec(text)) !== null) {
      const rawVal = match[valIdx]
      const val = isBare ? rawVal.replace(/[.,!?;:。，！？；：]+$/, '') : rawVal
      if (val.length < 8 || isBenignPlaceholderValue(val)) continue
      if (!isEn && isChineseProseHint(val)) continue
      if (isEn && isBare && isEnglishNaturalProseValue(val)) continue
      const bareCtx = isBare
        ? { text, matchStart: match.index, prefix: match[1], endIndex: match.index + match[1].length + val.length }
        : undefined
      if (isEn && isBare && isBareCodeExpression(match[2], val, bareCtx)) continue
      return true
    }
  }
  return false
}

function maskNaturalLanguageCredentials(text) {
  let out = text.replace(NL_CN_QUOTED_RE, (full, prefix, quote, val) => {
    if (isBenignPlaceholderValue(val) || isChineseProseHint(val)) return full
    return `${prefix}${quote}[凭据已脱敏]${quote}`
  })
  out = out.replace(NL_CN_BARE_RE, (full, prefix, rawVal) => {
    const trail = /[.,!?;:。，！？；：]+$/.exec(rawVal)?.[0] ?? ''
    const val = trail ? rawVal.slice(0, -trail.length) : rawVal
    if (val.length < 8 || isBenignPlaceholderValue(val) || isChineseProseHint(val)) return full
    return `${prefix}[凭据已脱敏]${trail}`
  })
  out = out.replace(NL_EN_QUOTED_RE, (full, prefix, _key, quote, val) => {
    if (isBenignPlaceholderValue(val)) return full
    return `${prefix}${quote}[凭据已脱敏]${quote}`
  })
  out = out.replace(NL_EN_BARE_RE, (full, prefix, keyName, rawVal, offset, whole) => {
    const trail = /[.,!?;:]+$/.exec(rawVal)?.[0] ?? ''
    const val = trail ? rawVal.slice(0, -trail.length) : rawVal
    if (val.length < 8 || isBenignPlaceholderValue(val) || isEnglishNaturalProseValue(val)) return full
    const bareCtx = { text: whole, matchStart: offset, prefix, endIndex: offset + prefix.length + val.length }
    if (isBareCodeExpression(keyName, val, bareCtx)) return full
    return `${prefix}[凭据已脱敏]${trail}`
  })
  return out
}

const KV_PAIR_NAME_KEYS = '(?:name|key|header)'
const KV_PAIR_VALUE_KEYS = '(?:value|val|secret)'
const JSON_KV_PAIR_FORWARD_RE = new RegExp(
  `((?:\\\\)?["']${KV_PAIR_NAME_KEYS}(?:\\\\)?["']\\s*:\\s*(?:\\\\)?["']([^"'\\\\\\r\\n]{1,64})(?:\\\\)?["']\\s*,\\s*(?:\\\\)?["']${KV_PAIR_VALUE_KEYS}(?:\\\\)?["']\\s*:\\s*(?:\\\\)?["'])(?!\\[凭据已脱敏\\])(${CONTAINER_PAIR_QUOTED_VALUE})((?:\\\\)?["'])`,
  'gi',
)
const JSON_KV_PAIR_REVERSE_RE = new RegExp(
  `((?:\\\\)?["']${KV_PAIR_VALUE_KEYS}(?:\\\\)?["']\\s*:\\s*(?:\\\\)?["'])(?!\\[凭据已脱敏\\])(${CONTAINER_PAIR_QUOTED_VALUE})((?:\\\\)?["']\\s*,\\s*(?:\\\\)?["']${KV_PAIR_NAME_KEYS}(?:\\\\)?["']\\s*:\\s*(?:\\\\)?["']([^"'\\\\\\r\\n]{1,64})(?:\\\\)?["'])`,
  'gi',
)

const YAML_BLOCK_SCALAR_HEADER_RE = new RegExp(
  `^([ \\t]*(?:-[ \\t]+)?)(?:["']?)([A-Za-z0-9_.-]{0,64}${CREDENTIAL_KEY_CORE})(?:["']?)[ \\t]*:[ \\t]*${YAML_VALUE_DECORATOR}[|>][+-]?\\d?[ \\t]*(?:#[^\\r\\n]*)?$`,
  'i',
)
const YAML_KV_NAME_LINE_RE = /^([ \t]*(?:-[ \t]+)?)(?:["']?)(?:name|key|header)(?:["']?)[ \t]*:[ \t]*(?:["']?)([^"'\r\n#]{1,64})(?:["']?)[ \t]*(?:#[^\r\n]*)?$/i
const YAML_KV_VALUE_LINE_RE = /^([ \t]*(?:-[ \t]+)?(?:["']?)(?:value|val|secret)(?:["']?)[ \t]*:[ \t]*(?:(?:&[A-Za-z0-9_-]+|![!A-Za-z0-9_./:-]+)[ \t]+){0,2})(["']?)(?!\[凭据已脱敏\])([^"'\r\n]{8,})\2([ \t]*(?:#[^\r\n]*)?)$/i

function yamlLineIndent(prefix) {
  let indent = 0
  for (let i = 0; i < prefix.length; i += 1) {
    indent += prefix[i] === '\t' ? 2 : 1
  }
  return indent
}

function processYamlContainerSecrets(text, mode) {
  if (typeof text !== 'string' || !text.includes('\n') || !text.includes(':')) {
    return mode === 'scan' ? false : text
  }
  const hasCrlf = text.includes('\r\n')
  const lines = text.split(/\r?\n/)
  let changed = false

  // 1) YAML 块标量（`password: |\n  secret` / `password: >-\n  secret`）
  for (let i = 0; i < lines.length; i += 1) {
    const headerMatch = YAML_BLOCK_SCALAR_HEADER_RE.exec(lines[i])
    if (!headerMatch) continue
    const keyName = headerMatch[2]
    if (classifyCredentialKey(keyName) === null) continue
    const baseIndent = yamlLineIndent(headerMatch[1])
    let j = i + 1
    let bodyIndent = ''
    const bodyLines = []
    while (j < lines.length) {
      const line = lines[j]
      if (line.trim() === '') {
        bodyLines.push('')
        j += 1
        continue
      }
      const lead = /^([ \t]*)/.exec(line)?.[1] ?? ''
      if (yamlLineIndent(lead) <= baseIndent) break
      if (bodyIndent === '') bodyIndent = lead
      bodyLines.push(line.slice(lead.length))
      j += 1
    }
    const nonEmpty = bodyLines.filter(l => l.trim().length > 0)
    const combined = nonEmpty.join('\n').trim()
    if (combined.length >= 4 && combined !== '[凭据已脱敏]' && isSensitiveAssignedPair(keyName, combined)) {
      if (mode === 'scan') return true
      let maskedFirst = false
      for (let k = i + 1; k < j; k += 1) {
        if (lines[k].trim() === '') continue
        if (!maskedFirst) {
          lines[k] = `${bodyIndent || '  '}[凭据已脱敏]`
          maskedFirst = true
        } else {
          lines[k] = ''
        }
      }
      changed = true
      i = j - 1
    }
  }

  // 2) K8s env / headers 数组式 YAML 键值对（`- name: API_KEY\n  value: ...` 与反序）
  for (let i = 0; i + 1 < lines.length; i += 1) {
    const mName = YAML_KV_NAME_LINE_RE.exec(lines[i])
    const mVal = YAML_KV_VALUE_LINE_RE.exec(lines[i + 1])
    if (mName && mVal) {
      const pairKey = mName[2].trim()
      const rawVal = mVal[3].trim()
      if (isSensitiveAssignedPair(pairKey, rawVal)) {
        if (mode === 'scan') return true
        lines[i + 1] = `${mVal[1]}${mVal[2]}[凭据已脱敏]${mVal[2]}${mVal[4]}`
        changed = true
        i += 1
        continue
      }
    }
    const revVal = YAML_KV_VALUE_LINE_RE.exec(lines[i])
    const revName = YAML_KV_NAME_LINE_RE.exec(lines[i + 1])
    if (revVal && revName) {
      const pairKey = revName[2].trim()
      const rawVal = revVal[3].trim()
      if (isSensitiveAssignedPair(pairKey, rawVal)) {
        if (mode === 'scan') return true
        lines[i] = `${revVal[1]}${revVal[2]}[凭据已脱敏]${revVal[2]}${revVal[4]}`
        changed = true
        i += 1
      }
    }
  }

  if (mode === 'scan') return false
  return changed ? lines.join(hasCrlf ? '\r\n' : '\n') : text
}

function hasContainerPairCredential(text) {
  if (typeof text !== 'string' || text.length < 16) return false
  JSON_KV_PAIR_FORWARD_RE.lastIndex = 0
  let match
  while ((match = JSON_KV_PAIR_FORWARD_RE.exec(text)) !== null) {
    if (isSensitiveAssignedPair(match[2], match[3])) return true
  }
  JSON_KV_PAIR_REVERSE_RE.lastIndex = 0
  while ((match = JSON_KV_PAIR_REVERSE_RE.exec(text)) !== null) {
    if (isSensitiveAssignedPair(match[4], match[2])) return true
  }
  return processYamlContainerSecrets(text, 'scan') === true
}

function maskContainerPairCredentials(text) {
  if (typeof text !== 'string' || text.length < 16) return text
  let out = text.replace(JSON_KV_PAIR_FORWARD_RE, (full, prefix, keyName, val, quoteClose) => {
    if (!isSensitiveAssignedPair(keyName, val)) return full
    return `${prefix}[凭据已脱敏]${quoteClose}`
  })
  out = out.replace(JSON_KV_PAIR_REVERSE_RE, (full, prefix, val, suffix, keyName) => {
    if (!isSensitiveAssignedPair(keyName, val)) return full
    return `${prefix}[凭据已脱敏]${suffix}`
  })
  return processYamlContainerSecrets(out, 'mask')
}

function hasAssignedCredential(text) {
  if (hasNaturalLanguageCredential(text)) return true
  if (hasContainerPairCredential(text)) return true
  for (const [re, valueGroup, isBare] of [
    [ASSIGNED_DOUBLE_QUOTED_RE, 4, false],
    [ASSIGNED_SINGLE_QUOTED_RE, 4, false],
    [ASSIGNED_BACKTICK_QUOTED_RE, 4, false],
    [ASSIGNED_ESCAPED_QUOTED_RE, 5, false],
    [ASSIGNED_BARE_RE, 3, true],
  ]) {
    re.lastIndex = 0
    let match
    while ((match = re.exec(text)) !== null) {
      const bareCtx = isBare
        ? { text, matchStart: match.index, prefix: match[1], endIndex: match.index + match[0].length }
        : undefined
      if (isSensitiveAssignedPair(match[2], match[valueGroup], bareCtx)) return true
    }
  }
  if (text.includes('\\u')) {
    for (const [re, valueGroup, isBare] of [
      [UNICODE_KEY_DOUBLE_QUOTED_RE, 4, false],
      [UNICODE_KEY_SINGLE_QUOTED_RE, 4, false],
      [UNICODE_KEY_BACKTICK_QUOTED_RE, 4, false],
      [UNICODE_KEY_ESCAPED_QUOTED_RE, 5, false],
      [UNICODE_KEY_BARE_RE, 3, true],
    ]) {
      re.lastIndex = 0
      let match
      while ((match = re.exec(text)) !== null) {
        const decodedKey = decodeUnicodeEscapedKey(match[2])
        if (!decodedKey) continue
        const bareCtx = isBare
          ? { text, matchStart: match.index, prefix: match[1], endIndex: match.index + match[0].length }
          : undefined
        if (isSensitiveAssignedPair(decodedKey, match[valueGroup], bareCtx)) return true
      }
    }
  }
  return false
}

function maskAssignedCredentials(text) {
  let out = maskContainerPairCredentials(text)
  out = maskNaturalLanguageCredentials(out)
  out = out.replace(ASSIGNED_DOUBLE_QUOTED_RE, (full, prefix, keyName, quote, val) => {
    if (!isSensitiveAssignedPair(keyName, val)) return full
    return `${prefix}${quote}[凭据已脱敏]${quote}`
  })
  out = out.replace(ASSIGNED_SINGLE_QUOTED_RE, (full, prefix, keyName, quote, val) => {
    if (!isSensitiveAssignedPair(keyName, val)) return full
    return `${prefix}${quote}[凭据已脱敏]${quote}`
  })
  out = out.replace(ASSIGNED_BACKTICK_QUOTED_RE, (full, prefix, keyName, quote, val) => {
    if (!isSensitiveAssignedPair(keyName, val)) return full
    return `${prefix}${quote}[凭据已脱敏]${quote}`
  })
  out = out.replace(ASSIGNED_ESCAPED_QUOTED_RE, (full, prefix, keyName, esc, quote, val) => {
    if (!isSensitiveAssignedPair(keyName, val)) return full
    return `${prefix}${esc}${quote}[凭据已脱敏]${esc}${quote}`
  })
  out = out.replace(ASSIGNED_BARE_RE, (full, prefix, keyName, val, offset, whole) => {
    const bareCtx = { text: whole, matchStart: offset, prefix, endIndex: offset + full.length }
    if (!isSensitiveAssignedPair(keyName, val, bareCtx)) return full
    return `${prefix}[凭据已脱敏]`
  })
  if (out.includes('\\u')) {
    out = out.replace(UNICODE_KEY_DOUBLE_QUOTED_RE, (full, prefix, rawKey, quote, val) => {
      const decodedKey = decodeUnicodeEscapedKey(rawKey)
      if (!decodedKey || !isSensitiveAssignedPair(decodedKey, val)) return full
      return `${prefix}${quote}[凭据已脱敏]${quote}`
    })
    out = out.replace(UNICODE_KEY_SINGLE_QUOTED_RE, (full, prefix, rawKey, quote, val) => {
      const decodedKey = decodeUnicodeEscapedKey(rawKey)
      if (!decodedKey || !isSensitiveAssignedPair(decodedKey, val)) return full
      return `${prefix}${quote}[凭据已脱敏]${quote}`
    })
    out = out.replace(UNICODE_KEY_BACKTICK_QUOTED_RE, (full, prefix, rawKey, quote, val) => {
      const decodedKey = decodeUnicodeEscapedKey(rawKey)
      if (!decodedKey || !isSensitiveAssignedPair(decodedKey, val)) return full
      return `${prefix}${quote}[凭据已脱敏]${quote}`
    })
    out = out.replace(UNICODE_KEY_ESCAPED_QUOTED_RE, (full, prefix, rawKey, esc, quote, val) => {
      const decodedKey = decodeUnicodeEscapedKey(rawKey)
      if (!decodedKey || !isSensitiveAssignedPair(decodedKey, val)) return full
      return `${prefix}${esc}${quote}[凭据已脱敏]${esc}${quote}`
    })
    out = out.replace(UNICODE_KEY_BARE_RE, (full, prefix, rawKey, val, offset, whole) => {
      const decodedKey = decodeUnicodeEscapedKey(rawKey)
      if (!decodedKey) return full
      const bareCtx = { text: whole, matchStart: offset, prefix, endIndex: offset + full.length }
      if (!isSensitiveAssignedPair(decodedKey, val, bareCtx)) return full
      return `${prefix}[凭据已脱敏]`
    })
  }
  return out
}

const PRIVATE_KEY_HEADER = '-----BEGIN (?:(?:[A-Z ]+ )?PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----'
const PRIVATE_KEY_FOOTER = '-----END (?:(?:[A-Z ]+ )?PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----'
const PRIVATE_KEY_SCAN_RE = new RegExp(PRIVATE_KEY_HEADER)
const PRIVATE_KEY_FOOTER_SCAN_RE = new RegExp(PRIVATE_KEY_FOOTER)
const PRIVATE_KEY_FULL_RE = new RegExp(`${PRIVATE_KEY_HEADER}[\\s\\S]*?${PRIVATE_KEY_FOOTER}`, 'g')
const PEM_METADATA_LINE_RE = /^(?:[-+>| \t]{0,4})?(?:Proc-Type|DEK-Info|Version|Comment|Charset|Hash|MessageID)\s*:/i
const MAX_PEM_ENVELOPE_DEPTH = 4

function matchLineBreak(text, pos, limit) {
  const ch = text[pos]
  if (ch === '\r') return pos + 1 < limit && text[pos + 1] === '\n' ? 2 : 1
  if (ch === '\n') return 1
  if (ch === '\\' && pos + 1 < limit) {
    // 兼容 JSON 单重/双重转义换行（`\n`、`\r\n`、`\\n`、`\\r\\n`）。
    if (text[pos + 1] === 'n') return 2
    if (text[pos + 1] === 'r' && pos + 3 < limit && text[pos + 2] === '\\' && text[pos + 3] === 'n') return 4
    if (text[pos + 1] === '\\' && pos + 2 < limit) {
      if (text[pos + 2] === 'n') return 3
      if (text[pos + 2] === 'r' && pos + 5 < limit && text[pos + 3] === '\\' && text[pos + 4] === '\\' && text[pos + 5] === 'n') {
        return 6
      }
    }
  }
  return 0
}

/**
 * 线性时间单行引号信封定位器：对同一物理行维持单调前进的词法游标，
 * 精确识别闭合的 JSON 字符串（`"..."`）、二次转义 JSON 字符串（`\"...\"`）或单引号字符串（`'...'`），
 * 区分内容中的转义引号（`\"`、`\\\"`、`\'`）与真正的字符串闭合定界符，且严格 O(N) 无回溯。
 * @param {string} text 原文本。
 */
function createLineEnvelopeLexer(text) {
  let lineBegin = -1
  let lineEnd = -1
  let pos = 0
  let doubleExhausted = false
  let escapedDoubleExhausted = false
  let singleExhausted = false

  return function findEnclosing(target) {
    if (target < lineBegin || target >= lineEnd) {
      lineBegin = text.lastIndexOf('\n', target - 1) + 1
      const nl = text.indexOf('\n', target)
      lineEnd = nl === -1 ? text.length : nl
      pos = lineBegin
      doubleExhausted = false
      escapedDoubleExhausted = false
      singleExhausted = false
    }
    while (pos < target && pos < lineEnd) {
      const ch = text[pos]
      if (ch === '"' && !doubleExhausted) {
        const open = pos
        let j = pos + 1
        let closed = -1
        while (j < lineEnd) {
          const c = text[j]
          if (c === '\\') {
            j += 2
            continue
          }
          if (c === '"') {
            closed = j
            break
          }
          j += 1
        }
        if (closed === -1) {
          doubleExhausted = true
          pos += 1
          continue
        }
        pos = closed + 1
        if (target > open && target < closed) {
          // 闭合双引号后面不能直接紧贴标识符字符（如 `prefix "-----BEGIN... MIIE"TAIL`），防止截断泄漏。
          if (closed + 1 >= lineEnd || !isWordChar(text.charCodeAt(closed + 1))) {
            return { kind: 'double', open, close: closed }
          }
        }
        continue
      }
      if (ch === '\\') {
        let b = 0
        while (pos + b < lineEnd && text[pos + b] === '\\') b += 1
        if (pos + b < lineEnd && text[pos + b] === '"' && b % 4 === 1 && !escapedDoubleExhausted) {
          const open = pos + b - 1
          let j = open + 2
          let closedQuote = -1
          let abortedAt = -1
          while (j < lineEnd) {
            const c = text[j]
            if (c === '\\') {
              let sb = 0
              while (j + sb < lineEnd && text[j + sb] === '\\') sb += 1
              if (j + sb < lineEnd && text[j + sb] === '"') {
                if (sb % 4 === 1) {
                  closedQuote = j + sb
                  break
                }
                if (sb % 2 === 0) {
                  abortedAt = j + sb
                  break
                }
                // sb % 4 === 3：内层转义引号（如 `\\\"`），属于字符串内容而非终点。
                j = j + sb + 1
                continue
              }
              j += sb + (j + sb < lineEnd ? 1 : 0)
              continue
            }
            if (c === '"') {
              abortedAt = j
              break
            }
            j += 1
          }
          if (closedQuote !== -1) {
            pos = closedQuote + 1
            if (target >= open + 2 && target <= closedQuote - 1) {
              if (closedQuote + 1 >= lineEnd || !isWordChar(text.charCodeAt(closedQuote + 1))) {
                return { kind: 'escaped-double', open, close: closedQuote }
              }
            }
            continue
          }
          if (abortedAt !== -1) {
            pos = abortedAt
            continue
          }
          escapedDoubleExhausted = true
          pos = open + 2
          continue
        }
        // 偶数反斜杠后紧跟 `"` 时停在 `"` 前，让下一轮按普通双引号处理。
        if (pos + b < lineEnd && text[pos + b] === '"' && b % 2 === 0) {
          pos += b
        } else {
          pos += b + (pos + b < lineEnd ? 1 : 0)
        }
        continue
      }
      if (ch === '\'' && !singleExhausted) {
        // 跳过英文缩略撇号（如 `don't`、`couldn't`）。
        if (
          pos > lineBegin
          && pos + 1 < lineEnd
          && isWordChar(text.charCodeAt(pos - 1))
          && isWordChar(text.charCodeAt(pos + 1))
        ) {
          pos += 1
          continue
        }
        const open = pos
        let j = pos + 1
        let closed = -1
        while (j < lineEnd) {
          const c = text[j]
          if (c === '\\') {
            j += 2
            continue
          }
          if (c === '\'') {
            closed = j
            break
          }
          j += 1
        }
        if (closed === -1) {
          singleExhausted = true
          pos += 1
          continue
        }
        pos = closed + 1
        if (target > open && target < closed) {
          if (closed + 1 >= lineEnd || !isWordChar(text.charCodeAt(closed + 1))) {
            return { kind: 'single', open, close: closed }
          }
        }
        continue
      }
      pos += 1
    }
    return null
  }
}

function looksLikePemBodyLine(line) {
  const cleaned = line.replace(/^[-+>| \t]{0,4}/, '').trim()
  if (cleaned.length < 8) return false
  if (/^[A-Za-z0-9+/]+={1,2}$/.test(cleaned)) return true
  if (cleaned.length >= 12 && /^[A-Za-z0-9+/=_-]+$/.test(cleaned)) {
    const hasUpper = /[A-Z]/.test(cleaned)
    const hasLower = /[a-z]/.test(cleaned)
    const hasDigitOrB64 = /[0-9+/=]/.test(cleaned)
    if (hasUpper && hasLower && hasDigitOrB64) return true
    if (cleaned.length >= 16) {
      return (hasUpper && hasLower) || (hasDigitOrB64 && (hasUpper || hasLower))
    }
  }
  return false
}

function peekNextNonEmptyLine(text, startPos, limit) {
  let pos = startPos
  while (pos < limit) {
    let scan = pos
    let brLen = 0
    let hitBegin = false
    while (scan < limit) {
      if (text[scan] === '-' && text.startsWith('-----BEGIN ', scan)) {
        hitBegin = true
        break
      }
      const br = matchLineBreak(text, scan, limit)
      if (br > 0) {
        brLen = br
        break
      }
      scan += 1
    }
    const line = text.slice(pos, scan)
    if (line.trim() !== '') {
      return { line, lineStart: pos, lineEnd: scan, brLen, hitBegin }
    }
    if (hitBegin || brLen === 0) return null
    pos = scan + brLen
  }
  return null
}

/**
 * 线性时间脱敏无 END 的截断私钥：
 * - 若落在合法 JSON 字符串 / 二次转义 JSON 字符串 / 单引号信封内，先解码信封层再递归脱敏，
 *   确保内容中的转义引号（`\"`、`\\\"`）绝不被误当终点，且输出保持合法 JSON；
 * - 否则在纯文本模式下持续吞噬至明确结构边界（下一 `-----BEGIN`、Markdown 代码围栏、
 *   转录标题 `### `、`diff --git `、正文后空行段落或文本末尾），不以固定字符/行数上限中途放行，
 *   防止超长截断私钥泄漏右侧正文。
 * @param {string} text 已经处理完完整 BEGIN..END 块的文本。
 * @param {number} [depth=0] 信封解码递归深度。
 * @returns {string} 截断私钥脱敏后的文本。
 */
function maskTruncatedPrivateKeys(text, depth = 0) {
  if (!PRIVATE_KEY_SCAN_RE.test(text)) return text
  const headerRe = new RegExp(PRIVATE_KEY_HEADER, 'g')
  const findEnclosing = depth < MAX_PEM_ENVELOPE_DEPTH ? createLineEnvelopeLexer(text) : null
  let out = ''
  let cursor = 0
  let match
  while ((match = headerRe.exec(text)) !== null) {
    const start = match.index
    const headerEnd = start + match[0].length

    const envelope = findEnclosing ? findEnclosing(start) : null
    if (envelope && envelope.open >= cursor) {
      if (envelope.kind === 'double') {
        const raw = text.slice(envelope.open, envelope.close + 1)
        try {
          const decoded = JSON.parse(raw)
          if (typeof decoded === 'string') {
            const maskedDecoded = maskPrivateKeysInner(decoded, depth + 1)
            out += `${text.slice(cursor, envelope.open)}${JSON.stringify(maskedDecoded)}`
            cursor = envelope.close + 1
            headerRe.lastIndex = cursor
            continue
          }
        } catch {
          // 非标准 JSON 转义（如裸 Windows 路径与私钥同串）：仍按已定位的闭合未转义双引号收口。
        }
        out += `${text.slice(cursor, start)}[私钥已脱敏]`
        cursor = envelope.close
        headerRe.lastIndex = envelope.close + 1
        continue
      }
      if (envelope.kind === 'escaped-double') {
        const innerStart = envelope.open + 2
        const innerEnd = envelope.close - 1
        const rawInner = text.slice(innerStart, innerEnd)
        try {
          const layer1 = JSON.parse(`"${rawInner}"`)
          const decoded = JSON.parse(`"${layer1}"`)
          if (typeof decoded === 'string') {
            const maskedDecoded = maskPrivateKeysInner(decoded, depth + 1)
            const reLayer1 = JSON.stringify(maskedDecoded).slice(1, -1)
            const reEscaped = JSON.stringify(reLayer1).slice(1, -1)
            out += `${text.slice(cursor, innerStart)}${reEscaped}`
            cursor = innerEnd
            headerRe.lastIndex = envelope.close + 1
            continue
          }
        } catch {
          // 非标准转义兜底：保留闭合 `\"`，绝不泄漏私钥正文。
        }
        out += `${text.slice(cursor, start)}[私钥已脱敏]`
        cursor = innerEnd
        headerRe.lastIndex = envelope.close + 1
        continue
      }
      if (envelope.kind === 'single') {
        const inner = text.slice(envelope.open + 1, envelope.close)
        const maskedInner = maskPrivateKeysInner(inner, depth + 1)
        out += `${text.slice(cursor, envelope.open + 1)}${maskedInner}`
        cursor = envelope.close
        headerRe.lastIndex = envelope.close + 1
        continue
      }
    }

    const limit = text.length
    let pos = headerEnd
    let seenBodyContent = false
    let blankStreak = 0

    // 1. 先吞掉头部同一行剩余内容（覆盖单行 PEM 与同行尾随文字），遇换行或下一 BEGIN 即停。
    let firstBreakLen = 0
    while (pos < limit) {
      if (text[pos] === '-' && text.startsWith('-----BEGIN ', pos)) break
      const br = matchLineBreak(text, pos, limit)
      if (br > 0) {
        firstBreakLen = br
        break
      }
      if (text[pos] !== ' ' && text[pos] !== '\t') seenBodyContent = true
      pos += 1
    }

    // 2. 逐行吞噬后续密钥体直至明确安全边界或文本末尾（fail-closed，不在密钥正文中途放行）。
    let consumeEnd = pos
    if (firstBreakLen > 0) {
      let lineStart = pos + firstBreakLen
      while (lineStart < limit) {
        let scan = lineStart
        let hitNextBegin = false
        let brLen = 0
        while (scan < limit) {
          if (text[scan] === '-' && text.startsWith('-----BEGIN ', scan)) {
            hitNextBegin = true
            break
          }
          const br = matchLineBreak(text, scan, limit)
          if (br > 0) {
            brLen = br
            break
          }
          scan += 1
        }
        const lineText = text.slice(lineStart, scan)
        const trimmed = lineText.trim()

        // 遇到 Markdown 代码围栏、转录标题或新 diff 文件头：
        // 若后续紧跟非空行仍呈 Base64 PEM 正文续段形态（疑似被空行/围栏切分），继续吞噬；否则收口保留后续正文。
        if (
          trimmed.startsWith('```')
          || trimmed.startsWith('~~~')
          || trimmed.startsWith('### ')
          || trimmed.startsWith('diff --git ')
        ) {
          const next = brLen > 0 ? peekNextNonEmptyLine(text, scan + brLen, limit) : null
          if (next && !next.hitBegin && looksLikePemBodyLine(next.line)) {
            seenBodyContent = true
            blankStreak = 0
            consumeEnd = next.lineEnd
            if (next.brLen === 0) break
            lineStart = next.lineEnd + next.brLen
            continue
          }
          break
        }
        if (trimmed === '') {
          // 兼容 PGP 头部（Version: ...）与密文体之间的单个空行；
          // 已吞过正文或连续空行时，仅在下一非空行不像 PEM Base64 续段时收口，防止空行切分泄漏后半段私钥。
          if (seenBodyContent || blankStreak >= 1) {
            const next = brLen > 0 ? peekNextNonEmptyLine(text, scan + brLen, limit) : null
            if (next && !next.hitBegin && looksLikePemBodyLine(next.line)) {
              seenBodyContent = true
              blankStreak = 0
              consumeEnd = next.lineEnd
              if (next.brLen === 0) break
              lineStart = next.lineEnd + next.brLen
              continue
            }
            break
          }
          blankStreak += 1
        } else {
          blankStreak = 0
          if (!PEM_METADATA_LINE_RE.test(lineText)) seenBodyContent = true
        }

        consumeEnd = scan
        if (hitNextBegin || brLen === 0) break
        lineStart = scan + brLen
      }
    }

    out += `${text.slice(cursor, start)}[私钥已脱敏]`
    cursor = consumeEnd
    headerRe.lastIndex = Math.max(consumeEnd, headerEnd)
  }
  out += text.slice(cursor)
  return out
}

function maskPrivateKeysInner(text, depth = 0) {
  if (!PRIVATE_KEY_SCAN_RE.test(text)) return text
  const afterFull = PRIVATE_KEY_FOOTER_SCAN_RE.test(text)
    ? text.replace(PRIVATE_KEY_FULL_RE, '[私钥已脱敏]')
    : text
  return maskTruncatedPrivateKeys(afterFull, depth)
}

const DSN_SCHEME_RE = /(?<![A-Za-z0-9+.-])([A-Za-z][A-Za-z0-9+.-]{0,31}):\/\//g
const NON_AUTHORITY_SCHEMES = new Set(['mailto', 'data', 'javascript', 'urn', 'tel', 'about', 'blob', 'cid'])

function isDsnHardStopChar(ch) {
  return (
    ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n'
    || ch === '/' || ch === '"' || ch === '\'' || ch === '`'
    || ch === '<' || ch === '>' || ch === '{' || ch === '}'
    || ch === '(' || ch === ')' || ch === ',' || ch === ';'
  )
}

/**
 * 线性时间定位 DSN 连接串中的口令区间（按 authority 内最后一个 `@` 切分主机，
 * 显式区分裸文本与 JSON 引号信封，支持口令含 `@`、`\`、`\n`、`\r` 与 JSON 双反斜杠）。
 * @param {string} text 原文本。
 * @returns {Array<[number, number]>} 需打码的口令起止下标列表。
 */
function findDsnPasswordRanges(text) {
  const ranges = []
  DSN_SCHEME_RE.lastIndex = 0
  let findEnclosing = null
  let match
  while ((match = DSN_SCHEME_RE.exec(text)) !== null) {
    if (NON_AUTHORITY_SCHEMES.has(match[1].toLowerCase())) continue
    if (findEnclosing === null) findEnclosing = createLineEnvelopeLexer(text)
    const envelope = findEnclosing(match.index)
    const inJsonEnvelope = envelope !== null && (envelope.kind === 'double' || envelope.kind === 'escaped-double')
    const authStart = match.index + match[0].length
    const scanLimit = inJsonEnvelope
      ? (envelope.kind === 'escaped-double' ? envelope.close - 1 : envelope.close)
      : text.length
    let pos = authStart
    let seenColon = false
    let lastAtPos = -1
    while (pos < scanLimit) {
      const ch = text[pos]
      if (inJsonEnvelope && ch === '\\') {
        const next = text[pos + 1]
        if (next === '"' || next === '\'') break
        if (next === '\\') {
          pos += 2
          continue
        }
        // JSON 字符串内遇到 `\n`/`\r`/`\t`：仅当此前已形成完整 `user:pass@host` 时才收口（防吃跨行日志），
        // 否则（如双引号包裹的 shell 命令里口令本身含 `\n`）继续扫描至 `@host`。
        if (next === 'n' || next === 'r' || next === 't') {
          if (seenColon && lastAtPos > authStart && pos > lastAtPos + 1) break
        }
        pos += 1
        continue
      }
      if (isDsnHardStopChar(ch)) break
      if (ch === ':') seenColon = true
      else if (ch === '@') lastAtPos = pos
      pos += 1
    }
    const segment = text.slice(authStart, pos)
    const lastAt = segment.lastIndexOf('@')
    if (lastAt > 0) {
      const hostPart = segment.slice(lastAt + 1)
      if (hostPart.length > 0 && /^[A-Za-z0-9_[-]/i.test(hostPart)) {
        const userinfo = segment.slice(0, lastAt)
        const firstColon = userinfo.indexOf(':')
        if (firstColon >= 0) {
          const password = userinfo.slice(firstColon + 1)
          if (password.length >= 4 && password !== '[凭据已脱敏]' && !isBenignPlaceholderValue(password)) {
            ranges.push([authStart + firstColon + 1, authStart + lastAt])
          }
        }
      }
    }
    DSN_SCHEME_RE.lastIndex = pos
  }
  return ranges
}

function hasDsnPassword(text) {
  return findDsnPasswordRanges(text).length > 0
}

function maskDsnPasswords(text) {
  const ranges = findDsnPasswordRanges(text)
  if (ranges.length === 0) return text
  let out = ''
  let cursor = 0
  for (const [start, end] of ranges) {
    out += `${text.slice(cursor, start)}[凭据已脱敏]`
    cursor = end
  }
  return out + text.slice(cursor)
}

/**
 * 凭据检测与打码的单一事实源。
 *
 * - `confidence: 'high'`：进入 `scanHighConfidenceSecrets()`，且必有对应打码器，
 *   满足不变量 `scanHighConfidenceSecrets(maskSecrets(x)) === []`。
 * - `confidence: 'low'`：仅进入 `scanSecrets()`（如 32+ 十六进制哈希与内网 IP），
 *   默认不拦截也不打码，避免破坏 Git SHA 与本机排障上下文。
 */
const SECRET_RULES = [
  {
    id: 'private-key',
    confidence: 'high',
    scan: PRIVATE_KEY_SCAN_RE,
    mask: text => maskPrivateKeysInner(text, 0),
  },
  {
    id: 'dsn-password',
    confidence: 'high',
    scan: hasDsnPassword,
    mask: maskDsnPasswords,
  },
  {
    id: 'openai-style-key',
    confidence: 'high',
    scan: /\bsk-(?:proj-|live-|test-|ant-api\d*-)?[A-Za-z0-9_-]{16,}/,
    mask: text => text.replace(/\bsk-(?:proj-|live-|test-|ant-api\d*-)?[A-Za-z0-9_-]{16,}/g, '[凭据已脱敏]'),
  },
  {
    id: 'stripe-key',
    confidence: 'high',
    scan: /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/,
    mask: text => text.replace(/\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/g, '[凭据已脱敏]'),
  },
  {
    id: 'github-token',
    confidence: 'high',
    scan: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/,
    mask: text => text.replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, '[凭据已脱敏]'),
  },
  {
    id: 'gitlab-token',
    confidence: 'high',
    scan: /\bglpat-[A-Za-z0-9_-]{20,}/,
    mask: text => text.replace(/\bglpat-[A-Za-z0-9_-]{20,}/g, '[凭据已脱敏]'),
  },
  {
    id: 'slack-token',
    confidence: 'high',
    scan: /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
    mask: text => text.replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}/g, '[凭据已脱敏]'),
  },
  {
    id: 'google-api-key',
    confidence: 'high',
    scan: /\bAIza[0-9A-Za-z_-]{35}\b/,
    mask: text => text.replace(/\bAIza[0-9A-Za-z_-]{35}\b/g, '[凭据已脱敏]'),
  },
  {
    id: 'npm-token',
    confidence: 'high',
    scan: /\bnpm_[A-Za-z0-9]{30,}\b/,
    mask: text => text.replace(/\bnpm_[A-Za-z0-9]{30,}\b/g, '[凭据已脱敏]'),
  },
  {
    id: 'aws-access-key',
    confidence: 'high',
    scan: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
    mask: text => text.replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[凭据已脱敏]'),
  },
  {
    id: 'aliyun-access-key',
    confidence: 'high',
    scan: /\bLTAI[A-Za-z0-9]{12,24}\b/,
    mask: text => text.replace(/\bLTAI[A-Za-z0-9]{12,24}\b/g, '[凭据已脱敏]'),
  },
  {
    id: 'tencent-secret-id',
    confidence: 'high',
    scan: /\bAKID[A-Za-z0-9]{28,40}\b/,
    mask: text => text.replace(/\bAKID[A-Za-z0-9]{28,40}\b/g, '[凭据已脱敏]'),
  },
  {
    id: 'jwt',
    confidence: 'high',
    scan: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{5,}/,
    mask: text => text.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{5,}/g, '[凭据已脱敏]'),
  },
  {
    id: 'bearer-token',
    confidence: 'high',
    scan: /\bBearer\s+(?!\[凭据已脱敏\])[A-Za-z0-9._~+/-]{16,}=*/,
    mask: text => text.replace(/\b(Bearer\s+)(?!\[凭据已脱敏\])[A-Za-z0-9._~+/-]{16,}=*/g, '$1[凭据已脱敏]'),
  },
  {
    id: 'basic-auth',
    confidence: 'high',
    scan: /\bAuthorization(?:\\?["'])?\s*[:=\uff1a\uff1d]\s*(?:\\?["'])?Basic\s+(?!\[凭据已脱敏\])[A-Za-z0-9+/]{8,}={0,2}/i,
    mask: text => text.replace(
      /\b(Authorization(?:\\?["'])?\s*[:=\uff1a\uff1d]\s*(?:\\?["'])?Basic\s+)(?!\[凭据已脱敏\])[A-Za-z0-9+/]{8,}={0,2}/gi,
      '$1[凭据已脱敏]',
    ),
  },
  {
    id: 'auth-token-header',
    confidence: 'high',
    scan: text => {
      const re = /\bAuthorization(?:\\?["'])?\s*[:=\uff1a\uff1d]\s*(?:\\?["'])?(?:Token|Api-?Key)\s+(?!\[凭据已脱敏\])([^\s"'\\,\r\n}]+)/gi
      let match
      while ((match = re.exec(text)) !== null) {
        const val = match[1]
        if (val.length >= 8 && !isBenignPlaceholderValue(val)) return true
      }
      return false
    },
    mask: text => text.replace(
      /\b(Authorization(?:\\?["'])?\s*[:=\uff1a\uff1d]\s*(?:\\?["'])?(?:Token|Api-?Key)\s+)(?!\[凭据已脱敏\])([^\s"'\\,\r\n}]+)/gi,
      (full, prefix, val) => (val.length >= 8 && !isBenignPlaceholderValue(val) ? `${prefix}[凭据已脱敏]` : full),
    ),
  },
  {
    id: 'authorization-bare-header',
    confidence: 'high',
    scan: text => {
      const re = /\b(Authorization(?:\\?["'])?\s*[:=\uff1a\uff1d]\s*(?:\\?["'])?)(?!\[凭据已脱敏\])([^\r\n"'\\]+)/gi
      let match
      while ((match = re.exec(text)) !== null) {
        const rawVal = match[2].trim()
        if (rawVal.length < 8) continue
        if (/^(?:Bearer|Basic|Token|Api-?Key)\s+\[凭据已脱敏\]/i.test(rawVal)) continue
        const parts = rawVal.split(/\s+/)
        const candidate = parts.length >= 2 && /^(?:Bearer|Basic|Token|Api-?Key|Digest|Negotiate|Signature|AWS4-HMAC-SHA256|OAuth|Hawk|HOBA|Mutual)$/i.test(parts[0])
          ? parts[1].replace(/[,;)}]+$/, '')
          : parts[0].replace(/[,;)}]+$/, '')
        if (candidate.length >= 8
          && candidate !== '[凭据已脱敏]'
          && !isBenignPlaceholderValue(candidate)
          && !BENIGN_LONG_KEY_VALUES.has(candidate.toLowerCase())
          && !/[([{]/.test(candidate)) {
          const bareCtx = { text, matchStart: match.index, prefix: match[1], endIndex: match.index + match[1].length + candidate.length }
          if (!isBareCodeExpression('authorization', candidate, bareCtx)) return true
        }
      }
      return false
    },
    mask: text => text.replace(
      /\b(Authorization(?:\\?["'])?\s*[:=\uff1a\uff1d]\s*(?:\\?["'])?)(?!\[凭据已脱敏\])([^\r\n"'\\]+)/gi,
      (full, prefix, rawVal, offset, whole) => {
        const trimmed = rawVal.trim()
        if (trimmed.length < 8) return full
        if (/^(?:Bearer|Basic|Token|Api-?Key)\s+\[凭据已脱敏\]/i.test(trimmed)) return full
        const schemeMatch = /^((?:Bearer|Basic|Token|Api-?Key|Digest|Negotiate|Signature|AWS4-HMAC-SHA256|OAuth|Hawk|HOBA|Mutual)\s+)([^\s,;)}]+)/i.exec(rawVal)
        if (schemeMatch) {
          const schemePrefix = schemeMatch[1]
          const token = schemeMatch[2]
          if (token.length >= 8
            && token !== '[凭据已脱敏]'
            && !isBenignPlaceholderValue(token)
            && !BENIGN_LONG_KEY_VALUES.has(token.toLowerCase())
            && !/[([{]/.test(token)) {
            return `${prefix}${schemePrefix}[凭据已脱敏]${rawVal.slice(schemePrefix.length + token.length)}`
          }
          return full
        }
        const tokenMatch = /^([^\s,;)}]+)/.exec(rawVal)
        const token = tokenMatch ? tokenMatch[1] : ''
        if (token.length >= 8
          && token !== '[凭据已脱敏]'
          && !isBenignPlaceholderValue(token)
          && !BENIGN_LONG_KEY_VALUES.has(token.toLowerCase())
          && !/[([{]/.test(token)) {
          const bareCtx = { text: whole, matchStart: offset, prefix, endIndex: offset + prefix.length + token.length }
          if (!isBareCodeExpression('authorization', token, bareCtx)) {
            return `${prefix}[凭据已脱敏]${rawVal.slice(token.length)}`
          }
        }
        return full
      },
    ),
  },
  {
    id: 'cookie-header',
    confidence: 'high',
    scan: text => {
      const re = /\b((?:Set-)?Cookie(?:\\?["'])?\s*[:=\uff1a\uff1d]\s*(?:\\?["'])?)(?!\[凭据已脱敏\])([^\r\n"'\\]+)/gi
      let match
      while ((match = re.exec(text)) !== null) {
        if (scanCookieHeaderValue(match[2], { text, matchStart: match.index, prefix: match[1] })) {
          return true
        }
      }
      return false
    },
    mask: text => text.replace(
      /\b((?:Set-)?Cookie(?:\\?["'])?\s*[:=\uff1a\uff1d]\s*(?:\\?["'])?)(?!\[凭据已脱敏\])([^\r\n"'\\]+)/gi,
      (full, prefix, rawVal, offset, whole) => {
        const masked = maskCookieHeaderValue(rawVal, { text: whole, matchStart: offset, prefix })
        return masked === null ? full : `${prefix}${masked}`
      },
    ),
  },
  {
    // 先于 assigned-credential 执行：防止同行多个 Markdown 行内反引号片段内的未闭合引号
    // 被 container-pair / assigned-credential 跨反引号配对，吞掉中间正文并漏出第二处凭据。
    id: 'unclosed-tail-credential',
    confidence: 'high',
    scan: hasUnclosedTailCredential,
    mask: maskUnclosedTailCredential,
  },
  {
    id: 'assigned-credential',
    confidence: 'high',
    scan: hasAssignedCredential,
    mask: maskAssignedCredentials,
  },
  {
    id: 'xml-credential-tag',
    confidence: 'high',
    scan: hasXmlCredentialTag,
    mask: maskXmlCredentialTags,
  },
  {
    id: 'long-hex',
    confidence: 'low',
    scan: /\b[0-9a-fA-F]{32,}\b/,
  },
  {
    id: 'private-ipv4',
    confidence: 'low',
    scan: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3})\b/,
  },
]

const HIGH_CONFIDENCE_RULES = SECRET_RULES.filter(rule => rule.confidence === 'high')

/**
 * 判断结构化 JSON 参数的键名是否代表凭据字段（与文本通道共用同一键表与长值键过滤逻辑）。
 * 裸 `pwd` 仅在值不像文件系统路径时视为凭据键；`pass`/`auth`/`credential`/`sessionId` 传入值时按长值与良性枚举判定。
 * @param {string} key 对象键名。
 * @param {unknown} [value] 可选的对应键值。
 * @returns {boolean} 是否敏感键名。
 */
export function isSensitiveArgKey(key, value) {
  const kind = classifyCredentialKey(key)
  if (!kind) return false
  if (isPwdKey(key) && typeof value === 'string' && looksLikeFilePath(value)) return false
  if (kind === 'long-value' && value !== undefined) {
    if (typeof value === 'string') return isSensitiveLongKeyValue(key, value)
    if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') return false
  }
  return true
}

const PATH_ARG_KEY_RE =
  /(?:^|[_.-])(?:path|filepath|filename|file|dir|dirpath|directory|folder|cwd|pwd|workdir|rootdir)$/i

function isPathLikeArgKey(key) {
  if (typeof key !== 'string' || key.trim() === '') return false
  return PATH_ARG_KEY_RE.test(normalizeArgKey(key))
}

function isScrubbableAbsolutePath(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || /[\r\n]/.test(raw)) return false
  if (/(?:\s&&\s|\s\|\|\s|\s[;|]\s|\s--?[A-Za-z0-9])/.test(raw)) return false
  return (
    /^[A-Za-z]:(?:\\\\|\\|\/(?!\/))/.test(raw)
    || /^(?:\\\\\\\\[^\\/\s:*?"<>|]+\\\\\\\\|\\\\[^\\/\s:*?"<>|]+\\|\/\/[A-Za-z0-9][A-Za-z0-9._-]*\/[^/\r\n]+\/)/.test(raw)
    || /^~(?:\/|\\\\|\\)/.test(raw)
    || ENV_PATH_PREFIX_RE.test(raw)
    || URI_PATH_PREFIX_RE.test(raw)
    || new RegExp(`^\\/${POSIX_HOME_ROOTS}\\/`).test(raw)
  )
}

function scrubStructuredRelativeOrFilename(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed === '' || trimmed === '.' || trimmed === '..' || /[\r\n]/.test(trimmed)) return null
  if (trimmed.startsWith('/') || trimmed.startsWith('[')) return null
  if (/(?:\s&&\s|\s\|\|\s|\s[;|]\s)/.test(trimmed)) return null
  const hasSep = trimmed.includes('/') || trimmed.includes('\\')
  const extMatch = /(\.[A-Za-z0-9]{1,10})$/.exec(trimmed)
  if (!hasSep && !extMatch) return null
  return extMatch ? `[路径已省略]${extMatch[1]}` : '[路径已省略]'
}

function resolveUniqueSanitizedKey(obj, baseKey) {
  if (!Object.prototype.hasOwnProperty.call(obj, baseKey)) return baseKey
  let idx = 2
  while (Object.prototype.hasOwnProperty.call(obj, `${baseKey}#${idx}`)) idx += 1
  return `${baseKey}#${idx}`
}

function mergeSensitivity(parentKind, key, node) {
  if (parentKind === 'strong') return 'strong'
  const own = classifyCredentialKey(key)
  if (own === 'strong') {
    if (isPwdKey(key) && typeof node === 'string' && looksLikeFilePath(node)) return parentKind
    return 'strong'
  }
  if (own === 'long-value') return 'long-value'
  return parentKind
}

/**
 * 去掉机器标识与身份标识。
 * @param {string} text 原始文本。
 * @returns {string} 清洗后的文本。
 */
export function scrubText(text) {
  if (typeof text !== 'string' || text.length === 0) return ''
  if (isStandaloneScrubbablePath(text)) return '[路径已省略]'
  let out = text
  for (const scrubber of SCRUBBERS) {
    out = typeof scrubber.apply === 'function'
      ? scrubber.apply(out)
      : out.replace(scrubber.pattern, scrubber.replacement)
  }
  return out
}

function testRule(rule, text) {
  return typeof rule.scan === 'function' ? rule.scan(text) : rule.scan.test(text)
}

/**
 * 扫描疑似凭据（含低置信类别，如 32+ 十六进制串与内网 IP）。
 * @deprecated 外发阻断闸门请使用 `scanHighConfidenceSecrets`，避免误拦 Git SHA 与本机 IP。
 * @param {string} text 待扫描文本。
 * @returns {string[]} 命中的类别 id（去重）。
 */
export function scanSecrets(text) {
  if (typeof text !== 'string' || text.length === 0) return []
  const hits = []
  for (const rule of SECRET_RULES) {
    if (testRule(rule, text)) hits.push(rule.id)
  }
  return hits
}

/**
 * 仅扫描高置信凭据（排除 git SHA 与常见内网 IP 等开发常见字面量）。
 * @param {string} text 待扫描文本。
 * @returns {string[]} 命中的高置信类别 id。
 */
export function scanHighConfidenceSecrets(text) {
  if (typeof text !== 'string' || text.length === 0) return []
  const hits = []
  for (const rule of HIGH_CONFIDENCE_RULES) {
    if (testRule(rule, text)) hits.push(rule.id)
  }
  return hits
}

/**
 * 原地脱敏高置信凭据值，保留字段名等上下文线索。
 * @param {string} text 原始文本。
 * @returns {string} 脱敏后的文本。
 */
export function maskSecrets(text) {
  if (typeof text !== 'string' || text.length === 0) return ''
  let out = text
  for (const rule of HIGH_CONFIDENCE_RULES) {
    if (typeof rule.mask === 'function') out = rule.mask(out)
  }
  return out
}

/**
 * 对单段文本执行外发净化：先凭据打码，再身份/路径脱敏。
 * @param {string} text 原始文本。
 * @param {{mask?: boolean, scrub?: boolean}} [options] 处理选项。
 * @returns {string} 净化后的文本。
 */
export function sanitizeText(text, options = {}) {
  if (typeof text !== 'string' || text.length === 0) return ''
  const mask = options.mask !== false
  const scrub = options.scrub !== false
  let out = text
  if (mask) out = maskSecrets(out)
  if (scrub) out = scrubText(out)
  return out
}

const MAX_STRUCTURED_DEPTH = 20
const MAX_STRUCTURED_NODES = 2_000
const MAX_STRUCTURED_LEAVES = 2_000
const MAX_STRUCTURED_TOTAL_CHARS = 262_144
const PER_LEAF_CHAR_CHARGE_CAP = 8_192

function resolveStructuredBounds(options = {}) {
  const pos = (v, fallback) => (Number.isSafeInteger(v) && v > 0 ? v : fallback)
  return {
    maxDepth: pos(options?.maxDepth, MAX_STRUCTURED_DEPTH),
    maxNodes: pos(options?.maxNodes, MAX_STRUCTURED_NODES),
    maxLeaves: pos(options?.maxLeaves, MAX_STRUCTURED_LEAVES),
    maxTotalChars: pos(options?.maxTotalChars, MAX_STRUCTURED_TOTAL_CHARS),
    maxTotalBytes: Number.isSafeInteger(options?.maxTotalBytes) && options.maxTotalBytes > 0
      ? options.maxTotalBytes
      : Infinity,
    perLeafCharChargeCap: pos(options?.perLeafCharChargeCap, PER_LEAF_CHAR_CHARGE_CAP),
  }
}

/**
 * 将结构化工具参数一次性快照为纯数据对象，并返回是否触发结构深度/节点/字符上限裁剪。
 * @param {unknown} value 原始结构化参数。
 * @param {object} [options] 可选遍历上限。
 * @returns {{value: unknown, truncated: boolean, actualBytes: number}} 纯数据快照、截断标志与实扫 UTF-8 字节数。
 */
export function snapshotStructuredArgsWithMeta(value, options = {}) {
  const bounds = resolveStructuredBounds(options)
  const ancestors = new WeakSet()
  let visitedNodes = 0
  let visitedLeaves = 0
  let scannedChars = 0
  let actualBytes = 0
  let budgetExceeded = false
  let byteBudgetExceeded = false
  let depthExceeded = false

  const walk = (node, depth) => {
    if (node === null || node === undefined) return node
    if (typeof node === 'function' || typeof node === 'symbol') return undefined
    if (budgetExceeded) return '[结构过大已省略]'
    if (depth > bounds.maxDepth) {
      depthExceeded = true
      return '[结构过深已省略]'
    }
    if (typeof node === 'string') {
      visitedLeaves += 1
      const nodeBytes = Buffer.byteLength(node, 'utf8')
      const hitByteCap = bounds.maxTotalBytes !== Infinity && actualBytes + nodeBytes > bounds.maxTotalBytes
      if (visitedLeaves > bounds.maxLeaves
        || scannedChars >= bounds.maxTotalChars
        || hitByteCap) {
        if (hitByteCap) byteBudgetExceeded = true
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      scannedChars += Math.min(node.length, bounds.perLeafCharChargeCap)
      actualBytes += nodeBytes
      return node
    }
    if (typeof node !== 'object') {
      visitedLeaves += 1
      if (visitedLeaves > bounds.maxLeaves) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      return node
    }
    if (node instanceof Date) {
      visitedLeaves += 1
      if (visitedLeaves > bounds.maxLeaves) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      return Number.isNaN(node.getTime()) ? null : node.toISOString()
    }
    if (ancestors.has(node)) return '[circular]'
    visitedNodes += 1
    if (visitedNodes > bounds.maxNodes) {
      budgetExceeded = true
      return '[结构过大已省略]'
    }
    ancestors.add(node)
    try {
      if (Array.isArray(node)) {
        const out = []
        for (const item of node) {
          if (budgetExceeded) {
            out.push('[结构过大已省略]')
            break
          }
          if (typeof item === 'function' || typeof item === 'symbol') {
            visitedLeaves += 1
            if (visitedLeaves > bounds.maxLeaves) {
              budgetExceeded = true
              out.push('[结构过大已省略]')
              break
            }
            out.push(null)
            continue
          }
          out.push(walk(item, depth + 1))
          if (budgetExceeded) break
        }
        return out
      }
      const out = {}
      for (const [childKey, childVal] of Object.entries(node)) {
        if (typeof childVal === 'function' || typeof childVal === 'symbol') continue
        const keyBytes = Buffer.byteLength(childKey, 'utf8')
        const hitKeyByteCap = bounds.maxTotalBytes !== Infinity && actualBytes + keyBytes > bounds.maxTotalBytes
        if (budgetExceeded || scannedChars >= bounds.maxTotalChars || keyBytes > bounds.maxTotalChars || hitKeyByteCap) {
          if (hitKeyByteCap || keyBytes > bounds.maxTotalChars) byteBudgetExceeded = true
          budgetExceeded = true
          Object.defineProperty(out, '__truncated__', {
            value: '[结构过大已省略]',
            enumerable: true,
            writable: true,
            configurable: true,
          })
          break
        }
        scannedChars += Math.min(childKey.length, bounds.perLeafCharChargeCap)
        actualBytes += keyBytes
        const snapped = walk(childVal, depth + 1)
        if (childKey === '__proto__') {
          Object.defineProperty(out, childKey, {
            value: snapped,
            enumerable: true,
            writable: true,
            configurable: true,
          })
        } else {
          out[childKey] = snapped
        }
        if (budgetExceeded) break
      }
      return out
    } finally {
      ancestors.delete(node)
    }
  }

  return { value: walk(value, 0), truncated: budgetExceeded || depthExceeded, actualBytes, byteBudgetExceeded }
}

export function snapshotStructuredArgs(value, options) {
  return snapshotStructuredArgsWithMeta(value, options).value
}

/**
 * 递归扫描结构化工具参数中的高置信凭据（同时按键名子树、未转义字符串与数值凭据判断）。
 *
 * 与 `sanitizeStructuredValue` 共享完全一致的深度/节点/叶子/字符预算与遍历顺序：
 * - 超出预算的分支不加入凭据命中（避免 clean 的大列表或深配置在 `block` 模式下误拦）；
 * - 对应分支在 `sanitizeStructuredValue` 中会被严格降级为 `[结构过深已省略]` / `[结构过大已省略]`，
 *   保证任何未扫描叶子绝不会出现在外发载荷里。
 * @param {unknown} value 结构化参数值。
 * @param {object} [options] 可选遍历上限。
 * @returns {string[]} 命中的高置信类别 id（去重）。
 */
export function scanStructuredSecrets(value, options = {}) {
  const bounds = resolveStructuredBounds(options)
  const hits = new Set()
  const ancestors = new WeakSet()
  let visitedNodes = 0
  let visitedLeaves = 0
  let scannedChars = 0
  let actualBytes = 0
  let budgetExceeded = false

  const walk = (node, key, depth, parentSensitive) => {
    if (budgetExceeded || node === null || node === undefined) return
    if (depth > bounds.maxDepth) return
    const sensitiveKind = mergeSensitivity(parentSensitive, key, node)
    if (typeof node === 'string') {
      visitedLeaves += 1
      const nodeBytes = Buffer.byteLength(node, 'utf8')
      if (visitedLeaves > bounds.maxLeaves
        || scannedChars >= bounds.maxTotalChars
        || (bounds.maxTotalBytes !== Infinity && actualBytes + nodeBytes > bounds.maxTotalBytes)) {
        budgetExceeded = true
        return
      }
      scannedChars += Math.min(node.length, bounds.perLeafCharChargeCap)
      actualBytes += nodeBytes
      if (node.trim().length === 0) return
      const isSecretLeaf = sensitiveKind === 'strong'
        ? !isBenignPlaceholderValue(node)
        : (sensitiveKind === 'long-value' && isSensitiveLongKeyValue(key || 'auth', node))
      if (isSecretLeaf) {
        hits.add(PRIVATE_KEY_SCAN_RE.test(node) ? 'private-key' : 'assigned-credential')
      }
      for (const id of scanHighConfidenceSecrets(node)) hits.add(id)
      return
    }
    if (typeof node === 'number' || typeof node === 'bigint') {
      visitedLeaves += 1
      if (visitedLeaves > bounds.maxLeaves) {
        budgetExceeded = true
        return
      }
      if (sensitiveKind === 'strong') hits.add('assigned-credential')
      return
    }
    if (typeof node === 'function' || typeof node === 'symbol') {
      visitedLeaves += 1
      if (visitedLeaves > bounds.maxLeaves) budgetExceeded = true
      return
    }
    if (typeof node !== 'object') {
      visitedLeaves += 1
      if (visitedLeaves > bounds.maxLeaves) budgetExceeded = true
      return
    }
    if (node instanceof Date) {
      visitedLeaves += 1
      if (visitedLeaves > bounds.maxLeaves) budgetExceeded = true
      return
    }
    if (ancestors.has(node)) return
    visitedNodes += 1
    if (visitedNodes > bounds.maxNodes) {
      budgetExceeded = true
      return
    }
    ancestors.add(node)
    try {
      if (Array.isArray(node)) {
        for (const item of node) {
          if (budgetExceeded) break
          walk(item, '', depth + 1, sensitiveKind)
        }
        return
      }
      const pairKeyName = typeof node.name === 'string' ? node.name
        : (typeof node.key === 'string' ? node.key : (typeof node.header === 'string' ? node.header : ''))
      const pairKind = pairKeyName ? classifyCredentialKey(pairKeyName) : null
      for (const [childKey, childVal] of Object.entries(node)) {
        if (typeof childVal === 'function' || typeof childVal === 'symbol') continue
        const keyBytes = Buffer.byteLength(childKey, 'utf8')
        if (budgetExceeded
          || scannedChars >= bounds.maxTotalChars
          || keyBytes > bounds.maxTotalChars
          || (bounds.maxTotalBytes !== Infinity && actualBytes + keyBytes > bounds.maxTotalBytes)) {
          budgetExceeded = true
          break
        }
        scannedChars += Math.min(childKey.length, bounds.perLeafCharChargeCap)
        actualBytes += keyBytes
        for (const id of scanHighConfidenceSecrets(childKey)) hits.add(id)
        const isPairValueField = pairKind !== null
          && /^(?:value|val|secret)$/i.test(childKey)
          && !(isPwdKey(pairKeyName) && typeof childVal === 'string' && looksLikeFilePath(childVal))
        const childSensitive = isPairValueField
          ? (sensitiveKind === 'strong' ? 'strong' : pairKind)
          : sensitiveKind
        walk(childVal, isPairValueField ? pairKeyName : childKey, depth + 1, childSensitive)
      }
    } finally {
      ancestors.delete(node)
    }
  }

  walk(value, '', 0, 'none')
  return [...hits]
}

/**
 * 递归净化结构化工具参数，并同时回报是否触发结构或字段级裁剪。
 * @param {unknown} value 结构化参数值。
 * @param {{mask?: boolean, scrub?: boolean, maxStringBytes?: number, maxDepth?: number, maxNodes?: number, maxLeaves?: number, maxTotalChars?: number, perLeafCharChargeCap?: number}} [options] 处理选项。
 * @returns {{value: unknown, truncated: boolean}} 净化后的新结构与裁剪标志。
 */
export function sanitizeStructuredValueWithMeta(value, options = {}) {
  const bounds = resolveStructuredBounds(options)
  const mask = options.mask !== false
  const scrub = options.scrub !== false
  const maxStringBytes = Number.isFinite(options.maxStringBytes) && options.maxStringBytes > 0
    ? Math.floor(options.maxStringBytes)
    : 0
  const ancestors = new WeakSet()
  let visitedNodes = 0
  let visitedLeaves = 0
  let scannedChars = 0
  let actualBytes = 0
  let budgetExceeded = false
  let depthExceeded = false
  let leafClipped = false

  const walk = (node, key, depth, parentSensitive) => {
    if (node === null || node === undefined) return node
    if (budgetExceeded) return '[结构过大已省略]'
    if (depth > bounds.maxDepth) {
      depthExceeded = true
      return '[结构过深已省略]'
    }
    const sensitiveKind = mergeSensitivity(parentSensitive, key, node)
    if (typeof node === 'string') {
      visitedLeaves += 1
      const nodeBytes = Buffer.byteLength(node, 'utf8')
      if (visitedLeaves > bounds.maxLeaves
        || scannedChars >= bounds.maxTotalChars
        || (bounds.maxTotalBytes !== Infinity && actualBytes + nodeBytes > bounds.maxTotalBytes)) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      scannedChars += Math.min(node.length, bounds.perLeafCharChargeCap)
      actualBytes += nodeBytes
      const isSecretLeaf = sensitiveKind === 'strong'
        ? !isBenignPlaceholderValue(node)
        : (sensitiveKind === 'long-value' && isSensitiveLongKeyValue(key || 'auth', node))
      if (mask && isSecretLeaf) {
        return PRIVATE_KEY_SCAN_RE.test(node) ? '[私钥已脱敏]' : '[凭据已脱敏]'
      }
      if (scrub && isPathLikeArgKey(key)) {
        const maskedNode = mask ? maskSecrets(node) : node
        if (isScrubbableAbsolutePath(node)) {
          if (maskedNode === node) return '[路径已省略]'
          return scrubText(maskedNode)
        }
        const relScrubbed = scrubStructuredRelativeOrFilename(node)
        if (relScrubbed !== null) {
          if (maskedNode === node) return relScrubbed
          return scrubText(maskedNode)
        }
      }
      // 先对完整字符串执行线性脱敏，再按 maxStringBytes 截断，彻底消除超长引号凭据跨窗口泄漏前缀的风险。
      const cleaned = sanitizeText(node, { mask, scrub })
      if (maxStringBytes > 0 && cleaned.length > maxStringBytes / 3 && Buffer.byteLength(cleaned, 'utf8') > maxStringBytes) {
        const clipped = cutToBytes(cleaned, maxStringBytes)
        leafClipped = true
        return `${clipped.text}…[truncated]`
      }
      return cleaned
    }
    if (typeof node === 'number' || typeof node === 'bigint') {
      visitedLeaves += 1
      if (visitedLeaves > bounds.maxLeaves) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      if (mask && sensitiveKind === 'strong') return '[凭据已脱敏]'
      if (scrub && (typeof node === 'bigint' || Number.isInteger(node))) {
        const rawDigits = String(node)
        const absDigits = rawDigits.startsWith('-') ? rawDigits.slice(1) : rawDigits
        if (isLongSensitiveNumber(absDigits)) return '[编号已省略]'
      }
      return node
    }
    if (typeof node === 'function' || typeof node === 'symbol') {
      visitedLeaves += 1
      if (visitedLeaves > bounds.maxLeaves) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      return undefined
    }
    if (typeof node !== 'object') {
      visitedLeaves += 1
      if (visitedLeaves > bounds.maxLeaves) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      return node
    }
    if (node instanceof Date) {
      visitedLeaves += 1
      if (visitedLeaves > bounds.maxLeaves) {
        budgetExceeded = true
        return '[结构过大已省略]'
      }
      return Number.isNaN(node.getTime()) ? null : node.toISOString()
    }
    if (ancestors.has(node)) return '[circular]'
    visitedNodes += 1
    if (visitedNodes > bounds.maxNodes) {
      budgetExceeded = true
      return '[结构过大已省略]'
    }
    ancestors.add(node)
    try {
      if (Array.isArray(node)) {
        const out = []
        for (const item of node) {
          if (budgetExceeded) {
            out.push('[结构过大已省略]')
            break
          }
          if (typeof item === 'function' || typeof item === 'symbol') {
            visitedLeaves += 1
            if (visitedLeaves > bounds.maxLeaves) {
              budgetExceeded = true
              out.push('[结构过大已省略]')
              break
            }
            out.push(null)
            continue
          }
          const next = walk(item, '', depth + 1, sensitiveKind)
          out.push(next)
          if (budgetExceeded) break
        }
        return out
      }
      const out = {}
      const pairKeyName = typeof node.name === 'string' ? node.name
        : (typeof node.key === 'string' ? node.key : (typeof node.header === 'string' ? node.header : ''))
      const pairKind = pairKeyName ? classifyCredentialKey(pairKeyName) : null
      for (const [childKey, childVal] of Object.entries(node)) {
        // 丢弃函数/符号叶子（含自有 toJSON），禁止在后续 JSON.stringify 时触发钩子重生秘密。
        if (typeof childVal === 'function' || typeof childVal === 'symbol') continue
        const keyBytes = Buffer.byteLength(childKey, 'utf8')
        if (budgetExceeded
          || scannedChars >= bounds.maxTotalChars
          || keyBytes > bounds.maxTotalChars
          || (bounds.maxTotalBytes !== Infinity && actualBytes + keyBytes > bounds.maxTotalBytes)) {
          budgetExceeded = true
          Object.defineProperty(out, '__truncated__', {
            value: '[结构过大已省略]',
            enumerable: true,
            writable: true,
            configurable: true,
          })
          break
        }
        scannedChars += Math.min(childKey.length, bounds.perLeafCharChargeCap)
        actualBytes += keyBytes
        const isPairValueField = pairKind !== null
          && /^(?:value|val|secret)$/i.test(childKey)
          && !(isPwdKey(pairKeyName) && typeof childVal === 'string' && looksLikeFilePath(childVal))
        const childSensitive = isPairValueField
          ? (sensitiveKind === 'strong' ? 'strong' : pairKind)
          : sensitiveKind
        const cleanedVal = walk(childVal, isPairValueField ? pairKeyName : childKey, depth + 1, childSensitive)
        const baseKey = childKey === '__proto__' ? childKey : sanitizeText(childKey, { mask, scrub })
        const targetKey = baseKey === '__proto__' ? '__proto__' : resolveUniqueSanitizedKey(out, baseKey)
        if (targetKey === '__proto__') {
          Object.defineProperty(out, targetKey, {
            value: cleanedVal,
            enumerable: true,
            writable: true,
            configurable: true,
          })
        } else {
          out[targetKey] = cleanedVal
        }
        if (budgetExceeded) break
      }
      return out
    } finally {
      ancestors.delete(node)
    }
  }

  return { value: walk(value, '', 0, 'none'), truncated: budgetExceeded || depthExceeded || leafClipped }
}

export function sanitizeStructuredValue(value, options = {}) {
  return sanitizeStructuredValueWithMeta(value, options).value
}

/** 标准 Cookie 属性名（本身非凭据，逐段解析时跳过）。 */
const COOKIE_ATTRIBUTE_NAMES = new Set([
  'path',
  'domain',
  'expires',
  'max-age',
  'samesite',
  'priority',
  'version',
  'comment',
  'secure',
  'httponly',
  'partitioned',
])

function inspectCookieSegment(segment, index, ctx) {
  const trimmed = segment.trim()
  if (trimmed.length < 8) return null
  if (trimmed === '[凭据已脱敏]') return null
  const eqIdx = trimmed.search(/[=\uff1d]/)
  if (eqIdx >= 0) {
    const k = trimmed.slice(0, eqIdx).trim()
    const v = trimmed.slice(eqIdx + 1).trim()
    if (COOKIE_ATTRIBUTE_NAMES.has(k.toLowerCase())) return null
    if (k.length >= 1 && k.length <= 64 && v.length >= 8 && v !== '[凭据已脱敏]' && !isBenignPlaceholderValue(v)) {
      return { kind: 'pair' }
    }
    return null
  }
  if (COOKIE_ATTRIBUTE_NAMES.has(trimmed.toLowerCase())) return null
  if (index !== 0) return null
  const tokenMatch = /^([^\s,;)}]+)/.exec(trimmed)
  const token = tokenMatch ? tokenMatch[1] : ''
  if (token.length >= 8
    && token !== '[凭据已脱敏]'
    && !isBenignPlaceholderValue(token)
    && !BENIGN_LONG_KEY_VALUES.has(token.toLowerCase())
    && !/[([{]/.test(token)) {
    const bareCtx = {
      text: ctx.text,
      matchStart: ctx.matchStart,
      prefix: ctx.prefix,
      endIndex: ctx.matchStart + ctx.prefix.length + token.length,
    }
    if (!isBareCodeExpression('cookie', token, bareCtx)) {
      return { kind: 'opaque', token }
    }
  }
  return null
}

function scanCookieHeaderValue(rawVal, ctx) {
  const segments = rawVal.split(';')
  for (let i = 0; i < segments.length; i += 1) {
    if (inspectCookieSegment(segments[i], i, ctx) !== null) return true
  }
  return false
}

function maskCookieHeaderValue(rawVal, ctx) {
  const segments = rawVal.split(';')
  let changed = false
  const out = segments.map((seg, i) => {
    const hit = inspectCookieSegment(seg, i, ctx)
    if (hit === null) return seg
    changed = true
    const leadWs = /^(\s*)/.exec(seg)?.[1] ?? ''
    const trailWs = /(\s*)$/.exec(seg)?.[1] ?? ''
    if (hit.kind === 'opaque') {
      const trimmed = seg.trim()
      const suffix = trimmed.slice(hit.token.length)
      return `${leadWs}[凭据已脱敏]${suffix}${trailWs}`
    }
    return `${leadWs}[凭据已脱敏]${trailWs}`
  })
  return changed ? out.join(';') : null
}

/**
 * 线性查找被单条扫描上限截断后遗留在末尾的未闭合凭据（引号 / 反引号 / XML 标签 / DSN）。
 * 仅在调用方确认文本被扫描字节上限截断时调用，做到 fail-closed 且对常规未截断文本零开销。
 */
const UNCLOSED_CRED_ASSIGN_START_RE = new RegExp(
  `((?:\\\\?["'])?(?<![A-Za-z0-9_.-])([A-Za-z0-9_.\\\\-]{0,64}(?:${CREDENTIAL_KEY_CORE}|authorization|cookies?|set[_-]?cookie)|[A-Za-z0-9_.-]{0,64}(?:\\\\{1,2}u[0-9a-fA-F]{4}[A-Za-z0-9_.-]{0,64}){1,12})(?:\\\\?["'])?\\s*[:=\\uff1a\\uff1d]\\s*)(\\\\?["'\`])`,
  'gi',
)
const XML_CRED_TAG_LOCAL =
  '(?:passwords?|passwd|passphrases?|secrets?|tokens?|api[_-]?keys?|access[_-]?keys?|private[_-]?keys?|signing[_-]?keys?|consumer[_-]?(?:keys?|secrets?)|credentials?|auth[_-]?tokens?|authorization|cookies?|otp(?:[_-]?(?:codes?|secrets?|tokens?))?|mnemonics?)'

const UNCLOSED_CRED_TAG_RE = new RegExp(
  `<((?:[A-Za-z_][\\w.-]{0,32}:)?${XML_CRED_TAG_LOCAL})\\b[^>]{0,128}>`,
  'gi',
)

const CLOSED_CRED_TAG_RE = new RegExp(
  `<\\/((?:[A-Za-z_][\\w.-]{0,32}:)?${XML_CRED_TAG_LOCAL})\\s*>`,
  'gi',
)

/** 线性查找已闭合（含命名空间前缀）或同行未闭合的 XML/HTML 凭据标签，避免未闭合标签洪泛导致二次复杂度。 */
function findClosedXmlCredentialSpans(text) {
  if (typeof text !== 'string' || !text.includes('<')) return []
  const closeByTag = new Map()
  CLOSED_CRED_TAG_RE.lastIndex = 0
  let cm
  while ((cm = CLOSED_CRED_TAG_RE.exec(text)) !== null) {
    const key = cm[1].toLowerCase()
    let list = closeByTag.get(key)
    if (!list) {
      list = []
      closeByTag.set(key, list)
    }
    list.push({ start: cm.index, end: cm.index + cm[0].length })
  }

  const spans = []
  const cursorByTag = new Map()
  UNCLOSED_CRED_TAG_RE.lastIndex = 0
  let match
  while ((match = UNCLOSED_CRED_TAG_RE.exec(text)) !== null) {
    const key = match[1].toLowerCase()
    const valueStart = match.index + match[0].length
    const closes = closeByTag.get(key)
    if (closes) {
      let ptr = cursorByTag.get(key) ?? 0
      while (ptr < closes.length && closes[ptr].start < valueStart) ptr += 1
      cursorByTag.set(key, ptr)
      if (ptr < closes.length) {
        const closeMatch = closes[ptr]
        const valueEnd = closeMatch.start
        const rawVal = text.slice(valueStart, valueEnd)
        const trimmed = rawVal.trim()
        if (trimmed.length >= 4 && trimmed !== '[凭据已脱敏]' && !isBenignPlaceholderValue(trimmed)) {
          spans.push({ valueStart, valueEnd })
        }
        cursorByTag.set(key, ptr + 1)
        UNCLOSED_CRED_TAG_RE.lastIndex = closeMatch.end
        continue
      }
    }
    // 未闭合 XML/HTML 凭据标签（如日志或片段中 `<sec:password>secret1234` 缺少闭合标签）：
    // 仅取到下一个 `<` 或行尾，线性扫描且不吞并后续文档。
    let valueEnd = valueStart
    while (valueEnd < text.length) {
      const ch = text[valueEnd]
      if (ch === '<' || ch === '\r' || ch === '\n') break
      valueEnd += 1
    }
    const rawVal = text.slice(valueStart, valueEnd)
    const trimmed = rawVal.trim()
    if (trimmed.length >= 8 && trimmed !== '[凭据已脱敏]' && !isBenignPlaceholderValue(trimmed)) {
      spans.push({ valueStart, valueEnd })
      UNCLOSED_CRED_TAG_RE.lastIndex = valueEnd
    }
  }
  return spans
}

function hasXmlCredentialTag(text) {
  return findClosedXmlCredentialSpans(text).length > 0
}

function maskXmlCredentialTags(text) {
  const spans = findClosedXmlCredentialSpans(text)
  if (spans.length === 0) return text
  let out = ''
  let cursor = 0
  for (const span of spans) {
    out += text.slice(cursor, span.valueStart)
    out += '[凭据已脱敏]'
    cursor = span.valueEnd
  }
  out += text.slice(cursor)
  return out
}

function findClosingQuoteLinear(text, start, quoteToken) {
  const len = text.length
  if (quoteToken === '\\"' || quoteToken === '\\\'') {
    const q = quoteToken[1]
    for (let i = start; i < len; i += 1) {
      if (text[i] === '\\' && i + 1 < len) {
        if (text[i + 1] === q) return i
        i += 1
      }
    }
    return -1
  }
  const q = quoteToken
  for (let i = start; i < len; i += 1) {
    const ch = text[i]
    if (ch === '\\') {
      i += 1
      continue
    }
    if (ch === q) return i
  }
  return -1
}

function findTruncatedTailSecretSpan(text) {
  if (typeof text !== 'string' || text.length === 0) return null

  // 1) 未闭合引号/转义引号/反引号凭据赋值（例如 password="<200KB 值>" 被 128KB 截断）
  UNCLOSED_CRED_ASSIGN_START_RE.lastIndex = 0
  let match
  while ((match = UNCLOSED_CRED_ASSIGN_START_RE.exec(text)) !== null) {
    const rawKey = match[2]
    const decodedKey = rawKey.includes('\\u') ? decodeUnicodeEscapedKey(rawKey) : rawKey
    if (classifyCredentialKey(decodedKey) === null) continue
    const quoteToken = match[3]
    const valueStart = match.index + match[0].length
    const closeIdx = findClosingQuoteLinear(text, valueStart, quoteToken)
    if (closeIdx !== -1) {
      UNCLOSED_CRED_ASSIGN_START_RE.lastIndex = closeIdx + quoteToken.length
      continue
    }
    const tail = text.slice(valueStart)
    if (tail.length >= 1 && !tail.startsWith('[凭据已脱敏]')) {
      return { valueStart }
    }
  }

  // 2) 未闭合 XML/HTML 凭据标签（例如 <password>200KB... 被截断）
  if (text.includes('<')) {
    const lastCloseByTag = new Map()
    CLOSED_CRED_TAG_RE.lastIndex = 0
    let closeMatch
    while ((closeMatch = CLOSED_CRED_TAG_RE.exec(text)) !== null) {
      lastCloseByTag.set(closeMatch[1].toLowerCase(), closeMatch.index)
    }
    UNCLOSED_CRED_TAG_RE.lastIndex = 0
    while ((match = UNCLOSED_CRED_TAG_RE.exec(text)) !== null) {
      const key = match[1].toLowerCase()
      const valueStart = match.index + match[0].length
      if ((lastCloseByTag.get(key) ?? -1) >= valueStart) continue
      const rest = text.slice(valueStart)
      if (rest.trim().length >= 4 && !rest.trimStart().startsWith('[凭据已脱敏]')) {
        return { valueStart }
      }
    }
  }

  // 3) 未闭合 DSN userinfo（例如 redis://:200KB_pass@host 的 @host 被截断）
  const lastSchemeIdx = text.lastIndexOf('://')
  if (lastSchemeIdx > 0) {
    let sStart = lastSchemeIdx - 1
    while (sStart >= 0 && /[A-Za-z0-9+.-]/.test(text[sStart])) sStart -= 1
    const scheme = text.slice(sStart + 1, lastSchemeIdx).toLowerCase()
    if (/^[a-z][a-z0-9+.-]{0,31}$/.test(scheme) && !NON_AUTHORITY_SCHEMES.has(scheme)) {
      const afterScheme = text.slice(lastSchemeIdx + 3)
      const colonIdx = afterScheme.indexOf(':')
      if (colonIdx >= 0 && !/[\s"'`<>@\r\n]/.test(afterScheme)) {
        const valueStart = lastSchemeIdx + 3 + colonIdx + 1
        const passTail = text.slice(valueStart)
        if (passTail.length >= 4 && !passTail.startsWith('[凭据已脱敏]')) {
          return { valueStart }
        }
      }
    }
  }

  return null
}

/**
 * 检查被扫描上限截断的文本尾部是否存在未闭合的高置信凭据（fail-closed）。
 * @param {string} text 被扫描上限截断后的文本切片。
 * @returns {boolean} 是否命中未闭合尾部凭据。
 */
export function scanTruncatedTailSecrets(text) {
  return findTruncatedTailSecretSpan(text) !== null
}

/**
 * 对被扫描上限截断的文本尾部未闭合凭据执行 fail-closed 打码，防止任何前缀残余泄漏。
 * @param {string} text 被扫描上限截断后的文本切片。
 * @returns {string} 打码后的文本。
 */
export function maskTruncatedTailSecrets(text) {
  const span = findTruncatedTailSecretSpan(text)
  if (span === null) return text
  return `${text.slice(0, span.valueStart)}[凭据已脱敏]`
}

/**
 * 文本**物理末尾**未闭合的高置信凭据值（P1-1）。
 *
 * `findTruncatedTailSecretSpan` 只服务「被扫描上限截断」的切片；而工具读取到被截断的
 * `.env` / JSON / K8s Secret / Header dump 时，未闭合引号会原样落在常规长度文本的末尾，
 * 既不触发 scanCapped，也无法命中要求闭合引号的主规则。本扫描器与之并列、同样线性：
 *
 * - 按开引号类型与前导反斜杠数量分派互斥值原子（对齐 DOUBLE/SINGLE/BACKTICK/ESCAPED_QUOTED_CRED_VALUE）：
 *   裸 `"` `'` `` ` `` → DOUBLE/SINGLE/BACKTICK；单反斜杠开引号 `\"` `\'`（单层转义 JSON）→ ESCAPED；
 *   双反斜杠开引号 `\\"` `\\'`（二次转义信封）→ ESCAPED。各分支只允许本类型的合法转义与另一种引号，在闭合引号前停下；
 * - 组 1 整体；组 2 容器 `name` 值、组 3 普通键名、组 4–10 七种开引号形态各自的到末尾值；逆序分支用命名组
 *   `rvVal*` 已闭合 `value` 值、`rvName` 未闭合在末尾的 `name` 键名。区间一律取自 `d` 标志的 `indices`；
 * - 低信息量尾部（纯 `\uXXXX` 转义重复、纯反斜杠、占位符、良性枚举）不视为凭据，
 *   保证普通报错文本与回归 #40 的未闭合 `password` 用例不被误伤。
 */
const UNCLOSED_TAIL_CREDENTIAL_RE = new RegExp(
  `((?:(?:(?:\\\\?["'])${KV_PAIR_NAME_KEYS}(?:\\\\?["'])\\s*:\\s*(?:\\\\?["'])([^"'\\\\\\r\\n]{1,64})(?:\\\\?["'])\\s*,\\s*(?:\\\\?["'])${KV_PAIR_VALUE_KEYS}(?:\\\\?["'])\\s*:\\s*)|(?<![A-Za-z0-9_.-])(?:\\\\?["'])?([A-Za-z0-9_.-]{0,64}${CREDENTIAL_KEY_CORE}|[A-Za-z0-9_.-]{0,64}(?:\\\\{1,2}u[0-9a-fA-F]{4}[A-Za-z0-9_.-]{0,64}){1,12})(?:\\\\?["'])?\\s*[:=：＝]\\s*)(?:(?<!\\\\)"(${DOUBLE_QUOTED_CRED_VALUE})$|(?<!\\\\)'(${SINGLE_QUOTED_CRED_VALUE})$|(?<!\\\\)\`(${BACKTICK_QUOTED_CRED_VALUE})$|(?<!\\\\)\\\\"(${ESCAPED_QUOTED_CRED_VALUE})$|(?<!\\\\)\\\\'(${ESCAPED_QUOTED_CRED_VALUE})$|\\\\{2}"(${ESCAPED_QUOTED_CRED_VALUE})$|\\\\{2}'(${ESCAPED_QUOTED_CRED_VALUE})$))|(?:(?<![A-Za-z0-9_.-])(?:\\\\?["'])${KV_PAIR_VALUE_KEYS}(?:\\\\?["'])\\s*:\\s*(?:"(?<rvValDq>${DOUBLE_QUOTED_CRED_VALUE})"|'(?<rvValSq>${SINGLE_QUOTED_CRED_VALUE})'|\`(?<rvValBt>${BACKTICK_QUOTED_CRED_VALUE})\`|\\\\"(?<rvValEdq>${ESCAPED_QUOTED_CRED_VALUE})\\\\"|\\\\'(?<rvValEsq>${ESCAPED_QUOTED_CRED_VALUE})\\\\'|\\\\{2}"(?<rvValDdq>${ESCAPED_QUOTED_CRED_VALUE})\\\\{2}"|\\\\{2}'(?<rvValDsq>${ESCAPED_QUOTED_CRED_VALUE})\\\\{2}')\\s*,\\s*(?:\\\\?["'])${KV_PAIR_NAME_KEYS}(?:\\\\?["'])\\s*:\\s*(?:\\\\?["'])(?<rvName>[A-Za-z0-9_.-]{1,64})$)`,
  'gid',
)

/** 判断未闭合尾部值是否具备凭据信息量（排除纯转义重复 / 纯反斜杠 / 占位符 / 良性枚举）。 */
function isInformativeTailCredentialValue(rawVal) {
  if (typeof rawVal !== 'string') return false
  const trimmed = rawVal.trimEnd()
  if (trimmed.length < 8) return false
  if (trimmed === '[凭据已脱敏]' || isBenignPlaceholderValue(trimmed)) return false
  if (BENIGN_LONG_KEY_VALUES.has(trimmed.toLowerCase())) return false
  // 仅由 `\\uXXXX` 转义、反斜杠与空白组成：没有可泄漏的字面信息（回归 #40 形态）。
  if (/^(?:\\{1,2}u[0-9a-fA-F]{4}|\\|\s|[.…])+$/.test(trimmed)) return false
  return true
}

/** 数字捕获组 from..to 中第一个参与匹配的组号（未参与分支为 undefined）；无则 -1。 */
function firstDefinedGroup(match, from, to) {
  for (let g = from; g <= to; g += 1) {
    if (match[g] !== undefined) return g
  }
  return -1
}

/** 逆序分支的 value 命名组名（与七种开引号形态一一对应）。 */
const REVERSE_VALUE_GROUPS = ['rvValDq', 'rvValSq', 'rvValBt', 'rvValEdq', 'rvValEsq', 'rvValDdq', 'rvValDsq']

/** 行内凭据线索快筛（所有 UNCLOSED_TAIL_CREDENTIAL_RE 分支都含分隔符）。 */
const UNCLOSED_TAIL_CLUE_RE = /[:=：＝]/

/**
 * 判断普通片段在紧邻单反引号之前是否仍处于非反引号开引号的未闭合赋值值内。
 * 直接复用主值原子（将最小长度 `{8,}` 放宽为 `*`），与 `UNCLOSED_TAIL_CREDENTIAL_RE` 保持单源；
 * 用于在线性扫描里决定是否检查「跨过后续反引号直到行尾」的普通凭据，
 * 避免 `a="1" \`password="...\`` 这类已闭合键值对在每段上重复触发整行正则。
 */
const OPEN_ASSIGN_QUOTE_BEFORE_BT_RE = new RegExp(
  `[:=：＝]\\s*(?:(?<!\\\\)"${DOUBLE_QUOTED_CRED_VALUE.replace('{8,}', '*')}$|(?<!\\\\)'${SINGLE_QUOTED_CRED_VALUE.replace('{8,}', '*')}$|(?<!\\\\)\\\\"${ESCAPED_QUOTED_CRED_VALUE.replace('{8,}', '*')}$|(?<!\\\\)\\\\'${ESCAPED_QUOTED_CRED_VALUE.replace('{8,}', '*')}$|\\\\{2}"${ESCAPED_QUOTED_CRED_VALUE.replace('{8,}', '*')}$|\\\\{2}'${ESCAPED_QUOTED_CRED_VALUE.replace('{8,}', '*')}$)`,
)

/**
 * 线性收集单行内所有未转义且不隶属于连续反引号串（如 `` `` `` / ``` ``` ```）的单反引号下标。
 * @param {string} line 单行文本。
 * @returns {number[]} 单反引号下标（严格递增）。
 */
function collectUnescapedSingleBackticks(line) {
  const indices = []
  const len = line.length
  let i = 0
  let backslashes = 0
  while (i < len) {
    const ch = line[i]
    if (ch === '\\') {
      backslashes += 1
      i += 1
      continue
    }
    if (ch === '`') {
      const escaped = (backslashes & 1) === 1
      backslashes = 0
      let runEnd = i + 1
      while (runEnd < len && line[runEnd] === '`') runEnd += 1
      if (!escaped && runEnd - i === 1) {
        indices.push(i)
      }
      i = runEnd
      continue
    }
    backslashes = 0
    i += 1
  }
  return indices
}

/**
 * 校验单次 `UNCLOSED_TAIL_CREDENTIAL_RE` 匹配结果并返回绝对区间；不满足凭据键/信息量时返回 null。
 * @param {RegExpExecArray|null} match 正则匹配结果（需带 `d` 标志 `indices`）。
 * @param {number} offset 匹配目标子串在原文本中的起始偏移。
 * @returns {{valueStart: number, valueEnd: number}|null}
 */
function evaluateUnclosedTailMatch(match, offset) {
  if (match === null || match.indices === undefined) return null
  const groups = match.indices.groups
  // 逆序分支：value 已闭合、name 未闭合在末尾。区间直接取 indices，不用 lastIndexOf ——
  // value 与 name 重合 / 互为子串时 lastIndexOf 会定位到 name 而漏出 value。
  const rvName = match.groups && match.groups.rvName
  if (rvName !== undefined) {
    if (classifyCredentialKey(rvName) === null) return null
    let valueGroup = null
    for (const name of REVERSE_VALUE_GROUPS) {
      if (match.groups[name] !== undefined) { valueGroup = name; break }
    }
    if (valueGroup === null) return null
    if (!isInformativeTailCredentialValue(match.groups[valueGroup])) return null
    const [valueStart, valueEnd] = groups[valueGroup]
    return { valueStart: offset + valueStart, valueEnd: offset + valueEnd }
  }
  // 容器分支（组 2）：name 的值必须是凭据键，避免 K8s `name: hostname` / `name: image` 等普通键值对被误伤。
  if (match[2] !== undefined) {
    if (classifyCredentialKey(match[2]) === null) return null
  } else if (match[3] !== undefined) {
    // 普通赋值分支：按键名分类，放过非凭据键；Unicode 转义键先解码。
    const decodedKey = match[3].includes('\\u') ? decodeUnicodeEscapedKey(match[3]) : match[3]
    if (decodedKey === null || classifyCredentialKey(decodedKey) === null) return null
  } else {
    return null
  }
  const vg = firstDefinedGroup(match, 4, 10)
  if (vg < 0) return null
  if (!isInformativeTailCredentialValue(match[vg])) return null
  return {
    valueStart: offset + match.indices[vg][0],
    valueEnd: offset + match.indices[vg][1],
  }
}

/**
 * 在单行切片 `[start, end)` 上执行一次未闭合尾部凭据匹配（剥离切片末尾空白）。
 * @param {string} line 单行文本。
 * @param {number} start 切片起点。
 * @param {number} end 切片终点。
 * @param {number} lineOffset 该行在原文本中的起始偏移。
 * @returns {{valueStart: number, valueEnd: number}|null}
 */
function matchUnclosedTailSegment(line, start, end, lineOffset) {
  let segEnd = end
  while (segEnd > start && /\s/.test(line[segEnd - 1])) segEnd -= 1
  if (segEnd - start < 12) return null
  const segment = start === 0 && segEnd === line.length ? line : line.slice(start, segEnd)
  if (!UNCLOSED_TAIL_CLUE_RE.test(segment)) return null
  UNCLOSED_TAIL_CREDENTIAL_RE.lastIndex = 0
  return evaluateUnclosedTailMatch(UNCLOSED_TAIL_CREDENTIAL_RE.exec(segment), lineOffset + start)
}

/**
 * 线性收集单行内全部未闭合凭据区间：
 * - 无成对单反引号时，直接整行匹配（保留值内孤立反引号不被提前截断）；
 * - 有成对单反引号时，按行内代码片段逐段收口，同时用 `OPEN_ASSIGN_QUOTE_BEFORE_BT_RE`
 *   保住「普通未闭合引号值内恰好含成对反引号」的全段打码。
 * @param {string} line 单行文本。
 * @param {number} lineOffset 该行在原文本中的起始偏移。
 * @param {boolean} stopAfterFirst 仅扫描时命中即停。
 * @param {Array<{valueStart: number, valueEnd: number}>} out 输出区间数组。
 * @returns {boolean} 是否至少命中一处。
 */
function collectLineUnclosedTailSpans(line, lineOffset, stopAfterFirst, out) {
  let trimmedEnd = line.length
  while (trimmedEnd > 0 && /\s/.test(line[trimmedEnd - 1])) trimmedEnd -= 1
  if (trimmedEnd < 12) return false
  const body = trimmedEnd === line.length ? line : line.slice(0, trimmedEnd)
  if (!UNCLOSED_TAIL_CLUE_RE.test(body)) return false

  if (!body.includes('`')) {
    const span = matchUnclosedTailSegment(body, 0, body.length, lineOffset)
    if (span === null) return false
    out.push(span)
    return true
  }

  const singleBackticks = collectUnescapedSingleBackticks(body)
  if (singleBackticks.length < 2) {
    const span = matchUnclosedTailSegment(body, 0, body.length, lineOffset)
    if (span === null) return false
    out.push(span)
    return true
  }

  let matched = false
  let cursor = 0
  let btIdx = 0
  let plainCache = null
  while (cursor < body.length) {
    while (btIdx < singleBackticks.length && singleBackticks[btIdx] < cursor) btIdx += 1
    if (btIdx + 1 >= singleBackticks.length) {
      const span = matchUnclosedTailSegment(body, cursor, body.length, lineOffset)
      if (span !== null) {
        out.push(span)
        matched = true
      }
      break
    }
    const openBt = singleBackticks[btIdx]
    const closeBt = singleBackticks[btIdx + 1]
    if (cursor < openBt) {
      const plainHead = body.slice(cursor, openBt)
      if (UNCLOSED_TAIL_CLUE_RE.test(plainHead) && OPEN_ASSIGN_QUOTE_BEFORE_BT_RE.test(plainHead)) {
        if (plainCache === null || plainCache.matchStart < cursor) {
          const tail = cursor === 0 ? body : body.slice(cursor)
          UNCLOSED_TAIL_CREDENTIAL_RE.lastIndex = 0
          const m = UNCLOSED_TAIL_CREDENTIAL_RE.exec(tail)
          if (m === null) {
            plainCache = { matchStart: Infinity, span: null }
          } else {
            plainCache = {
              matchStart: cursor + m.index,
              span: evaluateUnclosedTailMatch(m, lineOffset + cursor),
            }
          }
        }
        if (plainCache.matchStart < openBt) {
          if (plainCache.span !== null) {
            out.push(plainCache.span)
            matched = true
            break
          }
          // 起点在 openBt 之前的候选已被分类/信息量拒绝且已延伸到行尾，避免后续反引号段重复扫描。
          plainCache.matchStart = body.length
        }
      }
    }
    const codeSpan = matchUnclosedTailSegment(body, openBt + 1, closeBt, lineOffset)
    if (codeSpan !== null) {
      out.push(codeSpan)
      matched = true
      if (stopAfterFirst) return true
    }
    cursor = closeBt + 1
    btIdx += 2
  }
  return matched
}

/**
 * 线性逐行查找未闭合的高置信凭据值，返回全部绝对区间（保留原始行尾与行外正文）。
 * @param {string} text 原始文本。
 * @param {boolean} [stopAfterFirst=false] 仅检测是否存在时命中即停。
 * @returns {Array<{valueStart: number, valueEnd: number}>}
 */
function findUnclosedTailCredentialSpans(text, stopAfterFirst = false) {
  if (typeof text !== 'string' || text.length < 12) return []
  const spans = []
  const len = text.length
  let pos = 0
  while (pos < len) {
    let lineEnd = pos
    while (lineEnd < len && text[lineEnd] !== '\n' && text[lineEnd] !== '\r') lineEnd += 1
    let nextPos = lineEnd
    if (lineEnd < len) {
      nextPos = text[lineEnd] === '\r' && text[lineEnd + 1] === '\n' ? lineEnd + 2 : lineEnd + 1
    }
    if (lineEnd - pos >= 12) {
      const hit = collectLineUnclosedTailSpans(text.slice(pos, lineEnd), pos, stopAfterFirst, spans)
      if (hit && stopAfterFirst) return spans
    }
    pos = nextPos
  }
  return spans
}

function hasUnclosedTailCredential(text) {
  return findUnclosedTailCredentialSpans(text, true).length > 0
}

function maskUnclosedTailCredential(text) {
  const spans = findUnclosedTailCredentialSpans(text, false)
  if (spans.length === 0) return text
  const parts = []
  let cursor = 0
  for (const span of spans) {
    parts.push(text.slice(cursor, span.valueStart), '[凭据已脱敏]')
    cursor = span.valueEnd
  }
  parts.push(text.slice(cursor))
  return parts.join('')
}

/**
 * 按 UTF-8 字节裁剪文本，O(1) 对齐多字节字符边界，绝不切断 UTF-8 字符或代理对。
 * @param {string} text 原始文本。
 * @param {number} maxBytes 字节上限。
 * @returns {{text: string, bytes: number, truncated: boolean}} 裁剪结果。
 */
export function cutToBytes(text, maxBytes) {
  if (typeof text !== 'string' || text.length === 0) return { text: '', bytes: 0, truncated: false }
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : 0
  const buf = Buffer.from(text, 'utf8')
  if (buf.length <= limit) return { text, bytes: buf.length, truncated: false }
  if (limit === 0) return { text: '', bytes: 0, truncated: true }
  // 若 buf[limit] 是 UTF-8 续字节（10xxxxxx），回退到该字符的首字节之前（最多 3 字节）。
  let end = limit
  if ((buf[end] & 0xc0) === 0x80) {
    while (end > 0 && (buf[end] & 0xc0) === 0x80) end -= 1
  }
  const slice = buf.subarray(0, end)
  return { text: slice.toString('utf8'), bytes: slice.length, truncated: true }
}

/**
 * 按 UTF-8 字节裁剪文本，保留头尾，可在两个缺口之间保留一段原文。
 * @param {string} text 原始文本。
 * @param {number} maxBytes 字节上限。
 * @param {string} [middleLine] 已核对位置和大小的脱敏原文片段。
 * @param {string} [gap] 计入字节上限的省略标记。
 * @returns {{text: string, bytes: number, truncated: boolean}} 裁剪结果。
 */
export function cutToBytesKeepingEnds(text, maxBytes, middleLine = '', gap = '……（中段按长度上限省略）……') {
  if (typeof text !== 'string' || text.length === 0) return { text: '', bytes: 0, truncated: false }
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : 0
  const buf = Buffer.from(text, 'utf8')
  if (buf.length <= limit) return { text, bytes: buf.length, truncated: false }
  const marker = middleLine ? `${gap}\n${middleLine}\n${gap}` : gap
  const markerBytes = Buffer.byteLength(marker, 'utf8')
  // 至少给头尾各留一半预算，否则截出来的片段没有意义。
  const budget = Math.max(limit - markerBytes, 0)
  const headBudget = Math.floor(budget / 2)
  const tailBudget = budget - headBudget
  let headEnd = headBudget
  if (headEnd > 0 && headEnd < buf.length && (buf[headEnd] & 0xc0) === 0x80) {
    while (headEnd > 0 && (buf[headEnd] & 0xc0) === 0x80) headEnd -= 1
  }
  let tailStart = Math.max(buf.length - tailBudget, headEnd)
  while (tailStart < buf.length && (buf[tailStart] & 0xc0) === 0x80) tailStart += 1
  const head = buf.subarray(0, headEnd).toString('utf8')
  const tail = buf.subarray(tailStart).toString('utf8')
  const out = `${head}${marker}${tail}`
  return { text: out, bytes: Buffer.byteLength(out, 'utf8'), truncated: true }
}
