#!/usr/bin/env node
/**
 * DSH 宿主契约自动校验（零外部依赖）。
 *
 * 只读本机 DSH 的 Electron ASAR 归档或普通源码目录，核验本插件依赖的 13 组
 * 宿主契约（7 组基线 + 6 组 0.4/工具注册表扩展守卫）；不落盘解压、不联网、不依赖 npm 包。
 */

import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { platform } from 'node:os'
import { fileURLToPath } from 'node:url'

const HOST_SCOPE = '@deepseek-ai'
const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SPECIAL_FAILURE_CODES = new Set(['IMAGE_OFFLOAD_REQUIRED', 'UNKNOWN'])
// 仅在插件注册 / 模型目录发现阶段出现，不会在单次顾问推理调用中返回。
export const HOST_REGISTRY_ONLY_FAILURE_CODES = new Set([
  'DISCOVERY_FAILED',
  'DISCOVERY_UNSUPPORTED',
  'DUPLICATE_ADAPTER',
  'DUPLICATE_DIRECTORY',
  'DUPLICATE_DISCOVERY',
  'INVALID_CATALOG',
  'INVALID_DIRECTORY',
  'INVALID_DISCOVERY',
  'NO_DISCOVERY',
  'UNSTORABLE_PROVIDER_ID',
])

function isRegularFile(filePath) {
  try {
    return statSync(filePath).isFile()
  } catch {
    return false
  }
}

function isDirectory(dirPath) {
  try {
    return statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

function normalizePkgName(pkgName) {
  if (typeof pkgName !== 'string') return null
  let name = pkgName.replace(/\\/g, '/')
  if (name.startsWith(`${HOST_SCOPE}/`)) name = name.slice(HOST_SCOPE.length + 1)
  if (name === '' || name.includes('/') || name === '.' || name === '..') return null
  return name
}

function normalizeRelPath(relPath) {
  if (typeof relPath !== 'string' || relPath === '') return null
  const normalized = relPath.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return null
  const parts = normalized.split('/').filter(Boolean)
  if (parts.length === 0 || parts.some(part => part === '.' || part === '..')) return null
  return parts
}

function getHeaderEntry(root, segments) {
  let node = root
  for (const segment of segments) {
    if (node === null || typeof node !== 'object') return null
    const files = node.files
    if (files === null || typeof files !== 'object') return null
    node = files[segment]
    if (node === undefined || node === null) return null
  }
  return node
}

function loadAsarHeader(archivePath) {
  const fd = openSync(archivePath, 'r')
  try {
    const hdr = Buffer.alloc(16)
    const readHeaderBytes = readSync(fd, hdr, 0, 16, 0)
    if (readHeaderBytes < 16) throw new Error(`ASAR header is shorter than 16 bytes: ${archivePath}`)
    const hdrSize = hdr.readUInt32LE(4) + 8
    const jsonLen = hdr.readUInt32LE(12)
    if (hdrSize < 16 || jsonLen <= 0 || 16 + jsonLen > hdrSize) {
      throw new Error(`ASAR header has invalid sizes (hdrSize=${hdrSize}, jsonLen=${jsonLen}): ${archivePath}`)
    }
    const jsonBuf = Buffer.alloc(jsonLen)
    const readJsonBytes = readSync(fd, jsonBuf, 0, jsonLen, 16)
    if (readJsonBytes !== jsonLen) throw new Error(`ASAR header JSON is truncated: ${archivePath}`)
    const header = JSON.parse(jsonBuf.toString('utf8'))
    if (header === null || typeof header !== 'object' || header.files === null || typeof header.files !== 'object') {
      throw new Error(`ASAR header has no files map: ${archivePath}`)
    }
    return { header, dataOffset: hdrSize }
  } finally {
    closeSync(fd)
  }
}

function collectHostScopeNodes(header) {
  const roots = []
  const walk = (node, prefix) => {
    if (node === null || typeof node !== 'object') return
    const files = node.files
    if (files === null || typeof files !== 'object') return
    const scope = files.node_modules?.files?.[HOST_SCOPE]
    if (scope?.files) {
      roots.push({ node: scope, prefix: [...prefix, 'node_modules', HOST_SCOPE] })
    }
    for (const [name, child] of Object.entries(files)) {
      if (name === 'node_modules') continue
      walk(child, [...prefix, name])
    }
  }
  walk(header, [])
  roots.sort((a, b) => a.prefix.length - b.prefix.length)
  return roots
}

function readAsarEntryBuffer(archivePath, dataOffset, entry) {
  if (entry === null || typeof entry !== 'object' || entry.files) return null
  const offset = Number(entry.offset)
  const size = Number(entry.size)
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(size) || size < 0) return null
  if (size === 0) return Buffer.alloc(0)
  const buf = Buffer.alloc(size)
  const fd = openSync(archivePath, 'r')
  try {
    const readBytes = readSync(fd, buf, 0, size, dataOffset + offset)
    if (readBytes !== size) return null
  } finally {
    closeSync(fd)
  }
  return buf
}

function readUnpackedAsarFile(archivePath, segments) {
  const unpackedPath = join(`${archivePath}.unpacked`, ...segments)
  return isRegularFile(unpackedPath) ? readFileSync(unpackedPath, 'utf8') : null
}

export function createAsarReader(archivePath) {
  if (typeof archivePath !== 'string' || archivePath === '') throw new Error('ASAR path is required')
  const resolved = resolve(archivePath)
  if (!isRegularFile(resolved)) throw new Error(`ASAR archive not found: ${resolved}`)
  const { header, dataOffset } = loadAsarHeader(resolved)
  const hostRoots = collectHostScopeNodes(header)

  return {
    kind: 'asar',
    source: resolved,
    archivePath: resolved,
    readHostFile(pkgName, relPath) {
      const pkg = normalizePkgName(pkgName)
      const relParts = normalizeRelPath(relPath)
      if (pkg === null || relParts === null) return null
      for (const hostRoot of hostRoots) {
        const entry = getHeaderEntry(hostRoot.node, [pkg, ...relParts])
        if (entry === null || entry.files) continue
        if (entry.unpacked === true) {
          return readUnpackedAsarFile(resolved, [...hostRoot.prefix, pkg, ...relParts])
        }
        const buf = readAsarEntryBuffer(resolved, dataOffset, entry)
        return buf === null ? null : buf.toString('utf8')
      }
      return null
    },
    readFile(filePath) {
      const parts = normalizeRelPath(filePath)
      if (parts === null) return null
      const entry = getHeaderEntry(header, parts)
      if (entry === null || entry.files) return null
      if (entry.unpacked === true) return readUnpackedAsarFile(resolved, parts)
      const buf = readAsarEntryBuffer(resolved, dataOffset, entry)
      return buf === null ? null : buf.toString('utf8')
    },
  }
}

export function readAsarFile(archivePath, pkgName, relPath) {
  const reader = createAsarReader(archivePath)
  if (typeof relPath === 'string') return reader.readHostFile(pkgName, relPath)
  if (typeof pkgName !== 'string') return null
  const literal = reader.readFile(pkgName)
  if (literal !== null) return literal
  let candidate = pkgName.replace(/\\/g, '/')
  const marker = `node_modules/${HOST_SCOPE}/`
  const markerIndex = candidate.indexOf(marker)
  if (markerIndex >= 0) candidate = candidate.slice(markerIndex + marker.length)
  else if (candidate.startsWith(`${HOST_SCOPE}/`)) candidate = candidate.slice(HOST_SCOPE.length + 1)
  const slash = candidate.indexOf('/')
  if (slash <= 0) return null
  return reader.readHostFile(candidate.slice(0, slash), candidate.slice(slash + 1))
}

export function createDirReader(rootDir) {
  if (typeof rootDir !== 'string' || rootDir === '') throw new Error('DSH root directory is required')
  const resolved = resolve(rootDir)
  if (!isDirectory(resolved)) throw new Error(`DSH root directory not found: ${resolved}`)
  const bases = []
  if (basename(resolved) === HOST_SCOPE) bases.push(resolved)
  bases.push(join(resolved, 'node_modules', HOST_SCOPE), join(resolved, HOST_SCOPE))
  const uniqueBases = [...new Set(bases)]

  return {
    kind: 'dir',
    source: resolved,
    root: resolved,
    readHostFile(pkgName, relPath) {
      const pkg = normalizePkgName(pkgName)
      const relParts = normalizeRelPath(relPath)
      if (pkg === null || relParts === null) return null
      for (const base of uniqueBases) {
        const candidate = join(base, pkg, ...relParts)
        if (isRegularFile(candidate)) return readFileSync(candidate, 'utf8')
      }
      return null
    },
    readFile(filePath) {
      const parts = normalizeRelPath(filePath)
      if (parts === null) return null
      const candidate = join(resolved, ...parts)
      return isRegularFile(candidate) ? readFileSync(candidate, 'utf8') : null
    },
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function decodeEscapeAt(source, index) {
  const next = source[index + 1]
  if (next === undefined) return { value: '', next: index + 1 }
  switch (next) {
    case 'n': return { value: '\n', next: index + 2 }
    case 'r': return { value: '\r', next: index + 2 }
    case 't': return { value: '\t', next: index + 2 }
    case 'b': return { value: '\b', next: index + 2 }
    case 'f': return { value: '\f', next: index + 2 }
    case 'v': return { value: '\v', next: index + 2 }
    case '0': return { value: '\0', next: index + 2 }
    case '\r':
      return source[index + 2] === '\n'
        ? { value: '', next: index + 3 }
        : { value: '', next: index + 2 }
    case '\n': return { value: '', next: index + 2 }
    case 'x': {
      const hex = source.slice(index + 2, index + 4)
      if (/^[0-9a-fA-F]{2}$/.test(hex)) return { value: String.fromCharCode(parseInt(hex, 16)), next: index + 4 }
      return { value: 'x', next: index + 2 }
    }
    case 'u': {
      if (source[index + 2] === '{') {
        const close = source.indexOf('}', index + 3)
        const hex = close < 0 ? '' : source.slice(index + 3, close)
        if (/^[0-9a-fA-F]+$/.test(hex)) {
          const cp = parseInt(hex, 16)
          if (cp <= 0x10ffff) return { value: String.fromCodePoint(cp), next: close + 1 }
        }
        return { value: 'u', next: index + 2 }
      }
      const hex = source.slice(index + 2, index + 6)
      if (/^[0-9a-fA-F]{4}$/.test(hex)) return { value: String.fromCharCode(parseInt(hex, 16)), next: index + 6 }
      return { value: 'u', next: index + 2 }
    }
    default:
      return { value: next, next: index + 2 }
  }
}

function decodeStringBody(body) {
  let out = ''
  let i = 0
  while (i < body.length) {
    if (body[i] === '\\') {
      const decoded = decodeEscapeAt(body, i)
      out += decoded.value
      i = decoded.next
    } else {
      out += body[i]
      i += 1
    }
  }
  return out
}

function readStringToken(source, start) {
  const quote = source[start]
  let i = start + 1
  while (i < source.length) {
    const ch = source[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === quote) return { value: decodeStringBody(source.slice(start + 1, i)), end: i + 1 }
    i += 1
  }
  return { value: decodeStringBody(source.slice(start + 1)), end: i }
}

const REGEX_PREFIX_CHARS = new Set([
  '(', '[', '{', ',', ';', ':', '=', '!', '?', '&', '|', '+', '-', '*', '%', '^', '~', '<', '>',
])
const REGEX_PREFIX_WORDS = new Set([
  'return', 'throw', 'case', 'delete', 'void', 'typeof', 'instanceof', 'in', 'of', 'new', 'yield', 'await', 'else', 'do',
])

function stripComments(source) {
  let out = ''
  let i = 0
  let lastSig = ''
  let lastWord = ''
  let inWord = false
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]
    if (ch === '/' && next === '/') {
      out += '  '
      i += 2
      while (i < source.length && source[i] !== '\n' && source[i] !== '\r') {
        out += ' '
        i += 1
      }
      continue
    }
    if (ch === '/' && next === '*') {
      out += '  '
      i += 2
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        out += source[i] === '\n' || source[i] === '\r' ? source[i] : ' '
        i += 1
      }
      if (i < source.length) {
        out += '  '
        i += 2
      }
      continue
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      const token = readStringToken(source, i)
      out += source.slice(i, token.end)
      i = token.end
      lastSig = ch
      lastWord = ''
      inWord = false
      continue
    }
    if (ch === '/' && (lastSig === '' || REGEX_PREFIX_CHARS.has(lastSig) || REGEX_PREFIX_WORDS.has(lastWord))) {
      const start = i
      i += 1
      let inClass = false
      while (i < source.length) {
        const c = source[i]
        if (c === '\\') {
          i += 2
          continue
        }
        if (c === '\n' || c === '\r') break
        if (c === '[') inClass = true
        else if (c === ']') inClass = false
        else if (c === '/' && !inClass) {
          i += 1
          break
        }
        i += 1
      }
      while (i < source.length && /[A-Za-z]/.test(source[i])) i += 1
      out += source.slice(start, i)
      lastSig = '/'
      lastWord = ''
      inWord = false
      continue
    }
    out += ch
    if (/\s/.test(ch)) {
      i += 1
      inWord = false
      continue
    }
    if (/[A-Za-z_$]/.test(ch)) {
      if (!inWord) lastWord = ''
      lastWord += ch
      inWord = true
      lastSig = ch
      i += 1
      continue
    }
    lastWord = ''
    inWord = false
    lastSig = ch
    i += 1
  }
  return out
}

function skipTrivia(source, start) {
  let i = start
  while (i < source.length) {
    if (/\s/.test(source[i])) {
      i += 1
      continue
    }
    if (source[i] === '/' && source[i + 1] === '/') {
      i += 2
      while (i < source.length && source[i] !== '\n' && source[i] !== '\r') i += 1
      continue
    }
    if (source[i] === '/' && source[i + 1] === '*') {
      i += 2
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1
      i = Math.min(source.length, i + 2)
      continue
    }
    break
  }
  return i
}

function findNextCodeChar(source, start, target) {
  let i = start
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]
    if (ch === '/' && next === '/') {
      i += 2
      while (i < source.length && source[i] !== '\n' && source[i] !== '\r') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1
      i = Math.min(source.length, i + 2)
      continue
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = readStringToken(source, i).end
      continue
    }
    if (ch === target) return i
    i += 1
  }
  return -1
}

function findMatchingBrace(source, openIndex) {
  let depth = 0
  let i = openIndex
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]
    if (ch === '/' && next === '/') {
      i += 2
      while (i < source.length && source[i] !== '\n' && source[i] !== '\r') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1
      i = Math.min(source.length, i + 2)
      continue
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = readStringToken(source, i).end
      continue
    }
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return i
    }
    i += 1
  }
  return -1
}

function findInterfaceBlock(source, name) {
  const pattern = new RegExp(`(?:^|\\n)[ \\t]*(?:export\\s+)?(?:declare\\s+)?interface\\s+${escapeRegExp(name)}\\b`)
  const match = pattern.exec(source)
  if (match === null) return null
  const open = findNextCodeChar(source, match.index + match[0].length, '{')
  if (open < 0) return null
  const close = findMatchingBrace(source, open)
  if (close < 0) return null
  return source.slice(open, close + 1)
}

function findTypeAliasRegion(source, name) {
  const pattern = new RegExp(`(?:^|\\n)[ \\t]*(?:export\\s+)?(?:declare\\s+)?type\\s+${escapeRegExp(name)}\\b`)
  const match = pattern.exec(source)
  if (match === null) return null
  const start = match.index + (match[0].startsWith('\n') ? 1 : 0)
  const nextDecl = /(?:^|\n)[ \t]*(?:export\s+(?:declare\s+)?|declare\s+)(?:interface|type|const|function|class|enum|abstract\s+class)\b/g
  nextDecl.lastIndex = match.index + match[0].length
  const next = nextDecl.exec(source)
  return source.slice(start, next === null ? source.length : next.index)
}

function findFunctionBlock(source, name) {
  const patterns = [
    new RegExp(`(?:^|\\n)[ \\t]*(?:export\\s+)?(?:async\\s+)?function\\s+${escapeRegExp(name)}\\b`),
    new RegExp(`(?:^|\\n)[ \\t]*(?:export\\s+)?(?:const|let|var)\\s+${escapeRegExp(name)}\\s*=\\s*(?:async\\s*)?(?:function\\b|\\([^)]*\\)\\s*=>)`),
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(source)
    if (match === null) continue
    const open = findNextCodeChar(source, match.index + match[0].length, '{')
    if (open < 0) continue
    const close = findMatchingBrace(source, open)
    if (close >= 0) return source.slice(open, close + 1)
  }
  return null
}

function collectTopLevelProperties(block) {
  const text = stripComments(block)
  const found = []
  let braceDepth = 0
  let parenDepth = 0
  let bracketDepth = 0
  let i = 0
  const isTop = () => braceDepth === 1 && parenDepth === 0 && bracketDepth === 0

  while (i < text.length) {
    const ch = text[i]
    if (ch === '{') {
      braceDepth += 1
      i += 1
      continue
    }
    if (ch === '}') {
      braceDepth -= 1
      i += 1
      continue
    }
    if (ch === '(') {
      parenDepth += 1
      i += 1
      continue
    }
    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1)
      i += 1
      continue
    }
    if (ch === '[') {
      bracketDepth += 1
      i += 1
      continue
    }
    if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1)
      i += 1
      continue
    }
    if (isTop() && (ch === '\'' || ch === '"')) {
      const start = i
      const token = readStringToken(text, i)
      i = token.end
      let j = skipTrivia(text, i)
      let optional = false
      if (text[j] === '?') {
        optional = true
        j = skipTrivia(text, j + 1)
      }
      if (text[j] === ':' || text[j] === '(') {
        found.push({
          name: token.value,
          optional,
          method: text[j] === '(',
          memberStart: start,
          valueStart: text[j] === ':' ? j + 1 : null,
        })
      }
      continue
    }
    if (isTop() && /[A-Za-z_$]/.test(ch)) {
      const start = i
      let j = i + 1
      while (j < text.length && /[A-Za-z0-9_$]/.test(text[j])) j += 1
      const word = text.slice(start, j)
      let k = skipTrivia(text, j)
      let optional = false
      if (text[k] === '?') {
        optional = true
        k = skipTrivia(text, k + 1)
      }
      if (text[k] === ':' || text[k] === '(') {
        found.push({
          name: word,
          optional,
          method: text[k] === '(',
          memberStart: start,
          valueStart: text[k] === ':' ? k + 1 : null,
        })
      }
      i = j
      continue
    }
    i += 1
  }

  const closing = text.lastIndexOf('}')
  const endLimit = closing >= 0 ? closing : text.length
  const sorted = [...found].sort((a, b) => a.memberStart - b.memberStart)
  const unique = []
  const seenStarts = new Set()
  for (const prop of sorted) {
    if (seenStarts.has(prop.memberStart)) continue
    seenStarts.add(prop.memberStart)
    unique.push(prop)
  }
  for (let idx = 0; idx < unique.length; idx += 1) {
    const prop = unique[idx]
    const end = idx + 1 < unique.length ? unique[idx + 1].memberStart : endLimit
    prop.text = text.slice(prop.memberStart, end).trim()
    if (prop.valueStart !== null) {
      prop.type = text.slice(prop.valueStart, end).trim().replace(/[;,]\s*$/, '').trim()
    }
  }
  return unique
}

function topLevelPropertyMap(block) {
  const map = new Map()
  for (const prop of collectTopLevelProperties(block)) {
    if (!map.has(prop.name)) map.set(prop.name, prop)
  }
  return map
}

function extractConstObjectBlock(source, constName) {
  const pattern = new RegExp(`(?:^|\\n)[ \\t]*(?:export\\s+)?const\\s+${escapeRegExp(constName)}\\b`)
  const match = pattern.exec(source)
  if (match === null) return null
  const eq = findNextCodeChar(source, match.index + match[0].length, '=')
  if (eq < 0) return null
  const open = findNextCodeChar(source, eq + 1, '{')
  if (open < 0) return null
  const close = findMatchingBrace(source, open)
  if (close < 0) return null
  return source.slice(open, close + 1)
}

function extractConstStringLiteral(source, constName) {
  const pattern = new RegExp(`(?:^|\\n)[ \\t]*(?:export\\s+)?const\\s+${escapeRegExp(constName)}\\b`)
  const match = pattern.exec(source)
  if (match === null) return null
  const eq = findNextCodeChar(source, match.index + match[0].length, '=')
  if (eq < 0) return null
  const quoteIndex = skipTrivia(source, eq + 1)
  const quote = source[quoteIndex]
  if (quote !== '\'' && quote !== '"' && quote !== '`') return null
  return readStringToken(source, quoteIndex).value
}

export function parseLlmFailureCodes(text) {
  let keys = []
  if (Array.isArray(text)) {
    keys = [...text]
  } else if (text instanceof Set) {
    keys = [...text]
  } else if (text !== null && typeof text === 'object') {
    keys = Object.keys(text)
  } else if (typeof text === 'string') {
    let block = extractConstObjectBlock(text, 'LLM_FAILURE_CODES')
    if (block === null) {
      const trimmed = text.trimStart()
      if (trimmed.startsWith('{')) {
        const offset = text.length - trimmed.length
        const close = findMatchingBrace(text, offset)
        if (close >= 0) block = text.slice(offset, close + 1)
      }
    }
    if (block !== null) keys = collectTopLevelProperties(block).map(prop => prop.name)
  }
  const result = [...new Set(keys.filter(key => typeof key === 'string' && key !== ''))]
  Object.defineProperty(result, 'has', {
    value: code => result.includes(code),
    enumerable: false,
  })
  Object.defineProperty(result, 'size', {
    get: () => result.length,
    enumerable: false,
  })
  return result
}

function readPluginFile(pluginRoot, relPath) {
  const filePath = join(pluginRoot, ...relPath.split('/'))
  return isRegularFile(filePath) ? readFileSync(filePath, 'utf8') : null
}

function readHostFileRequired(reader, pkgName, relPath, issues) {
  const text = reader.readHostFile(pkgName, relPath)
  if (typeof text !== 'string') {
    issues.push(`missing host file ${pkgName}/${relPath}`)
    return null
  }
  return text
}

function missingProperties(block, required) {
  const props = topLevelPropertyMap(block)
  return required.filter(name => !props.has(name))
}

function checkImageAttachmentRef(reader, pluginRoot) {
  const id = 'image-attachment-ref'
  const issues = []
  const attachmentTypes = readHostFileRequired(reader, 'dsh-attachment', 'src/types.ts', issues)
  const requestImage = readHostFileRequired(reader, 'dsh-attachment-local', 'src/request-image.ts', issues)
  const conversation = readPluginFile(pluginRoot, 'src/conversation.js')
  if (conversation === null) issues.push('missing plugin file src/conversation.js')

  if (attachmentTypes !== null) {
    const refBlock = findInterfaceBlock(attachmentTypes, 'ImageAttachmentRef')
    if (refBlock === null) {
      issues.push('dsh-attachment/src/types.ts: ImageAttachmentRef interface missing')
    } else {
      const missing = missingProperties(refBlock, [
        'attachmentId', 'mediaType', 'bytes', 'width', 'height', 'originalDimensions',
      ])
      if (missing.length > 0) issues.push(`ImageAttachmentRef missing field(s): ${missing.join(', ')}`)
    }
  }

  if (requestImage !== null) {
    const cleaned = stripComments(requestImage)
    if (!/\bvalidateTarget\b/.test(cleaned)) {
      issues.push('dsh-attachment-local/src/request-image.ts: validateTarget missing')
    }
    if (!/\bINVALID_ATTACHMENT_REF\b/.test(cleaned)) {
      issues.push('dsh-attachment-local/src/request-image.ts: INVALID_ATTACHMENT_REF missing')
    }
  }

  if (conversation !== null) {
    const fnBlock = findFunctionBlock(conversation, 'sanitizeImageBlock')
    if (fnBlock === null) {
      issues.push('plugin src/conversation.js: sanitizeImageBlock missing')
    } else {
      const cleaned = stripComments(fnBlock)
      const required = ['attachmentId', 'bytes', 'mediaType', 'width', 'height', 'originalDimensions']
      const uncovered = required.filter(name => !new RegExp(`\\b${escapeRegExp(name)}\\b`).test(cleaned))
      if (uncovered.length > 0) issues.push(`sanitizeImageBlock does not cover: ${uncovered.join(', ')}`)
    }
  }

  if (issues.length > 0) return { id, status: 'fail', details: issues.join('; ') }
  return {
    id,
    status: 'pass',
    details: 'ImageAttachmentRef keeps 6 fields; request-image has validateTarget + INVALID_ATTACHMENT_REF; sanitizeImageBlock covers all 6 fields',
  }
}

function checkImageOffloadProjection(reader, pluginRoot) {
  const id = 'image-offload-projection'
  const issues = []
  const llmTypes = readHostFileRequired(reader, 'dsh-llm', 'src/types.ts', issues)
  const projection = readHostFileRequired(reader, 'dsh-compaction-image-offload', 'src/projection.ts', issues)

  if (llmTypes !== null) {
    const imageBlock = findInterfaceBlock(llmTypes, 'ImageBlock')
    if (imageBlock === null) {
      issues.push('dsh-llm/src/types.ts: ImageBlock interface missing')
    } else {
      const offloaded = topLevelPropertyMap(imageBlock).get('offloaded')
      if (offloaded === undefined) {
        issues.push('ImageBlock missing offloaded?: true')
      } else if (!offloaded.optional || offloaded.type !== 'true') {
        issues.push(`ImageBlock.offloaded must be optional literal true (got ${JSON.stringify(offloaded.text)})`)
      }
    }
    if (findInterfaceBlock(llmTypes, 'FileBlock') === null) {
      issues.push('dsh-llm/src/types.ts: FileBlock interface missing')
    }
  }

  if (projection !== null) {
    const cleaned = stripComments(projection)
    const declaration = /['"]image\/offload['"]\s*:\s*\{\s*targets\s*:\s*ImageOffloadTarget\s*\[\s*\]\s*\}/
    if (!declaration.test(cleaned)) {
      issues.push("projection.ts missing declaration 'image/offload': { targets: ImageOffloadTarget[] }")
    }
    const targetBlock = findInterfaceBlock(projection, 'ImageOffloadTarget')
    if (targetBlock === null) {
      issues.push('projection.ts: ImageOffloadTarget interface missing')
    } else {
      const missing = missingProperties(targetBlock, ['seq', 'imageIndexes'])
      if (missing.length > 0) issues.push(`ImageOffloadTarget missing field(s): ${missing.join(', ')}`)
    }
  }

  if (issues.length > 0) return { id, status: 'fail', details: issues.join('; ') }
  return {
    id,
    status: 'pass',
    details: 'ImageBlock has offloaded?: true; FileBlock exists; projection declares image/offload targets with seq + imageIndexes',
  }
}

function extractStreamChunkVariants(source) {
  const region = findTypeAliasRegion(source, 'StreamChunk')
  if (region === null) return null
  const text = stripComments(region)
  const equals = text.indexOf('=')
  if (equals < 0) return null
  const variants = []
  let i = equals + 1
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\'' || ch === '"' || ch === '`') {
      i = readStringToken(text, i).end
      continue
    }
    if (ch === '{') {
      const close = findMatchingBrace(text, i)
      if (close < 0) break
      const block = text.slice(i, close + 1)
      const props = topLevelPropertyMap(block)
      const typeProp = props.get('type')
      const typeMatch = typeProp?.type ? /^['"]([^'"]+)['"]$/.exec(typeProp.type.trim()) : null
      variants.push({ typeName: typeMatch ? typeMatch[1] : null, props })
      i = close + 1
      continue
    }
    i += 1
  }
  return variants
}

function checkStreamChunkAndFinish(reader, pluginRoot) {
  const id = 'stream-chunk-and-finish'
  const issues = []
  const llmTypes = readHostFileRequired(reader, 'dsh-llm', 'src/types.ts', issues)

  if (llmTypes !== null) {
    const variants = extractStreamChunkVariants(llmTypes)
    if (variants === null || variants.length === 0) {
      issues.push('dsh-llm/src/types.ts: StreamChunk union not parsed')
    } else {
      const byType = new Map()
      for (const variant of variants) {
        if (variant.typeName !== null) byType.set(variant.typeName, variant)
      }
      const required = ['block-start', 'text-delta', 'reasoning-delta', 'tool-call-delta', 'block-end', 'usage', 'finish']
      const missing = required.filter(name => !byType.has(name))
      if (missing.length > 0) issues.push(`StreamChunk missing variant(s): ${missing.join(', ')}`)
      const blockStart = byType.get('block-start')
      if (blockStart !== undefined && !blockStart.props.has('blockType')) {
        issues.push('StreamChunk block-start missing top-level blockType')
      }
    }

    const finishMap = findInterfaceBlock(llmTypes, 'FinishReasonMap')
    if (finishMap === null) {
      issues.push('dsh-llm/src/types.ts: FinishReasonMap interface missing')
    } else {
      const missing = missingProperties(finishMap, ['stop', 'tool-calls', 'max-tokens', 'aborted', 'error'])
      if (missing.length > 0) issues.push(`FinishReasonMap missing key(s): ${missing.join(', ')}`)
    }
  }

  if (issues.length > 0) return { id, status: 'fail', details: issues.join('; ') }
  return {
    id,
    status: 'pass',
    details: 'StreamChunk has all 7 variants and block-start top-level blockType; FinishReasonMap has stop/tool-calls/max-tokens/aborted/error',
  }
}

function checkLlmFailureCodes(reader, pluginRoot) {
  const id = 'llm-failure-codes'
  const issues = []
  const llmTypes = readHostFileRequired(reader, 'dsh-llm', 'src/types.ts', issues)
  const llmError = readHostFileRequired(reader, 'dsh-llm', 'src/error.ts', issues)
  const pluginFailure = readPluginFile(pluginRoot, 'src/failure.js')
  if (pluginFailure === null) issues.push('missing plugin file src/failure.js')

  if (llmTypes !== null) {
    const failureBlock = findInterfaceBlock(llmTypes, 'LlmFailure')
    if (failureBlock === null) {
      issues.push('dsh-llm/src/types.ts: LlmFailure interface missing')
    } else {
      const missing = missingProperties(failureBlock, ['code', 'status', 'providerRetryAfterMs', 'offloadImages'])
      if (missing.length > 0) issues.push(`LlmFailure missing field(s): ${missing.join(', ')}`)
    }
  }

  let hostCodes = []
  if (llmError !== null) {
    hostCodes = parseLlmFailureCodes(llmError)
    if (hostCodes.length === 0) issues.push('dsh-llm/src/error.ts: LLM_FAILURE_CODES not parsed')
  }

  let pluginCodes = []
  if (pluginFailure !== null) {
    const block = extractConstObjectBlock(pluginFailure, 'LLM_FAILURE_CODE_KINDS')
    if (block === null) issues.push('plugin src/failure.js: LLM_FAILURE_CODE_KINDS not found')
    else pluginCodes = collectTopLevelProperties(block).map(prop => prop.name)
    if (pluginCodes.length === 0) issues.push('plugin src/failure.js: LLM_FAILURE_CODE_KINDS is empty')
  }

  if (issues.length > 0) return { id, status: 'fail', details: issues.join('; ') }

  const hostSet = new Set(hostCodes)
  const pluginSet = new Set(pluginCodes)
  const stale = pluginCodes.filter(code => !hostSet.has(code))
  const unmappedAll = hostCodes.filter(code => !pluginSet.has(code))
  const special = unmappedAll.filter(code => SPECIAL_FAILURE_CODES.has(code))
  const registryOnly = unmappedAll.filter(code => HOST_REGISTRY_ONLY_FAILURE_CODES.has(code))
  const unmapped = unmappedAll.filter(code => !SPECIAL_FAILURE_CODES.has(code) && !HOST_REGISTRY_ONLY_FAILURE_CODES.has(code))
  const suffix = []
  if (unmapped.length > 0) suffix.push(`host adds unmapped code(s): ${unmapped.join(', ')}`)
  if (special.length > 0 || registryOnly.length > 0) {
    suffix.push(`known special-handled: ${special.length + registryOnly.length} (special ${special.length}, registry-only ${registryOnly.length})`)
  }
  const extra = suffix.length > 0 ? `; ${suffix.join('; ')}` : ''

  if (stale.length > 0) {
    return {
      id,
      status: 'fail',
      details: `plugin maps code(s) absent from host LLM_FAILURE_CODES: ${stale.join(', ')}${extra}`,
    }
  }
  if (unmapped.length > 0) {
    return {
      id,
      status: 'warn',
      details: `plugin maps ${pluginCodes.length}/${hostCodes.length} host codes; ${suffix.join('; ')} (not fatal)`,
    }
  }
  return {
    id,
    status: 'pass',
    details: `LlmFailure has code/status/providerRetryAfterMs/offloadImages; all ${hostCodes.length} host codes mapped or known special-handled${extra}`,
  }
}

function checkToolResultPruner(reader, pluginRoot) {
  const id = 'tool-result-pruner'
  const issues = []
  const hostConfig = readHostFileRequired(reader, 'dsh-compaction-tool-result-pruner', 'src/config.ts', issues)
  const pluginIntegrity = readPluginFile(pluginRoot, 'src/output-integrity.js')
  if (pluginIntegrity === null) issues.push('missing plugin file src/output-integrity.js')

  const hostMarker = hostConfig === null ? null : extractConstStringLiteral(hostConfig, 'PRUNE_MARKER')
  if (hostConfig !== null && hostMarker === null) {
    issues.push('dsh-compaction-tool-result-pruner/src/config.ts: PRUNE_MARKER string literal not found')
  }
  const pluginMarker = pluginIntegrity === null ? null : extractConstStringLiteral(pluginIntegrity, 'HOST_PRUNE_MARKER')
  if (pluginIntegrity !== null && pluginMarker === null) {
    issues.push('plugin src/output-integrity.js: HOST_PRUNE_MARKER string literal not found')
  }
  if (hostMarker !== null && pluginMarker !== null && hostMarker !== pluginMarker) {
    issues.push(`PRUNE_MARKER mismatch: host=${JSON.stringify(hostMarker)} plugin HOST_PRUNE_MARKER=${JSON.stringify(pluginMarker)}`)
  }

  if (issues.length > 0) return { id, status: 'fail', details: issues.join('; ') }
  return {
    id,
    status: 'pass',
    details: `PRUNE_MARKER === HOST_PRUNE_MARKER (${JSON.stringify(hostMarker)})`,
  }
}

function checkSessionEvents(reader, pluginRoot) {
  const id = 'session-events'
  const issues = []
  const sessionTypes = readHostFileRequired(reader, 'dsh-session', 'src/types.ts', issues)

  if (sessionTypes !== null) {
    const mapBlock = findInterfaceBlock(sessionTypes, 'SessionEventMap')
    if (mapBlock === null) {
      issues.push('dsh-session/src/types.ts: SessionEventMap interface missing')
    } else {
      const required = [
        'turn/start', 'turn/end', 'step/start', 'step/end',
        'user/message', 'assistant/message', 'tool/call', 'tool/result',
      ]
      const missing = missingProperties(mapBlock, required)
      if (missing.length > 0) issues.push(`SessionEventMap missing event(s): ${missing.join(', ')}`)
    }
  }

  if (issues.length > 0) return { id, status: 'fail', details: issues.join('; ') }
  return {
    id,
    status: 'pass',
    details: 'SessionEventMap has turn/start, turn/end, step/start, step/end, user/message, assistant/message, tool/call, tool/result',
  }
}

function checkClientInputAndSlots(reader, pluginRoot) {
  const id = 'client-input-and-slots'
  const issues = []
  const input = readHostFileRequired(reader, 'dsh-client-ui-conversation', 'src/client/contract/input.ts', issues)
  const conversationSlots = readHostFileRequired(reader, 'dsh-client-ui-conversation', 'src/client/contract/slots.ts', issues)
  const chatSlots = readHostFileRequired(reader, 'dsh-client-ui-chat', 'src/client/contract/slots.ts', issues)
  const settingsSlots = readHostFileRequired(reader, 'dsh-client-ui-settings', 'src/client/contract/slots.ts', issues)

  if (input !== null) {
    const actionsBlock = findInterfaceBlock(input, 'InputActions')
    if (actionsBlock === null) {
      issues.push('dsh-client-ui-conversation/src/client/contract/input.ts: InputActions interface missing')
    } else {
      const missing = missingProperties(actionsBlock, ['captureInsertion', 'insertText', 'setDraft', 'insertQuote', 'submit'])
      if (missing.length > 0) issues.push(`InputActions missing action(s): ${missing.join(', ')}`)
    }
  }

  const slotSources = [conversationSlots, chatSlots].filter(text => typeof text === 'string').map(stripComments)
  for (const slot of ['conversation.input.right', 'conversation.chat.node', 'conversation.chat.turnTail']) {
    const pattern = new RegExp(`['"]${escapeRegExp(slot)}['"]\\s*:`)
    if (!slotSources.some(source => pattern.test(source))) {
      issues.push(`slot declaration missing: ${slot}`)
    }
  }
  if (settingsSlots !== null) {
    const settingsSlotCode = stripComments(settingsSlots)
    if (!/['"]settings\.section['"]\s*:/.test(settingsSlotCode)) {
      issues.push('slot declaration missing: settings.section')
    }
  }

  if (issues.length > 0) return { id, status: 'fail', details: issues.join('; ') }
  return {
    id,
    status: 'pass',
    details: 'InputActions has captureInsertion/insertText/setDraft/insertQuote/submit; slots include conversation.input.right, conversation.chat.node, conversation.chat.turnTail, settings.section',
  }
}

// ---------------------------------------------------------------------------
// Extended compatibility guards (13-group contract set). The first 7 checks above
// stay unchanged; the following 6 groups cover manifest ranges, Cordis remote
// service keys, agent event/turn boundary, session projection/usage, LLM
// catalog refresh events, and AgentToolRegistry. All checks are version-tolerant:
// 0.3.0-rc.5 and 0.4.0-rc.x both pass.
// ---------------------------------------------------------------------------

function parseSemverLoose(version) {
  if (typeof version !== 'string') return null
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(version.trim())
  if (match === null) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] === undefined ? [] : match[4].split('.'),
  }
}

function compareSemverLoose(left, right) {
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1
  }
  if (left.pre.length === 0 && right.pre.length === 0) return 0
  if (left.pre.length === 0) return 1
  if (right.pre.length === 0) return -1
  const count = Math.max(left.pre.length, right.pre.length)
  for (let index = 0; index < count; index += 1) {
    const a = left.pre[index]
    const b = right.pre[index]
    if (a === undefined) return -1
    if (b === undefined) return 1
    const aNumeric = /^\d+$/.test(a)
    const bNumeric = /^\d+$/.test(b)
    if (aNumeric && bNumeric) {
      const an = Number(a)
      const bn = Number(b)
      if (an !== bn) return an < bn ? -1 : 1
    } else if (aNumeric !== bNumeric) {
      return aNumeric ? -1 : 1
    } else if (a !== b) {
      return a < b ? -1 : 1
    }
  }
  return 0
}

/**
 * Minimal zero-dependency SemVer range check covering the forms used by
 * DSH/plugin manifests: comparator sets joined by ||, >= <= > < =, caret, tilde.
 * Prerelease identifiers are compared by SemVer precedence (includePrerelease
 * style, matching DSH's plugin compatibility evaluator).
 */
export function satisfiesSemverRange(version, range) {
  const target = parseSemverLoose(version)
  if (target === null || typeof range !== 'string' || range.trim() === '') return false
  return range.split('||').some((part) => {
    const tokens = part.trim().split(/\s+/).filter(Boolean)
    if (tokens.length === 0) return false
    for (const token of tokens) {
      const match = /^(<=|>=|<|>|=|\^|~)?\s*(.+)$/.exec(token)
      if (match === null) return false
      const op = match[1] ?? '='
      const bound = parseSemverLoose(match[2])
      if (bound === null) return false
      const cmp = compareSemverLoose(target, bound)
      if (op === '>=') { if (cmp < 0) return false }
      else if (op === '<=') { if (cmp > 0) return false }
      else if (op === '>') { if (cmp <= 0) return false }
      else if (op === '<') { if (cmp >= 0) return false }
      else if (op === '=') { if (cmp !== 0) return false }
      else if (op === '^' || op === '~') {
        if (cmp < 0) return false
        let upper
        if (op === '~') {
          upper = { major: bound.major, minor: bound.minor + 1, patch: 0, pre: ['0'] }
        } else if (bound.major > 0) {
          upper = { major: bound.major + 1, minor: 0, patch: 0, pre: ['0'] }
        } else if (bound.minor > 0) {
          upper = { major: 0, minor: bound.minor + 1, patch: 0, pre: ['0'] }
        } else {
          upper = { major: 0, minor: 0, patch: bound.patch + 1, pre: ['0'] }
        }
        if (compareSemverLoose(target, upper) >= 0) return false
      }
    }
    return true
  })
}

function parseJsonObject(text) {
  if (typeof text !== 'string') return null
  try {
    const value = JSON.parse(text)
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

function checkManifestAndHostVersion(reader, pluginRoot) {
  const id = 'manifest-and-host-version'
  const issues = []
  const warnings = []
  const pluginText = readPluginFile(pluginRoot, 'package.json')
  const hostText = readHostFileRequired(reader, 'dsh-app-boot', 'package.json', issues)

  const plugin = parseJsonObject(pluginText)
  const host = parseJsonObject(hostText)
  if (plugin === null) issues.push('plugin package.json is missing or invalid JSON')
  if (hostText !== null && host === null) issues.push('dsh-app-boot/package.json is invalid JSON')

  let hostVersion = null
  if (host !== null) {
    hostVersion = typeof host.version === 'string' ? host.version : null
    if (hostVersion === null || parseSemverLoose(hostVersion) === null) {
      issues.push('dsh-app-boot/package.json has no valid version')
      hostVersion = null
    }
  }

  if (plugin !== null && hostVersion !== null) {
    const enginesDsh = plugin.engines?.dsh
    const toolsPeer = plugin.peerDependencies?.['@deepseek-ai/dsh-tools']
    if (typeof enginesDsh !== 'string' || !satisfiesSemverRange(hostVersion, enginesDsh)) {
      issues.push(`Host ${hostVersion} does not satisfy package.json engines.dsh "${String(enginesDsh)}"`)
    }
    if (typeof toolsPeer !== 'string' || !satisfiesSemverRange(hostVersion, toolsPeer)) {
      issues.push(`Host ${hostVersion} does not satisfy peerDependencies["@deepseek-ai/dsh-tools"] "${String(toolsPeer)}"`)
    }
  }

  let hostNodeRange = null
  let nodeRangeSource = ''
  if (typeof reader.readFile === 'function') {
    const rootManifest = parseJsonObject(reader.readFile('package.json'))
    if (rootManifest?.engines?.node !== undefined) {
      hostNodeRange = rootManifest.engines.node
      nodeRangeSource = 'root package.json'
    }
  }
  if (hostNodeRange === null && host?.engines?.node !== undefined) {
    hostNodeRange = host.engines.node
    nodeRangeSource = 'dsh-app-boot/package.json'
  }

  if (hostNodeRange !== null) {
    if (typeof hostNodeRange !== 'string' || hostNodeRange.trim() === '') {
      warnings.push(`Host engines.node in ${nodeRangeSource} is not a non-empty string`)
    } else if (!satisfiesSemverRange(process.versions.node, hostNodeRange)) {
      warnings.push(`current Node ${process.versions.node} does not satisfy Host engines.node "${hostNodeRange}" (${nodeRangeSource}); use a matching Node for runtime smoke tests`)
    }
  }

  if (issues.length > 0) return { id, status: 'fail', details: issues.join('; ') }
  const base = `Host ${hostVersion} satisfies engines.dsh and @deepseek-ai/dsh-tools peer range`
  if (warnings.length > 0) return { id, status: 'warn', details: `${base}; ${warnings.join('; ')}` }
  const nodeNote = typeof hostNodeRange === 'string' && hostNodeRange.trim() !== ''
    ? `; Node ${process.versions.node} satisfies Host engines.node "${hostNodeRange}"`
    : '; Host engines.node undeclared (accepted)'
  return { id, status: 'pass', details: `${base}${nodeNote}` }
}

function checkCordisRemoteServiceKeys(reader, pluginRoot) {
  const id = 'cordis-remote-service-keys'
  const issues = []
  const gateway = readHostFileRequired(reader, 'dsh-api-gateway', 'src/client/index.ts', issues)
  let separator = null
  if (gateway !== null) {
    const match = /function\s+remoteServiceKey\s*\([^)]*\)[^{]*\{[\s\S]{0,500}?return\s+`remote([.:])\$\{namespace\}`/.exec(gateway)
    if (match === null) {
      issues.push('dsh-api-gateway/src/client/index.ts: cannot detect remoteServiceKey separator (expected `remote.${namespace}` or `remote:${namespace}`)')
    } else {
      separator = match[1]
    }
  }

  if (separator === '.') {
    if (issues.length > 0) return { id, status: 'fail', details: issues.join('; ') }
    return {
      id,
      status: 'pass',
      details: 'dsh-api-gateway remoteServiceKey uses remote.<namespace> (0.3 native dot key); no colon compatibility shim required',
    }
  }

  if (separator === ':') {
    const cordis = readHostFileRequired(reader, 'cordis', 'src/utils.ts', issues)
    if (cordis !== null && !/\bfunction\s+normalizeServiceName\s*\(/.test(cordis)) {
      issues.push('dsh-api-gateway remoteServiceKey uses remote:<namespace> but cordis/src/utils.ts no longer defines normalizeServiceName(); migrate plugin inject keys to remote:models / remote:commands')
    }
    if (issues.length > 0) return { id, status: 'fail', details: issues.join('; ') }
    return {
      id,
      status: 'pass',
      details: 'dsh-api-gateway remoteServiceKey uses remote:<namespace>; cordis/src/utils.ts still provides normalizeServiceName dot-to-colon compatibility',
    }
  }

  return { id, status: 'fail', details: issues.length > 0 ? issues.join('; ') : 'remoteServiceKey separator undetected' }
}

function checkAgentEventsAndTurnBoundary(reader, pluginRoot) {
  const id = 'agent-events-and-turn-boundary'
  const issues = []
  const runtime = readHostFileRequired(reader, 'dsh-agent', 'src/runtime-types.ts', issues)
  const loop = readHostFileRequired(reader, 'dsh-agent-loop', 'src/agent.ts', issues)
  let requestEvent = null

  if (runtime !== null) {
    const runtimeCode = stripComments(runtime)
    for (const event of ['agent/created', 'agent/inbox/inserted', 'agent/pre-step', 'agent/turn-stopping']) {
      const pattern = new RegExp(`['"]${escapeRegExp(event)}['"]`)
      if (!pattern.test(runtimeCode)) issues.push(`dsh-agent/src/runtime-types.ts missing event declaration: ${event}`)
    }
    for (const method of ['inject', 'steer']) {
      if (!new RegExp(`\\b${method}\\s*\\(`).test(runtimeCode)) {
        issues.push(`dsh-agent/src/runtime-types.ts missing Agent.${method}() method`)
      }
    }
    const hasFinish = /['"]agent\/request-finish['"]/.test(runtimeCode)
    const hasLegacyError = /['"]agent\/request-error['"]/.test(runtimeCode)
    if (hasFinish) requestEvent = 'agent/request-finish'
    else if (hasLegacyError) requestEvent = 'legacy agent/request-error'
    else issues.push('dsh-agent/src/runtime-types.ts exposes neither agent/request-finish nor legacy agent/request-error')
  }

  if (loop !== null) {
    const loopCode = stripComments(loop)
    const stepEnd = /append\s*\(\s*['"]step\/end['"]/.exec(loopCode)
    const turnStopping = /\b(?:serial|emit|bail)\s*(?:\?\.\s*)?\(\s*['"]agent\/turn-stopping['"]/.exec(loopCode)
    const turnEnd = /append\s*\(\s*['"]turn\/end['"]/.exec(loopCode)
    if (stepEnd === null) issues.push('dsh-agent-loop/src/agent.ts missing append(step/end)')
    if (turnStopping === null) issues.push('dsh-agent-loop/src/agent.ts missing agent/turn-stopping dispatch')
    if (turnEnd === null) issues.push('dsh-agent-loop/src/agent.ts missing append(turn/end)')
    if (stepEnd !== null && turnStopping !== null && turnEnd !== null
      && !(stepEnd.index < turnStopping.index && turnStopping.index < turnEnd.index)) {
      issues.push('dsh-agent-loop/src/agent.ts turn boundary order must be step/end -> agent/turn-stopping -> turn/end')
    }
  }

  if (issues.length > 0) return { id, status: 'fail', details: issues.join('; ') }
  return {
    id,
    status: 'pass',
    details: `agent/created, agent/inbox/inserted, agent/pre-step, agent/turn-stopping present; inject/steer present; loop order step/end -> agent/turn-stopping -> turn/end; request event=${requestEvent}`,
  }
}

function checkSessionProjectionAndUsage(reader, pluginRoot) {
  const id = 'session-projection-and-usage'
  const issues = []
  const projection = readHostFileRequired(reader, 'dsh-session-projection', 'src/index.ts', issues)
  const commands = readHostFileRequired(reader, 'dsh-commands', 'src/index.ts', issues)
  const sessionStore = readHostFileRequired(reader, 'dsh-session-store', 'src/index.ts', issues)
  const usage = readHostFileRequired(reader, 'dsh-token-meter', 'src/usage-projection.ts', issues)

  if (projection !== null) {
    const code = stripComments(projection)
    if (!/\bregister\s*\(/.test(code)) issues.push('dsh-session-projection/src/index.ts missing register()')
    if (!/\bstateOf\s*\(/.test(code)) issues.push('dsh-session-projection/src/index.ts missing stateOf()')
  }
  if (commands !== null) {
    const code = stripComments(commands)
    for (const event of ['command/run', 'command/done']) {
      if (!new RegExp(`['"]${escapeRegExp(event)}['"]`).test(code)) issues.push(`dsh-commands/src/index.ts missing event: ${event}`)
    }
  }
  if (sessionStore !== null) {
    const code = stripComments(sessionStore)
    if (!/reenter/i.test(code) || !/another append/i.test(code)) {
      issues.push('dsh-session-store/src/index.ts missing append reentrancy error containing "reenter"/"another append"')
    }
  }
  let stateVersion = null
  if (usage !== null) {
    const code = stripComments(usage)
    const keyIndex = code.search(/key\s*:\s*['"]tokenUsage['"]/)
    if (keyIndex < 0) {
      issues.push('dsh-token-meter/src/usage-projection.ts missing tokenUsage projection key')
    } else {
      const region = code.slice(keyIndex, keyIndex + 3000)
      const versionMatch = /stateVersion\s*:\s*(\d+)/.exec(region)
      if (versionMatch === null) issues.push('dsh-token-meter/src/usage-projection.ts tokenUsage missing numeric stateVersion')
      else stateVersion = Number(versionMatch[1])
      if (!/\bwire\s*:\s*\{/.test(region) || !/\bviewSchema\b/.test(region) || !/\bview\s*:/.test(region)) {
        issues.push('dsh-token-meter/src/usage-projection.ts tokenUsage missing wire { viewSchema, view }')
      }
    }
  }

  if (issues.length > 0) return { id, status: 'fail', details: issues.join('; ') }
  return {
    id,
    status: 'pass',
    details: `sessionProjections.register/stateOf present; command/run + command/done present; session.append reentrancy guard present; tokenUsage stateVersion=${stateVersion} wire(viewSchema/view) present`,
  }
}

function checkLlmCatalogAndRefreshEvents(reader, pluginRoot) {
  const id = 'llm-catalog-and-refresh-events'
  const issues = []
  const llmIndex = readHostFileRequired(reader, 'dsh-llm', 'src/index.ts', issues)
  const llmTypes = readHostFileRequired(reader, 'dsh-llm', 'src/types.ts', issues)
  const credentialsTypes = readHostFileRequired(reader, 'dsh-credentials', 'src/types.ts', issues)
  const extras = []
  const llmIndexCode = llmIndex === null ? '' : stripComments(llmIndex)
  const llmTypesCode = llmTypes === null ? '' : stripComments(llmTypes)
  const credentialsTypesCode = credentialsTypes === null ? '' : stripComments(credentialsTypes)

  if (llmIndex !== null) {
    for (const method of ['listProviders', 'listModels', 'resolveModelInfo', 'prepareCall']) {
      if (!new RegExp(`\\b${method}\\s*\\(`).test(llmIndexCode)) issues.push(`dsh-llm/src/index.ts missing method: ${method}`)
    }
  }
  const llmSource = `${llmTypesCode}\n${llmIndexCode}`
  if (!/['"]llm\/adapters-updated['"]/.test(llmSource)) issues.push('dsh-llm missing llm/adapters-updated event')
  if (/['"]llm\/models-updated['"]/.test(llmSource)) extras.push('llm/models-updated')
  if (credentialsTypes !== null) {
    if (!/['"]credentials\/reference-updated['"]/.test(credentialsTypesCode)) {
      issues.push('dsh-credentials/src/types.ts missing credentials/reference-updated event')
    }
    if (/['"]credentials\/record-updated['"]/.test(credentialsTypesCode)) extras.push('credentials/record-updated')
  }

  if (issues.length > 0) return { id, status: 'fail', details: issues.join('; ') }
  const extraDetails = extras.length > 0 ? `; newer refresh events present: ${extras.join(', ')}` : '; newer refresh events absent (0.3 baseline accepted)'
  return {
    id,
    status: 'pass',
    details: `LLM methods listProviders/listModels/resolveModelInfo/prepareCall present; events llm/adapters-updated + credentials/reference-updated${extraDetails}`,
  }
}

function checkAgentToolRegistry(reader, pluginRoot) {
  const id = 'agent-tool-registry'
  const issues = []
  const pkgText = readHostFileRequired(reader, 'dsh-tools', 'package.json', issues)
  const pipeline = readHostFileRequired(reader, 'dsh-tools', 'src/pipeline.ts', issues)
  const agentTools = readHostFileRequired(reader, 'dsh-tools', 'src/agent-tools.ts', issues)
  const nativeRegistry = readHostFileRequired(reader, 'dsh-tools', 'src/native-registry.ts', issues)

  const pkg = parseJsonObject(pkgText)
  if (pkgText !== null && pkg === null) issues.push('dsh-tools/package.json is invalid JSON')
  if (pkg !== null) {
    const exportsMap = pkg.exports
    if (exportsMap === null || typeof exportsMap !== 'object' || Array.isArray(exportsMap)
      || !Object.prototype.hasOwnProperty.call(exportsMap, './pipeline')) {
      issues.push('dsh-tools/package.json exports missing "./pipeline"')
    }
  }

  if (pipeline !== null) {
    const code = stripComments(pipeline)
    if (!/\bexport\s*\{[^}]*\bAgentToolRegistry\b/.test(code) && !/\bexport\s+class\s+AgentToolRegistry\b/.test(code)) {
      issues.push('dsh-tools/src/pipeline.ts does not export AgentToolRegistry')
    }
  }

  if (agentTools !== null) {
    const code = stripComments(agentTools)
    if (!/\bclass\s+AgentToolRegistry\b/.test(code)) {
      issues.push('dsh-tools/src/agent-tools.ts missing class AgentToolRegistry')
    }
  }

  if (agentTools !== null && nativeRegistry !== null) {
    // AgentToolRegistry 继承 NativeToolRegistry：register 在基类，get/getAll 可覆写，set 在子类，按两文件合并校验。
    const combined = `${stripComments(agentTools)}\n${stripComments(nativeRegistry)}`
    const missing = ['register', 'get', 'getAll', 'set'].filter(method => (
      !new RegExp(`(?:^|[{;}\\n])\\s*(?:override\\s+|async\\s+)?${method}\\s*\\(`).test(combined)
    ))
    if (missing.length > 0) {
      issues.push(`AgentToolRegistry contract missing method(s): ${missing.join(', ')}`)
    }
  }

  if (issues.length > 0) return { id, status: 'fail', details: issues.join('; ') }
  return {
    id,
    status: 'pass',
    details: 'dsh-tools ./pipeline export and AgentToolRegistry export present; AgentToolRegistry/NativeToolRegistry provide register/get/getAll/set',
  }
}

export function verifyHostContracts(reader, pluginRoot = PLUGIN_ROOT) {
  if (reader === null || typeof reader !== 'object' || typeof reader.readHostFile !== 'function') {
    throw new TypeError('reader must expose readHostFile(pkgName, relPath)')
  }
  const root = resolve(pluginRoot)
  const checks = [
    ['image-attachment-ref', checkImageAttachmentRef],
    ['image-offload-projection', checkImageOffloadProjection],
    ['stream-chunk-and-finish', checkStreamChunkAndFinish],
    ['llm-failure-codes', checkLlmFailureCodes],
    ['tool-result-pruner', checkToolResultPruner],
    ['session-events', checkSessionEvents],
    ['client-input-and-slots', checkClientInputAndSlots],
    ['manifest-and-host-version', checkManifestAndHostVersion],
    ['cordis-remote-service-keys', checkCordisRemoteServiceKeys],
    ['agent-events-and-turn-boundary', checkAgentEventsAndTurnBoundary],
    ['session-projection-and-usage', checkSessionProjectionAndUsage],
    ['llm-catalog-and-refresh-events', checkLlmCatalogAndRefreshEvents],
    ['agent-tool-registry', checkAgentToolRegistry],
  ]
  return checks.map(([id, fn]) => {
    try {
      return fn(reader, root)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { id, status: 'fail', details: `check crashed: ${message}` }
    }
  })
}

function parseCliArgs(argv) {
  const args = { asar: undefined, dshRoot: undefined, strict: false, json: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--strict') args.strict = true
    else if (arg === '--json') args.json = true
    else if (arg === '--help' || arg === '-h') args.help = true
    else if (arg === '--asar' || arg.startsWith('--asar=')) {
      const value = arg === '--asar' ? argv[++i] : arg.slice('--asar='.length)
      if (typeof value !== 'string' || value === '' || (arg === '--asar' && value.startsWith('--'))) {
        throw new Error('--asar requires a path')
      }
      args.asar = value
    } else if (arg === '--dsh-root' || arg.startsWith('--dsh-root=')) {
      const value = arg === '--dsh-root' ? argv[++i] : arg.slice('--dsh-root='.length)
      if (typeof value !== 'string' || value === '' || (arg === '--dsh-root' && value.startsWith('--'))) {
        throw new Error('--dsh-root requires a directory')
      }
      args.dshRoot = value
    } else {
      throw new Error(`unknown argument: ${arg}`)
    }
  }
  return args
}

function resolveHostSource(args, env) {
  if (args.asar !== undefined) return { kind: 'asar', path: args.asar, origin: '--asar' }
  if (args.dshRoot !== undefined) return { kind: 'dir', path: args.dshRoot, origin: '--dsh-root' }
  const envAsar = typeof env.DSH_ASAR_PATH === 'string' ? env.DSH_ASAR_PATH.trim() : ''
  if (envAsar !== '') return { kind: 'asar', path: envAsar, origin: 'DSH_ASAR_PATH' }
  const envRoot = typeof env.DSH_ROOT === 'string' ? env.DSH_ROOT.trim() : ''
  if (envRoot !== '') return { kind: 'dir', path: envRoot, origin: 'DSH_ROOT' }
  if (platform() === 'win32') {
    const localAppData = typeof env.LOCALAPPDATA === 'string' ? env.LOCALAPPDATA.trim() : ''
    if (localAppData !== '') {
      const resources = join(localAppData, 'Programs', 'DeepSeek Harness', 'resources')
      // 新版安装器把 app.asar 解包为 resources\app\（宿主源码在其 dsh\ 子目录）；旧版仍是 app.asar。
      // 两者并存时优先解包目录（内容更新、无需 asar 解析）；都不存在时返回 asar 路径，由调用方按「不存在」跳过。
      const unpackedDsh = join(resources, 'app', 'dsh')
      if (isDirectory(unpackedDsh) && dirHasHost(unpackedDsh)) {
        return { kind: 'dir', path: unpackedDsh, origin: 'auto' }
      }
      return {
        kind: 'asar',
        path: join(resources, 'app.asar'),
        origin: 'auto',
      }
    }
  } else if (platform() === 'darwin') {
    return {
      kind: 'asar',
      path: '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar',
      origin: 'auto',
    }
  }
  return null
}

function dirHasHost(rootDir) {
  return isDirectory(join(rootDir, 'node_modules', HOST_SCOPE))
    || isDirectory(join(rootDir, HOST_SCOPE))
    || (basename(rootDir) === HOST_SCOPE && isDirectory(rootDir))
}

function prepareReader(args, env) {
  const source = resolveHostSource(args, env)
  if (source === null) {
    return {
      status: 'skip',
      reason: 'no host path configured and automatic discovery is unavailable on this platform',
    }
  }
  const resolvedPath = resolve(source.path)
  if (!existsSync(resolvedPath)) {
    return { status: 'skip', path: resolvedPath, reason: `host path from ${source.origin} does not exist` }
  }
  if (source.kind === 'asar') {
    if (!isRegularFile(resolvedPath)) throw new Error(`--asar path is not a file: ${resolvedPath}`)
    return { status: 'ok', source, reader: createAsarReader(resolvedPath) }
  }
  if (!isDirectory(resolvedPath)) throw new Error(`--dsh-root path is not a directory: ${resolvedPath}`)
  if (!dirHasHost(resolvedPath)) {
    return { status: 'skip', path: resolvedPath, reason: 'no node_modules/@deepseek-ai or @deepseek-ai directory found' }
  }
  // 常见误传：把 Electron 解包后的 resources\app 传进来（少一层 dsh\）。它同样含 node_modules/@deepseek-ai，
  // 但宿主源码在 app\dsh\node_modules\@deepseek-ai 下，直接继续只会报一串 missing host file。
  if ((source.origin === '--dsh-root' || source.origin === 'DSH_ROOT') && basename(resolvedPath) !== 'dsh') {
    const nested = join(resolvedPath, 'dsh')
    if (isDirectory(nested) && dirHasHost(nested)) {
      throw new Error(
        '--dsh-root points at the Electron app directory, but DSH host sources live one level deeper. '
        + `Pass --dsh-root "${nested}" instead (found dsh/node_modules/@deepseek-ai there).`
      )
    }
  }
  return { status: 'ok', source, reader: createDirReader(resolvedPath) }
}

function printUsage() {
  console.log([
    'Usage: node scripts/check-host-contracts.mjs [options]',
    '',
    'Options:',
    '  --asar <path>      Read host sources from an Electron ASAR archive',
    '  --dsh-root <dir>   Read host sources from an extracted DSH directory',
    '  --strict           Exit 1 when the DSH host cannot be found',
    '  --json             Print machine-readable JSON',
    '  -h, --help         Show this help',
    '',
    'Environment: DSH_ASAR_PATH, DSH_ROOT',
  ].join('\n'))
}

function main() {
  let args
  try {
    args = parseCliArgs(process.argv.slice(2))
  } catch (error) {
    console.error(`consult-advisor: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
    return
  }
  if (args.help) {
    printUsage()
    return
  }

  let prepared
  try {
    prepared = prepareReader(args, process.env)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (args.json) {
      console.log(JSON.stringify({ ok: false, status: 'error', error: message, checks: [], results: [] }, null, 2))
    } else {
      console.error(`consult-advisor: ${message}`)
    }
    process.exitCode = 1
    return
  }

  if (prepared.status === 'skip') {
    const location = prepared.path ? ` (${prepared.path})` : ''
    const message = `SKIP: DSH host not found — ${prepared.reason}${location}.`
    if (args.json) {
      console.log(JSON.stringify({
        ok: false,
        status: 'skip',
        skipped: true,
        strict: args.strict,
        message,
        checks: [],
        results: [],
      }, null, 2))
    } else {
      console.log(args.strict ? `${message} --strict treats this as failure.` : message)
    }
    process.exitCode = args.strict ? 1 : 0
    return
  }

  let checks
  try {
    checks = verifyHostContracts(prepared.reader, PLUGIN_ROOT)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (args.json) {
      console.log(JSON.stringify({ ok: false, status: 'error', error: message, checks: [], results: [] }, null, 2))
    } else {
      console.error(`consult-advisor: ${message}`)
    }
    process.exitCode = 1
    return
  }

  const summary = { pass: 0, warn: 0, fail: 0 }
  for (const check of checks) summary[check.status] += 1
  const ok = summary.fail === 0
  const sourceInfo = { kind: prepared.reader.kind, path: prepared.reader.source }

  if (args.json) {
    console.log(JSON.stringify({
      ok,
      status: ok ? (summary.warn > 0 ? 'warn' : 'pass') : 'fail',
      source: sourceInfo,
      summary,
      checks,
      results: checks,
    }, null, 2))
  } else {
    console.log(`consult-advisor: DSH host contracts (${sourceInfo.kind}: ${sourceInfo.path})`)
    for (const check of checks) {
      const label = check.status === 'pass' ? 'PASS' : check.status === 'fail' ? 'FAIL' : 'WARN'
      console.log(`[${label}] ${check.id} — ${check.details}`)
    }
    console.log(`summary: ${summary.pass} pass, ${summary.warn} warn, ${summary.fail} fail`)
    if (!ok) {
      console.error(`consult-advisor: DSH host contract check failed (${summary.fail} group(s)).`)
    } else if (summary.warn > 0) {
      console.warn(`consult-advisor: DSH host contract check passed with ${summary.warn} warning(s).`)
    }
  }
  process.exitCode = ok ? 0 : 1
}

const isMain = fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? '')
if (isMain) main()
