import { translate } from '@/i18n/i18n'
import type { NativeChatComposerDraft } from '../../drafts/native-chat-composer-draft-storage'
import { nativeChatNoticeFromError } from '../controls/native-chat-composer-notice'
import { promptHasAttachmentReferences } from '../editor/native-chat-prompt-document'

export function nativeChatComposerToolInput(
  text: string,
  hasImages: boolean,
  draft: NativeChatComposerDraft
): { text: string; hasAttachments: boolean } {
  return {
    text,
    hasAttachments:
      hasImages ||
      promptHasAttachmentReferences(draft.document) ||
      Object.keys(draft.pastedTextFiles ?? {}).length > 0
  }
}

export function nativeChatComposerToolError(
  error: unknown
): ReturnType<typeof nativeChatNoticeFromError> {
  return nativeChatNoticeFromError(
    error,
    translate(
      'components.native-chat.composer.toolFailed',
      'The chat tool could not complete. Try again or choose Chat from Tools.'
    ),
    { localErrorIsOrcaWords: true }
  )
}
