import { useId } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  ExternalLink,
  Pause,
  Play,
  Send,
  Square,
  Video
} from 'lucide-react'
import CommentMarkdown from '@/components/comment-markdown/CommentMarkdown'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  canCancelDeepResearch,
  canPauseDeepResearch,
  canResumeDeepResearch,
  isActiveDeepResearchStatus,
  type DeepResearchJob
} from '../../../../shared/general-chat/general-chat-contract'
import type { GeneralChatResearchController } from './use-general-chat-research'

function StepIcon({ status }: { status: DeepResearchJob['steps'][number]['status'] }) {
  if (status === 'completed') {
    return <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0 text-foreground" />
  }
  if (status === 'running') {
    return <LoadingSpinner className="size-3.5 shrink-0" />
  }
  return <Circle aria-hidden="true" className="size-3.5 shrink-0" />
}

export function GeneralChatDeepResearchPanel({
  research
}: {
  research: GeneralChatResearchController
}): React.JSX.Element | null {
  const t = useTranslate()
  const detailsId = useId()
  const { selectedJob: job, selectedCitations, busyAction } = research
  const starting = busyAction === 'start-research'
  if (!job && !starting) {
    return null
  }

  const heading = t('generalChat.research.heading', 'Deep Research')
  const expanded = research.openPanel === 'research' && !starting
  const statuses = {
    queued: t('generalChat.research.status.queued', 'Queued'),
    planning: t('generalChat.research.status.planning', 'Planning'),
    searching: t('generalChat.research.status.searching', 'Searching'),
    reading: t('generalChat.research.status.reading', 'Reading sources'),
    synthesizing: t('generalChat.research.status.synthesizing', 'Writing report'),
    paused: t('generalChat.research.status.paused', 'Paused'),
    completed: t('generalChat.research.status.completed', 'Report ready'),
    cancelled: t('generalChat.research.status.cancelled', 'Cancelled'),
    failed: t('generalChat.research.status.failed', 'Failed')
  }

  return (
    <div className="shrink-0 px-3 pt-2 sm:px-4">
      <section
        aria-label={heading}
        className="mx-auto w-full max-w-(--chat-content-max-width) rounded-xl border border-border bg-card text-card-foreground shadow-xs"
      >
        {starting ? (
          <div role="status" className="flex min-h-8 items-center gap-2 px-3 text-xs">
            <LoadingSpinner className="size-3.5" />
            {t('generalChat.research.starting', 'Starting Deep Research…')}
          </div>
        ) : job ? (
          <Button
            type="button"
            size="sm"
            variant="disclosure"
            className="w-full justify-start"
            aria-expanded={expanded}
            aria-controls={expanded ? detailsId : undefined}
            onClick={() => research.togglePanel('research')}
          >
            {expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
            <span className="shrink-0">{heading}</span>
            <span className="min-w-0 flex-1 truncate text-left font-normal text-muted-foreground">
              {job.topic}
            </span>
            <Badge role="status" variant="secondary">
              {isActiveDeepResearchStatus(job.status) ? (
                <LoadingSpinner className="size-3" />
              ) : null}
              {statuses[job.status]}
            </Badge>
          </Button>
        ) : null}

        {expanded && job ? (
          <div
            id={detailsId}
            tabIndex={0}
            role="region"
            aria-label={t('generalChat.research.details', 'Deep Research details')}
            className="scrollbar-sleek max-h-[40cqh] space-y-3 overflow-y-auto rounded-b-xl border-t border-border px-3 py-2.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              {research.jobs.length > 1 ? (
                <Select value={job.id} onValueChange={research.selectJob}>
                  <SelectTrigger
                    size="sm"
                    className="max-w-full min-w-0"
                    aria-label={t('generalChat.research.history', 'Research history')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    {research.jobs.map((entry) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        {entry.topic}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
              <p className="text-xs text-muted-foreground tabular-nums">
                {t(
                  'generalChat.research.metrics',
                  '{{queries}} queries · {{sources}} sources · {{pages}} pages read',
                  {
                    queries: job.queriesExecuted,
                    sources: job.sourcesCollected,
                    pages: job.pagesRead
                  }
                )}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                {canPauseDeepResearch(job.status) ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busyAction !== null}
                    onClick={() => void research.pauseJob(job.id)}
                  >
                    <Pause aria-hidden="true" />
                    {t('generalChat.research.pause', 'Pause')}
                  </Button>
                ) : null}
                {canResumeDeepResearch(job.status) ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busyAction !== null}
                    onClick={() => void research.resumeJob(job.id)}
                  >
                    <Play aria-hidden="true" />
                    {t('generalChat.research.resume', 'Resume')}
                  </Button>
                ) : null}
                {canCancelDeepResearch(job.status) ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={busyAction !== null}
                    onClick={() => void research.cancelJob(job.id)}
                  >
                    <Square aria-hidden="true" />
                    {t('common.cancel', 'Cancel')}
                  </Button>
                ) : null}
                {job.reportMarkdown ? (
                  <>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={busyAction !== null}
                      onClick={() => void research.sendReportToChat(job)}
                    >
                      <Send aria-hidden="true" />
                      {t('generalChat.research.sendToChat', 'Send to Chat')}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={busyAction !== null}
                      onClick={() => void research.handoffToVideoStudio(job)}
                    >
                      <Video aria-hidden="true" />
                      {t('generalChat.handoff.createVideo', 'Send to Video Studio')}
                    </Button>
                  </>
                ) : null}
              </div>
            </div>

            {research.error ? (
              <p role="alert" className="text-xs text-destructive">
                {research.error}
              </p>
            ) : null}
            {job.errorMessage ? (
              <p className="text-xs text-destructive">{job.errorMessage}</p>
            ) : null}

            {job.reportMarkdown ? (
              <CommentMarkdown content={job.reportMarkdown} variant="document" />
            ) : job.steps.length > 0 ? (
              <ul className="space-y-2">
                {job.steps.map((step) => (
                  <li
                    key={step.id}
                    className="flex items-start gap-2 text-xs text-muted-foreground"
                  >
                    <StepIcon status={step.status} />
                    <div className="min-w-0">
                      <p className="font-medium text-card-foreground">{step.title}</p>
                      <p className="text-2xs wrap-anywhere">{step.query}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}

            {selectedCitations.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {selectedCitations.map((citation) => (
                  <Button
                    key={citation.id}
                    asChild
                    size="xs"
                    variant="outline"
                    className="max-w-full min-w-0"
                  >
                    <a href={citation.url} target="_blank" rel="noreferrer noopener">
                      <span className="max-w-36 truncate">{citation.title}</span>
                      <ExternalLink aria-hidden="true" />
                    </a>
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  )
}
