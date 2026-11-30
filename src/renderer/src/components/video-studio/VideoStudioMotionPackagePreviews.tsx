import { useEffect, useEffectEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { MotionPackagePreview } from '../../../../shared/video-studio/video-studio-style-rpc-contract'
import type { VideoStudioInspectorController } from './video-studio-inspector-types'
import { mapProductionRpcError } from './video-studio-production-errors'

type FetchPreview = VideoStudioInspectorController['fetchMotionPackagePreview']

function PreviewMedia({
  packageId,
  preview,
  fetchPreview
}: {
  packageId: string
  preview: MotionPackagePreview
  fetchPreview: FetchPreview
}) {
  const t = useTranslate()
  const [media, setMedia] = useState<{ url: string } | { error: unknown } | null>(null)
  const fetchCurrentPreview = useEffectEvent(fetchPreview)

  useEffect(() => {
    const controller = new AbortController()
    let url: string | undefined
    void fetchCurrentPreview(packageId, preview, controller.signal)
      .then((blob) => {
        if (!controller.signal.aborted) {
          url = URL.createObjectURL(blob)
          setMedia({ url })
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setMedia({ error })
        }
      })
    return () => {
      controller.abort()
      if (url) {
        URL.revokeObjectURL(url)
      }
    }
  }, [packageId, preview])

  if (!media) {
    return <p role="status">{t('videoStudio.motionPackagePreviewLoading', 'Verifying preview…')}</p>
  }
  if ('error' in media) {
    return (
      <p role="alert" className="text-destructive">
        {mapProductionRpcError(t, media.error)}
      </p>
    )
  }
  const onError = () =>
    setMedia({ error: new Error('video_studio_motion_package_preview_unavailable') })
  const label = t('videoStudio.motionPackagePreviewLabel', 'Package preview {{path}}', {
    path: preview.path
  })
  return preview.mimeType.startsWith('video/') ? (
    <video
      className="max-h-80 w-full rounded-md border border-border bg-background"
      src={media.url}
      aria-label={label}
      controls
      playsInline
      onError={onError}
    />
  ) : (
    <img
      className="max-h-80 max-w-full rounded-md border border-border object-contain"
      src={media.url}
      alt={label}
      onError={onError}
    />
  )
}

export function VideoStudioMotionPackagePreviews({
  packageId,
  previews,
  fetchPreview
}: {
  packageId: string
  previews: MotionPackagePreview[]
  fetchPreview: FetchPreview
}) {
  const t = useTranslate()
  const [selected, setSelected] = useState<string | null>(null)
  const preview = previews.find((item) => item.path === selected)
  if (!previews.length) {
    return (
      <p className="text-xs text-muted-foreground">
        {t(
          'videoStudio.motionPackagePreviewEmpty',
          'This package includes no supported preview media.'
        )}
      </p>
    )
  }
  return (
    <div className="grid min-w-0 gap-2 text-xs text-muted-foreground">
      <p className="font-medium text-foreground">
        {t('videoStudio.motionPackagePreviewTitle', 'Bundled previews')}
      </p>
      <ul className="flex flex-wrap gap-2">
        {previews.map((item) => (
          <li key={item.path} className="min-w-0 max-w-full">
            <Button
              type="button"
              size="sm"
              variant={selected === item.path ? 'secondary' : 'outline'}
              className="max-w-full"
              aria-pressed={selected === item.path}
              onClick={() => setSelected(selected === item.path ? null : item.path)}
            >
              <span className="truncate">{item.path}</span>
            </Button>
          </li>
        ))}
      </ul>
      {preview ? (
        <PreviewMedia
          key={preview.path}
          packageId={packageId}
          preview={preview}
          fetchPreview={fetchPreview}
        />
      ) : null}
    </div>
  )
}
