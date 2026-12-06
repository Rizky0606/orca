import { AlertTriangle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type { VideoStudioGeneration } from '../../../../shared/video-studio/video-studio-generation-contract'
import type { VideoStudioProject } from '../../../../shared/video-studio/video-studio-project'
import type { VideoStudioInspectorController } from './video-studio-inspector-types'
import type { VideoStudioProductionController } from './use-video-studio-production'
import { VideoStudioRenderSection } from './VideoStudioRenderSection'

export function VideoStudioProductionPanel({
  project,
  production,
  busy = false,
  onAutoGenerate
}: {
  project?: VideoStudioProject
  production: VideoStudioProductionController
  inspector?: VideoStudioInspectorController
  busy?: boolean
  onAutoGenerate?: (generation: VideoStudioGeneration) => void
}) {
  const t = useTranslate()
  const hfStatus = production.engines?.find((item) => item.engine === 'hyperframes')
  const engineReady = hfStatus?.available === true

  return (
    <section className="grid min-w-0 gap-4 rounded-md border border-border bg-card p-4">
      {hfStatus && !engineReady ? (
        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="warning">
              <AlertTriangle aria-hidden="true" className="size-3" />
              {t('videoStudio.toolsMissing', 'Tools required')}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground wrap-anywhere">{hfStatus.summary}</p>
        </div>
      ) : null}

      {production.error ? (
        <p role="alert" className="text-xs text-destructive wrap-anywhere">
          {production.error}
        </p>
      ) : null}

      <VideoStudioRenderSection
        project={project}
        production={production}
        engineReady={engineReady}
        busy={busy}
        onAutoGenerate={onAutoGenerate}
      />
    </section>
  )
}
