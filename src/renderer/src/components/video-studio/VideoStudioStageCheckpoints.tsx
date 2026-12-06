import { CheckCircle2, Circle, XCircle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  Motion3dGenerationStage,
  VideoStudioProjectMetricsSummary,
  VideoStudioScriptScoreSummary,
  VideoStudioStageCheckpointSummary
} from '../../../../shared/video-studio/video-studio-generation-contract'
import type { VideoStudioRenderJobSnapshot } from '../../../../shared/video-studio/video-studio-rpc-contract'

type PipelineStepId = Motion3dGenerationStage | 'producer_render_final'

const PIPELINE_STEPS: readonly PipelineStepId[] = [
  'generate_research',
  'generate_analogy',
  'generate_script',
  'generate_idea',
  'generate_assets',
  'generate_narration',
  'generate_motion',
  'generate_composition',
  'generate_check',
  'producer_render_final'
]

function normalizeActiveStep(stageLabel?: string): PipelineStepId | null {
  if (!stageLabel) {
    return null
  }
  if (
    stageLabel === 'producer_render_draft' ||
    stageLabel === 'producer_review_draft' ||
    stageLabel === 'producer_revise' ||
    stageLabel === 'producer_render_final' ||
    stageLabel === 'compile' ||
    stageLabel === 'capture' ||
    stageLabel === 'encode' ||
    stageLabel === 'review'
  ) {
    return 'producer_render_final'
  }
  return PIPELINE_STEPS.includes(stageLabel as PipelineStepId)
    ? (stageLabel as PipelineStepId)
    : null
}

function stepLabel(t: ReturnType<typeof useTranslate>, step: PipelineStepId): string {
  switch (step) {
    case 'generate_reference':
      return t('videoStudio.stageReference', 'Reference')
    case 'generate_research':
      return t('videoStudio.stageResearch', 'Research')
    case 'generate_analogy':
      return t('videoStudio.stageAnalogy', 'Analogy')
    case 'generate_script':
      return t('videoStudio.stageBeatScript', 'Beat script')
    case 'generate_idea':
      return t('videoStudio.stageIdea', 'Script')
    case 'generate_assets':
      return t('videoStudio.stageAssets', 'Assets')
    case 'generate_narration':
      return t('videoStudio.stageNarration', 'Narration')
    case 'generate_motion':
      return t('videoStudio.stageMotion', 'Motion')
    case 'generate_composition':
      return t('videoStudio.stageComposition', 'Composition')
    case 'generate_check':
      return t('videoStudio.stageCheck', 'Check')
    case 'producer_render_final':
      return t('videoStudio.producerRenderFinal', 'Rendering the final video')
  }
}

function stepDescription(t: ReturnType<typeof useTranslate>, step: PipelineStepId): string {
  switch (step) {
    case 'generate_reference':
      return t(
        'videoStudio.analyzingMotionReferences',
        'Measuring the reference videos on this host'
      )
    case 'generate_research':
      return t('videoStudio.generatingVideoResearch', 'Researching the video idea')
    case 'generate_analogy':
      return t('videoStudio.generatingVideoAnalogy', 'Designing the physical analogy')
    case 'generate_script':
      return t('videoStudio.generatingVideoScript', 'Writing and reviewing the beat script')
    case 'generate_idea':
      return t('videoStudio.generating3dIdea', 'Writing the idea and script')
    case 'generate_assets':
      return t('videoStudio.producerBuildAssets', 'Creating and registering scene assets')
    case 'generate_narration':
      return t('videoStudio.generating3dNarration', 'Generating narration')
    case 'generate_motion':
      return t('videoStudio.producerAnimate', 'Animating and editing the scenes')
    case 'generate_composition':
      return t('videoStudio.generating3dComposition', 'Building the 3D composition')
    case 'generate_check':
      return t('videoStudio.checking3dComposition', 'Checking the composition')
    case 'producer_render_final':
      return t('videoStudio.producerRenderFinal', 'Rendering the final video')
  }
}

type StepVisualState = 'done' | 'running' | 'failed' | 'pending'

export function VideoStudioStageCheckpoints({
  stages,
  job,
  scriptScore,
  metricsSummary
}: {
  stages: readonly VideoStudioStageCheckpointSummary[]
  job?: VideoStudioRenderJobSnapshot | null
  scriptScore?: VideoStudioScriptScoreSummary
  metricsSummary?: VideoStudioProjectMetricsSummary
  disabled?: boolean
  onResume?: (stage: Motion3dGenerationStage) => void
}) {
  const t = useTranslate()
  const isRunning =
    job?.status === 'queued' || job?.status === 'checking' || job?.status === 'rendering'
  const activeStep = normalizeActiveStep(job?.stageLabel)
  const activeIndex = activeStep ? PIPELINE_STEPS.indexOf(activeStep) : -1
  const persistedMap = new Map<string, VideoStudioStageCheckpointSummary>(
    stages.map((entry) => [entry.stage, entry])
  )
  const latestLog = job?.logLines.at(-1)

  if (!stages.length && !job) {
    return null
  }

  function resolveStepState(step: PipelineStepId, index: number): StepVisualState {
    if (job?.status === 'completed') {
      return 'done'
    }
    if (isRunning && activeIndex >= 0) {
      if (index < activeIndex) {
        return 'done'
      }
      if (index === activeIndex) {
        return 'running'
      }
      return 'pending'
    }
    if (job?.status === 'failed' && activeIndex >= 0) {
      if (index < activeIndex) {
        return 'done'
      }
      if (index === activeIndex) {
        return 'failed'
      }
    }
    const persisted = persistedMap.get(step)
    if (persisted?.status === 'ok') {
      return 'done'
    }
    if (persisted?.status === 'failed') {
      return 'failed'
    }
    return 'pending'
  }

  return (
    <div className="grid gap-3 rounded-md border border-border bg-background p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium">
          {t('videoStudio.stageCheckpointsTitle', 'Generation stages')}
        </span>
        {scriptScore ? (
          <Badge variant={scriptScore.passed ? 'secondary' : 'warning'}>
            {t('videoStudio.scriptScoreBadge', 'Script {{score}}/10', {
              score: scriptScore.average.toFixed(1)
            })}
          </Badge>
        ) : null}
      </div>
      <ol className="grid gap-1.5">
        {PIPELINE_STEPS.map((step, index) => {
          const state = resolveStepState(step, index)
          const persisted = persistedMap.get(step)
          const detail =
            state === 'running'
              ? (latestLog ?? stepDescription(t, step))
              : state === 'failed'
                ? (persisted?.error ?? latestLog)
                : persisted?.durationMs !== undefined && state === 'done'
                  ? `${(persisted.durationMs / 1000).toFixed(1)}s`
                  : undefined
          return (
            <li
              key={step}
              className={cn(
                'flex items-start gap-2 rounded-md px-2 py-1.5 text-xs',
                state === 'running' && 'bg-accent/50',
                state === 'failed' && 'bg-destructive/10'
              )}
            >
              <span className="mt-0.5 shrink-0" aria-hidden="true">
                {state === 'done' ? (
                  <CheckCircle2 className="size-3.5 text-foreground" />
                ) : state === 'running' ? (
                  <LoadingSpinner className="size-3.5" />
                ) : state === 'failed' ? (
                  <XCircle className="size-3.5 text-destructive" />
                ) : (
                  <Circle className="size-3.5 text-muted-foreground/50" />
                )}
              </span>
              <div className="grid min-w-0 flex-1 gap-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      'font-medium',
                      state === 'pending' && 'text-muted-foreground',
                      state === 'failed' && 'text-destructive'
                    )}
                  >
                    {index + 1}. {stepLabel(t, step)}
                  </span>
                  {state === 'done' && detail ? (
                    <span className="font-mono text-muted-foreground">{detail}</span>
                  ) : null}
                </div>
                {state === 'running' && detail ? (
                  <p className="truncate font-mono text-muted-foreground">{detail}</p>
                ) : null}
                {state === 'failed' && detail ? (
                  <p className="text-destructive wrap-anywhere">{detail}</p>
                ) : null}
              </div>
            </li>
          )
        })}
      </ol>
      {metricsSummary ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'videoStudio.metricsSummaryLine',
            'LLM {{llmCalls}} ({{llmRetries}} retries) · TTS {{ttsRequests}} ({{providers}}) · Stages {{seconds}}s',
            {
              llmCalls: metricsSummary.llmCalls,
              llmRetries: metricsSummary.llmRetries,
              ttsRequests: metricsSummary.ttsRequests,
              providers: metricsSummary.ttsProvidersUsed.join('/') || '—',
              seconds: (metricsSummary.totalStageDurationMs / 1000).toFixed(1)
            }
          )}
          {metricsSummary.loudnessLufs !== undefined
            ? ` · ${metricsSummary.loudnessLufs.toFixed(1)} LUFS`
            : ''}
        </p>
      ) : null}
    </div>
  )
}
