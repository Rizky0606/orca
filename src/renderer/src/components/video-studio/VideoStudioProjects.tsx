import { ArrowLeft } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { VideoStudioGeneration } from '../../../../shared/video-studio/video-studio-generation-contract'
import { VideoStudioProductionPanel } from './VideoStudioProductionPanel'
import { VideoStudioProjectList } from './VideoStudioProjectList'
import type { useVideoStudioController } from './use-video-studio-controller'
import type { VideoStudioInspectorController } from './video-studio-inspector-types'
import type { VideoStudioProductionController } from './use-video-studio-production'

export function VideoStudioProjects({
  controller,
  production
}: {
  controller: ReturnType<typeof useVideoStudioController>
  production?: VideoStudioProductionController
  inspector?: VideoStudioInspectorController
  initialScriptView?: 'storyboard' | 'assets'
}) {
  const t = useTranslate()
  const { snapshot, loading, saving, error, projectId } = controller
  const [pane, setPane] = useState<'list' | 'detail' | null>(null)
  const invokingRow = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const detailTitleId = useId()
  const project = snapshot?.projects.find(({ id }) => id === projectId)
  const hasProjects = (snapshot?.projects.length ?? 0) > 0
  const showDetail = !hasProjects || (project !== undefined && pane !== 'list')

  function focusDetail() {
    requestAnimationFrame(() => heading.current?.focus())
  }

  function showList() {
    setPane('list')
    requestAnimationFrame(() => {
      const row = invokingRow.current
      if (row?.isConnected && !row.disabled) {
        row.focus()
      }
    })
  }

  function handleAutoGenerate(generation: VideoStudioGeneration) {
    if (!production) {
      return
    }
    const composition = production.composition
    const canReuseSelected =
      project !== undefined &&
      project.renders.length === 0 &&
      composition !== null &&
      ((!composition.entryExists && composition.files.length === 0) ||
        Boolean(composition.generationStages?.length))
    if (canReuseSelected) {
      production.startRender('delivery', { generate3d: true, generation }, project.id)
      return
    }
    void controller.createAutoProject().then((createdId) => {
      if (createdId) {
        setPane('detail')
        production.startRender('delivery', { generate3d: true, generation }, createdId)
      }
    })
  }

  if (!snapshot) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        {loading ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoadingSpinner className="size-4" />
            {t('videoStudio.loadingProjects', 'Loading projects…')}
          </p>
        ) : (
          <>
            {error ? (
              <p role="alert" className="max-w-sm text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <Button
              type="button"
              variant="outline"
              className="min-h-11 @lg:min-h-9"
              onClick={controller.retry}
            >
              {t('videoStudio.retry', 'Retry')}
            </Button>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" aria-busy={loading || saving}>
      {snapshot.invalidRecords > 0 ? (
        <p
          role="status"
          className="border-b border-border bg-card px-4 py-2 text-sm text-card-foreground"
        >
          {t(
            'videoStudio.invalidRecordsWarning',
            'Some project records could not be loaded ({{count}}). They remain in the catalog.',
            { count: snapshot.invalidRecords }
          )}
        </p>
      ) : null}
      {error ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
          <p role="alert" className="min-w-0 flex-1 text-sm text-destructive wrap-anywhere">
            {error}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 @lg:min-h-8"
            disabled={loading || saving}
            onClick={controller.retry}
          >
            {t('videoStudio.reload', 'Reload projects')}
          </Button>
        </div>
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1">
        {hasProjects ? (
          <VideoStudioProjectList
            className={cn('w-full @lg:flex', showDetail && 'hidden')}
            projects={snapshot.projects}
            selectedId={projectId}
            busy={loading || saving}
            onSelect={(id, trigger) => {
              invokingRow.current = trigger
              controller.selectProject(id)
              setPane('detail')
              focusDetail()
            }}
            onDelete={(id) => {
              void controller.deleteProject(id)
            }}
          />
        ) : null}
        <section
          aria-labelledby={detailTitleId}
          className={cn(
            'scrollbar-sleek min-w-0 flex-1 overflow-y-auto @lg:block',
            !showDetail && 'hidden'
          )}
        >
          <div className="mx-auto grid w-full max-w-2xl min-w-0 gap-5 p-4 @lg:p-6">
            <div className="grid min-w-0 gap-2">
              {hasProjects ? (
                <div className="@lg:hidden">
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11"
                    onClick={showList}
                    disabled={saving}
                  >
                    <ArrowLeft aria-hidden="true" />
                    {t('videoStudio.backToProjects', 'Back to projects')}
                  </Button>
                </div>
              ) : null}
              <h2
                ref={heading}
                tabIndex={-1}
                id={detailTitleId}
                className="text-lg font-semibold wrap-anywhere"
              >
                {project?.title ?? t('videoStudio.title', 'Video Studio')}
              </h2>
            </div>
            {production ? (
              <VideoStudioProductionPanel
                project={project}
                production={production}
                busy={loading || saving}
                onAutoGenerate={handleAutoGenerate}
              />
            ) : null}
          </div>
        </section>
      </div>
    </div>
  )
}
