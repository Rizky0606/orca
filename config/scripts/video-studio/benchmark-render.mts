import { randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { parseArgs } from 'node:util'
import { createHostVideoEngineDeps } from '../../../src/main/video-studio/engines/host-video-engine-deps'
import { createHyperFramesEngineAdapter } from '../../../src/main/video-studio/engines/hyperframes-engine-adapter'
import { CONSISTENCY_FIXTURES_ROOT } from '../../../src/main/video-studio/video-studio-snapshot-harness'
import { VideoStudioProjectSchema } from '../../../src/shared/video-studio/video-studio-project'

const fixtures = [
  { name: 'fixture-a-ac-explainer', duration: 9 },
  { name: 'fixture-b-inflation-explainer', duration: 8 },
  { name: 'fixture-c-product-showcase', duration: 8 }
]
const { values } = parseArgs({
  options: {
    fixture: { type: 'string' },
    repeats: { type: 'string', default: '1' },
    help: { type: 'boolean' }
  }
})

async function benchmark() {
  if (values.help) {
    process.stdout.write(
      'Run pnpm video-studio:benchmark [--fixture=<fixture>] [--repeats=1..5].\n' +
        `Fixtures: ${fixtures.map(({ name }) => name).join(', ')}\n`
    )
    return
  }
  const selected = fixtures.filter(({ name }) => !values.fixture || values.fixture === name)
  const repeats = Number(values.repeats)
  if (!selected.length || !Number.isInteger(repeats) || repeats < 1 || repeats > 5) {
    throw new Error('Choose an existing fixture and 1 to 5 repeats.')
  }

  const adapter = createHyperFramesEngineAdapter()
  const deps = createHostVideoEngineDeps()
  const samples: unknown[] = []
  const excluded = new Set(['.hyperframes', 'node_modules', 'renders'])
  const root = await mkdtemp(join(tmpdir(), 'orca-video-benchmark-'))
  try {
    for (const { name, duration } of selected) {
      const project = VideoStudioProjectSchema.parse({
        id: name,
        title: name,
        prompt: '',
        durationSeconds: duration,
        aspectRatio: '9:16',
        fps: 30,
        workflowStage: 'production',
        createdAt: 0,
        updatedAt: 0
      })
      for (let repeat = 1; repeat <= repeats; repeat++) {
        const projectDir = join(root, `${name}-${repeat}`)
        await cp(join(CONSISTENCY_FIXTURES_ROOT, name), projectDir, {
          recursive: true,
          filter: (path) => !excluded.has(basename(path))
        })
        await mkdir(join(projectDir, 'renders'))
        const started = performance.now()
        const base = { fixture: name, repeat }
        const renderId = randomUUID()
        try {
          const result = await adapter.renderProject(
            projectDir,
            {
              renderId,
              fileName: `${renderId}.mp4`,
              quality: 'draft',
              project,
              workerCount: 1
            },
            deps,
            () => {}
          )
          const success = Boolean(
            result.review?.sampledSeconds &&
            result.review.findings.every(
              ({ code, severity }) => severity !== 'error' && code !== 'sampling_unavailable'
            )
          )
          samples.push({
            ...base,
            success,
            elapsedMs: Math.round(performance.now() - started),
            renderMs: Math.round(result.renderTimeMs ?? 0),
            outputSeconds: result.durationSeconds,
            width: result.width,
            height: result.height,
            sizeBytes: result.sizeBytes,
            review: result.review
          })
          if (!success) {
            process.exitCode = 1
          }
        } catch (error) {
          samples.push({ ...base, success: false, error: String(error) })
          process.exitCode = 1
        }
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
  process.stdout.write(
    `${JSON.stringify(
      {
        engine: adapter.id,
        engineVersion: adapter.targetVersion,
        quality: 'draft',
        requestedFps: 30,
        workers: 1,
        platform: process.platform,
        architecture: process.arch,
        samples
      },
      null,
      2
    )}\n`
  )
}

await benchmark()
