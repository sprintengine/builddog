import { chatViewOfWorkspace, workspaceIdsOfWindow } from '../../../store/windowChatViews'
import { layerChatAddressOf } from './chatMemory'
import { isSubagentRecord } from '../../../../../shared/agent-state'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { MAX_DRAFT_CHARS, composerDraftStore } from './draftStore'
import { showToast } from '../../../store/toastStore'
import { copy } from '../../../../../shared/copy'
import { mountedChatViewFor, rememberedChatQuotes } from './mountedChatViews'
import {
  insertQuoteIntoDraft,
  type SelectionAnchor,
  type SelectionCitation,
  type WrittenComment,
} from './quoteSelection'
import {
  QUOTE_TOKEN_MAX_CHARS,
  collectQuotes,
  nextQuoteNumber,
  pageQuoteAsMarkdown,
  quoteToken,
} from '../../../../../shared/chat-quotes'
import { readCoveringSubagentViews, readSubagentViews, subagentViewOwner } from './subagentViewStack'
import { readRemoteChats } from './remoteChatRegistry'

// A quote handed to a workspace's chat from somewhere else in the app (the
// diff viewer's "Add to chat", in this window or another): set into that
// chat's composer the way its own quote shortcut sets one.
//
// The chat drawn in this window takes it in its composer, at its caret, with
// the keyboard put there. One that is not drawn has it set into its saved
// draft, after whatever is there, and finds it when it is opened. Answers the
// agent that took it, or null when the workspace has no chat here.

/**
 * The chat in the workspace the quote should land in, among its agents a
 * conversation runs in: the one drawn here with the keyboard in it, else the
 * one drawn here, else the one the workspace last worked with
 * (`lastActiveAgentId`), else the first. A workspace with several chats is
 * rare, and the quote going to one the person is not looking at is the
 * mistake this order is there to avoid. A chat on a paired machine has no
 * record here, only the pane that holds it, and counts as one of them.
 */
function tabChatOf(workspaceId: string): string | null {
  const workspace = useWorkspaceStore.getState().workspaces.find((candidate) => candidate.id === workspaceId)
  const local = Object.entries(workspace?.agents ?? {})
    .filter(([, agent]) => agent.conversation && !isSubagentRecord(agent))
    .map(([agentId]) => agentId)
  const remote = readRemoteChats(workspaceId)
    .filter((entry) => !entry.subagentOf && !local.includes(entry.agentId))
    .map((entry) => entry.agentId)
  const chats = [...local, ...remote]
  if (chats.length <= 1) return chats[0] ?? null
  const drawn = chats.map((agentId) => mountedChatViewFor(workspaceId, agentId)).filter((view) => view !== null)
  const focused = drawn.find((view) => view.isFocused())
  if (focused?.agentId) return focused.agentId
  if (drawn[0]?.agentId) return drawn[0].agentId
  const last = workspace?.lastActiveAgentId
  if (last && chats.includes(last)) return last
  return chats[0]!
}

// The chat the person is looking at there: a sub-agent has no tab of its own to
// be found by, but when one is drawn in its parent's place the quote is for it,
// not for the parent hidden beneath it. One at its parent's right takes the
// quote while the keyboard is in it. A lane is part of the chat that holds it.
// A diff of one chat's own changes names that chat.
function chatAgentOf(workspaceId: string, named?: string): string | null {
  const tabChat = named ?? tabChatOf(workspaceId)
  if (!tabChat) return null
  const covering = readCoveringSubagentViews(workspaceId, tabChat).at(-1)
  if (covering) return subagentViewOwner(covering)
  const atRight = readSubagentViews(workspaceId, tabChat).at(-1)
  if (atRight?.kind === 'chat' && mountedChatViewFor(workspaceId, atRight.agentId)?.isFocused()) return atRight.agentId
  return tabChat
}

export function deliverQuoteToWorkspaceChat(
  workspaceId: string,
  text: string,
  chatAgentId?: string,
): string | null | false {
  if (!text.trim()) return null
  // A page quote from a browser tab out in a window of its own comes the way
  // the diff window's words do, as its token alone, and is cited as one.
  const page = loneQuoteToken(text)
  if (page) return deliverPageQuoteToWorkspaceChat(workspaceId, page.citation, null, page.written)
  const agentId = chatAgentOf(workspaceId, chatAgentId)
  if (!agentId) return null
  const view = mountedChatViewFor(workspaceId, agentId)
  if (view?.insertQuote) {
    view.insertQuote(text)
    return agentId
  }
  // No view open: into its draft, under the chat's address, for when it opens.
  // A pane in it following a paired desktop's chat files the draft under that chat.
  const pane = readRemoteChats(workspaceId).find((entry) => entry.agentId === agentId)?.key ?? null
  const chat = layerChatAddressOf(workspaceId, pane)
  if (!chat) return null
  const drafts = composerDraftStore().getState()
  const draft = drafts.read(chat, agentId)
  const next = insertQuoteIntoDraft(draft.text, text, draft.text.length)
  drafts.put(chat, agentId, { ...draft, text: next.text })
  return agentId
}

/** The page quote that `text` is, when it is one token and nothing else, as a citation. */
function loneQuoteToken(text: string): { citation: SelectionCitation; written?: WrittenComment } | null {
  const found = collectQuotes(text.trim())
  const only = found.length === 1 ? found[0] : undefined
  if (!only?.page || only.token !== text.trim()) return null
  const { turnId, quote, exact, prefix, suffix, page, comment } = only
  return {
    citation: { turnId, quote, exact, prefix, suffix, page },
    ...(comment ? { written: { comment, send: false } } : {}),
  }
}

/**
 * A passage of a web page in a workspace's browser pane, quoted into that
 * workspace's chat: the chat drawn here cites it at its caret, with its
 * number and what was `written` on it, or its comment editor. One that
 * is not drawn has its token set into its saved draft, for when it is opened.
 * The token is numbered after every quote that the chat held when it was last
 * drawn (its sent, queued and scheduled messages) and after the draft's own.
 * A chat on a paired machine takes the token only when that machine is known
 * to read it; otherwise it gets the page quote as a blockquote. Answers the
 * agent that took it, null when the workspace has no chat here, or false
 * when it does not fit, which has been said: what was written on it is then
 * nowhere but where it was written.
 */
export function deliverPageQuoteToWorkspaceChat(
  workspaceId: string,
  citation: SelectionCitation,
  anchor: SelectionAnchor | null,
  written?: WrittenComment,
): string | null | false {
  const agentId = chatAgentOf(workspaceId)
  if (!agentId) return null
  const view = mountedChatViewFor(workspaceId, agentId)
  if (view?.insertPageQuote) {
    return view.insertPageQuote(citation, anchor, written) ? agentId : false
  }
  const comment = written?.comment ?? ''
  const pane = readRemoteChats(workspaceId).find((entry) => entry.agentId === agentId)?.key ?? null
  const chat = layerChatAddressOf(workspaceId, pane)
  if (!chat) return null
  const drafts = composerDraftStore().getState()
  const draft = drafts.read(chat, agentId)
  const remembered = rememberedChatQuotes(workspaceId, agentId)
  // A machine that does not read a page quote's token would show the agent
  // its raw address, so a paired chat gets one only when its view has said
  // that it reads them.
  if (citation.page && !(remembered ? remembered.browserQuotes : pane === null)) {
    const markdown = pageQuoteAsMarkdown({ quote: citation.quote, comment, page: citation.page })
    const next = insertQuoteIntoDraft(draft.text, markdown, draft.text.length)
    // The draft store would cut a draft past its cap, and the quote with it.
    if (next.text.length > MAX_DRAFT_CHARS) return noRoomForTheQuote()
    drafts.put(chat, agentId, { ...draft, text: next.text })
    return agentId
  }
  const n = Math.max(remembered?.nextNumber ?? 1, nextQuoteNumber([draft.text]))
  const token = quoteToken({ ...citation, n, comment })
  const head = draft.text.replace(/\s+$/u, '')
  if (token.length > QUOTE_TOKEN_MAX_CHARS || head.length + token.length + 2 > MAX_DRAFT_CHARS)
    return noRoomForTheQuote()
  drafts.put(chat, agentId, { ...draft, text: `${head}${head ? ' ' : ''}${token} ` })
  return agentId
}

/** A quote that is too long for the draft is refused out loud, never cut. */
function noRoomForTheQuote(): false {
  showToast({
    tone: 'neutral',
    title: copy.panels.agentChat.useChatQuotes.selectionTooLongToQuote,
    description: copy.panels.agentChat.useChatQuotes.noRoomLeftInThe,
  })
  return false
}

/**
 * A workspace window's answer to the diff window's "Add to chat" (main's
 * `window:diff-to-chat`): take it when this window holds the workspace and
 * the workspace has a chat, bring that chat forward, and ack. Silence is the
 * refusal: main then asks the next window, and the diff window says nobody
 * took it when none does. The ack is the last thing, and only on the path
 * that set the quote into a composer. A chat that is there and has no room for
 * the quote acks with `noRoom`, so that what was written on it is kept where it
 * was written.
 */
export function answerDiffToChat(
  request: { requestId: string; workspaceId: string; text: string },
  windowId: string,
  ack: (requestId: string, noRoom?: true) => void,
): boolean {
  const state = useWorkspaceStore.getState()
  // A record's chat, or another machine's chat this desktop holds by address (a layer by its view's key).
  if (!chatViewOfWorkspace(state, request.workspaceId) && !state.workspaces.some((w) => w.id === request.workspaceId))
    return false
  // An unregistered window list (the single-window default) holds everything.
  const windowState = state.workspaceWindows.find((entry) => entry.id === windowId)
  if (windowState && !workspaceIdsOfWindow(state, windowState).includes(request.workspaceId)) return false
  const taken = deliverQuoteToWorkspaceChat(request.workspaceId, request.text)
  if (taken === null) return false
  if (taken === false) {
    ack(request.requestId, true)
    return true
  }
  state.setActiveWorkspaceForWindow(windowId, request.workspaceId)
  ack(request.requestId)
  return true
}
