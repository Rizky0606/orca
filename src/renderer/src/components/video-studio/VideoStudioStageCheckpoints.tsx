import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type {
  Motion3dGenerationStage,
  VideoStudioProjectMetricsSummary,
  VideoStudioScriptScoreSummary,
  VideoStudioStageCheckpointSummary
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
  metricsSummary
}: {
  stages: readonly VideoStudioStageCheckpointSummary[]
  scriptScore?: VideoStudioScriptScoreSummary
  metricsSummary?: VideoStudioProjectMetricsSummary
  disabled?: boolean
  onResume?: (stage: Motion3dGenerationStage) => void
}) {
  const t = useTranslate()

  if (!stages.length) {
    return null
  }

  return (
    <div className="grid gap-2.5 rounded-md border border-border bg-background p-3">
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
