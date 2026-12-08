import {
  ChevronDown,
  ChevronRight,
  Download,
  Play,
  RotateCcw,
  Sparkles,
  Square
} from 'lucide-react'
import { useId, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import type { VideoStudioGeneration } from '../../../../shared/video-studio/video-studio-generation-contract'
import type { VideoStudioProject } from '../../../../shared/video-studio/video-studio-project'
import type { VideoStudioProductionController } from './use-video-studio-production'
import { formatJobStage } from './video-studio-job-label'
import { mapAuto3dError } from './video-studio-production-errors'
import { VideoStudioProducerDraftReview } from './VideoStudioProducerDraftReview'
import { VideoStudioStageCheckpoints } from './VideoStudioStageCheckpoints'

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function VideoStudioRenderSection({
  project,
  production,
  engineReady,
  busy = false,
  onAutoGenerate
}: {
  project?: VideoStudioProject
  production: VideoStudioProductionController
  engineReady: boolean
  isEmptyProject?: boolean
  busy?: boolean
  onAutoGenerate?: (generation: VideoStudioGeneration) => void
}) {
  const t = useTranslate()
  const visionQaId = useId()
  const [logsToggle, setLogsToggle] = useState<boolean | null>(null)
  const [visionQaEnabled, setVisionQaEnabled] = useState(true)

  const job = production.job
  const isRunning =
    job?.status === 'queued' || job?.status === 'checking' || job?.status === 'rendering'
  const logsExpanded = logsToggle ?? (isRunning || job?.status === 'failed')
  const sortedRenders = project ? [...project.renders].toReversed() : []
  const selectedRender =
    sortedRenders.find((render) => render.id === production.selectedRenderId) ?? sortedRenders[0]
  const latestRender = sortedRenders[0]
  const pendingDraft = latestRender?.producer?.kind === 'draft' ? latestRender : undefined
  const isPortraitPreview = selectedRender
    ? selectedRender.height > selectedRender.width
    : project?.aspectRatio === '9:16'
  const hasStagesToRestart =
    !isRunning &&
    sortedRenders.length === 0 &&
    Boolean(production.composition?.generationStages?.length)
  const bots = production.composition?.producerBots
  const models = production.composition?.generationModels
  const vision = production.composition?.creativeVision
  const modelId = models?.[0]
  const botId = modelId ? undefined : bots?.[0]?.id
  const missingProducer =
    bots !== undefined && bots.length === 0 && models !== undefined && models.length === 0
  const disableGenerate =
    !engineReady || isRunning || busy || production.busyAction !== null || missingProducer

  function triggerAutoGenerate(restart = false) {
    const generation: VideoStudioGeneration = {
      ...(botId ? { botId } : modelId ? { modelId } : {}),
      idea: { mode: 'auto' },
      ...(vision && visionQaEnabled ? { visionConsent: vision.identity } : {}),
      ...(restart ? { resumeFromStage: 'generate_research' as const } : {})
    }
    if (onAutoGenerate) {
      onAutoGenerate(generation)
      return
    }
    production.startRender('delivery', { generate3d: true, generation })
  }

  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {isRunning ? (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 @lg:min-h-9"
            onClick={production.cancelRender}
          >
            <Square aria-hidden="true" className="size-4" />
            {t('videoStudio.cancelRender', 'Cancel')}
          </Button>
        ) : (
          <>
            <Button
              type="button"
              disabled={disableGenerate}
              className="min-h-11 @lg:min-h-9"
              onClick={() => triggerAutoGenerate(false)}
            >
              <Sparkles aria-hidden="true" className="size-4" />
              {t('videoStudio.autoGenerateVideo', 'Auto Generate Video')}
            </Button>
            {hasStagesToRestart ? (
              <Button
                type="button"
                variant="ghost"
                disabled={disableGenerate}
                className="min-h-11 @lg:min-h-9"
                onClick={() => triggerAutoGenerate(true)}
              >
                <RotateCcw aria-hidden="true" className="size-4" />
                {t('videoStudio.startOver', 'Start over')}
              </Button>
            ) : null}
          </>
        )}
      </div>

      {vision && !isRunning ? (
        <div className="flex items-center gap-2">
          <Checkbox
            id={visionQaId}
            checked={visionQaEnabled}
            disabled={disableGenerate}
            onCheckedChange={(checked) => setVisionQaEnabled(checked === true)}
          />
          <Label htmlFor={visionQaId} variant="settings">
            {t(
              'videoStudio.visionQaSelfReview',
              'Visual QA self-review ({{modelId}} · {{provider}})',
              {
                modelId: vision.modelId,
                provider: vision.provider
              }
            )}
          </Label>
        </div>
      ) : null}

      {missingProducer ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'videoStudio.createProducerBot',
            'In Bots, create a Video Producer using the Video Producer template, then refresh this project.'
          )}
        </p>
      ) : null}

      {job || production.composition?.generationStages?.length ? (
        <VideoStudioStageCheckpoints
          stages={production.composition?.generationStages ?? []}
          job={job}
          scriptScore={production.composition?.scriptScore}
          metricsSummary={production.composition?.metricsSummary}
        />
      ) : null}

      {job ? (
        <div
          role="status"
          aria-live="polite"
          className="grid gap-2 rounded-md border border-border bg-background p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium">
              {isRunning ? <LoadingSpinner className="size-3.5" /> : null}
              <span>{formatJobStage(t, job, isRunning)}</span>
            </div>
            {job.progressPercent !== undefined ? (
              <span className="font-mono text-xs text-muted-foreground">
                {job.progressPercent}%
              </span>
            ) : null}
          </div>
          {job.progressPercent !== undefined ? (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full bg-primary transition-[width] motion-reduce:transition-none"
                style={{ width: `${job.progressPercent}%` }}
              />
            </div>
          ) : null}
          {job.error ? (
            <p className="text-xs text-destructive wrap-anywhere">
              {mapAuto3dError(t, job.error) ?? job.error}
            </p>
          ) : null}
          {job.logLines.length > 0 ? (
            <div className="grid gap-1">
              <button
                type="button"
                className="flex items-center gap-1.5 text-left text-xs text-muted-foreground hover:text-foreground"
                aria-expanded={logsExpanded}
                onClick={() => setLogsToggle(!logsExpanded)}
              >
                {logsExpanded ? (
                  <ChevronDown aria-hidden="true" className="size-3.5" />
                ) : (
                  <ChevronRight aria-hidden="true" className="size-3.5" />
                )}
                <span>
                  {t('videoStudio.renderLogs', 'Logs ({{count}} lines)', {
                    count: job.logLines.length
                  })}
                </span>
              </button>
              {logsExpanded ? (
                <pre className="scrollbar-sleek max-h-40 overflow-auto rounded bg-background p-2 font-mono text-xs text-muted-foreground">
                  {job.logLines.join('\n')}
                </pre>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {sortedRenders.length > 0 ? (
        <div className="grid gap-2">
          <h4 className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
            {t('videoStudio.renderOutputs', 'Rendered outputs')}
          </h4>
          {production.videoUrl ? (
            <video
              controls
              className={
                isPortraitPreview
                  ? 'mx-auto aspect-[9/16] max-h-136 w-auto rounded-md border border-border bg-background'
                  : 'aspect-video w-full rounded-md border border-border bg-background'
              }
              src={production.videoUrl}
            />
          ) : null}
          {pendingDraft ? (
            <VideoStudioProducerDraftReview
              draft={pendingDraft}
              fingerprint={production.composition?.currentInputFingerprint}
              canRender={engineReady && !isRunning && !busy && production.busyAction === null}
              onPlay={() => production.selectRender(pendingDraft.id)}
              onApprove={() =>
                production.startRender('delivery', { approveDraftRenderId: pendingDraft.id })
              }
            />
          ) : null}
          <ul className="grid gap-2">
            {sortedRenders.map((render) => {
              const selected = production.selectedRenderId === render.id
              return (
                <li
                  key={render.id}
                  data-current={selected ? 'true' : undefined}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2"
                >
                  <div className="grid min-w-0 gap-0.5">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-mono text-xs">{render.fileName}</span>
                      <Badge variant="outline">{render.quality}</Badge>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {t(
                        'videoStudio.renderMetadataSummary',
                        '{{dimensions}} · {{fps}} fps · {{seconds}}s · {{size}}',
                        {
                          dimensions: `${render.width}×${render.height}`,
                          fps: render.fps,
                          seconds: Math.round(render.durationSeconds),
                          size: formatBytes(render.sizeBytes)
                        }
                      )}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={selected ? 'secondary' : 'outline'}
                      className="min-h-11 @lg:min-h-8"
                      disabled={production.loadingVideo}
                      onClick={() => production.selectRender(render.id)}
                    >
                      <Play aria-hidden="true" className="size-3.5" />
                      {t('videoStudio.playOutput', 'Play')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="min-h-11 @lg:min-h-8"
                      disabled={production.loadingVideo}
                      onClick={() => production.saveRender(render.id)}
                    >
                      <Download aria-hidden="true" className="size-3.5" />
                      {t('videoStudio.saveMp4', 'Save MP4')}
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
