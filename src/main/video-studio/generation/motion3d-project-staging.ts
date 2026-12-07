import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import type { VideoStudioProject } from '../../../shared/video-studio/video-studio-project'
import { computeProjectInputFingerprint } from '../engines/project-input-fingerprint'
import type {
  VideoEngineProcessDeps,
  VideoRenderEngineAdapter
} from '../engines/video-render-engine'
import type { VideoStudioLockCoordinator } from '../video-studio-locks'
import type { VideoStudioTransactionCoordinator } from '../video-studio-transactions'
import type { VideoStudioTrustStore } from '../video-studio-trust-store'
import { readErrorCode, VIDEO_STUDIO_FILE_CONFLICT_ERROR } from '../video-studio-tx-journal'
import { inspectMotion3dResearchDraft, type Motion3dResearchDraft } from './motion3d-research-draft'

const draftDocuments = ['SCRIPT.md', 'STORYBOARD.md'] as const
const draftArchiveDir = 'references/research-draft'
const draftArchives = draftDocuments.map((path) => `${draftArchiveDir}/${path}`)
const RUNTIME_METADATA_DIRS = new Set(['.orca', 'metrics', 'stages'])

export async function isRuntimeOnlyMotion3dDir(projectDir: string): Promise<boolean> {
  const info = await lstat(projectDir).catch(() => null)
  if (!info?.isDirectory() || info.isSymbolicLink()) {
    return false
  }
  const entries = await readdir(projectDir, { withFileTypes: true }).catch(() => null)
  return Boolean(
    entries &&
    entries.length > 0 &&
    entries.every((entry) => entry.isDirectory() && RUNTIME_METADATA_DIRS.has(entry.name))
  )
}

export async function inspectEmptyMotion3dProject(
  projectDir: string
): Promise<'missing' | 'empty' | null> {
  const info = await lstat(projectDir).catch((error: unknown) => {
    if (readErrorCode(error) !== 'ENOENT') {
      throw error
    }
    return null
  })
  if (!info) {
    return 'missing'
  }
  return info.isDirectory() && (await readdir(projectDir)).length === 0 ? 'empty' : null
}

export async function stageMotion3dResearchDraft(
  staged: string,
  research: Motion3dResearchDraft
): Promise<void> {
  // The browser check must see the same preserved inputs as the installed project.
  for (const [path, { bytes }] of research.files) {
    if (path !== 'project.json') {
      const file = join(staged, path)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, bytes)
    }
  }
  await mkdir(join(staged, draftArchiveDir))
  await Promise.all(
    draftDocuments.map((path, i) =>
      writeFile(join(staged, draftArchives[i]), research.files.get(path)!.bytes)
    )
  )
}

export async function checkStagedMotion3dComposition(params: {
  staged: string
  adapter: VideoRenderEngineAdapter
  deps: VideoEngineProcessDeps
  signal: AbortSignal
  research?: Motion3dResearchDraft | null
  onLog?: (line: string) => void
}) {
  const { staged, adapter, deps, signal, onLog } = params
  const checkDir = await mkdtemp(join(tmpdir(), 'orca-motion3d-check-'))
  try {
    const { inputFingerprint, revisions } = await computeProjectInputFingerprint(staged)
    const packageDirectories = params.research?.packageDirectories ?? []
    // Chromium can retain a directory handle after the check exits on Windows.
    await cp(staged, checkDir, {
      recursive: true,
      // Keep package bytes in the trust fingerprint and outside the browser's generated project.
      filter: (file) => !packageDirectories.includes(relative(staged, file).split(sep).join('/'))
    })
    const checkFingerprint = packageDirectories.length
      ? (await computeProjectInputFingerprint(checkDir)).inputFingerprint
      : inputFingerprint
    const check = await adapter.checkProject(checkDir, deps, signal)
    if (!check.productionGate.allowed || check.inputFingerprint !== checkFingerprint) {
      const reasons = [
        ...check.errors.map((e) => `${e.code ?? 'error'}: ${e.message}`),
        ...check.productionGate.blockingReasons
      ].slice(0, 6)
      for (const reason of reasons) {
        onLog?.(`[check] blocking finding: ${reason}`)
      }
      throw new Error('video_studio_auto_3d_composition_failed', {
        cause: new Error(reasons.join('; ') || check.summary || 'check failed')
      })
    }
    onLog?.(`[check] Passed (${check.summary || '0 blocking findings'})`)
    return {
      check: packageDirectories.length ? { ...check, inputFingerprint, revisions } : check,
      inputFingerprint
    }
  } finally {
    await rm(checkDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(
      () => {}
    )
  }
}

export async function installStagedMotion3dProject(params: {
  staged: string
  projectDir: string
  project: VideoStudioProject
  research: Motion3dResearchDraft | null
  resumed?: boolean
  generatedFiles: string[]
  trustStore: VideoStudioTrustStore
  locks: VideoStudioLockCoordinator
  tx: VideoStudioTransactionCoordinator
  signal: AbortSignal
}): Promise<void> {
  const { staged, projectDir, project, research, resumed, trustStore, locks, tx, signal } = params
  signal.throwIfAborted()
  if (!research) {
    const live = await inspectEmptyMotion3dProject(projectDir)
    if (!live) {
      if (!resumed && !(await isRuntimeOnlyMotion3dDir(projectDir))) {
        throw new Error('video_studio_auto_3d_existing_files')
      }
      await locks.withProjectLock(project.id, async () => {
        signal.throwIfAborted()
        await cp(staged, projectDir, {
          recursive: true,
          force: true,
          filter: (source) => {
            const rel = relative(staged, source).split(sep).join('/')
            return (
              rel !== '.orca' &&
              !rel.startsWith('.orca/') &&
              rel !== 'renders' &&
              !rel.startsWith('renders/') &&
              rel !== 'metrics' &&
              !rel.startsWith('metrics/')
            )
          }
        })
      })
      return
    }
    if (live === 'empty') {
      await rmdir(projectDir)
    }
    await rename(staged, projectDir)
    return
  }

  const operations = await Promise.all(
    [...params.generatedFiles, ...draftArchives].map(async (relativePath) => ({
      relativePath,
      content: await readFile(join(staged, relativePath)),
      expectedSha256: research.files.get(relativePath)?.sha256 ?? null
    }))
  )
  await locks.withProjectLock(project.id, async () => {
    const live = await inspectMotion3dResearchDraft(projectDir, project, trustStore).catch(
      () => null
    )
    if (
      !live ||
      live.files.size !== research.files.size ||
      [...live.files].some(([path, file]) => research.files.get(path)?.sha256 !== file.sha256)
    ) {
      throw new Error(VIDEO_STUDIO_FILE_CONFLICT_ERROR)
    }
    signal.throwIfAborted()
    await tx.runProjectTransaction({ projectId: project.id, projectDir, operations })
  })
}
