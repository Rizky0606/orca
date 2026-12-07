import { Script } from 'node:vm'

export type SandboxCodeKind = 'asset' | 'scene'

export type SandboxValidationResult =
  | { ok: true; normalizedBody: string }
  | { ok: false; violations: string[] }

const MAX_BODY_BYTES: Record<SandboxCodeKind, number> = {
  asset: 24 * 1024,
  scene: 32 * 1024
}

const FORBIDDEN_IDENTIFIERS = new Set(
  [
    'import export await eval Function AsyncFunction GeneratorFunction with debugger',
    'arguments callee caller window document globalThis self parent top frames',
    'fetch XMLHttpRequest WebSocket EventSource navigator location history',
    'localStorage sessionStorage indexedDB caches cookie Worker SharedWorker',
    'ServiceWorker importScripts process require module exports Deno Bun',
    'constructor __proto__ prototype Reflect Proxy setTimeout setInterval',
    'requestAnimationFrame cancelAnimationFrame queueMicrotask Date performance'
  ]
    .join(' ')
    .split(' ')
)

const FORBIDDEN_MEMBER_PATTERNS: readonly { pattern: RegExp; message: string }[] = [
  {
    pattern: /\bMath\s*\.\s*random\b/,
    message: 'Forbidden non-deterministic Math.random — use kit.rand(seed) instead.'
  },
  {
    pattern: /\bObject\s*\.\s*(?:getPrototypeOf|setPrototypeOf|defineProperty|defineProperties)\b/,
    message: 'Forbidden prototype/property descriptor manipulation.'
  },
  {
    pattern: /\bsendBeacon\b/,
    message: 'Forbidden network API sendBeacon.'
  }
]

const FORBIDDEN_URL_SCHEME = /(?:https?|wss?|file):\/\/|\b(?:data|javascript):/i
const FORBIDDEN_PROPERTY_LITERALS = new Set(['__proto__', 'constructor', 'prototype'])

const SHADOWED_GLOBALS = [
  'window document globalThis self parent top frames fetch XMLHttpRequest',
  'WebSocket EventSource navigator location history localStorage sessionStorage',
  'indexedDB caches Worker SharedWorker ServiceWorker importScripts process',
  'require module exports Deno Bun setTimeout setInterval requestAnimationFrame',
  'cancelAnimationFrame queueMicrotask Function AsyncFunction GeneratorFunction',
  'Reflect Proxy Date performance'
]
  .join(' ')
  .split(' ')

const SHADOW_HEADER = SHADOWED_GLOBALS.map((name) => `  const ${name} = undefined;`).join('\n')

function stripFences(raw: string): string {
  const trimmed = raw.trim()
  const match = trimmed.match(/^```(?:js|javascript|mjs)?\s*\r?\n([\s\S]*?)\r?\n```$/i)
  return (match ? match[1] : trimmed).trim()
}

type ScanResult = {
  codeOut: string
  stringLiterals: string[]
  nextIndex: number
  braceUnderflow: boolean
  braceBalance: number
}

function scanRange(code: string, startIndex: number, stopAtClosingBrace: boolean): ScanResult {
  let codeOut = ''
  const stringLiterals: string[] = []
  let i = startIndex
  const len = code.length
  let braceDepth = 0
  let braceUnderflow = false

  while (i < len) {
    const ch = code[i]!
    const next = code[i + 1]

    if (ch === '/' && next === '/') {
      i += 2
      while (i < len && code[i] !== '\n') {
        i += 1
      }
      codeOut += ' '
      continue
    }

    if (ch === '/' && next === '*') {
      i += 2
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) {
        i += 1
      }
      i += 2
      codeOut += ' '
      continue
    }

    if (ch === "'" || ch === '"') {
      const quote = ch
      let literal = ''
      i += 1
      while (i < len && code[i] !== quote) {
        if (code[i] === '\\' && i + 1 < len) {
          literal += code[i]! + code[i + 1]!
          i += 2
        } else {
          literal += code[i]!
          i += 1
        }
      }
      if (i < len && code[i] === quote) {
        i += 1
      }
      stringLiterals.push(literal)
      codeOut += ' "" '
      continue
    }

    if (ch === '`') {
      let literal = ''
      i += 1
      while (i < len && code[i] !== '`') {
        if (code[i] === '\\' && i + 1 < len) {
          literal += code[i]! + code[i + 1]!
          i += 2
        } else if (code[i] === '$' && code[i + 1] === '{') {
          stringLiterals.push(literal)
          literal = ''
          const inner = scanRange(code, i + 2, true)
          stringLiterals.push(...inner.stringLiterals)
          if (inner.braceUnderflow) {
            braceUnderflow = true
          }
          codeOut += ` (${inner.codeOut}) `
          i = inner.nextIndex
        } else {
          literal += code[i]!
          i += 1
        }
      }
      if (i < len && code[i] === '`') {
        i += 1
      }
      stringLiterals.push(literal)
      codeOut += ' "" '
      continue
    }

    if (ch === '{') {
      braceDepth += 1
    } else if (ch === '}') {
      if (stopAtClosingBrace && braceDepth === 0) {
        return {
          codeOut,
          stringLiterals,
          nextIndex: i + 1,
          braceUnderflow,
          braceBalance: braceDepth
        }
      }
      braceDepth -= 1
      if (braceDepth < 0) {
        braceUnderflow = true
      }
    }

    codeOut += ch
    i += 1
  }

  return { codeOut, stringLiterals, nextIndex: i, braceUnderflow, braceBalance: braceDepth }
}

export function validateMotion3dCodeBody(
  body: string,
  kind: SandboxCodeKind
): SandboxValidationResult {
  const normalizedBody = stripFences(body)
  const violations: string[] = []

  if (!normalizedBody) {
    return { ok: false, violations: ['Code body must not be empty.'] }
  }

  const maxBytes = MAX_BODY_BYTES[kind]
  const byteLength = Buffer.byteLength(normalizedBody, 'utf8')
  if (byteLength > maxBytes) {
    violations.push(`Code body exceeds ${maxBytes} bytes (${byteLength} bytes).`)
  }

  const {
    codeOut: codeWithoutCommentsOrStrings,
    stringLiterals,
    braceUnderflow,
    braceBalance
  } = scanRange(normalizedBody, 0, false)

  if (braceUnderflow || braceBalance !== 0) {
    violations.push('Unbalanced braces or block breakout detected.')
  }

  if (/\\u(?:[0-9a-fA-F]{4}|\{[0-9a-fA-F]+\})/.test(codeWithoutCommentsOrStrings)) {
    violations.push('Unicode escape sequences outside string literals are forbidden.')
  }

  const seenForbiddenIdentifiers = new Set<string>()
  for (const match of codeWithoutCommentsOrStrings.matchAll(/\b[A-Za-z_$][A-Za-z0-9_$]*\b/g)) {
    const token = match[0]
    if (FORBIDDEN_IDENTIFIERS.has(token) && !seenForbiddenIdentifiers.has(token)) {
      seenForbiddenIdentifiers.add(token)
      violations.push(`Forbidden identifier "${token}".`)
    }
  }

  for (const rule of FORBIDDEN_MEMBER_PATTERNS) {
    if (rule.pattern.test(codeWithoutCommentsOrStrings)) {
      violations.push(rule.message)
    }
  }

  if (FORBIDDEN_URL_SCHEME.test(codeWithoutCommentsOrStrings)) {
    violations.push('Forbidden external or script URL scheme in code.')
  }

  for (const literal of stringLiterals) {
    if (FORBIDDEN_URL_SCHEME.test(literal)) {
      violations.push('Forbidden external or script URL scheme in string literal.')
      break
    }
  }

  for (const literal of stringLiterals) {
    if (FORBIDDEN_PROPERTY_LITERALS.has(literal)) {
      violations.push(`Forbidden prototype property literal "${literal}".`)
      break
    }
  }

  if (!/\breturn\b/.test(codeWithoutCommentsOrStrings)) {
    violations.push(
      kind === 'asset'
        ? 'Asset body must return { root, parts }.'
        : 'Scene body must return { root, update }.'
    )
  }

  try {
    new Script(`'use strict';\n(function(THREE, kit, assets) {\n${normalizedBody}\n});`, {
      filename: `motion3d-${kind}.js`
    })
  } catch (error) {
    violations.push(`Syntax error: ${error instanceof Error ? error.message : String(error)}`)
  }

  if (violations.length > 0) {
    return { ok: false, violations }
  }

  return { ok: true, normalizedBody }
}

function assertValidBody(body: string, kind: SandboxCodeKind): string {
  const validation = validateMotion3dCodeBody(body, kind)
  if (!validation.ok) {
    throw new Error(`Invalid ${kind} module body: ${validation.violations.join('; ')}`)
  }
  return validation.normalizedBody
}

function indentBody(body: string): string {
  return body
    .split(/\r?\n/)
    .map((line) => (line.length > 0 ? `  ${line}` : ''))
    .join('\n')
}

export function emitSandboxedAssetModule(assetId: string, body: string): string {
  const normalizedBody = assertValidBody(body, 'asset')
  const safeId = assetId.replace(/[\r\n*]/g, '_')
  return [
    `// Sandboxed Three.js asset: ${safeId}`,
    "'use strict';",
    '',
    'export function createAsset(THREE, kit) {',
    SHADOW_HEADER,
    indentBody(normalizedBody),
    '}',
    ''
  ].join('\n')
}

export function emitSandboxedSceneModule(
  sceneIndex: number,
  body: string,
  hudJson: string
): string {
  const normalizedBody = assertValidBody(body, 'scene')
  const normalizedHudJson = JSON.stringify(JSON.parse(hudJson))
  return [
    `// Sandboxed Three.js scene: ${Math.trunc(sceneIndex)}`,
    "'use strict';",
    '',
    `export const hud = ${normalizedHudJson};`,
    '',
    'export function createScene(THREE, kit, assets) {',
    SHADOW_HEADER,
    indentBody(normalizedBody),
    '}',
    ''
  ].join('\n')
}
