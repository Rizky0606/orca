import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createHostVideoEngineDeps } from '../../../src/main/video-studio/engines/host-video-engine-deps'
import { createHyperFramesEngineAdapter } from '../../../src/main/video-studio/engines/hyperframes-engine-adapter'
import { prepareMotion3dProject } from '../../../src/main/video-studio/generation/motion3d-generation'
import { technicalVideoReview } from '../../../src/main/video-studio/generation/video-producer-review-gate'
import { createVideoStudioHostServices } from '../../../src/main/video-studio/video-studio-host-services'
import { VideoStudioProjectSchema } from '../../../src/shared/video-studio/video-studio-project'

async function run() {
  const { values } = parseArgs({
    options: {
      prompt: { type: 'string' },
      seconds: { type: 'string', default: '45' },
      output: { type: 'string' },
      help: { type: 'boolean' }
    }
  })
  if (values.help) {
    process.stdout.write(
      'pnpm exec tsx config/scripts/video-studio/generate-motion3d.mts --prompt <brief> [--seconds 45] [--output <directory>]\n'
    )
    return
  }
  const prompt = values.prompt?.trim()
  const durationSeconds = Number(values.seconds)
  if (
    !prompt ||
    !Number.isInteger(durationSeconds) ||
    durationSeconds < 15 ||
    durationSeconds > 90
  ) {
    throw new Error('Provide a prompt and a target duration of 15–90 seconds.')
  }
  const parent = values.output ? resolve(values.output) : tmpdir()
  await mkdir(parent, { recursive: true })
  const projectDir = await mkdtemp(join(parent, 'orca-motion3d-'))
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
  const result = await prepareMotion3dProject({
    project,
    projectDir,
    adapter,
    deps,
    trustStore,
    locks,
    tx,
    signal: controller.signal,
    stage: (stage) => process.stderr.write(`${stage}\n`)
  })
  const fileName = 'motion-graphics-3d-draft.mp4'
  const record = await adapter.renderProject(
    projectDir,
    { project: result.project, renderId: project.id, fileName, quality: 'draft', workerCount: 1 },
    deps,
    () => {},
    controller.signal
  )
  const report = {
    projectDir,
    draft: join(projectDir, 'renders', fileName),
    technicalError: technicalVideoReview(record),
    record
  }
  const json = `${JSON.stringify(report, null, 2)}\n`
  await writeFile(join(projectDir, 'render-report.json'), json)
  process.stdout.write(json)
}

await run()
