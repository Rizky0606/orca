import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { VideoStudioRenderRecord } from '../../../../shared/video-studio/video-studio-project'
import { mapAuto3dError } from './video-studio-production-errors'

export function VideoStudioProducerDraftReview({
  draft,
  fingerprint,
  canRender,
  onPlay,
  onApprove
}: {
  draft: VideoStudioRenderRecord
  fingerprint?: string
  canRender: boolean
  onPlay: () => void
  onApprove: () => void
}) {
  const t = useTranslate()
  if (!draft.producer) {
    return null
  }
  const draftCurrent = draft.producer?.revision === fingerprint
  const draftBlocked = draft.producer?.manualReason?.startsWith('video_studio_') === true
  return (
    <div className="grid gap-2 rounded-md border border-border p-3 text-xs">
      <p className="font-medium">
        {t('videoStudio.producerReviewRequired', 'Draft ready for review')}
      </p>
      {draftBlocked ? (
        <p>{mapAuto3dError(t, draft.producer.manualReason)}</p>
      ) : draft.producer.manualReason && draft.producer.manualReason !== 'not_enabled' ? (
        <p>{draft.producer.manualReason}</p>
      ) : null}
      {!draftCurrent ? (
        <p>
          {t(
            'videoStudio.producerDraftChanged',
            'Composition changed. Check it and render a new review draft.'
          )}
        </p>
      ) : null}
      {draft.producer.findings.length ? (
        <ul className="grid gap-1">
          {draft.producer.findings.map(({ sceneId, atSeconds, message }) => (
            <li key={`${sceneId}:${atSeconds}:${message}`}>
              {t('videoStudio.producerFindingTime', '{{seconds}}s · {{message}}', {
                seconds: atSeconds.toFixed(1),
                message
              })}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onPlay}>
          {t('videoStudio.playDraft', 'Play draft')}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!canRender || !draftCurrent || draftBlocked}
          onClick={onApprove}
        >
          {t('videoStudio.approveDraft', 'Approve and render final')}
        </Button>
      </div>
    </div>
  )
}
