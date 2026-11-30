import type {
  VideoStudioRenderFinding,
  VideoStudioRenderReview
} from '../../../shared/video-studio/video-studio-render-review'
import type { StoryboardDocument } from '../../../shared/video-studio/video-studio-storyboard-contract'
import {
  costRepairUsageMicros,
  quoteRepairModelMicros,
  requestRepairProposal,
  type RepairModel,
  type RepairUsage
} from './video-studio-repair-provider'
import {
  applyStoryboardRepair,
  buildStoryboardRepairPrompt,
  RepairProposalSchema
} from './video-studio-storyboard-repair'

export type StoryboardRepairEvaluation = {
  review: VideoStudioRenderReview
  artifact: string
  durationSeconds: number
}

type RepairStatus =
  | 'provider-failed'
  | 'invalid-proposal'
  | 'render-failed'
  | 'quality-not-improved'
  | 'usage-bound-exceeded'
  | 'cancelled'
  | 'improved'

type RepairAttempt = {
  modelId: string
  attempt: number
  status: RepairStatus
  elapsedMs: number
  reservedMicros: number
  accountedMicros: number
  usage?: RepairUsage
  evaluation?: StoryboardRepairEvaluation
}

export type StoryboardRepairReport = {
  baseline: VideoStudioRenderReview
  mode: 'repair' | 'benchmark'
  status:
    | 'not-needed'
    | 'unverifiable-baseline'
    | 'budget-limit'
    | 'attempt-limit'
    | 'completed'
    | 'cancelled'
  attempts: RepairAttempt[]
  skippedForBudget: { modelId: string; quotedMicros: number }[]
  budgetMicros: number
  accountedMicros: number
  selected?: { modelId: string; artifact: string; attempt: number }
}

type RepairTrialOptions = {
  storyboard: StoryboardDocument
  baseline: VideoStudioRenderReview
  targets: readonly VideoStudioRenderFinding['code'][]
  models: readonly RepairModel[]
  mode: StoryboardRepairReport['mode']
  maxAttempts: number
  attemptsPerModel: number
  maxOutputTokens: number
  budgetMicros: number
  signal?: AbortSignal
  request?: typeof requestRepairProposal
  onAttempt?: (
    receipt:
      | RepairAttempt
      | {
          status: 'reserved'
          attempt: number
          modelId: string
          reservedMicros: number
        }
  ) => Promise<void>
  evaluate: (
    document: StoryboardDocument,
    attempt: number,
    signal?: AbortSignal
  ) => Promise<StoryboardRepairEvaluation>
}

function completeReview(review: VideoStudioRenderReview): boolean {
  return (
    review.sampledSeconds > 0 &&
    !review.findings.some(
      ({ code }) => code === 'sampling_unavailable' || code === 'probe_unavailable'
    )
  )
}

function improvesReview(
  baseline: VideoStudioRenderReview,
  candidate: VideoStudioRenderReview,
  targets: readonly VideoStudioRenderFinding['code'][]
): boolean {
  if (
    !completeReview(candidate) ||
    candidate.findings.some(({ code }) => code === 'decode_failed') ||
    candidate.sampledSeconds + 0.05 < baseline.sampledSeconds ||
    (baseline.hasAudio === true && candidate.hasAudio !== true)
  ) {
    return false
  }
  const count = (findings: readonly VideoStudioRenderFinding[], code: string, severity: string) =>
    findings.filter((finding) => finding.code === code && finding.severity === severity).length
  for (const { code, severity } of candidate.findings) {
    if (count(candidate.findings, code, severity) > count(baseline.findings, code, severity)) {
      return false
    }
  }
  const targeted = ({ code }: VideoStudioRenderFinding) => targets.includes(code)
  return candidate.findings.filter(targeted).length < baseline.findings.filter(targeted).length
}

async function runAttempt(
  options: RepairTrialOptions,
  model: RepairModel,
  prompt: string,
  attempt: number,
  reservedMicros: number
): Promise<RepairAttempt> {
  const started = performance.now()
  const record: Omit<RepairAttempt, 'status' | 'elapsedMs'> = {
    modelId: model.id,
    attempt,
    reservedMicros,
    accountedMicros: reservedMicros
  }
  const result = (status: RepairStatus): RepairAttempt => ({
    ...record,
    status,
    elapsedMs: Math.round(performance.now() - started)
  })
  if (options.signal?.aborted) {
    record.accountedMicros = 0
    return result('cancelled')
  }
  try {
    const answer = await (options.request ?? requestRepairProposal)(
      model,
      prompt,
      options.maxOutputTokens,
      options.signal
    )
    record.usage = answer.usage
    record.accountedMicros = costRepairUsageMicros(model, answer.usage)
    if (options.signal?.aborted) {
      return result('cancelled')
    }
    if (
      record.accountedMicros > reservedMicros ||
      answer.usage.outputTokens > options.maxOutputTokens
    ) {
      return result('usage-bound-exceeded')
    }
    let edited: StoryboardDocument
    try {
      edited = applyStoryboardRepair(
        options.storyboard,
        RepairProposalSchema.parse(JSON.parse(answer.text))
      )
    } catch {
      return result('invalid-proposal')
    }
    try {
      record.evaluation = await options.evaluate(edited, attempt, options.signal)
    } catch {
      return result(options.signal?.aborted ? 'cancelled' : 'render-failed')
    }
    return result(
      improvesReview(options.baseline, record.evaluation.review, options.targets)
        ? 'improved'
        : 'quality-not-improved'
    )
  } catch {
    return result(options.signal?.aborted ? 'cancelled' : 'provider-failed')
  }
}

export async function runStoryboardRepairTrials(
  options: RepairTrialOptions
): Promise<StoryboardRepairReport> {
  const {
    baseline,
    mode,
    targets,
    models,
    budgetMicros,
    maxAttempts,
    attemptsPerModel,
    maxOutputTokens,
    signal
  } = options
  const report: StoryboardRepairReport = {
    baseline,
    mode,
    status: 'completed',
    attempts: [],
    skippedForBudget: [],
    budgetMicros,
    accountedMicros: 0
  }
  if (!completeReview(baseline)) {
    report.status = 'unverifiable-baseline'
    return report
  }
  if (!baseline.findings.some(({ code }) => targets.includes(code))) {
    report.status = 'not-needed'
    return report
  }
  const schedule = models.flatMap((model) => Array.from({ length: attemptsPerModel }, () => model))
  let previousFailure: string | undefined
  for (const model of schedule) {
    if (signal?.aborted) {
      report.status = 'cancelled'
      break
    }
    if (report.attempts.length >= maxAttempts) {
      report.status = 'attempt-limit'
      break
    }
    const prompt = buildStoryboardRepairPrompt(
      options.storyboard,
      baseline,
      targets,
      mode === 'repair' ? previousFailure : undefined
    )
    const quote = quoteRepairModelMicros(model, prompt, maxOutputTokens)
    if (quote > budgetMicros - report.accountedMicros) {
      report.status = 'budget-limit'
      report.skippedForBudget.push({ modelId: model.id, quotedMicros: quote })
      continue
    }
    const attemptNumber = report.attempts.length + 1
    await options.onAttempt?.({
      status: 'reserved',
      attempt: attemptNumber,
      modelId: model.id,
      reservedMicros: quote
    })
    const attempt = await runAttempt(options, model, prompt, attemptNumber, quote)
    report.attempts.push(attempt)
    report.accountedMicros += attempt.accountedMicros
    await options.onAttempt?.(attempt)
    if (attempt.status === 'usage-bound-exceeded') {
      report.status = 'budget-limit'
      break
    }
    if (attempt.status === 'cancelled' || signal?.aborted) {
      report.status = 'cancelled'
      break
    }
    if (attempt.status === 'improved' && attempt.evaluation && mode === 'repair') {
      report.status = 'completed'
      report.selected = {
        modelId: model.id,
        artifact: attempt.evaluation.artifact,
        attempt: attempt.attempt
      }
      break
    }
    previousFailure = `video_studio_repair_${attempt.status.replaceAll('-', '_')}`
  }
  return report
}
