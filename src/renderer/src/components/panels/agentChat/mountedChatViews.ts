import { selectActiveWorkspaceId } from '../../../store/windowChatViews'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { PANEL_COMMAND_EVENT } from '../../../utils/panelCommands'
import {
  QUOTE_SELECTION_COMMAND,
  type SelectionAnchor,
  type SelectionCitation,
  type WrittenComment,
} from './quoteSelection'
import { drawnForArtifactOnly, standsBeside } from './subagentViewStack'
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
  /** Put a character typed elsewhere into the composer; whether it took it. */
  takeTyping?: (event: KeyboardEvent) => boolean
  /**
   * Add words that were typed before the chat was drawn, and take the focus
   * with them when asked. Whether it took them: not while its box takes none.
   */
  takeWords?: (words: string, focus: boolean) => boolean
  /** The same for a paste, with what the event carried. */
  takePaste?: (data: DataTransfer | null) => boolean
  /** Set a quote into the composer where its caret is, and put the keyboard there. */
  insertQuote?: (text: string) => void
  /**
   * Cite a passage of a web page in the browser pane into the composer. With
   * nothing `written` on it yet, its comment editor opens under `anchor` (the
   * element on screen), or over the composer when there is none. False when it
   * is too long, or there is no room, which has been said.
   */
  insertPageQuote?: (citation: SelectionCitation, anchor: SelectionAnchor | null, written?: WrittenComment) => boolean
  /**
   * Set an extension's text into the composer as a quote where its caret is,
   * and put the keyboard there. False when it is too long, or there is no room.
   * `no-box` for a subagent that takes no message, whose composer is not drawn.
   */
  insertExtensionQuote?: (text: string) => boolean | 'no-box'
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
export const SIDE_QUESTION_COMMAND = 'chat.sideQuestion'
export const DICTATE_COMMAND = 'chat.dictate'
export const PERMISSION_MENU_COMMAND = 'chat.permissionMode.open'

/** What each command asks of the one chat view that answers it (`answeringView`). */
const VIEW_COMMANDS: Readonly<Partial<Record<string, (view: MountedChatView) => void>>> = {
  'chat.effort.cycle': (view) => view.cycleEffort?.(),
  'chat.effort.raise': (view) => view.stepEffort?.(1),
  'chat.effort.lower': (view) => view.stepEffort?.(-1),
  'chat.queued.sendNow': (view) => view.sendQueuedNow?.(),
  'chat.pullRequest.copyNumber': (view) => view.copyPullRequestNumber?.(),
  'chat.resumeInTerminal': (view) => view.resumeInTerminal?.(),
  'chat.turn.previous': (view) => view.stepTurn?.(-1),
  'chat.turn.next': (view) => view.stepTurn?.(1),
  'chat.replay.start': (view) => view.startReplay?.(),
  'chat.restartSession': (view) => view.restartSession?.(),
  [SIDE_QUESTION_COMMAND]: (view) => view.openSideQuestion?.(),
  // From the keyboard the shell only takes ⌘F inside a chat
  // (`shellTakesChordFrom`), so the focused view answers; from the palette,
  // which holds focus itself, the active workspace's chat does.
  'chat.find': (view) => view.openFind?.(),
  'chat.export.copy': (view) => view.exportChat?.('copy'),
  'chat.export.copyMarkdown': (view) => view.exportChat?.('copy-markdown'),
  'chat.export.pdf': (view) => view.exportChat?.('pdf'),
  'chat.export.docx': (view) => view.exportChat?.('docx'),
  'chat.export.markdown': (view) => view.exportChat?.('markdown'),
}

const focusedView = () => mountedChatViews.find((view) => view.isFocused())

/** The chat in the middle comes before a subagent at its right, which was drawn after it. */
const inMiddle = (view: MountedChatView) => !view.agentId || !standsBeside(view.workspaceId, view.agentId)

/** A subagent that is drawn out of sight for its artifact is no chat that a person has open. */
const isOpen = (view: MountedChatView) => !view.agentId || !drawnForArtifactOnly(view.workspaceId, view.agentId)

function activeWorkspaceView(): MountedChatView | undefined {
  const activeWorkspaceId = selectActiveWorkspaceId(useWorkspaceStore.getState())
  const views = mountedChatViews.filter((view) => view.workspaceId === activeWorkspaceId && isOpen(view))
  return views.findLast(inMiddle) ?? views.at(-1)
}

/**
 * The ONE chat view that answers a whole-window command: the one holding
 * focus, failing that the most recently mounted view in the active workspace
 * (of a chat and a subagent beside it, the chat),
 * never every mounted view (background workspace layers stay mounted). The
 * views never compare closures, which is how the first cut of this silently
 * answered nothing.
 */
const answeringView = () => focusedView() ?? activeWorkspaceView()

/**
 * The composer that dictation and the permission menu go to: the one that the
 * keyboard is in, a chat's or New chat's. Failing that, a New chat that is in
 * front takes it, since it covers the chat behind it; and failing that, the
 * active workspace's chat.
 */
const answeringComposer = () =>
  focusedView() ??
  newChatComposers.find((composer) => composer.isFocused()) ??
  newChatComposers.findLast((composer) => composer.isShown()) ??
  activeWorkspaceView()

/** Answer `chat.modelPicker.toggle` (⌘⇧M, or the palette row). Returns the view that answered, or null. */
export function respondToModelPickerToggle(): MountedChatView | null {
  const view = answeringView() ?? null
  view?.toggleModelPicker()
  return view
}

function onPanelCommand(event: Event): void {
  const id = (event as CustomEvent<{ id?: string }>).detail?.id
  if (!id) return
  if (id === MODEL_PICKER_TOGGLE_COMMAND) respondToModelPickerToggle()
  else if (id === PERMISSION_MENU_COMMAND) answeringComposer()?.openPermissionMenu?.()
  else if (id === DICTATE_COMMAND) answeringComposer()?.toggleDictation?.()
  // The view whose transcript holds the selection answers, whichever has focus.
  else if (id === QUOTE_SELECTION_COMMAND) mountedChatViews.some((view) => view.quoteSelection?.() === true)
  else {
    const view = answeringView()
    if (view) VIEW_COMMANDS[id]?.(view)
  }
}

/** Add a view or a composer; the panel commands are listened for while any is mounted. Returns the removal. */
function mount<T>(mounted: T[], entry: T): () => void {
  const anyMounted = () => mountedChatViews.length + newChatComposers.length > 0
  if (!anyMounted()) window.addEventListener(PANEL_COMMAND_EVENT, onPanelCommand)
  mounted.push(entry)
  return () => {
    const index = mounted.indexOf(entry)
    if (index < 0) return
    mounted.splice(index, 1)
    if (!anyMounted()) window.removeEventListener(PANEL_COMMAND_EVENT, onPanelCommand)
  }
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
  const unmount = mount(mountedChatViews, entry)
  for (const heard of [...mountWaiters]) heard(entry)
  return () => {
    if (entry.agentId && entry.quoteMemory)
      quoteMemories.set(chatKey(entry.workspaceId, entry.agentId), entry.quoteMemory())
    unmount()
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
  return mount(newChatComposers, entry)
}

/** The view of a workspace's chat that has a composer: the most recently mounted, the chat before a subagent beside it. */
export function openChatView(workspaceId: string): MountedChatView | undefined {
  const views = mountedChatViews.filter(
    (entry) => entry.workspaceId === workspaceId && entry.focusComposer && isOpen(entry),
  )
  return views.findLast(inMiddle) ?? views.at(-1)
}

/**
 * Put the keyboard in the composer of a workspace's chat: the one most
 * recently mounted there, as the other chat commands pick it. `showChat`
 * brings the chat's own tab forward first, since a terminal can share the
 * chat's tabset and cover it; the composer takes focus again once the tab has
 * drawn. Whether a view took it.
 */
export function focusChatComposer(workspaceId: string, showChat?: (agentId: string) => void): boolean {
  const view = openChatView(workspaceId)
  if (!view?.focusComposer) return false
  if (view.agentId) showChat?.(view.agentId)
  view.focusComposer()
  requestAnimationFrame(() => view.focusComposer?.())
  return true
}

/**
 * The chat that typing on a sidebar row goes to: the open one, unless a New
 * chat covers it, since the person would then be typing where they cannot see.
 */
const chatToTypeInto = () =>
  newChatComposers.some((composer) => composer.isShown()) ? undefined : activeWorkspaceView()

/** Put a character typed on a chat's row into the open chat's composer; whether it took it. */
export function typeIntoOpenChat(event: KeyboardEvent): boolean {
  return chatToTypeInto()?.takeTyping?.(event) ?? false
}

/** Hand a paste made on a chat's row to the open chat's composer; whether it took it. */
export function pasteIntoOpenChat(data: DataTransfer | null): boolean {
  return chatToTypeInto()?.takePaste?.(data) ?? false
}

/** The mounted view of one chat, if this window draws it. */
export function mountedChatViewFor(workspaceId: string, agentId: string): MountedChatView | null {
  return mountedChatViews.find((view) => view.workspaceId === workspaceId && view.agentId === agentId) ?? null
}
