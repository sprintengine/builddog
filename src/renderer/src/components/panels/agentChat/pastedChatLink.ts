import { parseChatLink } from '../../../../../../packages/studio-protocol/src/chat-link'
import { chatReferenceMarkdown } from '../../../../../shared/chat-reference'
import { linkedChatOf } from '../../workspace/otherMachines/listedChatAgents'

/**
 * What a paste of nothing but a chat's link types: the reference that dragging
 * the chat in types, so the message carries its title. Null for any other
 * paste, for a chat that no list has, and for a link to one agent's tab, which
 * a reference does not name.
 */
export function pastedChatReference(text: string): string | null {
  const link = parseChatLink(text.trim())
  if (!link?.environmentId || link.agentId) return null
  const chat = linkedChatOf(link)
  return chat && chatReferenceMarkdown(chat.title, { environmentId: link.environmentId, chatId: link.chatId })
}
