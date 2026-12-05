import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'
import { VIDEO_STUDIO_PRODUCTION_PLAN_FILE } from '../../../shared/video-studio/video-studio-production-plan'
import {
  canonicalRealpath,
  isWithinCanonicalRoot,
  resolveContainedPath,
  VIDEO_STUDIO_INVALID_PATH_ERROR
} from '../video-studio-path-containment'
import { HYPERFRAMES_PINNED_VERSION } from './hyperframes-cli-parsers'

const FINGERPRINT_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.orca',
  '.hyperframes',
  'renders',
  'stages',
  'metrics'
])
const EXECUTABLE_EXTENSIONS = new Set(['.html', '.htm', '.js', '.mjs', '.cjs', '.css', '.svg'])
const AUDIO_EXTENSIONS = new Set(['.wav', '.mp3'])
const VIDEO_EXTENSIONS = new Set(['.mp4'])
const CONFIG_RELATIVE_PATHS = [
  'hyperframes.json',
  'package.json',
  'meta.json',
  VIDEO_STUDIO_PRODUCTION_PLAN_FILE,
  'styles/style-profile.json',
  'assets/asset-registry.json'
] as const

export type ProjectInputFingerprintOptions = {
  engineConfig?: unknown
  runtimeIdentity?: string
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function stableJsonSerialize(value: unknown): string {
  if (!isPlainObject(value)) {
    if (Array.isArray(value)) {
      return `[${Array.from(value, (item) =>
        item === undefined || typeof item === 'function' || typeof item === 'symbol'
          ? 'null'
          : stableJsonSerialize(item)
      ).join(',')}]`
    }
    return JSON.stringify(value) ?? 'null'
  }
  const keys = Object.keys(value).sort()
  const parts = keys
    .filter((key) => {
      const entry = value[key]
      return entry !== undefined && typeof entry !== 'function' && typeof entry !== 'symbol'
    })
    .map((key) => `${JSON.stringify(key)}:${stableJsonSerialize(value[key])}`)
  return `{${parts.join(',')}}`
}

async function collectFingerprintFiles(
  rootReal: string,
  currentDir: string,
  out: string[]
): Promise<void> {
  const entries = await readdir(currentDir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const full = join(currentDir, entry.name)
    if (entry.isSymbolicLink()) {
      const targetReal = await canonicalRealpath(full).catch(() => null)
      if (!targetReal || !isWithinCanonicalRoot(rootReal, targetReal, false)) {
        throw new Error(VIDEO_STUDIO_INVALID_PATH_ERROR)
      }
      continue
    }
    if (entry.isDirectory()) {
      if (!FINGERPRINT_SKIP_DIRS.has(entry.name)) {
        await collectFingerprintFiles(rootReal, full, out)
      }
      continue
    }
    if (!entry.isFile()) {
      continue
    }
    const rel = relative(rootReal, full).split(sep).join('/')
    const extension = extname(entry.name).toLowerCase()
    if (
      EXECUTABLE_EXTENSIONS.has(extension) ||
      (rel.startsWith('assets/generated/') && extension === '.json') ||
      (rel.startsWith('assets/audio/') && AUDIO_EXTENSIONS.has(extension)) ||
      (rel.startsWith('assets/video/') && VIDEO_EXTENSIONS.has(extension))
    ) {
      out.push(rel)
    }
  }
}

async function hashMediaFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

export async function computeProjectInputFingerprint(
  projectDir: string,
  options: ProjectInputFingerprintOptions = {}
): Promise<{
  inputFingerprint: string
  revisions: {
    compositionSha256: string
    styleSha256?: string
    assetsSha256?: string
  }
}> {
  const rootReal = await canonicalRealpath(projectDir).catch(() => projectDir)
  const fileSet = new Set<string>()
  const collected: string[] = []
  await collectFingerprintFiles(rootReal, rootReal, collected)
  for (const rel of collected) {
    fileSet.add(rel)
  }
  for (const cfg of CONFIG_RELATIVE_PATHS) {
    fileSet.add(cfg)
  }

  const runtimeIdentity = options.runtimeIdentity ?? `hyperframes@${HYPERFRAMES_PINNED_VERSION}`
  const sortedPaths = [...fileSet].sort()
  const masterHash = createHash('sha256')
  masterHash.update(`runtime:${runtimeIdentity}\0`)
  if (options.engineConfig !== undefined) {
    masterHash.update(`engineConfig:${stableJsonSerialize(options.engineConfig)}\0`)
  }

  const compositionHash = createHash('sha256')
  let styleSha256: string | undefined
  let assetsSha256: string | undefined

  for (const rel of sortedPaths) {
    const abs = await resolveContainedPath(rootReal, rel)
    const extension = extname(rel).toLowerCase()
    const fileSha =
      AUDIO_EXTENSIONS.has(extension) || VIDEO_EXTENSIONS.has(extension)
        ? await hashMediaFile(abs)
        : await readFile(abs)
            .then((bytes) => createHash('sha256').update(bytes).digest('hex'))
            .catch(() => null)
    if (!fileSha) {
      continue
    }
    masterHash.update(`${rel}\0${fileSha}\n`)
    if (rel.endsWith('.html') || rel === 'hyperframes.json') {
      compositionHash.update(`${rel}\0${fileSha}\n`)
    }
    if (rel === 'styles/style-profile.json') {
      styleSha256 = fileSha
    } else if (rel === 'assets/asset-registry.json') {
      assetsSha256 = fileSha
    }
  }

  return {
    inputFingerprint: masterHash.digest('hex'),
    revisions: {
      compositionSha256: compositionHash.digest('hex'),
      ...(styleSha256 ? { styleSha256 } : {}),
      ...(assetsSha256 ? { assetsSha256 } : {})
    }
  }
}
