import { extensionQuoteToken } from '../../../../../shared/chat-quotes'
import { requestConversationItem } from '../../../utils/conversationHistoryNavigation'
import { mountedChatViewFor, whenChatViewMounted } from './mountedChatViews'
import { subagentInView, uncoverChat } from './subagentViewStack'
import { uncoverProjectChat } from '../../workspace/pane/projectSide'
import type { SurfaceChatQuoted, SurfaceChatShown } from '../../../../../../packages/surface-reader/src/session'

// What an extension's press does in a chat beyond bringing it to the front: it
// goes to a place in the chat, or puts a quote in its message box. `reach`
// brings the chat forward and answers the layer that this window shows it as,
// or null. From there every chat takes one path, whichever machine it is on,
// since its view and its composer are this window's.

type Reach = () => string | null | Promise<string | null>

/** Shows a chat, at `item` when one is named. */
export async function showInChat(reach: Reach, agentId: string, item: string | undefined): Promise<SurfaceChatShown> {
  const layerId = await reach()
  if (layerId === null) return false
  if (item === undefined) return true
  return (await requestConversationItem(layerId, agentId, item)) === 'missing' ? 'no-item' : true
}

/** Shows a chat with `text` as a quote in its message box. Text that is too long moves nothing. */
export async function quoteInChat(reach: Reach, agentId: string, text: string): Promise<SurfaceChatQuoted> {
  if (extensionQuoteToken(text, 1) === null) return 'too-long'
  const layerId = await reach()
  if (layerId === null) return false
  // The box is the chat's own, so a sub-agent drawn over the chat gives way to it, unless the quote is for that one.
  if (!subagentInView(layerId, agentId)) {
    uncoverChat(layerId, agentId)
    uncoverProjectChat(layerId)
  }
  await whenChatViewMounted(layerId, agentId)
  // A view that had to be drawn takes its draft and its composer in the render after it registers.
  await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
  const view = mountedChatViewFor(layerId, agentId)
  if (!view?.insertExtensionQuote) return false
  const inserted = view.insertExtensionQuote(text)
  return inserted === 'no-box' ? false : inserted || 'too-long'
}
