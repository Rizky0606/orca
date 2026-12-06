import { Check, Clapperboard, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { VideoStudioProject } from '../../../../shared/video-studio/video-studio-project'

export function VideoStudioProjectList({
  projects,
  selectedId,
  onSelect,
  onDelete,
  busy,
  className
}: {
  projects: readonly VideoStudioProject[]
  selectedId: string | null
  onSelect: (id: string, trigger: HTMLButtonElement) => void
  onDelete?: (id: string) => void
  busy: boolean
  className?: string
}) {
  const t = useTranslate()
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const label = t('videoStudio.projects', 'Projects')
  return (
    <aside
      aria-label={label}
      className={cn(
        'flex min-h-0 min-w-0 flex-col @lg:w-60 @lg:shrink-0 @lg:border-r @lg:border-border',
        className
      )}
    >
      <div className="flex shrink-0 flex-col gap-2 px-3 pt-3 pb-2">
        <h2 className="px-2 text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
          {label}
        </h2>
      </div>
      <div className="scrollbar-sleek min-h-0 overflow-y-auto px-3 pb-3">
        <ul className="space-y-0.5">
          {projects.map((project) => {
            const selected = selectedId === project.id
            const confirming = confirmDeleteId === project.id
            return (
              <li key={project.id} className="group flex items-center gap-0.5">
                <button
                  type="button"
                  aria-current={selected ? 'true' : undefined}
                  data-current={selected ? 'true' : undefined}
                  disabled={busy}
                  onClick={(event) => {
                    setConfirmDeleteId(null)
                    onSelect(project.id, event.currentTarget)
                  }}
                  className={cn(
                    'flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50',
                    selected && 'bg-accent text-accent-foreground'
                  )}
                >
                  <Clapperboard
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="grid min-w-0 gap-0.5">
                    <span className="truncate text-sm">{project.title}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {project.aspectRatio} · {project.durationSeconds}s
                    </span>
                  </span>
                </button>
                {onDelete ? (
                  confirming ? (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={t('videoStudio.deleteProject', 'Delete project')}
                        onClick={() => {
                          setConfirmDeleteId(null)
                          onDelete(project.id)
                        }}
                        className="flex size-8 cursor-pointer items-center justify-center rounded-md text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                      >
                        <Check aria-hidden="true" className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={t('videoStudio.cancel', 'Cancel')}
                        onClick={() => setConfirmDeleteId(null)}
                        className="flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                      >
                        <X aria-hidden="true" className="size-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={t('videoStudio.deleteProject', 'Delete project')}
                      onClick={() => setConfirmDeleteId(project.id)}
                      className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-accent hover:text-destructive focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                    >
                      <Trash2 aria-hidden="true" className="size-3.5" />
                    </button>
                  )
                ) : null}
              </li>
            )
          })}
        </ul>
      </div>
    </aside>
  )
}
