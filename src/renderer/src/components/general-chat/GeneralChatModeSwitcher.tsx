import { Globe, MessageSquare, SlidersHorizontal, Sparkles } from 'lucide-react'
import { useNativeChatPickerFocusReturn } from '@/components/native-chat/composer/focus/native-chat-picker-focus-return'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import {
  GeneralChatModeSchema,
  type GeneralChatMode
} from '../../../../shared/general-chat/general-chat-contract'

export function GeneralChatModeSwitcher({
  mode,
  onModeChange,
  preparing,
  focusComposer
}: {
  mode: GeneralChatMode
  onModeChange: (mode: GeneralChatMode) => void
  preparing: boolean
  focusComposer: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { triggerRef, notePick, onInteractOutside, onCloseAutoFocus } =
    useNativeChatPickerFocusReturn(focusComposer)
  const tools = t('generalChat.mode.tools', 'Tools')
  const options = {
    auto: { label: t('generalChat.mode.auto', 'Auto'), Icon: SlidersHorizontal },
    normal: { label: t('generalChat.mode.chat', 'Chat'), Icon: MessageSquare },
    'web-search': { label: t('generalChat.mode.webSearch', 'Web Search'), Icon: Globe },
    'deep-research': { label: t('generalChat.mode.deepResearch', 'Deep Research'), Icon: Sparkles }
  }
  const { label, Icon } = options[mode]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          size="xs"
          variant={mode === 'auto' ? 'chat-tool' : 'secondary'}
          aria-label={t('generalChat.mode.selectedTool', 'Tools ({{tool}})', { tool: label })}
          disabled={preparing}
        >
          {preparing ? (
            <LoadingSpinner className="size-3.5" />
          ) : (
            <Icon aria-hidden="true" className="size-3.5" />
          )}
          <span data-composer-label>{label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        onInteractOutside={onInteractOutside}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DropdownMenuRadioGroup
          aria-label={tools}
          value={mode}
          onValueChange={(value) => onModeChange(GeneralChatModeSchema.parse(value))}
        >
          {GeneralChatModeSchema.options.map((id) => {
            const option = options[id]
            return (
              <DropdownMenuRadioItem
                key={id}
                value={id}
                textValue={option.label}
                onSelect={notePick}
              >
                <option.Icon aria-hidden="true" />
                <span className="flex flex-col">
                  {option.label}
                  {id === 'auto' ? (
                    <span className="max-w-48 text-xs whitespace-normal text-muted-foreground">
                      {t(
                        'generalChat.mode.autoDescription',
                        'May search the web or run Deep Research when requested.'
                      )}
                    </span>
                  ) : null}
                </span>
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
