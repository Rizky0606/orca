import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createHostVideoEngineDeps } from '../../../src/main/video-studio/engines/host-video-engine-deps'
import { createHyperFramesEngineAdapter } from '../../../src/main/video-studio/engines/hyperframes-engine-adapter'
import { prepareMotion3dProject } from '../../../src/main/video-studio/generation/motion3d-generation'
import { writeVideoProjectMetricsSummary } from '../../../src/main/video-studio/generation/motion3d-metrics-summary'
import {
  markQueuedTopicStatus,
  popNextQueuedTopic
} from '../../../src/main/video-studio/generation/story-engine/topic-queue'
import { technicalVideoReview } from '../../../src/main/video-studio/generation/video-producer-review-gate'
import { createVideoStudioHostServices } from '../../../src/main/video-studio/video-studio-host-services'
import { Motion3dGenerationStageSchema } from '../../../src/shared/video-studio/video-studio-generation-contract'
import { VideoStudioProjectSchema } from '../../../src/shared/video-studio/video-studio-project'

async function run() {
  const { values } = parseArgs({
    options: {
      prompt: { type: 'string' },
      seconds: { type: 'string', default: '75' },
      output: { type: 'string' },
      resume: { type: 'string' },
      'from-stage': { type: 'string' },
      'topic-from-queue': { type: 'string' },
      profile: { type: 'string', default: 'draft' },
      help: { type: 'boolean' }
    }
  })
  if (values.help) {
    process.stdout.write(
      'pnpm exec tsx config/scripts/video-studio/generate-motion3d.mts (--prompt <brief> | --topic-from-queue <queue.json>) [--seconds 75] [--output <directory>] [--resume <dir>] [--from-stage <stage>] [--profile draft|final]\n'
    )
    return
  }

  const profile = values.profile === 'final' ? 'delivery' : 'draft'
  const durationSeconds = Number(values.seconds)
  if (!Number.isInteger(durationSeconds) || durationSeconds < 15 || durationSeconds > 180) {
    throw new Error('Provide a target duration of 15–180 seconds.')
  }

  let prompt = values.prompt?.trim()
  let queuedItemId: string | undefined
  const queuePath = values['topic-from-queue'] ? resolve(values['topic-from-queue']) : undefined
  if (queuePath && !prompt) {
    const queued = await popNextQueuedTopic(queuePath)
    if (!queued) {
      throw new Error(`No queued topics available in ${queuePath}`)
    }
    queuedItemId = queued.id
    prompt = `${queued.title} — ${queued.coreConcept}`
    process.stderr.write(`[queue] dequeued ${queued.id}: ${queued.title}\n`)
  }
  if (!prompt) {
    throw new Error('Provide --prompt <brief> or --topic-from-queue <queue.json>.')
  }

  const resumeFromStage = values['from-stage']
    ? Motion3dGenerationStageSchema.parse(values['from-stage'])
    : undefined
  let projectDir: string
  if (values.resume) {
    projectDir = resolve(values.resume)
    await mkdir(projectDir, { recursive: true })
  } else {
    const parent = values.output ? resolve(values.output) : tmpdir()
    await mkdir(parent, { recursive: true })
    projectDir = await mkdtemp(join(parent, 'orca-motion3d-'))
  }

  const project = VideoStudioProjectSchema.parse({
    id: 'generated-motion3d',
    title: prompt.slice(0, 90),
    prompt,
    durationSeconds,
    workflowStage: 'production',
    aspectRatio: '9:16',
    fps: 30,
    createdAt: Date.now(),
    updatedAt: Date.now()
  })
  const controller = new AbortController()
  process.once('SIGINT', () => controller.abort())
  const adapter = createHyperFramesEngineAdapter()
  const deps = createHostVideoEngineDeps()
  const { trustStore, locks, tx } = createVideoStudioHostServices(projectDir)

  try {
    const result = await prepareMotion3dProject({
      project,
      projectDir,
      adapter,
      deps,
      trustStore,
      locks,
      tx,
      signal: controller.signal,
      generation: resumeFromStage ? { resumeFromStage } : undefined,
      stage: (stage) => process.stderr.write(`${stage}\n`),
      onLog: (line) => process.stderr.write(`${line}\n`)
    })
    const fileName =
      profile === 'delivery' ? 'motion-graphics-3d-final.mp4' : 'motion-graphics-3d-draft.mp4'
    const record = await adapter.renderProject(
      projectDir,
      {
        project: result.project,
        renderId: project.id,
        fileName,
        quality: profile,
        workerCount: 1
      },
      deps,
      () => {},
      controller.signal
    )
    const metrics = await writeVideoProjectMetricsSummary(projectDir)
    if (queuePath && queuedItemId) {
      await markQueuedTopicStatus(queuePath, queuedItemId, 'done', projectDir)
    }
    const report = {
      projectDir,
      profile: values.profile,
      output: join(projectDir, 'renders', fileName),
      technicalError: technicalVideoReview(record),
      metrics,
      record
    }
    const json = `${JSON.stringify(report, null, 2)}\n`
    await writeFile(join(projectDir, 'render-report.json'), json)
    process.stdout.write(json)
  } catch (error) {
    if (queuePath && queuedItemId) {
      await markQueuedTopicStatus(queuePath, queuedItemId, 'failed', projectDir).catch(() => {})
    }
    throw error
  }
}

await run()
