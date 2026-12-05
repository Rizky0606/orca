import { RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  Motion3dGenerationStageSchema,
  type Motion3dGenerationStage,
  type VideoStudioProjectMetricsSummary,
  type VideoStudioScriptScoreSummary,
  type VideoStudioStageCheckpointSummary
} from '../../../../shared/video-studio/video-studio-generation-contract'

function stageShortLabel(
  t: ReturnType<typeof useTranslate>,
  stage: Motion3dGenerationStage
): string {
  switch (stage) {
    case 'generate_reference':
      return t('videoStudio.stageReference', 'Reference')
    case 'generate_research':
      return t('videoStudio.stageResearch', 'Research')
    case 'generate_analogy':
      return t('videoStudio.stageAnalogy', 'Analogy')
    case 'generate_script':
      return t('videoStudio.stageBeatScript', 'Beat script')
    case 'generate_idea':
      return t('videoStudio.stageIdea', 'Director plan')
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
  }
}

function statusVariant(
  status: VideoStudioStageCheckpointSummary['status']
): 'secondary' | 'destructive' | 'warning' | 'outline' {
  switch (status) {
    case 'ok':
      return 'secondary'
    case 'failed':
      return 'destructive'
    case 'invalidated':
      return 'warning'
    default:
      return 'outline'
  }
}

export function VideoStudioStageCheckpoints({
  stages,
  scriptScore,
  metricsSummary,
  disabled,
  onResume
}: {
  stages: readonly VideoStudioStageCheckpointSummary[]
  scriptScore?: VideoStudioScriptScoreSummary
  metricsSummary?: VideoStudioProjectMetricsSummary
  disabled: boolean
  onResume: (stage: Motion3dGenerationStage) => void
}) {
  const t = useTranslate()
  const defaultStage =
    stages.find((entry) => entry.status === 'failed' || entry.status === 'invalidated')?.stage ??
    stages.find((entry) => entry.status === 'pending')?.stage ??
    stages[0]?.stage
  const [selectedStage, setSelectedStage] = useState<Motion3dGenerationStage | undefined>(
    defaultStage
  )
  const activeStage =
    selectedStage && stages.some((entry) => entry.stage === selectedStage)
      ? selectedStage
      : defaultStage

  if (!stages.length || !activeStage) {
    return null
  }

  return (
    <div className="grid gap-2.5 rounded-md border border-border bg-background p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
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
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={activeStage}
            disabled={disabled}
            onValueChange={(value) => {
              const parsed = Motion3dGenerationStageSchema.safeParse(value)
              if (parsed.success) {
                setSelectedStage(parsed.data)
              }
            }}
          >
            <SelectTrigger
              aria-label={t('videoStudio.resumeStageSelect', 'Stage to resume from')}
              className="min-h-11 min-w-36 @lg:min-h-8"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {stages.map((entry) => (
                <SelectItem key={entry.stage} value={entry.stage}>
                  {stageShortLabel(t, entry.stage)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            className="min-h-11 @lg:min-h-8"
            onClick={() => onResume(activeStage)}
          >
            <RotateCcw aria-hidden="true" className="size-3.5" />
            {t('videoStudio.resumeFromStage', 'Resume from {{stage}}', {
              stage: stageShortLabel(t, activeStage)
            })}
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {stages.map((entry) => (
          <Badge key={entry.stage} variant={statusVariant(entry.status)}>
            {stageShortLabel(t, entry.stage)}: {entry.status}
          </Badge>
        ))}
      </div>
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
