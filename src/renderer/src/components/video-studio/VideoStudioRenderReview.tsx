import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { VideoStudioRenderRecord } from '../../../../shared/video-studio/video-studio-project'
import { VideoStudioRepairAgentMenu } from './VideoStudioRepairAgentMenu'
import type { VideoStudioRepairWorkspace } from './video-studio-production-actions'
import {
  describeVideoStudioRenderFinding,
  formatVideoStudioRepairBrief
} from './video-studio-render-repair-brief'

export function VideoStudioRenderReview({
  render,
  onRenderSample,
  prepareRepairWorkspace
}: {
  render: VideoStudioRenderRecord
  onRenderSample?: (range: { startSeconds: number; endSeconds: number }) => void
  prepareRepairWorkspace?: () => Promise<VideoStudioRepairWorkspace>
}) {
  const t = useTranslate()
  const review = render.review
  if (!review) {
    return null
  }

  const findings = review.findings.map((finding, index) => {
    const message = describeVideoStudioRenderFinding(t, finding.code)
    return {
      key: `${finding.code}-${index}`,
      severity: finding.severity,
      message:
        finding.startSeconds === undefined
          ? message
          : t('videoStudio.reviewAtTime', '{{seconds}}s in the MP4 · {{message}}', {
              seconds: finding.startSeconds.toFixed(2),
              message
            })
    }
  })
  const summary = findings.length
    ? t('videoStudio.reviewFindings', 'Render findings ({{count}})', {
        count: findings.length
      })
    : t('videoStudio.reviewClear', 'No issues found in sampled media')
  const evidence = t('videoStudio.reviewSampled', '{{seconds}}s of media checked', {
    seconds: Number(review.sampledSeconds.toFixed(2))
  })
  const firstTimedFinding = review.findings.find(
    (finding) => finding.code !== 'sampling_unavailable' && finding.startSeconds !== undefined
  )?.startSeconds
  const sourceStart = render.sourceStartSeconds ?? 0
  const sampleRange =
    firstTimedFinding === undefined
      ? null
      : {
          startSeconds: sourceStart + Math.max(0, firstTimedFinding - 1),
          endSeconds: sourceStart + Math.min(render.durationSeconds, firstTimedFinding + 2)
        }
  const timing =
    render.renderTimeMs === undefined
      ? null
      : t('videoStudio.reviewRenderTime', 'Rendered in {{seconds}}s', {
          seconds: Math.round(render.renderTimeMs / 100) / 10
        })

  return (
    <details className="w-full border-t border-border pt-2 text-xs">
      <summary className="cursor-pointer font-medium focus-visible:ring-2 focus-visible:ring-ring">
        {summary}
      </summary>
      <div className="mt-2 grid gap-2">
        <p className="text-muted-foreground">{[evidence, timing].filter(Boolean).join(' · ')}</p>
        {findings.length > 0 ? (
          <>
            <ul className="grid gap-1">
              {findings.map((finding) => (
                <li
                  key={finding.key}
                  className={
                    finding.severity === 'error' ? 'text-destructive' : 'text-muted-foreground'
                  }
                >
                  {finding.message}
                </li>
              ))}
            </ul>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-11 justify-self-start @lg:min-h-8"
              onClick={() => {
                void navigator.clipboard.writeText(formatVideoStudioRepairBrief(t, render)).then(
                  () =>
                    toast.success(t('videoStudio.repairBriefCopied', 'Repair instructions copied')),
                  () =>
                    toast.error(
                      t('videoStudio.repairBriefCopyFailed', 'Could not copy repair instructions')
                    )
                )
              }}
            >
              {t('videoStudio.copyRepairBrief', 'Copy repair instructions')}
            </Button>
            {prepareRepairWorkspace ? (
              <VideoStudioRepairAgentMenu
                prepare={prepareRepairWorkspace}
                getPrompt={() => formatVideoStudioRepairBrief(t, render)}
              />
            ) : null}
            {sampleRange && sampleRange.endSeconds > sampleRange.startSeconds && onRenderSample ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="min-h-11 justify-self-start @lg:min-h-8"
                onClick={() => onRenderSample(sampleRange)}
              >
                {t('videoStudio.renderReviewSample', 'Render draft around finding')}
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
    </details>
  )
}
