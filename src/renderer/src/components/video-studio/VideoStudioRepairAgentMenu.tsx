import { useRef, useState } from 'react'
import { SubscribedAgentLaunchPickerMenu } from '@/components/agent/AgentLaunchPickerMenu'
import { useTabAgentMenuLaunch } from '@/components/agent/launch-menu/AgentMenuItems'
import { useNewTabAgentMenuRows } from '@/components/agent/launch-menu/use-new-tab-agent-menu-rows'
import { useAgentLaunchPickerInventorySource } from '@/components/agent/use-agent-launch-picker-inventory'
import { focusTerminalTabSurface } from '@/components/terminal-pane/input/focus/focus-terminal-tab-surface'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useAgentDetectionTargetForWorktree } from '@/lib/agent-session/launch/inventory/useAgentDetectionTarget'
import type {
  AgentPickerDraft,
  AgentPickerEntry
} from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { VideoStudioRepairWorkspace } from './video-studio-production-actions'

function RepairAgentChoices({
  workspace,
  prompt
}: {
  workspace: VideoStudioRepairWorkspace
  prompt: string
}) {
  const t = useTranslate()
  const [selectedAgent, selectAgent] = useState<AgentPickerEntry['agent']>()
  const { worktreeId, hostId } = workspace
  const detectionTarget = useAgentDetectionTargetForWorktree(worktreeId, hostId)
  const model = useNewTabAgentMenuRows(
    { workspace: { kind: 'folder', executionHostId: hostId } },
    true,
    detectionTarget
  )
  const inventory = useAgentLaunchPickerInventorySource(worktreeId, model, true, selectedAgent)
  const runLaunch = useTabAgentMenuLaunch({
    worktreeId,
    workspaceExecutionHostId: hostId,
    beforeSurfaceOpen: () => workspace.reveal(true),
    onFocusTerminal: focusTerminalTabSurface,
    promptDelivery: 'draft'
  })

  return model.state === 'loading' ? (
    <DropdownMenuLabel>
      {t('videoStudio.repairAgentsLoading', 'Finding agents on the project host…')}
    </DropdownMenuLabel>
  ) : (
    <SubscribedAgentLaunchPickerMenu
      model={model}
      inventory={inventory}
      onSelectAgent={selectAgent}
      runLaunch={(row, draft, entry) => {
        if (row.executionHostId && row.executionHostId !== hostId) {
          return false
        }
        const selection: AgentPickerDraft = draft ?? {
          agent: row.agent,
          surface: row.kind === 'chat' ? 'chat' : 'terminal',
          choices: {}
        }
        return runLaunch(
          row,
          { ...selection, prompt: [prompt, selection.prompt?.trim()].filter(Boolean).join('\n\n') },
          entry
        )
      }}
    />
  )
}

export function VideoStudioRepairAgentMenu({
  prepare,
  getPrompt
}: {
  prepare: () => Promise<VideoStudioRepairWorkspace>
  getPrompt: () => string
}) {
  const t = useTranslate()
  const opening = useRef(0)
  const [target, setTarget] = useState<VideoStudioRepairWorkspace | 'failed' | null>(null)
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        const attempt = ++opening.current
        setTarget(null)
        if (open) {
          void prepare().then(
            (workspace) => {
              if (attempt === opening.current) {
                setTarget(workspace)
              }
            },
            () => {
              if (attempt === opening.current) {
                setTarget('failed')
              }
            }
          )
        }
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="min-h-11 justify-self-start @lg:min-h-8"
        >
          {t('videoStudio.prepareAiRepair', 'Prepare AI repair')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80 max-w-[calc(100vw-1rem)]">
        <DropdownMenuLabel>
          {t(
            'videoStudio.repairDraftHint',
            'Choose an agent and model. Review the repair draft in the session before sending it.'
          )}
        </DropdownMenuLabel>
        {target === 'failed' ? (
          <DropdownMenuLabel role="alert">
            {t('videoStudio.repairWorkspaceUnavailable', 'Could not open the project workspace.')}
          </DropdownMenuLabel>
        ) : target ? (
          <RepairAgentChoices workspace={target} prompt={getPrompt()} />
        ) : (
          <DropdownMenuLabel role="status">
            {t('videoStudio.repairWorkspaceLoading', 'Preparing the project workspace…')}
          </DropdownMenuLabel>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
