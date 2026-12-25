import type { ChatView } from '../../../../../shared/chat-views'
import { copy } from '../../../../../shared/copy'
import { errorMessage } from '../../../../../shared/errors'

// Move to New Window for a chat opened by its address (another machine's):
// the registry opens the chat in a window being made now, and the native
// window is made beside it. A window that could not be made must not strand
// the chat in a registry window nothing shows: the chat goes back to the
// window it was asked from, and that window shows what it showed before.

type Chat = Pick<ChatView, 'chatId' | 'route' | 'environmentId'>

export type ChatInNewWindowDeps = {
  /** The window Move to New Window was asked from. */
  sourceWindowId: string
  /** The primary window, which the chat goes back to when the source window is gone from the registry. */
  primaryWindowId: string
  /** Whether the registry still knows a window. */
  windowKnown: (windowId: string) => boolean
  /** The agent the new window brings to the front once the chat is drawn there. */
  revealAgent?: { agentId: string; name: string }
  /** Keep the source window open while the move runs: it may get its chat back (`holdWindowOpenWhile`). */
  holdSourceOpen: <T>(work: () => Promise<T>) => Promise<T>
  /** The id the new window takes. */
  newWindowId: string
  registerWindow: (windowId: string) => void
  /** `chat_view.open`: the layer the chat is in that window once it lands, else null. */
  openChatInWindow: (
    windowId: string,
    chat: Chat,
    options: { activate?: boolean; newWindow?: true; revealAgent?: { agentId: string; name: string } },
  ) => Promise<string | null>
  createWindow: (windowId: string) => Promise<{ ok: true } | { ok: false; message: string }>
  /** Bring back what the source window had in front. */
  restoreSourceActive: () => void
  reportFailure: (message: string) => void
}

/** The chat's layer in the new window, or null when the window could not be made (the chat is back where it was). */
export function openChatInNewWindow(chat: Chat, deps: ChatInNewWindowDeps): Promise<string | null> {
  return deps.holdSourceOpen(() => moveToNewWindow(chat, deps))
}

async function moveToNewWindow(chat: Chat, deps: ChatInNewWindowDeps): Promise<string | null> {
  deps.registerWindow(deps.newWindowId)
  const opening = deps.openChatInWindow(deps.newWindowId, chat, {
    activate: true,
    newWindow: true,
    ...(deps.revealAgent ? { revealAgent: deps.revealAgent } : {}),
  })
  const made = await deps.createWindow(deps.newWindowId).catch((error: unknown) => ({
    ok: false as const,
    message: errorMessage(error),
  }))
  const landed = await opening
  if (made.ok) return landed
  // Back in the window it was asked from, which is still open (it held off
  // closing while this ran): behind what it showed, or, when the registry
  // dropped it as its only chat left, made again there in front. Only if that
  // fails, the primary window. The registry drops the new window once its chat
  // has left it.
  if (landed !== null) {
    const sourceKnown = deps.windowKnown(deps.sourceWindowId)
    const returned =
      (await deps.openChatInWindow(
        deps.sourceWindowId,
        chat,
        sourceKnown ? { activate: false } : { activate: true, newWindow: true },
      )) ?? (await deps.openChatInWindow(deps.primaryWindowId, chat, { activate: true }))
    deps.reportFailure(
      returned === null ? copy.workspace.manager.chatInNewWindow.theChatCouldNotBe(made.message) : made.message,
    )
  } else deps.reportFailure(made.message)
  deps.restoreSourceActive()
  return null
}
