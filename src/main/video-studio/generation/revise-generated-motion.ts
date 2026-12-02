import { createHash } from 'node:crypto'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { computeProjectInputFingerprint } from '../engines/project-input-fingerprint'
import type {
  VideoEngineProcessDeps,
  VideoRenderEngineAdapter
} from '../engines/video-render-engine'
import type { VideoStudioLockCoordinator } from '../video-studio-locks'
import type { VideoStudioTransactionCoordinator } from '../video-studio-transactions'
import { checkStagedMotion3dComposition } from './motion3d-project-staging'
import type { Motion3dResearchDraft } from './motion3d-research-draft'

const stagingExclusions = ['renders', '.hyperframes', '.orca', '.git', 'node_modules']
export async function applyGeneratedMotionRevision(params: {
  projectId: string
  projectDir: string
  expectedRevision: string
  stageJs: string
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
    const stage = join(staged, 'stage.js')
    const expectedSha256 = createHash('sha256')
      .update(await readFile(stage))
      .digest('hex')
    await writeFile(stage, stageJs)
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
        operations: [{ relativePath: 'stage.js', content: stageJs, expectedSha256 }]
      })
    })
    return verified
  } finally {
    await rm(staged, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}
