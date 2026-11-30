import type { RefObject } from 'react'
import { ArrowLeft, Globe } from 'lucide-react'
import NativeChatView from '@/components/native-chat/NativeChatView'
import { NativeChatSettingsButton } from '@/components/native-chat/appearance/NativeChatSettingsButton'
import { NativeChatComposerEditorOwner } from '@/components/native-chat/composer/editor/native-chat-composer-editor-owner'
import { NativeChatHostOutageOwner } from '@/components/native-chat/host-access/native-chat-host-outage-owner'
import { NativeChatPaneLifetime } from '@/components/native-chat/pane/ownership/native-chat-pane-lifetime'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { GeneralChatDeepResearchPanel } from './GeneralChatDeepResearchPanel'
import { GeneralChatSourcesPanel } from './GeneralChatSourcesPanel'
import { GeneralChatModeSwitcher } from './GeneralChatModeSwitcher'
import type { GeneralChatConversation } from './use-general-chat-controller'
import {
  useGeneralChatResearch,
  type GeneralChatResearchController
} from './use-general-chat-research'

export function GeneralChatTranscriptPane({
  conversation,
  target,
  hostId,
  pairingRevision,
  researchOverride,
  transcriptTitleId,
  transcriptTitleRef,
  backButtonRef,
  setupErrorBanner,
  onBack
}: {
  conversation: GeneralChatConversation
  target: RuntimeClientTarget
  hostId?: ExecutionHostId
  pairingRevision?: number
  researchOverride?: GeneralChatResearchController
  transcriptTitleId: string
  transcriptTitleRef: RefObject<HTMLHeadingElement | null>
  backButtonRef: RefObject<HTMLButtonElement | null>
  setupErrorBanner: React.ReactNode
  onBack: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const liveResearch = useGeneralChatResearch({
    sessionId: conversation.sessionId,
    agent: conversation.agent,
    target,
    hostId,
    pairingRevision,
    enabled: !researchOverride
  })
  const research = researchOverride ?? liveResearch
  const sourcesOpen = research.openPanel === 'sources'

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-labelledby={transcriptTitleId}>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3 @2xl:px-4">
        <Button
          ref={backButtonRef}
          type="button"
          size="sm"
          variant="ghost"
          className="@2xl:hidden"
          onClick={onBack}
        >
          <ArrowLeft aria-hidden="true" />
          {t('common.back', 'Back')}
        </Button>
        <h2
          id={transcriptTitleId}
          ref={transcriptTitleRef}
          tabIndex={-1}
          className="min-w-0 flex-1 truncate rounded-sm text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus:outline-none"
        >
          {conversation.title}
        </h2>
        <Button
          type="button"
          size="xs"
          variant={sourcesOpen ? 'secondary' : 'ghost'}
          aria-expanded={sourcesOpen}
          onClick={() => research.togglePanel('sources')}
        >
          <Globe aria-hidden="true" />
          {t('generalChat.sources.button', 'Sources')}
          {research.sources.length > 0 ? (
            <Badge variant="secondary">{research.sources.length}</Badge>
          ) : null}
        </Button>
        <NativeChatSettingsButton standalone />
      </header>

      {sourcesOpen ? (
        <GeneralChatSourcesPanel
          sources={research.sources}
          searching={research.searching}
          busyAction={research.busyAction}
          error={research.error}
          onSearch={research.searchWeb}
          onDeleteSource={research.deleteSource}
          onClearSources={research.clearSources}
          onHandoffToVideoStudio={() => research.handoffToVideoStudio()}
          onClose={() => research.togglePanel('sources')}
        />
      ) : null}

      {setupErrorBanner}

      <div className="min-h-0 flex-1">
        <NativeChatPaneLifetime isVisible>
          <NativeChatHostOutageOwner target={target}>
            <NativeChatComposerEditorOwner>
              <NativeChatView
                allowWorkspaceIndependentAttachments
                mode="structured"
                tabId={conversation.tabId}
                sessionId={conversation.sessionId}
                worktreeId={conversation.worktreeId}
                target={target}
                agent={conversation.agent}
                prepareTurn={research.prepareTurn}
                composerTools={(focusComposer) => (
                  <GeneralChatModeSwitcher
                    mode={research.mode}
                    onModeChange={research.setMode}
                    preparing={
                      research.preparing ||
                      research.searching ||
                      research.busyAction === 'start-research'
                    }
                    focusComposer={focusComposer}
                  />
                )}
                composerAccessory={<GeneralChatDeepResearchPanel research={research} />}
                isVisible
                isFocusedGroup
              />
            </NativeChatComposerEditorOwner>
          </NativeChatHostOutageOwner>
        </NativeChatPaneLifetime>
      </div>
    </section>
  )
}
