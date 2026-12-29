import { parseChatLink } from '../../../../../../packages/studio-protocol/src/chat-link'
import { chatReferenceMarkdown } from '../../../../../shared/chat-reference'
import { keptGlanceTitle } from './chatGlances'
import { linkedChatOf } from '../../workspace/otherMachines/listedChatAgents'

/**
 * What a paste of nothing but a chat's link types: the reference that dragging
 * the chat in types, so the message carries its title. Null for any other
 * paste, for a chat that no list has, for a link to one agent's tab, which a
 * reference does not name, and for a sub-agent whose name is not known yet. Null too inside a link's `(…)` or code, where the
 * address is what is wanted: `before` is the draft up to the paste.
 */
export function pastedChatReference(text: string, before: string): string | null {
  if (/[(<`]$/u.test(before)) return null
  const link = parseChatLink(text.trim())
  if (!link?.environmentId) return null
  const { environmentId, chatId, agentId, under } = link
  if (agentId) {
    const title = under ? keptGlanceTitle(link) : null
    return title && chatReferenceMarkdown(title, { environmentId, chatId }, { agentId, under: under! })
  }
  const chat = linkedChatOf(link)
  return chat && chatReferenceMarkdown(chat.title, { environmentId, chatId })
}
