import { constants } from 'node:fs'
import { cp, lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { VideoStudioProject } from '../../../shared/video-studio/video-studio-project'
import type { StoryboardDocument } from '../../../shared/video-studio/video-studio-storyboard-contract'
import { parseDurationSeconds } from '../documents/composition-html-inspector'
import {
  formatStoryboardMarkdown,
  parseStoryboardMarkdown
} from '../documents/video-studio-markdown-sync'
import { createHostVideoEngineDeps } from '../engines/host-video-engine-deps'
import { createHyperFramesEngineAdapter } from '../engines/hyperframes-engine-adapter'
import { scaffoldHyperFramesComposition } from '../video-studio-hyperframes-template'
import { resolveContainedPath } from '../video-studio-path-containment'
import { buildStoryboardComposition } from '../video-studio-storyboard-composition'
import { VideoStudioTransactionCoordinator } from '../video-studio-transactions'
import type { StoryboardRepairEvaluation } from './video-studio-repair-trials'

export type RepairSample = { startSeconds: number; endSeconds: number }

export async function prepareStoryboardRepairRender(params: {
  sourceDir: string
  outputDir: string
  project: VideoStudioProject
  sample?: RepairSample
}) {
  const { sourceDir, outputDir, project } = params
  const storyboard = parseStoryboardMarkdown(
    await readFile(await resolveContainedPath(sourceDir, 'STORYBOARD.md'), 'utf8')
  )
  const durations = storyboard.frames.map(({ duration }) => parseDurationSeconds(duration))
  const duration = durations.reduce<number>((sum, seconds) => sum + (seconds ?? 0), 0)
  if (!duration || duration > 3600 || durations.includes(null)) {
    throw new Error('video_studio_repair_invalid_duration')
  }
  const sample = params.sample ?? { startSeconds: 0, endSeconds: Math.min(duration, 12) }
  if (
    sample.startSeconds < 0 ||
    sample.endSeconds > duration + 0.001 ||
    sample.endSeconds - sample.startSeconds <= 0 ||
    sample.endSeconds - sample.startSeconds > 20
  ) {
    throw new Error('video_studio_repair_invalid_sample')
  }
  const range = sample.startSeconds === 0 && sample.endSeconds >= duration ? {} : sample
  const styles = await readFile(await resolveContainedPath(sourceDir, 'styles/style-profile.json'))
  const frozenAssets = join(outputDir, 'assets')
  await cp(await resolveContainedPath(sourceDir, 'assets'), frozenAssets, {
    recursive: true,
    mode: constants.COPYFILE_FICLONE,
    filter: async (path) => {
      const info = await lstat(path)
      if (!info.isDirectory() && !info.isFile()) {
        throw new Error('video_studio_repair_invalid_asset')
      }
      return true
    }
  })
  const engine = createHyperFramesEngineAdapter()
  const deps = createHostVideoEngineDeps()
  const transactions = new VideoStudioTransactionCoordinator()

  const evaluate = async (
    document: StoryboardDocument,
    attempt: number,
    parentSignal?: AbortSignal
  ): Promise<StoryboardRepairEvaluation> => {
    const deadline = AbortSignal.timeout(360_000)
    const signal = parentSignal ? AbortSignal.any([parentSignal, deadline]) : deadline
    signal.throwIfAborted()
    const projectDir = join(outputDir, attempt ? `attempt-${attempt}` : 'baseline')
    const artifact = join(projectDir, 'renders', 'draft.mp4')
    await mkdir(projectDir)
    await scaffoldHyperFramesComposition(projectDir, project)
    await rm(join(projectDir, 'index.html'))
    await cp(frozenAssets, join(projectDir, 'assets'), {
      recursive: true,
      mode: constants.COPYFILE_FICLONE
    })
    await writeFile(join(projectDir, 'styles', 'style-profile.json'), styles)
    await writeFile(join(projectDir, 'STORYBOARD.md'), formatStoryboardMarkdown(document))
    signal.throwIfAborted()
    await buildStoryboardComposition(projectDir, project, transactions, deps)
    signal.throwIfAborted()
    const check = await engine.checkProject(projectDir, deps, signal)
    if (!check.passed) {
      throw new Error('video_studio_repair_composition_check_failed')
    }
    const record = await engine.renderProject(
      projectDir,
      {
        project,
        renderId: 'draft',
        fileName: 'draft.mp4',
        quality: 'draft',
        workerCount: 1,
        ...range
      },
      deps,
      () => {},
      signal
    )
    if (!record.review) {
      throw new Error('video_studio_repair_review_missing')
    }
    const review = {
      ...record.review,
      findings: record.review.findings.map((finding) => ({
        ...finding,
        ...(finding.startSeconds !== undefined
          ? { startSeconds: finding.startSeconds + sample.startSeconds }
          : {})
      }))
    }
    return { review, artifact, durationSeconds: record.durationSeconds }
  }

  return { storyboard, sample, engineVersion: engine.targetVersion, evaluate }
}
