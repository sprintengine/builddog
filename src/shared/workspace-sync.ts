import type {
  AgentCli,
  AgentId,
  AgentState,
  Workspace,
  WorkspaceId,
  WorkspaceWindowId,
  WorkspaceWindowState,
} from './workspace'
import { normalizeFolderKey } from './project-hue'
import { workspaceProjectRootOf } from './worktree-paths'
import {
  formatEnvironmentRoute,
  isEnvironmentId,
  parseEnvironmentRoute,
} from '../../packages/studio-protocol/src/environment'
import {
  chatViewKeyOf,
  EMPTY_CHAT_VIEW_LAYOUT,
  isOwnChatView,
  isWaitingChatViewKey,
  viewIsOfRecord,
  waitingChatViewKey,
  type ChatView,
  type ChatViewAddressing,
  type ChatViewArrangement,
  type ChatViewKey,
} from './chat-views'

export type WindowPlacement = Pick<WorkspaceWindowState, 'bounds' | 'isMaximized' | 'displayId'>

export type WorkspaceSyncCommand =
  | {
      type: 'workspace_window.set_active'
      payload: { windowId: WorkspaceWindowId; chat: ChatViewKey | null }
    }
  | {
      type: 'workspace.move_to_window'
      payload: {
        chat: ChatViewKey
        fromWindowId: WorkspaceWindowId | null
        toWindowId: WorkspaceWindowId
        makeActive: boolean
      }
    }
  | {
      type: 'workspace_window.update_placement'
      payload: WindowPlacement & { windowId: WorkspaceWindowId }
    }
  | {
      type: 'workspace_window.close'
      payload: { windowId: WorkspaceWindowId; fallbackWindowId: WorkspaceWindowId }
    }
  | {
      type: 'workspace.created'
      payload: {
        /**
         * This Studio's new record. It may still carry the arrangement it was
         * made with (a layout, pane tabs, module state): the registry takes
         * that out into the chat's view, so a create queued by an older
         * window is still good.
         */
        workspace: Workspace & Partial<ChatViewArrangement>
        windowId: WorkspaceWindowId
        insert: { kind: 'folder_head'; folderPath: string | null }
        /**
         * False when the workspace joins its window without being brought to
         * the front: a chat nobody asked to look at right now, like a
         * scheduled run. Absent, the new workspace becomes the active one, as
         * every create did before this field existed.
         */
        activate?: false
      }
    }
  | {
      type: 'agent_terminal.assign_session'
      payload: {
        workspaceId: WorkspaceId
        agentId: AgentId
        sessionId: string
        cli: AgentCli
      }
    }
  | {
      type: 'agent_terminal.update_launch_state'
      payload: {
        workspaceId: WorkspaceId
        agentId: AgentId
        cliSessionId?: string | null
        cliStartRequested?: boolean
        cliHasLaunched?: boolean
        cliOnboardingPromptSent?: boolean
        cliResumeAvailable?: boolean
      }
    }
  // Registry-domain edits. Main owns the record; a renderer applies
  // optimistically and asks, and main decides. One command per user-editable
  // fact, so two concurrent edits to different fields never contend — a rename
  // in one window and a layout drag in another both land.
  //
  // `editedAt` is stamped by the ORIGINATING window at the moment of the user
  // gesture, never on arrival in main: a stamp assigned on arrival would make
  // ordering depend on IPC latency, which is exactly the bug per-field
  // last-write-wins exists to prevent.
  | {
      type: 'workspace.rename'
      payload: { workspaceId: WorkspaceId; name: string; titleLocked?: boolean; editedAt: number }
    }
  | {
      type: 'workspace.update_layout'
      payload: { chat: ChatViewKey; layoutModel: ChatView['layoutModel']; editedAt: number }
    }
  | {
      type: 'workspace.update_fields'
      payload: { workspaceId: WorkspaceId; patch: WorkspaceFieldsPatch; editedAt: number }
    }
  | {
      type: 'workspace.update_agent'
      payload: {
        workspaceId: WorkspaceId
        agentId: AgentId
        /**
         * `null` removes the agent from the roster. In a patch, a field set to
         * `null` clears it: the wire is JSON, which drops a field set to
         * `undefined`, so a sender spells a clear with `agentPatchForWire`.
         */
        patch: Partial<AgentState> | null
        configEditedAt: number
      }
    }
  | {
      type: 'workspace.remove'
      payload: { workspaceId: WorkspaceId }
    }
  // A route answered with its environment id: every view waiting on it is
  // given its address. Safe twice; nothing waits the second time.
  | {
      type: 'chat_view.place'
      payload: { route: string; environmentId: string }
    }
  // Open a chat in a window by its address: the view of it, made with an
  // empty layout the window fills when there is none, joins `windowId` (and
  // leaves any other window: a view is in one window), in front when
  // `activate`. `chat` names the address (`environmentId` and `chatId`, with
  // the route it is reached by), or for a chat whose machine has not said its
  // id, the route and chat id it waits on; a null route is this Studio's own.
  // The registry makes the view, so every window learns the same one.
  | {
      type: 'chat_view.open'
      payload: {
        chat: Pick<ChatView, 'chatId' | 'route' | 'environmentId'>
        windowId: WorkspaceWindowId
        activate: boolean
        /**
         * `windowId` is a window being made now (Move to New Window): the
         * registry makes it. Without it, an open into a window the registry
         * does not know (one closed meanwhile) is refused.
         */
        newWindow?: true
        /** An agent to bring to the front once the view is drawn, by the window it opens in. */
        revealAgent?: { agentId: string; name: string }
      }
    }
  // Take a chat's view out of its window, and so out of the registry: every
  // view is in one window. Its arrangement goes with it; opening the chat
  // again makes a new view, laid out from its conversations.
  | {
      type: 'chat_view.close'
      payload: { chat: ChatViewKey }
    }
  // A machine was forgotten on purpose (an SSH machine removed, a container
  // deleted, a pairing undone): its views go, and every window lets go of
  // what it keeps of the chats of `environmentIds`, the Studios that route
  // reached, as its owner named them before the removal. Sent by the route's
  // owner once the removal went, whoever asked for it. A distribution turned
  // off is not forgotten: its views wait, as an unreachable machine's do.
  // Never sent because a route dropped out of a list, which a failed listing
  // would do.
  | {
      type: 'chat_view.forget'
      payload: { route: string; environmentIds?: string[]; removalId?: string }
    }

/**
 * The activity clocks a record carries — the person's last keystroke, the
 * person's last submitted message, the agent's last turn end, and the last
 * time a person had the chat on screen — only ever move forward, and every
 * window learns them from the same sessions. So a patch may only ADVANCE
 * them: main's reducer and the renderer's inbound paths both keep the later
 * value, and an older reading from a lagging window can never roll a
 * persisted clock back.
 *
 * `lastVisitedAt` is written by every device that shows the chat — this
 * desktop's windows, a phone, another desktop — and a visit stamped on a
 * clock running slightly behind must not undo one stamped a moment earlier
 * somewhere else, so it is monotonic for the same reason the others are.
 * Mark unread is the one exception, and says so: it moves the visit clock
 * back together with a newer `visitRewoundAt`, itself monotonic, and only a
 * patch carrying one may lower it (`visitRewindApplies`).
 */
export const MONOTONIC_WORKSPACE_CLOCKS = [
  'lastTerminalActivityAt',
  'lastUserMessageAt',
  'lastTurnEndedAt',
  'lastVisitedAt',
  'visitRewoundAt',
] as const

/** True unless writing `value` into `key` would roll an activity clock back. */
export function workspaceFieldMayApply(record: Record<string, unknown>, key: string, value: unknown): boolean {
  if (!(MONOTONIC_WORKSPACE_CLOCKS as readonly string[]).includes(key)) return true
  const current = record[key]
  return typeof current !== 'number' || (typeof value === 'number' && value >= current)
}

const finiteClock = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/**
 * Whether `incoming` moves the visit clock back on purpose: it carries a Mark
 * unread (`visitRewoundAt`) newer than the one `record` has seen, and a
 * `lastVisitedAt` that is a time, so that time is taken even when it is
 * earlier. Never a clear: a rewind with no time to go back to (null, NaN, a
 * string) rewinds nothing. The rewind is ordered by its own stamp, so a
 * lagging reading — of the clock before the rewind, or of an older rewind —
 * still cannot undo a later one. Only main's Mark unread writes the stamp
 * (`workspace-sync-service.ts`'s `rewindVisit`); no window's patch may carry it.
 */
export function visitRewindApplies(
  record: Readonly<Record<string, unknown>>,
  incoming: Readonly<Record<string, unknown>>,
): boolean {
  const rewoundAt = incoming['visitRewoundAt']
  if (!finiteClock(rewoundAt) || !finiteClock(incoming['lastVisitedAt'])) return false
  const current = record['visitRewoundAt']
  return typeof current !== 'number' || rewoundAt > current
}

/**
 * Apply a field patch in place. The one implementation of the patch contract
 * — absent key = no opinion, explicit null = cleared, a clock only advances,
 * the visit clock goes back only by Mark unread — shared by main's reducer and
 * the renderer's inbound path, so the two can never disagree about what a
 * patch did.
 */
export function applyWorkspaceFieldsPatch(record: Record<string, unknown>, patch: WorkspaceFieldsPatch): void {
  const rewinds = visitRewindApplies(record, patch)
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (!(rewinds && key === 'lastVisitedAt') && !workspaceFieldMayApply(record, key, value)) continue
    record[key] = value
  }
}

/**
 * Mark unread's answer (`conversation.mark_unread`, and a window's row menu):
 * the visit clock as it now stands, or why nothing was marked.
 */
export type WorkspaceMarkUnreadResult =
  { ok: true; workspaceId: string; lastVisitedAt: number } | { ok: false; code: string; message: string }

/**
 * The registry fields a user edits through `workspace.update_fields`. An absent
 * key means "this window has no opinion" and never clears main's copy; an
 * explicit `null` is a tombstone meaning "the user cleared this".
 */
export type WorkspaceFieldsPatch = {
  folderPath?: string | null
  folderMissing?: boolean
  settledAt?: number | null
  settledOverride?: Workspace['settledOverride']
  autoSettleEnabled?: boolean | null
  autoCompactEnabled?: boolean | null
  snoozedUntil?: number | null
  highlight?: Workspace['highlight'] | null
  worktree?: Workspace['worktree']
  lastTerminalActivityAt?: number | null
  lastUserMessageAt?: number | null
  lastTurnEndedAt?: number | null
  lastVisitedAt?: number | null
  /**
   * Mark unread: written with the `lastVisitedAt` it lowers
   * (`visitRewindApplies`), and only by main's own command for it; a window's
   * `workspace.update_fields` carrying it is refused.
   */
  visitRewoundAt?: number
}

export type WorkspaceSyncEventType =
  | 'workspace_window.active_changed'
  | 'workspace.moved_to_window'
  | 'workspace_window.placement_updated'
  | 'workspace_window.closed'
  | 'workspace.created'
  | 'agent_terminal.session_assigned'
  | 'agent_terminal.launch_state_updated'
  | 'workspace.renamed'
  | 'workspace.layout_updated'
  | 'workspace.fields_updated'
  | 'workspace.agents_updated'
  | 'workspace.removed'
  | 'chat_view.placed'
  | 'chat_view.forgotten'
  | 'chat_view.opened'
  | 'chat_view.closed'

// The closed event extends the close command payload with the ids the service
// actually routed to the fallback window. The source renderer already knows the
// closing window's membership, but receiving renderers do not necessarily have
// the closing window's full record, so the moved ids travel with the event.
type WorkspaceWindowClosedEventPayload = Extract<
  WorkspaceSyncCommand,
  { type: 'workspace_window.close' }
>['payload'] & { movedChats: ChatViewKey[] }

// The broadcast session_assigned event extends the command with resume
// capabilities the main process resolves from the plugin registry (the
// authoritative manifest source). The applier stores these instead of
// re-deriving resume behavior from `cli`, so a new CLI resumes purely by
// declaring its manifest capabilities. See agent-cli-resume.ts.
type AgentTerminalSessionAssignedEventPayload = Extract<
  WorkspaceSyncCommand,
  { type: 'agent_terminal.assign_session' }
>['payload'] & { cliResumeAvailable: boolean; cliUsesStableSessionId: boolean }

export type WorkspaceSyncEvent =
  | WorkspaceSyncBaseEvent<
      'workspace_window.active_changed',
      Extract<WorkspaceSyncCommand, { type: 'workspace_window.set_active' }>['payload']
    >
  | WorkspaceSyncBaseEvent<
      'workspace.moved_to_window',
      Extract<WorkspaceSyncCommand, { type: 'workspace.move_to_window' }>['payload']
    >
  | WorkspaceSyncBaseEvent<
      'workspace_window.placement_updated',
      Extract<WorkspaceSyncCommand, { type: 'workspace_window.update_placement' }>['payload']
    >
  | WorkspaceSyncBaseEvent<'workspace_window.closed', WorkspaceWindowClosedEventPayload>
  | WorkspaceSyncBaseEvent<'workspace.created', WorkspaceCreatedEventPayload>
  | WorkspaceSyncBaseEvent<'agent_terminal.session_assigned', AgentTerminalSessionAssignedEventPayload>
  | WorkspaceSyncBaseEvent<
      'agent_terminal.launch_state_updated',
      Extract<WorkspaceSyncCommand, { type: 'agent_terminal.update_launch_state' }>['payload']
    >
  | WorkspaceSyncBaseEvent<'workspace.renamed', Extract<WorkspaceSyncCommand, { type: 'workspace.rename' }>['payload']>
  | WorkspaceSyncBaseEvent<
      'workspace.layout_updated',
      Extract<WorkspaceSyncCommand, { type: 'workspace.update_layout' }>['payload']
    >
  | WorkspaceSyncBaseEvent<
      'workspace.fields_updated',
      Extract<WorkspaceSyncCommand, { type: 'workspace.update_fields' }>['payload']
    >
  | WorkspaceSyncBaseEvent<
      'workspace.agents_updated',
      Extract<WorkspaceSyncCommand, { type: 'workspace.update_agent' }>['payload']
    >
  | WorkspaceSyncBaseEvent<
      'workspace.removed',
      {
        workspaceId: WorkspaceId
        removedAt: number
        /** The views that went with the record, which no record left names (`chatViewsDroppedWith`). */
        droppedChats: ChatViewKey[]
      }
    >
  | WorkspaceSyncBaseEvent<'chat_view.placed', ChatViewsPlacedEventPayload>
  | WorkspaceSyncBaseEvent<
      'chat_view.forgotten',
      Extract<WorkspaceSyncCommand, { type: 'chat_view.forget' }>['payload']
    >
  | WorkspaceSyncBaseEvent<'chat_view.opened', ChatViewOpenedEventPayload>
  | WorkspaceSyncBaseEvent<'chat_view.closed', Extract<WorkspaceSyncCommand, { type: 'chat_view.close' }>['payload']>

/**
 * A place as every window applies it: what the registry decided, so no
 * window ranks two views of one address by its own idea of which window was
 * in front (`chatViewPlacement`).
 */
export type ChatViewsPlacedEventPayload = Extract<WorkspaceSyncCommand, { type: 'chat_view.place' }>['payload'] &
  ChatViewPlacement

/** An open as every window applies it: the view the registry made or found, and where it goes. */
export type ChatViewOpenedEventPayload = {
  view: ChatView
  windowId: WorkspaceWindowId
  activate: boolean
  /** The agent the window it opens in brings to the front (the renderer that asked may be another window's). */
  revealAgent?: { agentId: string; name: string }
}

/**
 * A create as every window applies it: the record without its arrangement,
 * and the view of its chat the registry made, which joins `windowId`. No view
 * for a copy of a chat another machine made on its own (a schedule's run
 * there): it is kept, and no window holds it until one opens it.
 */
export type WorkspaceCreatedEventPayload = Omit<
  Extract<WorkspaceSyncCommand, { type: 'workspace.created' }>['payload'],
  'workspace'
> & { workspace: Workspace; view: ChatView | null }

type WorkspaceSyncBaseEvent<Type extends WorkspaceSyncEventType, Payload> = {
  id: string
  type: Type
  sourceWindowId: WorkspaceWindowId
  sequence: number
  createdAt: number
  payload: Payload
}

export type WorkspaceSyncState = {
  workspaces: Workspace[]
  /** How this desktop arranges each chat a window holds, by key (`shared/chat-views.ts`). */
  chatViews: ChatView[]
  /** The chat shown last, in whichever window. */
  activeChat: ChatViewKey | null
  workspaceWindows: WorkspaceWindowState[]
  primaryWorkspaceWindowId: WorkspaceWindowId
  lastAppliedWorkspaceSyncSequence: number
}

/** The part of the state that arranges views in windows, which a window's own store holds too. */
export type ViewArrangementState = Pick<
  WorkspaceSyncState,
  'chatViews' | 'workspaceWindows' | 'activeChat' | 'primaryWorkspaceWindowId'
>

export type WorkspaceSyncSnapshot = {
  sequence: number
  state: Omit<WorkspaceSyncState, 'lastAppliedWorkspaceSyncSequence'> & {
    /**
     * The Studios machines' removals took, with when (`chat_view.forget`): a
     * window starting or reconnecting lets go of what it keeps of their chats
     * if it has not yet.
     */
    removedEnvironments?: Array<{ environmentId: string; removedAt: number }>
  }
}

export type WorkspaceSyncCommandResult =
  | { ok: true; event: WorkspaceSyncEvent; snapshot?: WorkspaceSyncSnapshot }
  | { ok: false; reason: string; message: string; snapshot?: WorkspaceSyncSnapshot }

export type WorkspaceSyncApplyResult =
  | { status: 'applied'; state: WorkspaceSyncState; event: WorkspaceSyncEvent }
  | { status: 'ignored'; state: WorkspaceSyncState; event: WorkspaceSyncEvent; reason: 'duplicate_or_stale' }
  | {
      status: 'sequence_gap'
      state: WorkspaceSyncState
      event: WorkspaceSyncEvent
      expectedSequence: number
      receivedSequence: number
    }

export function applyWorkspaceSyncEvent(
  state: WorkspaceSyncState,
  event: WorkspaceSyncEvent,
): WorkspaceSyncApplyResult {
  const expectedSequence = state.lastAppliedWorkspaceSyncSequence + 1
  if (event.sequence <= state.lastAppliedWorkspaceSyncSequence) {
    return { status: 'ignored', state, event, reason: 'duplicate_or_stale' }
  }
  if (event.sequence !== expectedSequence) {
    return {
      status: 'sequence_gap',
      state,
      event,
      expectedSequence,
      receivedSequence: event.sequence,
    }
  }

  const next = cloneSyncState(state)
  applyWorkspaceSyncEventInPlace(next, event)
  next.lastAppliedWorkspaceSyncSequence = event.sequence
  return { status: 'applied', state: next, event }
}

export function applyWorkspaceSyncSnapshot(
  state: WorkspaceSyncState,
  snapshot: WorkspaceSyncSnapshot,
): WorkspaceSyncState {
  if (snapshot.sequence <= state.lastAppliedWorkspaceSyncSequence) return state
  return {
    ...cloneSyncState({
      ...snapshot.state,
      lastAppliedWorkspaceSyncSequence: snapshot.sequence,
    }),
  }
}

function applyWorkspaceSyncEventInPlace(state: WorkspaceSyncState, event: WorkspaceSyncEvent): void {
  switch (event.type) {
    case 'workspace_window.active_changed':
      setActiveChatForWindow(state, event.payload.windowId, event.payload.chat, event.createdAt)
      break
    case 'workspace.moved_to_window':
      moveWorkspaceToWindow(state, event.payload, event.createdAt)
      break
    case 'workspace_window.placement_updated':
      updateWorkspaceWindowPlacement(state, event.payload, event.createdAt)
      break
    case 'workspace_window.closed':
      closeWorkspaceWindow(state, event.payload.windowId, event.payload.fallbackWindowId, event.createdAt)
      break
    case 'workspace.created':
      addCreatedWorkspace(
        state,
        event.payload.workspace,
        event.payload.view,
        event.payload.windowId,
        event.payload.insert.folderPath,
        event.createdAt,
        event.payload.activate !== false,
      )
      break
    case 'agent_terminal.session_assigned':
      assignAgentTerminalSession(state, event.payload)
      break
    case 'agent_terminal.launch_state_updated':
      updateAgentTerminalLaunchState(state, event.payload)
      break
    case 'workspace.renamed':
      applyWorkspaceRename(state, event.payload)
      break
    case 'workspace.layout_updated':
      applyWorkspaceLayout(state, event.payload)
      break
    case 'workspace.fields_updated':
      applyWorkspaceFields(state, event.payload)
      break
    case 'workspace.agents_updated':
      applyWorkspaceAgentPatch(state, event.payload)
      break
    case 'workspace.removed':
      removeWorkspaceFromState(state, event.payload.workspaceId, event.payload.droppedChats, event.createdAt)
      break
    case 'chat_view.placed':
      applyChatViewPlacement(state, event.payload, event.createdAt)
      break
    case 'chat_view.forgotten':
      forgetChatViews(state, event.payload.route, event.createdAt)
      break
    case 'chat_view.opened':
      openChatView(state, event.payload, event.createdAt)
      break
    case 'chat_view.closed':
      closeChatView(state, event.payload.chat, event.createdAt)
      break
  }
}

function findWorkspace(state: WorkspaceSyncState, workspaceId: WorkspaceId): Workspace | undefined {
  return state.workspaces.find((candidate) => candidate.id === workspaceId)
}

function applyWorkspaceRename(
  state: WorkspaceSyncState,
  payload: Extract<WorkspaceSyncCommand, { type: 'workspace.rename' }>['payload'],
): void {
  const workspace = findWorkspace(state, payload.workspaceId)
  if (!workspace) return
  workspace.name = payload.name
  // `titleLocked` travels with the winning name: the lock is what makes the name
  // stop moving, so a rename that landed without it would let the next prompt
  // auto-title over the user's choice.
  if (payload.titleLocked !== undefined) workspace.titleLocked = payload.titleLocked
}

function applyWorkspaceLayout(
  state: WorkspaceSyncState,
  payload: Extract<WorkspaceSyncCommand, { type: 'workspace.update_layout' }>['payload'],
): void {
  const view = findChatView(state, payload.chat)
  if (!view) return
  view.layoutModel = payload.layoutModel
  view.layoutEditedAt = payload.editedAt
}

export function findChatView(state: Pick<WorkspaceSyncState, 'chatViews'>, key: ChatViewKey): ChatView | undefined {
  return state.chatViews.find((view) => view.key === key)
}

/** The window holding `key`, if any. */
export function windowHoldingChat(
  state: Pick<WorkspaceSyncState, 'workspaceWindows'>,
  key: ChatViewKey,
): WorkspaceWindowState | undefined {
  return state.workspaceWindows.find((windowState) => windowState.chats.includes(key))
}

/**
 * The views of the chat a record here stands for (one, but while an old
 * waiting view of it is still kept). With `addressing`, by address
 * (`viewIsOfRecord`).
 */
export function chatViewsOfRecord(
  state: Pick<WorkspaceSyncState, 'chatViews'>,
  record: Pick<Workspace, 'id'>,
  addressing?: ChatViewAddressing,
): ChatView[] {
  return state.chatViews.filter((view) => viewIsOfRecord(view, record, addressing))
}

/**
 * The records this Studio holds that a window shows: the record behind each
 * window's active view and the top-level active one, by this Studio's own
 * views (`isOwnChatView`). Readers that keep a chat working while it is on screen
 * (settling, the worktree pool) ask this.
 */
export function shownWorkspaceIds(
  state: Pick<WorkspaceSyncState, 'chatViews' | 'workspaceWindows' | 'activeChat'>,
): Set<WorkspaceId> {
  const shown = new Set<WorkspaceId>()
  for (const key of [state.activeChat, ...state.workspaceWindows.map((windowState) => windowState.activeChat)]) {
    if (!key) continue
    const view = findChatView(state, key)
    if (view && isOwnChatView(view)) shown.add(view.chatId)
  }
  return shown
}

/**
 * The other Studios' chats that some window has in front, by chat id, for
 * each route that they are reached by. A desktop tells each server that it
 * owns which of that server's chats are on screen, since the server holds no
 * windows of its own to know.
 */
export function shownChatIdsByRoute(
  state: Pick<WorkspaceSyncState, 'chatViews' | 'workspaceWindows' | 'activeChat'>,
): Map<string, Set<string>> {
  const shown = new Map<string, Set<string>>()
  for (const key of [state.activeChat, ...state.workspaceWindows.map((windowState) => windowState.activeChat)]) {
    if (!key) continue
    const view = findChatView(state, key)
    if (!view || view.route === null) continue
    const route = canonicalRoute(view.route)
    const ids = shown.get(route) ?? new Set<string>()
    ids.add(view.chatId)
    shown.set(route, ids)
  }
  return shown
}

/** A route as `formatEnvironmentRoute` writes it, so that two spellings of one route match. */
export function canonicalRoute(route: string): string {
  const parsed = parseEnvironmentRoute(route)
  return parsed ? formatEnvironmentRoute(parsed) : route
}

/** This Studio's own chats its windows hold, by chat id, in window order (the desktop's focus hint). */
export function ownChatIdsHeld(state: Pick<WorkspaceSyncState, 'chatViews' | 'workspaceWindows'>): WorkspaceId[] {
  const ids: WorkspaceId[] = []
  for (const windowState of state.workspaceWindows) {
    for (const key of windowState.chats) {
      const view = findChatView(state, key)
      if (view && isOwnChatView(view) && !ids.includes(view.chatId)) ids.push(view.chatId)
    }
  }
  return ids
}

/** The window holding the view of the chat a record here stands for, if any. */
export function windowOfRecord(
  state: Pick<WorkspaceSyncState, 'chatViews' | 'workspaceWindows'>,
  record: Pick<Workspace, 'id'>,
  addressing?: ChatViewAddressing,
): WorkspaceWindowState | undefined {
  for (const view of chatViewsOfRecord(state, record, addressing)) {
    const holder = windowHoldingChat(state, view.key)
    if (holder) return holder
  }
  return undefined
}

/**
 * Where one of two views (or two records) of one address sits: what design
 * section 2.5 ranks them by, as format 9 did.
 */
export type DuplicatePlace = {
  /** Its window's `lastFocusedAt`. */
  focusedAt: number
  /** Whether it is its window's active chat. */
  active: boolean
  /** Its position in its window. */
  indexInWindow: number
  /** Its position among the views (or records). */
  order: number
}

/**
 * Whether `a` keeps the address over `b`: the one in the window focused most
 * recently; then the one that is its window's active chat; then the earlier
 * in its window; then the earlier one. Deterministic, so a rerun picks the
 * same. One rule for placing views and for a hydrate (format 9 keeps its own
 * frozen copy).
 */
export function keepsAddressOver(a: DuplicatePlace, b: DuplicatePlace): boolean {
  if (a.focusedAt !== b.focusedAt) return a.focusedAt > b.focusedAt
  if (a.active !== b.active) return a.active
  if (a.indexInWindow !== b.indexInWindow) return a.indexInWindow < b.indexInWindow
  return a.order < b.order
}

/** The place of `key` in the windows: the first window listing it, else the primary, where a view in none goes. */
export function duplicatePlaceOf(
  state: Pick<WorkspaceSyncState, 'workspaceWindows' | 'primaryWorkspaceWindowId'>,
  key: ChatViewKey,
  order: number,
): DuplicatePlace & { windowId: string } {
  const holder =
    state.workspaceWindows.find((windowState) => windowState.chats.includes(key)) ??
    state.workspaceWindows.find((windowState) => windowState.id === state.primaryWorkspaceWindowId)
  const index = holder ? holder.chats.indexOf(key) : -1
  return {
    windowId: holder?.id ?? state.primaryWorkspaceWindowId,
    focusedAt: holder?.lastFocusedAt ?? 0,
    active: holder !== undefined && holder.activeChat === key,
    indexInWindow: index === -1 ? Number.MAX_SAFE_INTEGER : index,
    order,
  }
}

/**
 * What a place does, as the registry decides it: for each key that changes,
 * the address it comes to and whether its view is the one kept there (the
 * other is a second view of that address, and goes), and the kept views as
 * they are after.
 */
export type ChatViewPlacement = {
  becomes: Record<ChatViewKey, { address: ChatViewKey; kept: boolean }>
  views: ChatView[]
}

/**
 * A route answered with its id: each view waiting on it is given its address.
 * Where that address is already a view's (another record of the same chat),
 * the two are one view: the one `keepsAddressOver` ranks first keeps its
 * arrangement and its place in its window, and the other's tab goes from its
 * window. Only the registry ranks; its event carries the outcome.
 */
export function chatViewPlacement(
  state: ViewArrangementState,
  route: string,
  environmentId: string,
): ChatViewPlacement {
  const renamed = new Map<ChatViewKey, ChatViewKey>()
  for (const view of state.chatViews) {
    if (view.environmentId !== null || view.route !== route) continue
    const key = chatViewKeyOf({ ...view, environmentId })
    if (isWaitingChatViewKey(key)) continue
    renamed.set(view.key, key)
  }
  const becomes: ChatViewPlacement['becomes'] = {}
  const views: ChatView[] = []
  if (renamed.size === 0) return { becomes, views }
  // The views that end at each address: one already there, and each renamed to it.
  const targets = new Set(renamed.values())
  const claimants = new Map<ChatViewKey, { view: ChatView; place: DuplicatePlace }[]>()
  for (const [order, view] of state.chatViews.entries()) {
    if (!renamed.has(view.key) && !targets.has(view.key)) continue
    const address = renamed.get(view.key) ?? view.key
    claimants.set(address, [
      ...(claimants.get(address) ?? []),
      { view, place: duplicatePlaceOf(state, view.key, order) },
    ])
  }
  for (const [address, entries] of claimants) {
    let kept = entries[0]!
    for (const entry of entries.slice(1)) if (keepsAddressOver(entry.place, kept.place)) kept = entry
    for (const entry of entries) becomes[entry.view.key] = { address, kept: entry === kept }
    views.push({ ...cloneChatView(kept.view), key: address, environmentId })
  }
  return { becomes, views }
}

/**
 * Apply a place as the registry decided it (`chatViewPlacement`): each kept
 * view renamed to its address, each other one dropped, in the views and in
 * every window, in its place. A window keeps what it holds of a kept view
 * (its panels); one it did not have comes from the event. A window whose
 * active tab went takes the kept view when it holds it, else its first chat.
 */
export function applyChatViewPlacement(
  state: ViewArrangementState,
  placement: ChatViewPlacement & { environmentId: string },
  timestamp: number,
): void {
  const { becomes, views, environmentId } = placement
  if (Object.keys(becomes).length === 0) return
  const change = (key: ChatViewKey) => (Object.hasOwn(becomes, key) ? becomes[key] : undefined)
  const next = (key: ChatViewKey): ChatViewKey | null => {
    const changed = change(key)
    if (!changed) return key
    return changed.kept ? changed.address : null
  }
  const present = new Set<ChatViewKey>()
  state.chatViews = state.chatViews.flatMap((view) => {
    const key = next(view.key)
    if (key === null || present.has(key)) return []
    present.add(key)
    return [key === view.key ? view : { ...view, key, environmentId }]
  })
  for (const view of views) if (!present.has(view.key)) state.chatViews.push(cloneChatView(view))
  for (const windowState of state.workspaceWindows) {
    const active = windowState.activeChat
    windowState.chats = windowState.chats.flatMap((key) => {
      const renamed = next(key)
      return renamed === null ? [] : [renamed]
    })
    const changed = active === null ? undefined : change(active)
    if (!changed) continue
    windowState.activeChat = windowState.chats.includes(changed.address)
      ? changed.address
      : (windowState.chats[0] ?? null)
  }
  const topChanged = state.activeChat === null ? undefined : change(state.activeChat)
  if (topChanged) state.activeChat = topChanged.address
  // A detached window left with no chat goes, as one whose last chat moved
  // out does; its window closes itself (`windowLeftEmpty`).
  normalizeWorkspaceAssignments(state, timestamp)
}

/**
 * The view a `chat_view.open` opens: the one at the chat's address (its own,
 * or the id its route answered as by `addressing`), else the one waiting on
 * its route, else a new one with an empty layout, which the window fills.
 */
export function chatViewToOpen(
  state: Pick<WorkspaceSyncState, 'chatViews'>,
  chat: Pick<ChatView, 'chatId' | 'route' | 'environmentId'>,
  addressing: ChatViewAddressing,
): ChatView {
  const answered =
    chat.route === null
      ? addressing.ownEnvironmentId()
      : (chat.environmentId ?? addressing.environmentOfRoute(chat.route))
  const environmentId = answered !== null && isEnvironmentId(answered) ? answered : null
  const key = chatViewKeyOf({ chatId: chat.chatId, route: chat.route, environmentId })
  const held =
    findChatView(state, key) ??
    state.chatViews.find(
      (view) => view.environmentId === null && view.route === chat.route && view.chatId === chat.chatId,
    )
  if (held) return held
  return {
    key,
    chatId: chat.chatId,
    route: chat.route,
    environmentId,
    layoutModel: EMPTY_CHAT_VIEW_LAYOUT,
    layoutEditedAt: 0,
  }
}

/**
 * Open a view in a window: added when no view has its key, taken out of any
 * other window, put last in `windowId` (made when it is not there yet), and
 * in front there when `activate`.
 */
export function openChatView(
  state: ViewArrangementState,
  payload: ChatViewOpenedEventPayload,
  timestamp: number,
): void {
  const { view, windowId, activate } = payload
  if (!findChatView(state, view.key)) state.chatViews.push(cloneChatView(view))
  const target = ensureWorkspaceWindow(state, windowId, undefined, timestamp)
  for (const windowState of state.workspaceWindows) {
    if (windowState === target || !windowState.chats.includes(view.key)) continue
    windowState.chats = windowState.chats.filter((key) => key !== view.key)
    if (windowState.activeChat === view.key) windowState.activeChat = windowState.chats[0] ?? null
  }
  if (!target.chats.includes(view.key)) target.chats.push(view.key)
  if (activate) {
    target.activeChat = view.key
    target.lastFocusedAt = timestamp
    state.activeChat = view.key
  } else if (!target.activeChat) {
    target.activeChat = view.key
  }
  normalizeWorkspaceAssignments(state, timestamp)
}

/**
 * Take a view out: from the views and from its window. A window whose active
 * chat it was shows its first chat; a detached window left with none goes,
 * as one whose last chat moved out does.
 */
export function closeChatView(state: ViewArrangementState, key: ChatViewKey, timestamp: number): void {
  if (!findChatView(state, key)) return
  state.chatViews = state.chatViews.filter((view) => view.key !== key)
  for (const windowState of state.workspaceWindows) {
    if (!windowState.chats.includes(key)) continue
    windowState.chats = windowState.chats.filter((candidate) => candidate !== key)
    if (windowState.activeChat === key) windowState.activeChat = windowState.chats[0] ?? null
  }
  if (state.activeChat === key) state.activeChat = null
  normalizeWorkspaceAssignments(state, timestamp)
}

/** Why a command's view key reaches no view (`resolveChatViewKey`). */
export type ChatViewKeyRefusal = 'unknown_chat_view' | 'ambiguous_chat_view'

/**
 * The view a window's command means by `key`. A window may name a view by a
 * key the registry has since changed before it heard of the change: a waiting
 * key the view was placed away from (or merged into another route's view of
 * the same chat), or the address it guessed for a view that still waits here
 * (its route answered in the window's list first). Every view the key could
 * mean is a candidate: the view at the key itself, the views waiting on that
 * route and chat, and the view it was placed or merged into. A command acts
 * only on a candidate the command's window holds, and only when exactly one
 * is: it never acts on another window's view of the same chat. `anyWindow`
 * (a close of a chat deleted on its machine) lets the view at the key itself
 * be closed from any window.
 */
export function resolveChatViewKey(
  state: Pick<WorkspaceSyncState, 'chatViews' | 'workspaceWindows'>,
  key: ChatViewKey,
  addressing: ChatViewAddressing,
  sourceWindowId: string,
  options: { anyWindow?: boolean } = {},
): { ok: true; key: ChatViewKey } | { ok: false; reason: ChatViewKeyRefusal } {
  if (options.anyWindow && findChatView(state, key)) return { ok: true, key }
  const answered = (route: string | null): string | null => {
    const id = route === null ? addressing.ownEnvironmentId() : addressing.environmentOfRoute(route)
    return id !== null && isEnvironmentId(id) ? id : null
  }
  const candidates = new Set<ChatViewKey>()
  if (findChatView(state, key)) candidates.add(key)
  const waiting = parseWaitingChatViewKey(key)
  if (waiting) {
    // Placed since: a view keeps the route and chat id it waited on.
    for (const view of state.chatViews)
      if (view.environmentId !== null && waitingChatViewKey(view.route, view.chatId) === key) candidates.add(view.key)
    // Merged since into a view another route made: the chat's address, once its route has answered.
    const environmentId = answered(waiting.route)
    if (environmentId !== null) {
      const address = chatViewKeyOf({ chatId: waiting.chatId, route: waiting.route, environmentId })
      if (findChatView(state, address)) candidates.add(address)
    }
  } else {
    // Still waiting here, on a route that answered as the address's environment.
    for (const view of state.chatViews) {
      if (view.environmentId !== null) continue
      const environmentId = answered(view.route)
      if (environmentId !== null && chatViewKeyOf({ ...view, environmentId }) === key) candidates.add(view.key)
    }
  }
  const held = state.workspaceWindows.find((windowState) => windowState.id === sourceWindowId)?.chats ?? []
  const own = [...candidates].filter((candidate) => held.includes(candidate))
  if (own.length === 1) return { ok: true, key: own[0]! }
  return { ok: false, reason: own.length > 1 ? 'ambiguous_chat_view' : 'unknown_chat_view' }
}

/** The route and chat id a waiting key waits on; null for a key that is not one. */
function parseWaitingChatViewKey(key: ChatViewKey): { route: string | null; chatId: string } | null {
  if (!isWaitingChatViewKey(key)) return null
  const rest = key.slice('waiting:'.length)
  const bar = rest.indexOf('|')
  if (bar === -1) return null
  return { route: bar === 0 ? null : rest.slice(0, bar), chatId: rest.slice(bar + 1) }
}

export function forgetChatViews(state: ViewArrangementState, route: string, timestamp: number): void {
  state.chatViews = state.chatViews.filter((view) => view.route !== route)
  normalizeWorkspaceAssignments(state, timestamp)
}

function applyWorkspaceFields(
  state: WorkspaceSyncState,
  payload: Extract<WorkspaceSyncCommand, { type: 'workspace.update_fields' }>['payload'],
): void {
  const workspace = findWorkspace(state, payload.workspaceId)
  if (!workspace) return
  applyWorkspaceFieldsPatch(workspace as Record<string, unknown>, payload.patch)
}

function applyWorkspaceAgentPatch(
  state: WorkspaceSyncState,
  payload: Extract<WorkspaceSyncCommand, { type: 'workspace.update_agent' }>['payload'],
): void {
  const workspace = findWorkspace(state, payload.workspaceId)
  if (!workspace) return
  if (payload.patch === null) {
    const { [payload.agentId]: _removed, ...rest } = workspace.agents
    workspace.agents = rest
    return
  }
  const agent = findOrCreateAgent(state, payload.workspaceId, payload.agentId)
  if (!agent) return
  applyAgentPatch(agent, payload.patch)
  agent.configEditedAt = payload.configEditedAt
}

/**
 * An agent patch as it travels: each field cleared with `undefined` spelled
 * `null`, which JSON keeps. Without it a clear never reaches the registry, and
 * the stale value comes back with the next snapshot (a restart, a reconnect).
 */
export function agentPatchForWire(patch: Partial<AgentState>): Partial<AgentState> {
  const wire: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(patch)) wire[key] = value === undefined ? null : value
  return wire as Partial<AgentState>
}

/** Apply an agent patch to an agent record: a field `null` or `undefined` in it is cleared. */
export function applyAgentPatch(agent: AgentState, patch: Partial<AgentState>): void {
  const record = agent as unknown as Record<string, unknown>
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined) delete record[key]
    else record[key] = value
  }
}

// The views that go with a removed record are the registry's to name (it
// knows which route answered as which environment), so every window drops
// exactly those (`droppedChats`, `chatViewsDroppedWith`).
function removeWorkspaceFromState(
  state: WorkspaceSyncState,
  workspaceId: WorkspaceId,
  droppedChats: readonly ChatViewKey[],
  timestamp: number,
): void {
  state.workspaces = state.workspaces.filter((candidate) => candidate.id !== workspaceId)
  if (droppedChats.length > 0) state.chatViews = state.chatViews.filter((view) => !droppedChats.includes(view.key))
  normalizeWorkspaceAssignments(state, timestamp)
}

/**
 * The views that go with removed records: each of their chats' views that no
 * record still here names (by address with `addressing`). Call after taking
 * the records out of `state.workspaces`.
 */
export function chatViewsDroppedWith(
  state: Pick<WorkspaceSyncState, 'workspaces' | 'chatViews'>,
  removed: readonly Pick<Workspace, 'id'>[],
  addressing?: ChatViewAddressing,
): ChatViewKey[] {
  const gone = new Set<ChatViewKey>()
  for (const record of removed) {
    for (const view of chatViewsOfRecord(state, record, addressing)) {
      if (!state.workspaces.some((other) => viewIsOfRecord(view, other, addressing))) gone.add(view.key)
    }
  }
  return [...gone]
}

/** `chatViewsDroppedWith`, applied: those views go from `state.chatViews`. */
export function dropViewsOfRemovedRecords(
  state: Pick<WorkspaceSyncState, 'workspaces' | 'chatViews'>,
  removed: readonly Pick<Workspace, 'id'>[],
  addressing?: ChatViewAddressing,
): void {
  const gone = new Set(chatViewsDroppedWith(state, removed, addressing))
  if (gone.size > 0) state.chatViews = state.chatViews.filter((view) => !gone.has(view.key))
}

function cloneSyncState(state: WorkspaceSyncState): WorkspaceSyncState {
  return {
    ...state,
    workspaces: state.workspaces.map(cloneWorkspace),
    chatViews: state.chatViews.map(cloneChatView),
    workspaceWindows: state.workspaceWindows.map((windowState) => ({
      ...windowState,
      chats: [...windowState.chats],
      bounds: windowState.bounds ? { ...windowState.bounds } : null,
    })),
  }
}

function cloneChatView(view: ChatView): ChatView {
  return { ...view }
}

function cloneWorkspace(workspace: Workspace): Workspace {
  return {
    ...workspace,
    agents: Object.fromEntries(Object.entries(workspace.agents).map(([agentId, agent]) => [agentId, { ...agent }])),
  }
}

function ensureWorkspaceWindow(
  state: Pick<WorkspaceSyncState, 'workspaceWindows' | 'primaryWorkspaceWindowId'>,
  windowId: WorkspaceWindowId,
  kind: WorkspaceWindowState['kind'] = windowId === state.primaryWorkspaceWindowId ? 'primary' : 'detached',
  timestamp = 0,
): WorkspaceWindowState {
  const existing = state.workspaceWindows.find((windowState) => windowState.id === windowId)
  if (existing) return existing

  const windowState: WorkspaceWindowState = {
    id: windowId,
    kind,
    chats: [],
    activeChat: null,
    bounds: null,
    isMaximized: false,
    displayId: null,
    createdAt: timestamp,
    lastFocusedAt: timestamp,
  }
  state.workspaceWindows.push(windowState)
  return windowState
}

function workspaceFolderKey(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? normalizeFolderKey(trimmed) : null
}

/**
 * Each view in exactly one window, in the first that lists it; a view in none
 * joins the primary window; a key naming no view is dropped; an active chat a
 * window does not hold falls to its first. Every reducer ends here, so the
 * windows always read the same way they did at a load.
 */
function normalizeWorkspaceAssignments(state: ViewArrangementState, timestamp: number): void {
  const primaryWindow = normalizeWindowChats(state, timestamp)
  if (state.activeChat && !state.chatViews.some((view) => view.key === state.activeChat)) {
    state.activeChat = primaryWindow.activeChat
  }
}

/**
 * The windows' half of `normalizeWorkspaceAssignments`, which a window's own
 * store runs too: each view in exactly one window, a view in none joins the
 * primary, a key naming no view goes, and a window's active chat is one it
 * holds. Returns the primary window.
 */
export function normalizeWindowChats(
  state: Pick<WorkspaceSyncState, 'chatViews' | 'workspaceWindows' | 'primaryWorkspaceWindowId'>,
  timestamp: number,
): WorkspaceWindowState {
  const views = new Set(state.chatViews.map((view) => view.key))
  const assigned = new Set<ChatViewKey>()
  const primaryWindow = ensureWorkspaceWindow(state, state.primaryWorkspaceWindowId, 'primary', timestamp)
  primaryWindow.kind = 'primary'

  for (const windowState of state.workspaceWindows) {
    const chats: ChatViewKey[] = []
    for (const key of windowState.chats) {
      if (!views.has(key) || assigned.has(key)) continue
      chats.push(key)
      assigned.add(key)
    }
    windowState.chats = chats
    if (windowState.activeChat && !chats.includes(windowState.activeChat)) {
      windowState.activeChat = chats[0] ?? null
    }
  }

  for (const view of state.chatViews) {
    if (assigned.has(view.key)) continue
    primaryWindow.chats.push(view.key)
    assigned.add(view.key)
  }
  if (primaryWindow.activeChat && !primaryWindow.chats.includes(primaryWindow.activeChat)) {
    primaryWindow.activeChat = primaryWindow.chats[0] ?? null
  }
  state.workspaceWindows = state.workspaceWindows.filter(
    (windowState) => windowState.kind === 'primary' || windowState.chats.length > 0,
  )
  return primaryWindow
}

function setActiveChatForWindow(
  state: WorkspaceSyncState,
  windowId: WorkspaceWindowId,
  chat: ChatViewKey | null,
  timestamp: number,
): void {
  const windowState = state.workspaceWindows.find((candidate) => candidate.id === windowId)
  if (!windowState) return
  if (chat !== null && !windowState.chats.includes(chat)) return
  windowState.activeChat = chat
  windowState.lastFocusedAt = timestamp
  if (chat) state.activeChat = chat
}

function moveWorkspaceToWindow(
  state: WorkspaceSyncState,
  payload: Extract<WorkspaceSyncCommand, { type: 'workspace.move_to_window' }>['payload'],
  timestamp: number,
): void {
  if (!findChatView(state, payload.chat)) return
  const target = ensureWorkspaceWindow(
    state,
    payload.toWindowId,
    payload.toWindowId === state.primaryWorkspaceWindowId ? 'primary' : 'detached',
    timestamp,
  )
  for (const windowState of state.workspaceWindows) {
    if (windowState.id === payload.toWindowId) continue
    windowState.chats = windowState.chats.filter((key) => key !== payload.chat)
    if (windowState.activeChat === payload.chat) windowState.activeChat = windowState.chats[0] ?? null
  }
  target.chats = [...target.chats.filter((key) => key !== payload.chat), payload.chat]
  if (payload.makeActive) {
    target.activeChat = payload.chat
    target.lastFocusedAt = timestamp
    state.activeChat = payload.chat
  } else if (!target.activeChat) {
    target.activeChat = target.chats[0] ?? null
  }
  normalizeWorkspaceAssignments(state, timestamp)
}

function updateWorkspaceWindowPlacement(
  state: WorkspaceSyncState,
  placement: Extract<WorkspaceSyncCommand, { type: 'workspace_window.update_placement' }>['payload'],
  timestamp: number,
): void {
  const windowState = ensureWorkspaceWindow(state, placement.windowId, undefined, timestamp)
  windowState.bounds = placement.bounds ? { ...placement.bounds } : null
  windowState.isMaximized = placement.isMaximized === true
  windowState.displayId = typeof placement.displayId === 'number' ? placement.displayId : null
  windowState.lastFocusedAt = timestamp
}

function closeWorkspaceWindow(
  state: WorkspaceSyncState,
  windowId: WorkspaceWindowId,
  fallbackWindowId: WorkspaceWindowId,
  timestamp: number,
): void {
  if (windowId === state.primaryWorkspaceWindowId) return
  const closing = state.workspaceWindows.find((windowState) => windowState.id === windowId)
  if (!closing) return
  const fallback = ensureWorkspaceWindow(
    state,
    fallbackWindowId,
    fallbackWindowId === state.primaryWorkspaceWindowId ? 'primary' : 'detached',
    timestamp,
  )
  for (const key of closing.chats) {
    if (!fallback.chats.includes(key)) fallback.chats.push(key)
  }
  fallback.activeChat =
    closing.activeChat && fallback.chats.includes(closing.activeChat) ? closing.activeChat : (fallback.chats[0] ?? null)
  state.workspaceWindows = state.workspaceWindows.filter((windowState) => windowState.id !== windowId)
  if (fallback.activeChat) state.activeChat = fallback.activeChat
  normalizeWorkspaceAssignments(state, timestamp)
}

function addCreatedWorkspace(
  state: WorkspaceSyncState,
  workspace: Workspace,
  view: ChatView | null,
  windowId: WorkspaceWindowId,
  folderPath: string | null,
  timestamp: number,
  activate: boolean,
): void {
  state.workspaces = state.workspaces.filter((candidate) => candidate.id !== workspace.id)
  // The block is the workspace's PROJECT, not its own folder: a worktree chat's
  // `folderPath` is the worktree, so keying on it would unshift the chat to the
  // registry head and, after a restart, yank its parent's whole group to the top
  // of the sidebar. `folderPath` stays the event's payload for compatibility;
  // the record itself carries the marker this reads.
  const insertFolderKey = workspaceFolderKey(workspaceProjectRootOf(workspace) ?? folderPath)
  const blockStart = state.workspaces.findIndex(
    (candidate) => workspaceFolderKey(workspaceProjectRootOf(candidate)) === insertFolderKey,
  )
  if (blockStart === -1) {
    state.workspaces.unshift(cloneWorkspace(workspace))
  } else {
    state.workspaces.splice(blockStart, 0, cloneWorkspace(workspace))
  }
  if (!view) {
    normalizeWorkspaceAssignments(state, timestamp)
    return
  }
  // A second record of a chat a view already holds (a paired chat opened
  // twice) keeps that view's arrangement; it joins this window.
  if (!findChatView(state, view.key)) state.chatViews.push(cloneChatView(view))
  for (const windowState of state.workspaceWindows) {
    windowState.chats = windowState.chats.filter((key) => key !== view.key)
  }
  const target = ensureWorkspaceWindow(state, windowId, undefined, timestamp)
  target.chats = [view.key, ...target.chats]
  // A workspace created in the background joins the window's list and leaves
  // what the person is looking at alone.
  if (!activate) {
    normalizeWorkspaceAssignments(state, timestamp)
    return
  }
  target.activeChat = view.key
  target.lastFocusedAt = timestamp
  state.activeChat = view.key
  normalizeWorkspaceAssignments(state, timestamp)
}

function assignAgentTerminalSession(
  state: WorkspaceSyncState,
  payload: AgentTerminalSessionAssignedEventPayload,
): void {
  const agent = findOrCreateAgent(state, payload.workspaceId, payload.agentId)
  if (!agent) return
  agent.cliSessionId = payload.sessionId
  agent.cli = payload.cli
  agent.cliStartRequested = true
  agent.cliHasLaunched = true
  agent.cliResumeAvailable = payload.cliResumeAvailable
  agent.cliUsesStableSessionId = payload.cliUsesStableSessionId
}

function updateAgentTerminalLaunchState(
  state: WorkspaceSyncState,
  payload: Extract<WorkspaceSyncCommand, { type: 'agent_terminal.update_launch_state' }>['payload'],
): void {
  const agent = findOrCreateAgent(state, payload.workspaceId, payload.agentId)
  if (!agent) return
  if (payload.cliSessionId !== undefined) agent.cliSessionId = payload.cliSessionId ?? undefined
  if (payload.cliStartRequested !== undefined) agent.cliStartRequested = payload.cliStartRequested
  if (payload.cliHasLaunched !== undefined) agent.cliHasLaunched = payload.cliHasLaunched
  if (payload.cliOnboardingPromptSent !== undefined) {
    agent.cliOnboardingPromptSent = payload.cliOnboardingPromptSent
  }
  if (payload.cliResumeAvailable !== undefined) agent.cliResumeAvailable = payload.cliResumeAvailable
}

function findOrCreateAgent(state: WorkspaceSyncState, workspaceId: WorkspaceId, agentId: AgentId): AgentState | null {
  const workspace = state.workspaces.find((candidate) => candidate.id === workspaceId)
  if (!workspace) return null
  if (!workspace.agents[agentId]) {
    workspace.agents[agentId] = {
      id: agentId,
      name: agentId,
      status: 'idle',
      execution: { mode: 'current_workspace', worktreeId: null, cwd: null },
      messages: [],
      streamBuffer: '',
      // Sync-created agent skeletons exist for terminal launch/session events;
      // the conversation runtime is opted into explicitly elsewhere.
      runtimeKind: 'terminal',
    }
  }
  return workspace.agents[agentId]
}
