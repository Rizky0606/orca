import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { computeProjectInputFingerprint } from '../engines/project-input-fingerprint'
import type {
  VideoEngineProcessDeps,
  VideoRenderEngineAdapter
} from '../engines/video-render-engine'
import type { VideoStudioLockCoordinator } from '../video-studio-locks'
import { resolveContainedPath } from '../video-studio-path-containment'
import type { VideoStudioTransactionCoordinator } from '../video-studio-transactions'
import { readErrorCode } from '../video-studio-tx-journal'
import { checkStagedMotion3dComposition } from './motion3d-project-staging'
import type { Motion3dResearchDraft } from './motion3d-research-draft'

const stagingExclusions = ['renders', '.hyperframes', '.orca', '.git', 'node_modules']

async function readExistingSha256(filePath: string): Promise<string | null> {
  const bytes = await readFile(filePath).catch((error: unknown) => {
    if (readErrorCode(error) === 'ENOENT') {
      return null
    }
    throw error
  })
  return bytes ? createHash('sha256').update(bytes).digest('hex') : null
}

export async function applyGeneratedMotionRevision(params: {
  projectId: string
  projectDir: string
  expectedRevision: string
  stageJs: string
  extraFiles?: readonly { relativePath: string; content: string }[]
  adapter: VideoRenderEngineAdapter
  deps: VideoEngineProcessDeps
  locks: VideoStudioLockCoordinator
  tx: VideoStudioTransactionCoordinator
  signal: AbortSignal
  research?: Motion3dResearchDraft | null
}) {
  const {
    projectId,
    projectDir,
    expectedRevision,
    stageJs,
    extraFiles,
    adapter,
    deps,
    locks,
    tx,
    signal,
    research
  } = params
  const staged = await mkdtemp(join(tmpdir(), 'orca-motion3d-revise-'))
  try {
    await cp(projectDir, staged, {
      recursive: true,
      filter: (file) => !stagingExclusions.includes(relative(projectDir, file).split(sep)[0])
    })
    if ((await computeProjectInputFingerprint(staged)).inputFingerprint !== expectedRevision) {
      throw new Error('video_studio_producer_stale_draft')
    }
    const pendingByPath = new Map<string, string>()
    pendingByPath.set('stage.js', stageJs)
    for (const item of extraFiles ?? []) {
      const normalizedRel = item.relativePath.replaceAll('\\', '/')
      pendingByPath.set(normalizedRel, item.content)
    }
    const operations: { relativePath: string; content: string; expectedSha256: string | null }[] =
      []
    for (const [relativePath, content] of pendingByPath.entries()) {
      const stagedPath = await resolveContainedPath(staged, relativePath)
      const expectedSha256 = await readExistingSha256(stagedPath)
      operations.push({ relativePath, content, expectedSha256 })
    }
    for (const { relativePath, content } of operations) {
      const stagedPath = await resolveContainedPath(staged, relativePath)
      await mkdir(dirname(stagedPath), { recursive: true })
      await writeFile(stagedPath, content, 'utf8')
    }
    const verified = await checkStagedMotion3dComposition({
      staged,
      adapter,
      deps,
      signal,
      research
    })
    await locks.withProjectLock(projectId, async () => {
      signal.throwIfAborted()
      if (
        (await computeProjectInputFingerprint(projectDir)).inputFingerprint !== expectedRevision
      ) {
        throw new Error('video_studio_producer_stale_draft')
      }
      await tx.runProjectTransaction({
        projectId,
        projectDir,
        operations
      })
    })
    return verified
  } finally {
    await rm(staged, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}
