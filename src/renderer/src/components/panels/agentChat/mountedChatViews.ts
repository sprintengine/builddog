import { selectActiveWorkspaceId } from '../../../store/windowChatViews'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { PANEL_COMMAND_EVENT } from '../../../utils/panelCommands'
import { QUOTE_SELECTION_COMMAND, type SelectionAnchor, type SelectionCitation } from './quoteSelection'
import type { ChatExportAction } from '../../../../../shared/chat-export'

// Which mounted chat view answers a whole-window model-picker shortcut (see
// the effect inside AgentChatView). Mount order; the focused view wins.
export type MountedChatView = {
  workspaceId: string
  agentId?: string
  isFocused: () => boolean
  toggleModelPicker: () => void
  cycleEffort?: () => void
  /** One step up or down the effort levels (`chat.effort.raise` and `.lower`). */
  stepEffort?: (direction: -1 | 1) => void
  /** Open the permission mode menu, opening the model picker that holds it (`chat.permissionMode.open`). */
  openPermissionMenu?: () => void
  /** Send the first queued message now, as its row's Send now does (`chat.queued.sendNow`). */
  sendQueuedNow?: () => void
  /** Copy the chat's pull request number as "#123" (`chat.pullRequest.copyNumber`). */
  copyPullRequestNumber?: () => void
  resumeInTerminal?: () => void
  stepTurn?: (direction: -1 | 1) => void
  /** Play the conversation back from its first message (`chat.replay.start`). */
  startReplay?: () => void
  /** Quote the document's selection when it is in this view's transcript; whether it was. */
  quoteSelection?: () => boolean
  /** End the agent's process, keeping the conversation (`chat.restartSession`). */
  restartSession?: () => void
  /** Show the find bar and put the caret in it (`chat.find`). */
  openFind?: () => void
  /** Put the keyboard in the composer (`terminal.focus`, pressed from a terminal). */
  focusComposer?: () => void
  /** Set a quote into the composer where its caret is, and put the keyboard there. */
  insertQuote?: (text: string) => void
  /**
   * Cite a passage of a web page in the browser pane into the composer, and
   * open its comment editor under `anchor` (the words or the element on
   * screen), or over the composer when there is none.
   */
  insertPageQuote?: (citation: SelectionCitation, anchor: SelectionAnchor | null) => void
  /**
   * Set an extension's text into the composer as a quote where its caret is,
   * and put the keyboard there. False when it is too long, or there is no room.
   */
  insertExtensionQuote?: (text: string) => boolean
  /**
   * What a page quote for this chat needs to know once the chat is no longer
   * drawn: the number that its next quote takes, and whether its machine reads
   * a page quote's token.
   */
  quoteMemory?: () => ChatQuoteMemory
  /** Open the side question drawer (`chat.sideQuestion`); absent where the chat cannot answer one. */
  openSideQuestion?: () => void
  /** Start or stop dictation (`chat.dictate`), from its shortcut or the palette. */
  toggleDictation?: () => void
  /** The chat's session, started if it has none: what a message to one of its subagents goes through. */
  ensureSession?: () => Promise<string | null>
  /** Whether the conversation has a message in it yet: what Export chat offers itself on. */
  hasMessages?: () => boolean
  /** Export the conversation (`chat.export.*`); absent where the chat cannot be exported. */
  exportChat?: (action: ChatExportAction) => void
}
const mountedChatViews: MountedChatView[] = []

/** What a chat's view knew about its quotes when it was last drawn. */
export type ChatQuoteMemory = { nextNumber: number; browserQuotes: boolean }
const quoteMemories = new Map<string, ChatQuoteMemory>()
const chatKey = (workspaceId: string, agentId: string) => `${workspaceId}\0${agentId}`

/**
 * What the chat's view knew about its quotes when it was last drawn in this
 * window, or null when it has not been drawn since the app started. The sent,
 * queued and scheduled messages are read through the view, so a chat that is
 * not drawn has only this to number a page quote from.
 */
export function rememberedChatQuotes(workspaceId: string, agentId: string): ChatQuoteMemory | null {
  return quoteMemories.get(chatKey(workspaceId, agentId)) ?? null
}
export const MODEL_PICKER_TOGGLE_COMMAND = 'chat.modelPicker.toggle'
const CHAT_FIND_COMMAND = 'chat.find'
const RESUME_IN_TERMINAL_COMMAND = 'chat.resumeInTerminal'
const REPLAY_COMMAND = 'chat.replay.start'
const RESTART_SESSION_COMMAND = 'chat.restartSession'
export const SIDE_QUESTION_COMMAND = 'chat.sideQuestion'
export const DICTATE_COMMAND = 'chat.dictate'
export const PERMISSION_MENU_COMMAND = 'chat.permissionMode.open'
const EFFORT_RAISE_COMMAND = 'chat.effort.raise'
const EFFORT_LOWER_COMMAND = 'chat.effort.lower'
const QUEUED_SEND_NOW_COMMAND = 'chat.queued.sendNow'
const COPY_PULL_REQUEST_NUMBER_COMMAND = 'chat.pullRequest.copyNumber'
/** The palette's Export chat commands, by the export each asks for. */
export const CHAT_EXPORT_COMMANDS: Readonly<Record<string, ChatExportAction>> = {
  'chat.export.copy': 'copy',
  'chat.export.copyMarkdown': 'copy-markdown',
  'chat.export.pdf': 'pdf',
  'chat.export.docx': 'docx',
  'chat.export.markdown': 'markdown',
}

/**
 * Answer `chat.modelPicker.toggle` (⌘⇧M, or the palette row) with ONE chat
 * view: the one holding focus, failing that the most recently mounted view
 * in the active workspace — never every mounted view (background workspace
 * layers stay mounted). One module-level listener, installed while any view
 * is mounted, picks the responder and toggles it; the views never compare
 * closures, which is how the first cut of this silently answered nothing.
 * Returns the view that answered, or null.
 */
export function respondToModelPickerToggle(): MountedChatView | null {
  const activeWorkspaceId = selectActiveWorkspaceId(useWorkspaceStore.getState())
  const responder =
    mountedChatViews.find((view) => view.isFocused()) ??
    [...mountedChatViews].reverse().find((view) => view.workspaceId === activeWorkspaceId) ??
    null
  responder?.toggleModelPicker()
  return responder
}

function onModelPickerPanelCommand(event: Event): void {
  const detail = (event as CustomEvent<{ id?: string }>).detail
  if (detail?.id === MODEL_PICKER_TOGGLE_COMMAND) respondToModelPickerToggle()
  if (detail?.id === 'chat.effort.cycle') {
    const responder =
      mountedChatViews.find((view) => view.isFocused()) ??
      [...mountedChatViews]
        .reverse()
        .find((view) => view.workspaceId === selectActiveWorkspaceId(useWorkspaceStore.getState()))
    responder?.cycleEffort?.()
  }
  if (
    detail?.id === EFFORT_RAISE_COMMAND ||
    detail?.id === EFFORT_LOWER_COMMAND ||
    detail?.id === QUEUED_SEND_NOW_COMMAND ||
    detail?.id === COPY_PULL_REQUEST_NUMBER_COMMAND
  ) {
    const responder =
      mountedChatViews.find((view) => view.isFocused()) ??
      [...mountedChatViews]
        .reverse()
        .find((view) => view.workspaceId === selectActiveWorkspaceId(useWorkspaceStore.getState()))
    if (detail.id === EFFORT_RAISE_COMMAND) responder?.stepEffort?.(1)
    else if (detail.id === EFFORT_LOWER_COMMAND) responder?.stepEffort?.(-1)
    else if (detail.id === QUEUED_SEND_NOW_COMMAND) responder?.sendQueuedNow?.()
    else responder?.copyPullRequestNumber?.()
  }
  // The permission menu goes to the composer the keyboard is in, a chat's or
  // New chat's, as dictation does; failing that, a New chat in front, and
  // failing that, the active workspace's chat.
  if (detail?.id === PERMISSION_MENU_COMMAND) {
    const responder =
      mountedChatViews.find((view) => view.isFocused()) ??
      newChatComposers.find((composer) => composer.isFocused()) ??
      [...newChatComposers].reverse().find((composer) => composer.isShown()) ??
      [...mountedChatViews]
        .reverse()
        .find((view) => view.workspaceId === selectActiveWorkspaceId(useWorkspaceStore.getState()))
    responder?.openPermissionMenu?.()
  }
  if (detail?.id === RESUME_IN_TERMINAL_COMMAND) {
    const responder =
      mountedChatViews.find((view) => view.isFocused()) ??
      [...mountedChatViews]
        .reverse()
        .find((view) => view.workspaceId === selectActiveWorkspaceId(useWorkspaceStore.getState()))
    responder?.resumeInTerminal?.()
  }
  if (detail?.id === 'chat.turn.previous' || detail?.id === 'chat.turn.next') {
    const responder =
      mountedChatViews.find((view) => view.isFocused()) ??
      [...mountedChatViews]
        .reverse()
        .find((view) => view.workspaceId === selectActiveWorkspaceId(useWorkspaceStore.getState()))
    responder?.stepTurn?.(detail.id === 'chat.turn.previous' ? -1 : 1)
  }
  if (detail?.id === REPLAY_COMMAND) {
    const responder =
      mountedChatViews.find((view) => view.isFocused()) ??
      [...mountedChatViews]
        .reverse()
        .find((view) => view.workspaceId === selectActiveWorkspaceId(useWorkspaceStore.getState()))
    responder?.startReplay?.()
  }
  const exportAction = detail?.id ? CHAT_EXPORT_COMMANDS[detail.id] : undefined
  if (exportAction) {
    const responder =
      mountedChatViews.find((view) => view.isFocused()) ??
      [...mountedChatViews]
        .reverse()
        .find((view) => view.workspaceId === selectActiveWorkspaceId(useWorkspaceStore.getState()))
    responder?.exportChat?.(exportAction)
  }
  if (detail?.id === RESTART_SESSION_COMMAND) {
    const responder =
      mountedChatViews.find((view) => view.isFocused()) ??
      [...mountedChatViews]
        .reverse()
        .find((view) => view.workspaceId === selectActiveWorkspaceId(useWorkspaceStore.getState()))
    responder?.restartSession?.()
  }
  if (detail?.id === SIDE_QUESTION_COMMAND) {
    const responder =
      mountedChatViews.find((view) => view.isFocused()) ??
      [...mountedChatViews]
        .reverse()
        .find((view) => view.workspaceId === selectActiveWorkspaceId(useWorkspaceStore.getState()))
    responder?.openSideQuestion?.()
  }
  // Dictation goes to the composer that the keyboard is in, a chat's or New
  // chat's. Failing that, a New chat that is in front takes it, since it
  // covers the chat behind it; and failing that, the active workspace's chat.
  if (detail?.id === DICTATE_COMMAND) {
    const responder =
      mountedChatViews.find((view) => view.isFocused()) ??
      newChatComposers.find((composer) => composer.isFocused()) ??
      [...newChatComposers].reverse().find((composer) => composer.isShown()) ??
      [...mountedChatViews]
        .reverse()
        .find((view) => view.workspaceId === selectActiveWorkspaceId(useWorkspaceStore.getState()))
    responder?.toggleDictation?.()
  }
  // From the keyboard the shell only takes ⌘F inside a chat
  // (`shellTakesChordFrom`), so the focused view answers; from the palette,
  // which holds focus itself, the active workspace's chat does.
  if (detail?.id === CHAT_FIND_COMMAND) {
    const responder =
      mountedChatViews.find((view) => view.isFocused()) ??
      [...mountedChatViews]
        .reverse()
        .find((view) => view.workspaceId === selectActiveWorkspaceId(useWorkspaceStore.getState()))
    responder?.openFind?.()
  }
  // The view whose transcript holds the selection answers, whichever has focus.
  if (detail?.id === QUOTE_SELECTION_COMMAND) mountedChatViews.some((view) => view.quoteSelection?.() === true)
}

/** The panel commands are listened for while a chat view or a New chat composer is mounted. */
function listenWhileMounted(change: () => void): void {
  const before = mountedChatViews.length + newChatComposers.length > 0
  change()
  const after = mountedChatViews.length + newChatComposers.length > 0
  if (!before && after) window.addEventListener(PANEL_COMMAND_EVENT, onModelPickerPanelCommand)
  if (before && !after) window.removeEventListener(PANEL_COMMAND_EVENT, onModelPickerPanelCommand)
}

const mountWaiters = new Set<(entry: MountedChatView) => void>()
/** How long a chat that was just brought forward has to draw, in milliseconds. */
const MOUNT_WAIT_MS = 15_000

/** The chat's view, now or as soon as it is drawn; null when it is not drawn in time. */
export function whenChatViewMounted(workspaceId: string, agentId: string): Promise<MountedChatView | null> {
  const mounted = mountedChatViewFor(workspaceId, agentId)
  if (mounted) return Promise.resolve(mounted)
  return new Promise((resolve) => {
    const done = (view: MountedChatView | null) => {
      mountWaiters.delete(heard)
      clearTimeout(timer)
      resolve(view)
    }
    const heard = (entry: MountedChatView) => {
      if (entry.workspaceId === workspaceId && entry.agentId === agentId) done(entry)
    }
    const timer = setTimeout(() => done(null), MOUNT_WAIT_MS)
    mountWaiters.add(heard)
  })
}

/** Register a mounted chat view as a possible responder; returns the unregister. */
export function registerMountedChatView(entry: MountedChatView): () => void {
  listenWhileMounted(() => mountedChatViews.push(entry))
  for (const heard of [...mountWaiters]) heard(entry)
  return () => {
    if (entry.agentId && entry.quoteMemory)
      quoteMemories.set(chatKey(entry.workspaceId, entry.agentId), entry.quoteMemory())
    listenWhileMounted(() => {
      const index = mountedChatViews.indexOf(entry)
      if (index >= 0) mountedChatViews.splice(index, 1)
    })
  }
}

/**
 * A New chat composer (`agentComposer/NewAgentPanel.tsx`), which answers
 * `chat.dictate` as a chat's view does: there is no chat yet, but there is a
 * message box to dictate into.
 */
export type MountedNewChatComposer = {
  /** The keyboard is in it. */
  isFocused: () => boolean
  /** It is drawn in front: not under a door, nor in a workspace that is not shown. */
  isShown: () => boolean
  toggleDictation: () => void
  /** Open the permission mode menu, opening the model picker that holds it. */
  openPermissionMenu?: () => void
}

const newChatComposers: MountedNewChatComposer[] = []

/** Register a mounted New chat composer as a possible responder to `chat.dictate`; returns the unregister. */
export function registerNewChatComposer(entry: MountedNewChatComposer): () => void {
  listenWhileMounted(() => newChatComposers.push(entry))
  return () =>
    listenWhileMounted(() => {
      const index = newChatComposers.indexOf(entry)
      if (index >= 0) newChatComposers.splice(index, 1)
    })
}

/**
 * Put the keyboard in the composer of a workspace's chat: the one most
 * recently mounted there, as the other chat commands pick it. `showChat`
 * brings the chat's own tab forward first, since a terminal can share the
 * chat's tabset and cover it; the composer takes focus again once the tab has
 * drawn. Whether a view took it.
 */
export function focusChatComposer(workspaceId: string, showChat?: (agentId: string) => void): boolean {
  const view = [...mountedChatViews].reverse().find((entry) => entry.workspaceId === workspaceId && entry.focusComposer)
  if (!view?.focusComposer) return false
  if (view.agentId) showChat?.(view.agentId)
  view.focusComposer()
  requestAnimationFrame(() => view.focusComposer?.())
  return true
}

/** The mounted view of one chat, if this window draws it. */
export function mountedChatViewFor(workspaceId: string, agentId: string): MountedChatView | null {
  return mountedChatViews.find((view) => view.workspaceId === workspaceId && view.agentId === agentId) ?? null
}
