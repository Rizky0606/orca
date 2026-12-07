import { Script } from 'node:vm'

export type SandboxCodeKind = 'asset' | 'scene'

export type SandboxValidationResult =
  | { ok: true; normalizedBody: string }
  | { ok: false; violations: string[] }

const FORBIDDEN_IDENTIFIERS = new Set(
  'import export await eval Function AsyncFunction GeneratorFunction with debugger arguments callee caller window document globalThis self parent top frames fetch XMLHttpRequest WebSocket EventSource navigator location history localStorage sessionStorage indexedDB caches cookie Worker SharedWorker ServiceWorker importScripts process require module exports Deno Bun constructor __proto__ prototype Reflect Proxy setTimeout setInterval requestAnimationFrame cancelAnimationFrame queueMicrotask Date performance'.split(
    ' '
  )
)

const FORBIDDEN_MEMBER_PATTERNS: readonly [RegExp, string][] = [
  [
    /\bMath\s*\.\s*random\b/,
    'Forbidden non-deterministic Math.random — use kit.rand(seed) instead.'
  ],
  [
    /\bObject\s*\.\s*(?:getPrototypeOf|setPrototypeOf|defineProperty|defineProperties)\b/,
    'Forbidden prototype/property descriptor manipulation.'
  ],
  [/\bsendBeacon\b/, 'Forbidden network API sendBeacon.']
]

const FORBIDDEN_URL_SCHEME = /(?:https?|wss?|file):\/\/|\b(?:data|javascript):/i
const FORBIDDEN_PROPERTY_LITERALS = new Set(['__proto__', 'constructor', 'prototype'])
const REGEX_PREFIX_KEYWORDS = new Set(
  'return throw case delete void typeof in instanceof new else do await yield of'.split(' ')
)
const CONTROL_HEADER_KEYWORDS = new Set(['if', 'while', 'for', 'with'])

const SHADOW_HEADER =
  'window document globalThis self parent top frames fetch XMLHttpRequest WebSocket EventSource navigator location history localStorage sessionStorage indexedDB caches Worker SharedWorker ServiceWorker importScripts process require module exports Deno Bun setTimeout setInterval requestAnimationFrame cancelAnimationFrame queueMicrotask Function AsyncFunction GeneratorFunction Reflect Proxy Date performance'
    .split(' ')
    .map((name) => `  const ${name} = undefined;`)
    .join('\n')

const ESCAPED_CHARS = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v' } as const

const SKIP_RE = /(?:\s+|\/\/[^\n\r\u2028\u2029]*|\/\*[\s\S]*?(?:\*\/|$))+/y
const SINGLE_STR_RE = /'((?:\\[\s\S]|[^'\\])*)(?:'|$)/y
const DOUBLE_STR_RE = /"((?:\\[\s\S]|[^"\\])*)(?:"|$)/y
const REGEX_RE =
  /\/((?:\\[^\n\r\u2028\u2029]|\[(?:\\[^\n\r\u2028\u2029]|[^\]\n\r\u2028\u2029])*\]|[^/\\\n\r\u2028\u2029[])*)\/[A-Za-z]*/y
const TEMPLATE_CHUNK_RE = /((?:\\[\s\S]?|\$(?!\{)|[^`\\$])*)/y
const IDENT_RE = /[A-Za-z_$][A-Za-z0-9_$]*/y
const NUMBER_RE = /(?:\.[0-9]|[0-9])[0-9A-Za-z_.]*/y

function matchAt(re: RegExp, text: string, index: number): RegExpExecArray | null {
  re.lastIndex = index
  return re.exec(text)
}

function decodeJsStringEscapes(raw: string): string {
  return raw.replace(
    /\\(?:\r\n|\n|\r|\u2028|\u2029|u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|([0-7]{1,3})|([\s\S]))/g,
    (_m, uBrace?: string, u4?: string, x2?: string, oct?: string, single?: string) => {
      const hex = uBrace ?? u4 ?? x2
      if (hex !== undefined) {
        const cp = Number.parseInt(hex, 16)
        return cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
      }
      if (oct !== undefined) {
        return String.fromCharCode(Number.parseInt(oct, 8))
      }
      return single === undefined
        ? ''
        : (ESCAPED_CHARS[single as keyof typeof ESCAPED_CHARS] ?? single)
    }
  )
}

type ScanResult = {
  codeOut: string
  stringLiterals: string[]
  nextIndex: number
  braceError: boolean
}

function scanRange(
  code: string,
  startIndex: number,
  stopAtClosingBrace: boolean,
  allowRegex: boolean
): ScanResult {
  let codeOut = ''
  const stringLiterals: string[] = []
  let i = startIndex
  const len = code.length
  let braceDepth = 0
  let braceUnderflow = false
  let canStartRegex = true
  let pendingControlHeader = false
  const parenIsControl: boolean[] = []

  while (i < len) {
    const ch = code[i]!
    const next = code[i + 1]

    const skipped = matchAt(SKIP_RE, code, i)
    if (skipped) {
      codeOut += ' '
      i += skipped[0].length
      continue
    }
    const wasControlHeader = pendingControlHeader
    pendingControlHeader = false
    const rx = allowRegex && ch === '/' && canStartRegex ? matchAt(REGEX_RE, code, i) : null
    if (rx) {
      const normalized = rx[1]!.replace(/\\\//g, '/')
      if (FORBIDDEN_URL_SCHEME.test(normalized)) {
        stringLiterals.push(normalized)
      }
      codeOut += ' /regex/ '
      i += rx[0].length
      canStartRegex = false
      continue
    }
    if (ch === "'" || ch === '"') {
      const str = matchAt(ch === "'" ? SINGLE_STR_RE : DOUBLE_STR_RE, code, i)!
      stringLiterals.push(decodeJsStringEscapes(str[1]!))
      codeOut += ' "" '
      i += str[0].length
      canStartRegex = false
      continue
    }
    if (ch === '`') {
      i += 1
      while (i < len && code[i] !== '`') {
        const chunk = matchAt(TEMPLATE_CHUNK_RE, code, i)!
        if (chunk[0].length > 0) {
          stringLiterals.push(decodeJsStringEscapes(chunk[0]))
          i += chunk[0].length
        }
        if (code[i] === '$' && code[i + 1] === '{') {
          const inner = scanRange(code, i + 2, true, allowRegex)
          stringLiterals.push(...inner.stringLiterals)
          if (inner.braceError) {
            braceUnderflow = true
          }
          codeOut += ` (${inner.codeOut}) `
          i = inner.nextIndex
        } else if (chunk[0].length === 0) {
          i += 1
        }
      }
      if (code[i] === '`') {
        i += 1
      }
      codeOut += ' "" '
      canStartRegex = false
      continue
    }
    const ident = matchAt(IDENT_RE, code, i)
    if (ident) {
      const isMember = codeOut.trimEnd().endsWith('.')
      codeOut += ident[0]
      i += ident[0].length
      pendingControlHeader = !isMember && CONTROL_HEADER_KEYWORDS.has(ident[0])
      canStartRegex = !isMember && REGEX_PREFIX_KEYWORDS.has(ident[0])
      continue
    }
    const num = matchAt(NUMBER_RE, code, i)
    if (num) {
      codeOut += num[0]
      i += num[0].length
      canStartRegex = false
      continue
    }
    canStartRegex = true
    if (ch === '(') {
      parenIsControl.push(wasControlHeader)
    } else if (ch === ')') {
      canStartRegex = parenIsControl.pop() ?? false
    } else if (ch === ']') {
      canStartRegex = false
    } else if (ch === '{') {
      braceDepth += 1
    } else if (ch === '}') {
      if (stopAtClosingBrace && braceDepth === 0) {
        return { codeOut, stringLiterals, nextIndex: i + 1, braceError: braceUnderflow }
      }
      braceDepth -= 1
      if (braceDepth < 0) {
        braceUnderflow = true
      }
    } else if ((ch === '+' || ch === '-') && next === ch) {
      codeOut += ch + ch
      i += 2
      canStartRegex = false
      continue
    }
    codeOut += ch
    i += 1
  }

  return {
    codeOut,
    stringLiterals,
    nextIndex: i,
    braceError: braceUnderflow || braceDepth !== 0
  }
}

export function validateMotion3dCodeBody(
  body: string,
  kind: SandboxCodeKind
): SandboxValidationResult {
  const trimmed = body.trim()
  const fenceMatch = trimmed.match(/^```(?:js|javascript|mjs)?\s*\r?\n([\s\S]*?)\r?\n```$/i)
  const normalizedBody = (fenceMatch ? fenceMatch[1] : trimmed).trim()
  const violations: string[] = []
  if (!normalizedBody) {
    return { ok: false, violations: ['Code body must not be empty.'] }
  }

  const maxBytes = kind === 'asset' ? 24 * 1024 : 32 * 1024
  const byteLength = Buffer.byteLength(normalizedBody, 'utf8')
  if (byteLength > maxBytes) {
    violations.push(`Code body exceeds ${maxBytes} bytes (${byteLength} bytes).`)
  }

  const passA = scanRange(normalizedBody, 0, false, true)
  const passB = scanRange(normalizedBody, 0, false, false)
  const combinedCode = `${passA.codeOut}\n${passB.codeOut}`
  const combinedStrings = [...passA.stringLiterals, ...passB.stringLiterals]

  if (passA.braceError) {
    violations.push('Unbalanced braces or block breakout detected.')
  }
  if (/\\u(?:[0-9a-fA-F]{4}|\{[0-9a-fA-F]+\})/.test(combinedCode)) {
    violations.push('Unicode escape sequences outside string literals are forbidden.')
  }
  for (const token of new Set(combinedCode.match(/\b[A-Za-z_$][A-Za-z0-9_$]*\b/g) ?? [])) {
    if (FORBIDDEN_IDENTIFIERS.has(token)) {
      violations.push(`Forbidden identifier "${token}".`)
    }
  }
  for (const [pattern, message] of FORBIDDEN_MEMBER_PATTERNS) {
    if (pattern.test(combinedCode)) {
      violations.push(message)
    }
  }
  if ([combinedCode, ...combinedStrings].some((text) => FORBIDDEN_URL_SCHEME.test(text))) {
    violations.push('Forbidden external or script URL scheme.')
  }
  const badProp = combinedStrings.find((lit) => FORBIDDEN_PROPERTY_LITERALS.has(lit))
  if (badProp) {
    violations.push(`Forbidden prototype property literal "${badProp}".`)
  }
  if (!/\breturn\b/.test(passA.codeOut)) {
    const returnShape = kind === 'asset' ? '{ root, parts }' : '{ root, update }'
    violations.push(`Module body must return ${returnShape}.`)
  }

  const scriptParams = kind === 'asset' ? 'THREE, kit' : 'THREE, kit, assets'
  try {
    new Script(`'use strict';\n(function(${scriptParams}) {\n${normalizedBody}\n});`, {
      filename: `motion3d-${kind}.js`
    })
  } catch (error) {
    violations.push(`Syntax error: ${error instanceof Error ? error.message : String(error)}`)
  }

  return violations.length > 0 ? { ok: false, violations } : { ok: true, normalizedBody }
}

function emitModule(
  headerComment: string,
  kind: SandboxCodeKind,
  signature: string,
  body: string,
  extraLines: string[] = []
): string {
  const validation = validateMotion3dCodeBody(body, kind)
  if (!validation.ok) {
    throw new Error(`Invalid ${kind} module body: ${validation.violations.join('; ')}`)
  }
  const indented = validation.normalizedBody
    .split(/\r?\n/)
    .map((line) => (line ? `  ${line}` : ''))
    .join('\n')
  return [
    headerComment,
    "'use strict';",
    '',
    ...extraLines,
    `${signature} {`,
    SHADOW_HEADER,
    indented,
    '}',
    ''
  ].join('\n')
}

export function emitSandboxedAssetModule(assetId: string, body: string): string {
  const safeId = assetId.replace(/[^A-Za-z0-9_-]/g, '_')
  return emitModule(
    `// Sandboxed Three.js asset: ${safeId}`,
    'asset',
    'export function createAsset(THREE, kit)',
    body
  )
}

export function emitSandboxedSceneModule(
  sceneIndex: number,
  body: string,
  hudJson: string
): string {
  const normalizedHudJson = JSON.stringify(JSON.parse(hudJson))
  return emitModule(
    `// Sandboxed Three.js scene: ${Math.trunc(sceneIndex)}`,
    'scene',
    'export function createScene(THREE, kit, assets)',
    body,
    [`export const hud = ${normalizedHudJson};`, '']
  )
}
