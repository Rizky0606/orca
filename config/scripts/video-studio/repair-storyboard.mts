import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import * as z from 'zod'
import { RepairModelSchema } from '../../../src/main/video-studio/repair/video-studio-repair-provider'
import { prepareStoryboardRepairRender } from '../../../src/main/video-studio/repair/video-studio-repair-render'
import { runStoryboardRepairTrials } from '../../../src/main/video-studio/repair/video-studio-repair-trials'
import { writeDurableContainedFile } from '../../../src/main/video-studio/video-studio-tx-journal'
import { VideoStudioProjectSchema } from '../../../src/shared/video-studio/video-studio-project'
import { VideoStudioRenderFindingCodeSchema } from '../../../src/shared/video-studio/video-studio-render-review'

const planSchema = z.strictObject({
  projectDir: z.string().min(1),
  project: VideoStudioProjectSchema.pick({
    title: true,
    aspectRatio: true,
    durationSeconds: true,
    fps: true
  })
    .strict()
    .refine(({ fps }) => [24, 25, 30, 60].includes(fps)),
  targets: z.array(VideoStudioRenderFindingCodeSchema).min(1).max(12),
  sample: z
    .strictObject({
      startSeconds: z.number().min(0).max(3600),
      endSeconds: z.number().positive().max(3600)
    })
    .optional(),
  models: z
    .array(RepairModelSchema)
    .min(1)
    .max(6)
    .refine((models) => new Set(models.map(({ id }) => id)).size === models.length),
  maxAttempts: z.number().int().min(1).max(12).default(3),
  attemptsPerModel: z.number().int().min(1).max(3).default(1),
  maxOutputTokens: z.number().int().min(64).max(4096).default(512),
  budgetUsd: z.number().min(0).max(100)
})

async function run() {
  const { values } = parseArgs({
    options: {
      plan: { type: 'string' },
      output: { type: 'string' },
      benchmark: { type: 'boolean' },
      help: { type: 'boolean' }
    }
  })
  if (values.help) {
    process.stdout.write(
      'Run pnpm video-studio:repair --plan=<plan.json> [--benchmark] [--output=<directory>].\n' +
        'See config/scripts/video-studio/README.md for the plan format and budget accounting.\n'
    )
    return
  }
  if (!values.plan) {
    throw new Error('Provide a JSON repair plan with --plan.')
  }
  const planPath = resolve(values.plan)
  const plan = planSchema.parse(JSON.parse(await readFile(planPath, 'utf8')))
  if (values.benchmark && plan.models.length * plan.attemptsPerModel > plan.maxAttempts) {
    throw new Error('The benchmark needs enough attempts for every configured model.')
  }
  const project = VideoStudioProjectSchema.parse({
    ...plan.project,
    id: 'repair-preview',
    prompt: '',
    workflowStage: 'production',
    createdAt: 0,
    updatedAt: 0
  })
  const sourceDir = resolve(dirname(planPath), plan.projectDir)
  const outputParent = values.output ? resolve(values.output) : tmpdir()
  await mkdir(outputParent, { recursive: true })
  const outputDir = await mkdtemp(join(outputParent, 'orca-video-repair-'))
  const controller = new AbortController()
  process.once('SIGINT', () => controller.abort())
  process.stderr.write(`Repair artifacts: ${outputDir}\n`)
  const context = await prepareStoryboardRepairRender({
    sourceDir,
    outputDir,
    project,
    sample: plan.sample
  })
  process.stderr.write('Rendering the baseline and running QC.\n')
  const baseline = await context.evaluate(context.storyboard, 0, controller.signal)
  const report = await runStoryboardRepairTrials({
    storyboard: context.storyboard,
    baseline: baseline.review,
    targets: plan.targets,
    models: plan.models,
    mode: values.benchmark ? 'benchmark' : 'repair',
    maxAttempts: plan.maxAttempts,
    attemptsPerModel: plan.attemptsPerModel,
    maxOutputTokens: plan.maxOutputTokens,
    budgetMicros: Math.floor(plan.budgetUsd * 1_000_000),
    signal: controller.signal,
    onAttempt: (receipt) =>
      writeDurableContainedFile(
        join(outputDir, `attempt-${receipt.attempt}.json`),
        `${JSON.stringify(receipt, null, 2)}\n`
      ),
    evaluate: (document, attempt, signal) => {
      process.stderr.write(`Rendering repair attempt ${attempt}.\n`)
      return context.evaluate(document, attempt, signal)
    }
  })
  const results = plan.models.map(({ id }) => {
    const attempts = report.attempts.filter(({ modelId }) => modelId === id)
    const improved = attempts.filter(({ status }) => status === 'improved').length
    const accountedMicros = attempts.reduce((total, attempt) => total + attempt.accountedMicros, 0)
    return {
      modelId: id,
      attempts: attempts.length,
      improved,
      accountedMicros,
      estimatedMicrosPerImprovement: improved ? Math.ceil(accountedMicros / improved) : null
    }
  })
  const json = `${JSON.stringify(
    {
      ...report,
      engineVersion: context.engineVersion,
      sample: context.sample,
      baselineArtifact: baseline.artifact,
      results
    },
    null,
    2
  )}\n`
  await writeFile(join(outputDir, 'report.json'), json, { flag: 'wx' })
  process.stdout.write(json)
  if (report.status === 'cancelled') {
    process.exitCode = 130
  } else if (
    report.status === 'unverifiable-baseline' ||
    report.status === 'budget-limit' ||
    report.status === 'attempt-limit' ||
    (!values.benchmark && report.status === 'completed' && !report.selected)
  ) {
    process.exitCode = 2
  }
}

await run()
