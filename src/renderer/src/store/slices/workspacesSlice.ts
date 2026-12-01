import type { StudioChatSeen } from '../../../../../packages/studio-protocol/src/public'
import type { IJsonModel } from 'flexlayout-react'
import { current, isDraft } from 'immer'
import { nanoid } from 'nanoid'
import { moveEditorBuffer } from '../../utils/editorBuffers'
import { isPlaceholderAgentName } from '../../utils/agentNames'
import { isSettledWorkspace, settleWorkspacePatch, wakeWorkspacePatch } from '../../utils/workspaceSettle'
import { hasSnooze, snoozeWorkspacePatch, wakeSnoozedWorkspacePatch } from '../../utils/workspaceSnooze'
import type { ConvertedChat, WorkspaceFieldsPatch } from '../../../../shared/workspace-sync'
import {
  dropViewsOfRemovedRecords,
  chatViewToOpen,
  closeChatView,
  forgetChatViews,
  normalizeWindowChats,
  applyChatViewPlacement,
  openChatView,
} from '../../../../shared/workspace-sync'
import { chatTargetOfRecord, viewOfRecord, type ChatView, type ChatViewKey } from '../../../../shared/chat-views'
import {
  layerIdOfChatView,
  chatKeyOfWorkspace,
  chatViewByKey,
  chatViewOfWorkspace,
  windowAddressing,
  windowChatView,
  windowOfWorkspace,
  type WindowChatView,
} from '../windowChatViews'
import {
  chatRestSeen,
  workspaceLifecycleSnapshot,
  type WorkspaceLifecycleRequest,
  type WorkspaceLifecycleResult,
  type WorkspaceLifecycleSnapshot,
} from '../../../../shared/workspace-lifecycle'
import { noteChatOpened } from '../../components/panels/agentChat/unreadDivider'
import { isRetiredWorkspaceMode } from '../../../../shared/workspace-mode'
import { distroOfHostId, executionHostLabel, hostIdToRecord, isWslHostId } from '../../../../shared/execution-host'
import { instantiateTemplateAgentIds } from '../../../../shared/agent-ids'
import { workspaceProjectRoot, workspaceProjectRootOf } from '../../utils/workspaceWorktree'
import { isProjectlessChatsRoot } from '../../../../shared/projectless-chats'
import { normalizeProjectRootKey } from '../../utils/projectKnowledge'
import { normalizeRecentWorkspaceFolders } from './settingsSlice'
import { changeLocalChat, restLocalChat } from '../localChatRecord'
import { showToast } from '../toastStore'
import type { MeshConversationChange } from '../../../../shared/tailnet-mesh'
import { copy } from '../../../../shared/copy'
import { releaseWorktreeEntriesOwnedBy } from './worktreesSlice'
import {
  workspaceSyncClient,
  type ChatViewOpenedApply,
  type ChatViewClosedApply,
  type ChatViewsForgottenApply,
  type ChatViewsPlacedApply,
  type WorkspaceActiveChangedApply,
  type WorkspaceClosedApply,
  type WorkspaceCreatedApply,
  type WorkspaceMovedApply,
  type WorkspacePlacementApply,
} from '../workspaceSyncClient'
import type {
  AgentCli,
  AgentId,
  AgentState,
  AppSettings,
  EditorState,
  LayoutTemplate,
  GitPanelView,
  Workspace,
  WorkspaceWorktree,
  WorkspaceBacklogState,
  WorkspaceFileExplorerState,
  WorkspaceFolderRole,
  WorkspaceGitPanelState,
  WorkspaceHighlight,
  WorkspaceId,
  WorkspaceWindowId,
  WorkspaceWindowState,
  WorkspaceMode,
  WorkspaceWorktreeState,
} from '../../../../shared/workspace'
import { deriveWorkspaceTitle, isDefaultWorkspaceName } from '../../../../shared/workspace-title'

// How far the person's last-input clock may run ahead of main's copy before
// the next report is sent as a field patch (recordWorkspaceTerminalActivity).
// Renderer-session scoped: a fresh window sends its first report.
const WORKSPACE_ACTIVITY_CLOCK_SYNC_MS = 60_000
const activityClockSyncedAt = new Map<WorkspaceId, number>()

// Every window sees the same sessions and reaches the same rest decisions, so
// every window applies them locally — but only the window a workspace is
// routed to SPEAKS for it to main. Otherwise M windows send M identical
// commands for one turn end and main commits, rebuilds and re-broadcasts each.
// A row no window routes (a registry whose window entry was dropped) is the
// primary window's to speak for, so nothing is left with no reporter.
function thisWindowSpeaksFor(state: WorkspacesSliceCarrier, workspaceId: WorkspaceId): boolean {
  const owner = findWorkspaceWindow(state, workspaceId)?.id ?? PRIMARY_WORKSPACE_WINDOW_ID
  return owner === getCurrentWorkspaceWindowIdForSlice()
}
// TerminalSessionSnapshot is a global ambient type from src/renderer/src/env.d.ts.

const PRIMARY_WORKSPACE_WINDOW_ID: WorkspaceWindowId = 'primary'

// This renderer's own window id, derived from the URL like workspaceStore and
// workspaceSyncClient. Used to decide whether a move targets this renderer's
// window (refocus the moved workspace) or another window (keep global active on
// the window this renderer displays). Guarded for the non-DOM test environment.
export function getCurrentWorkspaceWindowIdForSlice(): WorkspaceWindowId {
  if (typeof window === 'undefined') return PRIMARY_WORKSPACE_WINDOW_ID
  try {
    return new URL(window.location.href).searchParams.get('windowId')?.trim() || PRIMARY_WORKSPACE_WINDOW_ID
  } catch {
    return PRIMARY_WORKSPACE_WINDOW_ID
  }
}

/** Whether a record field still holds what a change set it to: its marks are compared by value. */
function sameField(held: unknown, asked: unknown): boolean {
  return held === asked || JSON.stringify(held ?? null) === JSON.stringify(asked ?? null)
}

export function workspaceFolderKey(value: string | null | undefined): string | null {
  const normalized = normalizeProjectRootKey(value)
  return normalized ? normalized.toLowerCase() : null
}

// A workspace's mode is an open string: `'standard'`, a bundled rail-hidden
// mode, or the id of a module-registered workspace type. Core never mints a
// module's literal itself, so anything non-empty passes through.
export function normalizeWorkspaceMode(input: unknown): WorkspaceMode {
  if (typeof input === 'string' && input.trim().length > 0) return input
  return 'standard'
}

function defaultWorkspaceFileExplorerState(): WorkspaceFileExplorerState {
  return { expandedPaths: [], selectedPath: null }
}

const FOLDER_ROLE_VALUES = {
  sources: true,
  'test-sources': true,
  resources: true,
  'test-resources': true,
  generated: true,
  excluded: true,
} satisfies Record<WorkspaceFolderRole, true>

// Absent rather than empty when nothing is marked, so the persisted registry
// does not carry a `{}` per workspace. An unknown role string is dropped, not
// coerced: a wrong colour on a folder is worse than no colour, and a role this
// build does not know about is one a newer build wrote.
function normalizeWorkspaceFolderRoles(input: unknown): Record<string, WorkspaceFolderRole> | undefined {
  if (!input || typeof input !== 'object') return undefined
  const entries = Object.entries(input as Record<string, unknown>).filter(
    (entry): entry is [string, WorkspaceFolderRole] =>
      entry[0].trim().length > 0 && typeof entry[1] === 'string' && entry[1] in FOLDER_ROLE_VALUES,
  )
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

export function normalizeWorkspaceFileExplorerState(input: unknown): WorkspaceFileExplorerState {
  const obj = input && typeof input === 'object' ? (input as Partial<WorkspaceFileExplorerState>) : null
  const rawExpandedPaths = obj?.expandedPaths
  const expandedPaths = Array.isArray(rawExpandedPaths)
    ? Array.from(
        new Set(rawExpandedPaths.filter((path): path is string => typeof path === 'string' && path.trim().length > 0)),
      )
    : []
  const selectedPath =
    typeof obj?.selectedPath === 'string' && obj.selectedPath.trim().length > 0 ? obj.selectedPath : null
  const folderRoles = normalizeWorkspaceFolderRoles(obj?.folderRoles)
  return folderRoles ? { expandedPaths, selectedPath, folderRoles } : { expandedPaths, selectedPath }
}

function defaultWorkspaceBacklogState(): WorkspaceBacklogState {
  return { selectedRelativePath: null, view: 'active', sort: 'recent', group: 'none', search: '' }
}

// Runtime guards for the persisted enums, exhaustiveness-checked against the
// source unions via `satisfies` so a new lens/sort fails to compile until it is
// added here too.
const BACKLOG_VIEW_VALUES = {
  active: true,
  all: true,
  epics: true,
  quick_wins: true,
  strategic_bets: true,
  defer: true,
  unestimated: true,
  completed: true,
  archived: true,
} satisfies Record<WorkspaceBacklogState['view'], true>

const BACKLOG_SORT_VALUES = {
  best: true,
  recent: true,
  created: true,
  status: true,
  priority: true,
  largest: true,
  smallest: true,
  dependency: true,
  no_epic: true,
} satisfies Record<WorkspaceBacklogState['sort'], true>

const BACKLOG_GROUP_VALUES = {
  none: true,
  by_epic: true,
} satisfies Record<WorkspaceBacklogState['group'], true>

const MAX_BACKLOG_SEARCH_LENGTH = 200

// Returns undefined for absent state so the persisted registry is not bloated
// with a default record for every workspace; a present-but-malformed record is
// coerced to safe defaults rather than dropped.
export function normalizeWorkspaceBacklogState(input: unknown): WorkspaceBacklogState | undefined {
  if (!input || typeof input !== 'object') return undefined
  const raw = input as Partial<WorkspaceBacklogState>
  const view =
    typeof raw.view === 'string' && raw.view in BACKLOG_VIEW_VALUES
      ? (raw.view as WorkspaceBacklogState['view'])
      : 'active'
  const sort =
    typeof raw.sort === 'string' && raw.sort in BACKLOG_SORT_VALUES
      ? (raw.sort as WorkspaceBacklogState['sort'])
      : 'recent'
  const group =
    typeof raw.group === 'string' && raw.group in BACKLOG_GROUP_VALUES
      ? (raw.group as WorkspaceBacklogState['group'])
      : 'none'
  const selectedRelativePath =
    typeof raw.selectedRelativePath === 'string' && raw.selectedRelativePath.trim().length > 0
      ? raw.selectedRelativePath
      : null
  const search = typeof raw.search === 'string' ? raw.search.slice(0, MAX_BACKLOG_SEARCH_LENGTH) : ''
  return { selectedRelativePath, view, sort, group, search }
}

function defaultWorkspaceGitPanelState(): WorkspaceGitPanelState {
  return { activeView: 'changes', activeScopeId: 'main', commitDraftsByScopeId: {} }
}

const GIT_PANEL_VIEW_VALUES = {
  changes: true,
  worktrees: true,
  log: true,
  stashes: true,
  terminal: true,
} satisfies Record<GitPanelView, true>

const MAX_COMMIT_DRAFT_LENGTH = 10000

export function normalizeWorkspaceGitPanelState(input: unknown): WorkspaceGitPanelState | undefined {
  if (!input || typeof input !== 'object') return undefined
  const raw = input as Partial<WorkspaceGitPanelState>
  const activeView =
    typeof raw.activeView === 'string' && raw.activeView in GIT_PANEL_VIEW_VALUES
      ? (raw.activeView as GitPanelView)
      : 'changes'
  const activeScopeId =
    typeof raw.activeScopeId === 'string' && raw.activeScopeId.trim().length > 0 ? raw.activeScopeId : 'main'
  const commitDraftsByScopeId: Record<string, string> = {}
  if (raw.commitDraftsByScopeId && typeof raw.commitDraftsByScopeId === 'object') {
    for (const [scopeId, text] of Object.entries(raw.commitDraftsByScopeId)) {
      if (scopeId.length > 0 && typeof text === 'string' && text.trim().length > 0) {
        commitDraftsByScopeId[scopeId] = text.slice(0, MAX_COMMIT_DRAFT_LENGTH)
      }
    }
  }
  return { activeView, activeScopeId, commitDraftsByScopeId }
}

interface WorkspacesSliceState {
  workspaces: Workspace[]
  /**
   * How this desktop arranges each chat a window holds, by key
   * (`windowChatViews.ts`): the registry's views, with this window's panels.
   */
  chatViews: WindowChatView[]
  /** The chat this window shows, by view key. `selectActiveWorkspaceId` reads its record. */
  activeChat: ChatViewKey | null
  /** This Studio's environment id, as its own views say it; null until a snapshot holds one. */
  ownEnvironmentId: string | null
  /**
   * Where each record that stood here for another machine's chat went at
   * format 10, as the registry's snapshot says: what was filed under one (a
   * draft, a link) moves to its chat, and a distribution's row of a chat that
   * is this computer's now is left out.
   */
  convertedChats: readonly ConvertedChat[]
  workspaceWindows: WorkspaceWindowState[]
  primaryWorkspaceWindowId: WorkspaceWindowId
  // Explicit intent record set by removeWorkspace when the splice leaves
  // workspaces=[] and cleared by addWorkspace. Persisted into
  // the workspace-registry storage key so cold-load distinguishes user-removed-
  // all from hydration failure.
  workspaceRegistryEmptyState: import('../../../../shared/workspace').WorkspaceRegistryEmptyState | null
}

interface WorkspacesSliceActions {
  reorderWorkspaces: (orderedIds: WorkspaceId[]) => void
  registerWorkspaceWindow: (windowId: WorkspaceWindowId, kind?: WorkspaceWindowState['kind']) => void
  updateWorkspaceWindowPlacement: (
    windowId: WorkspaceWindowId,
    placement: Pick<WorkspaceWindowState, 'bounds' | 'isMaximized' | 'displayId'>,
  ) => void
  closeWorkspaceWindow: (windowId: WorkspaceWindowId, fallbackWindowId?: WorkspaceWindowId) => void
  moveWorkspaceToWindow: (
    workspaceId: WorkspaceId,
    targetWindowId: WorkspaceWindowId,
    sourceWindowId?: WorkspaceWindowId | null,
    /** The target is a window being made now (Move to New Window): the registry may make it for an open. */
    options?: { newWindow?: true },
  ) => void
  setActiveWorkspaceForWindow: (windowId: WorkspaceWindowId, workspaceId: WorkspaceId) => void
  applyWorkspaceActiveChangedEvent: (apply: WorkspaceActiveChangedApply) => void
  applyWorkspaceMovedEvent: (apply: WorkspaceMovedApply) => void
  applyWorkspaceClosedEvent: (apply: WorkspaceClosedApply) => void
  applyWorkspacePlacementEvent: (apply: WorkspacePlacementApply) => void
  applyWorkspaceCreatedEvent: (apply: WorkspaceCreatedApply) => void
  applyChatViewsPlacedEvent: (apply: ChatViewsPlacedApply) => void
  /** Main removed a record: it goes, and its chat's view with it (`dropViewsOfRemovedRecords`). */
  applyWorkspaceRemovedEvent: (workspaceId: WorkspaceId, droppedChats?: readonly ChatViewKey[]) => void
  applyChatViewsForgottenEvent: (apply: ChatViewsForgottenApply) => void
  /** The registry opened a chat in a window (`chat_view.opened`). */
  applyChatViewOpenedEvent: (apply: ChatViewOpenedApply) => void
  /** The registry took a chat's view out of its window (`chat_view.closed`). */
  applyChatViewClosedEvent: (apply: ChatViewClosedApply) => void
  /**
   * Open a record's chat in a window, in front: moved there when another
   * window holds its view, and asked of the registry (`chat_view.open`) when
   * it has none. True once its view is in that window.
   */
  openWorkspaceInWindow: (windowId: WorkspaceWindowId, workspaceId: WorkspaceId) => Promise<boolean>
  /**
   * Open any environment's chat in a window by its address (`chat_view.open`),
   * whether or not a record here stands for it: in front unless `activate` is
   * false. Resolves to the layer it is (`layerIdOfChatView`) once its view is
   * in that window, or null when it is not (the registry refused).
   */
  openChatInWindow: (
    windowId: WorkspaceWindowId,
    chat: Pick<ChatView, 'chatId' | 'route' | 'environmentId'>,
    options?: { activate?: boolean; newWindow?: true; revealAgent?: { agentId: string; name: string } },
  ) => Promise<WorkspaceId | null>
  /** Take a chat's view out of its window (`chat_view.close`), by its address; nothing when no window holds it. */
  closeChatAtAddress: (chat: Pick<ChatView, 'chatId' | 'route' | 'environmentId'>) => void
  setWorkspaceHighlight: (id: WorkspaceId, highlight: Partial<WorkspaceHighlight>) => void
  clearWorkspaceHighlight: (id: WorkspaceId) => void
  /**
   * Settle or Un-settle a chat by hand: applied here at once, and decided in
   * main on this window's reading of the chat, which may refuse it (a chat
   * that changed meanwhile, an agent at work). Resolves to main's answer.
   */
  setWorkspaceSettled: (id: WorkspaceId, settled: boolean) => Promise<WorkspaceLifecycleResult | null>
  /**
   * Mark a chat's worktree as given back by the agent worktree cleanup (a
   * stamp), or as on disk again (`null`). See `WorkspaceWorktree.reclaimedAt`.
   */
  setWorkspaceWorktreeReclaimed: (id: WorkspaceId, reclaimedAt: number | null) => void
  setWorkspaceChatFolder: (id: WorkspaceId, folderPath: string, worktree: WorkspaceWorktree | null) => void
  setWorkspaceAutoSettle: (id: WorkspaceId, enabled: boolean) => void
  setWorkspaceAutoCompact: (id: WorkspaceId, enabled: boolean | null) => void
  /**
   * Put a chat to sleep until `wakeAt`, or wake it now with `null`. The RECORD
   * only: suspending the chat's terminals is the sidebar's half of the gesture
   * (`snoozeWorkspaceById`). See `utils/workspaceSnooze.ts`.
   */
  setWorkspaceSnoozed: (id: WorkspaceId, wakeAt: number | null) => Promise<WorkspaceLifecycleResult | null>
  recordWorkspaceTerminalActivity: (id: WorkspaceId, lastInputAt: number) => void
  recordWorkspaceUserMessage: (id: WorkspaceId, at: number) => void
  recordWorkspaceTurnEnd: (id: WorkspaceId, at: number) => void
  speaksForWorkspace: (id: WorkspaceId) => boolean
  forgetFolder: (folderPath: string) => void
  addWorkspace: (
    template: LayoutTemplate,
    options?: {
      name?: string
      folderPath?: string | null
      // The machine on this computer the workspace runs on; see Workspace.hostId.
      hostId?: import('../../../../shared/execution-host').ExecutionHostId | null
      // The SSH machine it is on; see Workspace.environment.
      environment?: import('../../../../shared/workspace').WorkspaceEnvironmentRef | null
      worktree?: WorkspaceWorktree | null
      // CLI for the general template agents (e.g. the solo "New chat" agent).
      // When set, overrides the remembered `lastSelectedCli` default below.
      templateAgentCli?: AgentCli | null
      mode?: Workspace['mode']
      // Externally-triggered creation: it must not dismiss whatever the
      // operator is reading, so a background create skips the door-surface
      // clear that user-initiated creation does.
      // activeWorkspaceId assignment is unchanged either way.
      background?: boolean
      // False: the workspace joins its window without coming to the front (a
      // chat started with ⌘⏎ from New chat), and leaves the doors alone.
      activate?: false
      windowId?: WorkspaceWindowId | null
      // Open-in-new-chat seed for the single-agent "solo chat" template. The UI
      // builds a data-only descriptor so this slice never imports prompt
      // helpers. `agentPatch` is merged onto the lone template agent
      // record, `tabName` renames the lone layout tab, and `terminal` swaps that
      // tab for a terminal tab (and seeds no agent record).
      seedAgent?: SoloChatSeed | null
      // The layout's agent tabs name agents of this workspace that are moving
      // in (a tab dragged out of another chat): their ids are kept, and each
      // one's own record leaves that workspace and arrives in this one's create,
      // so main never holds the new chat's tab without the agent behind it.
      // Otherwise every template agent takes a fresh id and a fresh record.
      moveLayoutAgentsFrom?: WorkspaceId
    },
  ) => WorkspaceId
  removeWorkspace: (id: WorkspaceId) => void
  renameWorkspace: (id: WorkspaceId, name: string) => void
  /**
   * Name a still-default workspace after `prompt`, the first real request sent
   * inside it. No-op when the name is already locked or the prompt yields no
   * usable title. Returns the title it applied, or null when it applied none,
   * so a model-written title arriving later knows what it may replace.
   */
  autoTitleWorkspaceFromPrompt: (id: WorkspaceId, prompt: string) => string | null
  /**
   * Land a model-written title that was requested when `replacing` was applied
   * by the heuristic (or null when the heuristic applied nothing). It lands
   * only if nobody has renamed the workspace since: the name must still be
   * `replacing`, or, when that is null, the name must still be unlocked. Returns
   * whether it landed. A late result after a hand rename is dropped, and the
   * person's name stands.
   */
  applyGeneratedWorkspaceTitle: (id: WorkspaceId, title: string, replacing: string | null) => boolean
  setActiveWorkspace: (id: WorkspaceId) => void
  setFolderPath: (id: WorkspaceId, folderPath: string | null) => void
  setFolderMissing: (id: WorkspaceId, folderMissing: boolean) => void
  setFileExplorerExpandedPaths: (id: WorkspaceId, expandedPaths: string[]) => void
  setFileExplorerFolderRole: (id: WorkspaceId, folderPath: string, role: WorkspaceFolderRole | null) => void
  setFileExplorerSelectedPath: (id: WorkspaceId, selectedPath: string | null) => void
  setBacklogViewState: (id: WorkspaceId, patch: Partial<WorkspaceBacklogState>) => void
  setGitPanelState: (id: WorkspaceId, patch: Partial<Omit<WorkspaceGitPanelState, 'commitDraftsByScopeId'>>) => void
  /**
   * Remember which agent this workspace is on — the agent whose terminal tab
   * was last selected. Idempotent by design: the layout calls it on every
   * selection change and on mount, so the common case must be a no-op rather
   * than a write that re-persists the registry.
   */
  setLastActiveAgent: (id: WorkspaceId, agentId: string | null) => void
  setGitCommitDraft: (id: WorkspaceId, scopeId: string, text: string) => void
  clearGitCommitDraft: (id: WorkspaceId, scopeId: string) => void
  /**
   * Write one module's entry in a workspace's per-module state bag;
   * null/undefined removes it. False when the workspace is unknown. Declared
   * here AND on the WorkspaceStore interface (dual-declaration).
   */
  setWorkspaceModuleState: (workspaceId: WorkspaceId, moduleId: string, state: unknown) => boolean
  /**
   * Move an agent record to another workspace, keeping its id. False, and
   * nothing moved, when the destination already has an agent of that id; see
   * the action for why it refuses rather than renaming.
   */
  moveAgentToWorkspace: (sourceWorkspaceId: WorkspaceId, destWorkspaceId: WorkspaceId, agentId: AgentId) => boolean
  /** Delete an agent record from a workspace entirely (not just close its tab).
   *  Caller is responsible for killing the agent's terminal and removing its
   *  layout tab first. Idempotent: a missing workspace/agent is a no-op. */
  removeAgent: (workspaceId: WorkspaceId, agentId: AgentId) => void
  moveOpenFileToWorkspace: (sourceWorkspaceId: WorkspaceId, destWorkspaceId: WorkspaceId, path: string) => void
}

export type WorkspacesSlice = WorkspacesSliceState & WorkspacesSliceActions

// Cross-slice helpers passed in by workspaceStore.ts. Each is the same module-
// scope function used inline today; deferring its move to the matching slice
// (agents/layout/run-state/worktrees). When those slices land, the deps
// shrink. This explicit DI keeps workspacesSlice import-cycle-free.
export interface WorkspacesSliceDependencies {
  defaultAgent: (id: AgentId, name?: string) => AgentState
  defaultEditorState: () => EditorState
  defaultWorkspaceWorktreeState: () => WorkspaceWorktreeState
  normalizeAgentState: (agent: AgentState) => AgentState
  normalizeWorkspaceWorktreeState: (input: Partial<WorkspaceWorktreeState> | null | undefined) => WorkspaceWorktreeState
  pickWorkspaceAgentName: (agents: Workspace['agents']) => string
  isPathOrChild: (path: string, parentPath: string) => boolean
}

// activeGlobalSurface is owned by the settings slice but cleared here: activating
// a workspace must return the card region from a door-routed full-page surface to
// that workspace (the sidebar's one-selected-thing invariant, global-surfaces
// epic 1704). activeModalSurface clears with it (doors→modals, 2026-09-01): a
// reveal must land on a visible workspace, not one behind a scrim. The combined
// store carries both fields; the carrier widens to reach them.
type WorkspacesSliceCarrier = WorkspacesSliceState & {
  appSettings: AppSettings
  activeGlobalSurface: string | null
  activeModalSurface: string | null
  activeModalSurfaceWorkspaceId: string | null
}
type WorkspacesSliceSet = (mutator: (state: WorkspacesSliceCarrier) => void) => void

// The one activation-side dismissal of routed/floating surfaces: activating a
// workspace returns the card region from a door AND closes any modal, so the
// workspace lands visible (doors→modals, 2026-09-01). Every activation path
// calls this — a new path that forgets it re-opens the invisible-reveal bug.
function clearRoutedSurfaces(state: WorkspacesSliceCarrier): void {
  state.activeGlobalSurface = null
  state.activeModalSurface = null
  // The opener workspace is part of the modal, and goes when it does.
  state.activeModalSurfaceWorkspaceId = null
}

// What opening a chat means beyond pointing a window at it, said in one place
// so every door does it: a row click, a notification's Reveal, Back and
// Forward, the number keys, the palette. Opening spends the chat's snooze
// (snooze, 2026-09-10) — a running one, because you are here now and "not
// now" is over, and a spent one, because the Woke mark exists to get you to
// this exact click. A door that skipped this showed a sleeping chat (the row
// in front is never shelved) and dropped it back into the shelf the moment
// you left it, still asleep and with its Woke mark still up.
//
// Two halves, because one runs before the store moves and one inside it. The
// opening is said before the chat is drawn so its view mounts at the "New"
// divider (`unreadDivider.ts`), with the visit clock as it stands before this
// opening is stamped. A chat followed from another machine keeps its clock
// there, and the sidebar's visit target says its opening with that clock.
function noteWorkspaceOpening(state: WorkspacesSliceCarrier, id: WorkspaceId): void {
  const opened = state.workspaces.find((w) => w.id === id)
  if (opened && !opened.remoteOrigin)
    noteChatOpened(id, typeof opened.lastVisitedAt === 'number' ? opened.lastVisitedAt : null, Date.now())
}

/**
 * Inside the store update: spends the opened chat's snooze, and returns the
 * Wake to ask of its Studio, if any. A record this window keeps of another
 * machine's chat (a copy, a paired chat attached here) is not woken here: its
 * address row is, on that machine, as it is opened (`openRemoteSession`).
 */
function spendSnoozeOnOpening(state: WorkspacesSliceCarrier, id: WorkspaceId): WorkspaceLifecycleRequest | null {
  const ws = state.workspaces.find((w) => w.id === id)
  if (!ws || !hasSnooze(ws) || ws.environment || ws.remoteOrigin) return null
  const snapshot = workspaceLifecycleSnapshot(ws)
  Object.assign(ws, wakeSnoozedWorkspacePatch())
  return { workspaceId: id, snapshot, intent: { kind: 'wake' } }
}

function findWorkspaceWindow(
  state: WorkspacesSliceCarrier,
  workspaceId: WorkspaceId,
): WorkspaceWindowState | undefined {
  return windowOfWorkspace(state, workspaceId)
}

function ensureWorkspaceWindow(
  state: WorkspacesSliceCarrier,
  windowId: WorkspaceWindowId,
  kind: WorkspaceWindowState['kind'] = windowId === state.primaryWorkspaceWindowId ? 'primary' : 'detached',
): WorkspaceWindowState {
  const existing = state.workspaceWindows.find((windowState) => windowState.id === windowId)
  if (existing) return existing

  const now = Date.now()
  const windowState: WorkspaceWindowState = {
    id: windowId,
    kind,
    chats: [],
    activeChat: null,
    bounds: null,
    isMaximized: false,
    displayId: null,
    createdAt: now,
    lastFocusedAt: now,
  }
  state.workspaceWindows.push(windowState)
  return windowState
}

function normalizeBounds(bounds: WorkspaceWindowState['bounds'] | null | undefined): WorkspaceWindowState['bounds'] {
  if (!bounds) return null
  const { x, y, width, height } = bounds
  if (![x, y, width, height].every(Number.isFinite)) return null
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(800, Math.round(width)),
    height: Math.max(600, Math.round(height)),
  }
}

// The registry's rule for windows (`normalizeWindowChats`): each view in one
// window, a view in none joins the primary, a key naming no view goes. This
// window's own active chat, if it named a view that went, falls to what this
// window shows next.
function normalizeWindowAssignments(state: WorkspacesSliceCarrier): void {
  normalizeWindowChats(state, Date.now())
  if (state.activeChat && !chatViewByKey(state, state.activeChat)) {
    const own = state.workspaceWindows.find((windowState) => windowState.id === getCurrentWorkspaceWindowIdForSlice())
    state.activeChat = own?.activeChat ?? null
  }
}

/**
 * Put a view into the store, keeping this window's panels when it already
 * holds one by that key, and into `windowId` at its head.
 */
function takeChatView(state: WorkspacesSliceCarrier, view: ChatView): void {
  const index = state.chatViews.findIndex((candidate) => candidate.key === view.key)
  if (index === -1) state.chatViews.push(windowChatView(view))
}

/** This window's active chat went with its record: the last chat that still has a view takes its place. */
function fallBackFromRemovedActiveChat(state: WorkspacesSliceCarrier): void {
  if (!state.activeChat || chatViewByKey(state, state.activeChat)) return
  for (let index = state.workspaces.length - 1; index >= 0; index -= 1) {
    const key = chatViewOfWorkspace(state, state.workspaces[index]!.id)?.key
    if (key) {
      state.activeChat = key
      return
    }
  }
  state.activeChat = null
}

// The opens this window has asked and not heard back on, by window and
// record: a gesture that both moves and selects a chat with no view asks once.
const openingChats = new Map<string, Promise<void>>()

/**
 * Ask the registry to open a record's chat in a window (`chat_view.open`):
 * the one way a window makes a view for a chat that has none (an SSH
 * machine's or a WSL distribution's copy kept for no window, a record
 * hydrated with no layout). The view arrives with the registry's answer.
 */
function openChatOfRecord(
  state: WorkspacesSliceCarrier,
  windowId: WorkspaceWindowId,
  workspaceId: WorkspaceId,
  activate: boolean,
  options: { newWindow?: true } = {},
): Promise<void> {
  const record = state.workspaces.find((workspace) => workspace.id === workspaceId)
  if (!record) return Promise.resolve()
  const target = chatTargetOfRecord(record)
  return openChatAt(state, windowId, { ...target, environmentId: null }, activate, options)
}

/**
 * Ask the registry to open a chat in a window by its address: the one way a
 * window makes a view, for any environment's chat. One ask per window and
 * chat at a time; the view arrives with the registry's answer.
 */
function openChatAt(
  state: WorkspacesSliceCarrier,
  windowId: WorkspaceWindowId,
  chat: Pick<ChatView, 'chatId' | 'route' | 'environmentId'>,
  activate: boolean,
  options: { newWindow?: true; revealAgent?: { agentId: string; name: string } } = {},
): Promise<void> {
  const environmentId =
    chat.route === null ? null : (chat.environmentId ?? windowAddressing(state).environmentOfRoute(chat.route))
  const ticket = `${windowId}\u0000${chat.route ?? ''}\u0000${chat.chatId}`
  const pending = openingChats.get(ticket)
  if (pending) return pending
  const opening = workspaceSyncClient
    .dispatchOpenChatView({ chatId: chat.chatId, route: chat.route, environmentId }, windowId, activate, options)
    .catch(() => undefined)
    .finally(() => openingChats.delete(ticket))
  openingChats.set(ticket, opening)
  return opening
}

/** The view this window holds at a chat's address, or waiting on its route; undefined when there is none. */
function viewAtAddress(
  state: WorkspacesSliceCarrier,
  chat: Pick<ChatView, 'chatId' | 'route' | 'environmentId'>,
): WindowChatView | undefined {
  const found = chatViewToOpen(state, chat, windowAddressing(state))
  // A view the registry placed by an id this window's list does not know yet is the same chat's.
  return (
    state.chatViews.find((view) => view.key === found.key) ??
    state.chatViews.find((view) => view.route === chat.route && view.chatId === chat.chatId)
  )
}

/** Move every mention of view key `from` to `to` (a guess the registry answered differently). */
function rekeyChatView(state: WorkspacesSliceCarrier, from: ChatViewKey, to: ChatViewKey): void {
  if (from === to) return
  const old = state.chatViews.find((view) => view.key === from)
  state.chatViews = state.chatViews.filter((view) => view.key !== from)
  if (old && !state.chatViews.some((view) => view.key === to)) {
    const { key: _key, ...rest } = old
    state.chatViews.push({ ...rest, key: to })
  }
  for (const windowState of state.workspaceWindows) {
    windowState.chats = windowState.chats.map((key) => (key === from ? to : key))
    if (windowState.activeChat === from) windowState.activeChat = to
  }
  if (state.activeChat === from) state.activeChat = to
}

type LayoutAgentTabNode = {
  component?: unknown
  name?: unknown
  config?: {
    agentId?: unknown
  }
  children?: LayoutAgentTabNode[]
}

// Data-only descriptor for opening a specific agent in a fresh "solo chat"
// workspace (see addWorkspace `seedAgent`). Built by the spawn-menu UI so this
// slice stays free of prompt/runtime imports.
export type SoloChatSeed = {
  agentPatch?: Partial<AgentState>
  tabName?: string
  terminal?: { terminalId: string }
}

// Transform the single-agent solo-chat layout for a seed: rename the lone agent
// tab, or swap it for a terminal tab. Pure — clones the template layout so the
// shared template constant is never mutated. Only the solo template (exactly one
// agent tab) is ever passed here.
export function applySoloChatSeed(layout: IJsonModel, seed: SoloChatSeed): IJsonModel {
  const next = structuredClone(layout)
  let done = false
  const visit = (node: LayoutAgentTabNode | undefined) => {
    if (!node || done) return
    if (node.component === 'agent') {
      const target = node as { component?: unknown; id?: unknown; name?: unknown; config?: Record<string, unknown> }
      if (seed.terminal) {
        target.component = 'terminal'
        target.name = seed.tabName ?? 'Terminal'
        target.config = { terminalId: seed.terminal.terminalId }
        done = true
        return
      }
      if (seed.tabName) {
        target.name = seed.tabName
        done = true
        return
      }
    }
    node.children?.forEach(visit)
  }
  visit(next.layout as LayoutAgentTabNode)
  next.borders?.forEach((border) => visit(border as LayoutAgentTabNode))
  return next
}

function collectTemplateAgentTabs(layout: IJsonModel): Array<{ id: AgentId; name?: string }> {
  const seen = new Set<string>()
  const agents: Array<{ id: AgentId; name?: string }> = []

  const collect = (node: LayoutAgentTabNode | undefined) => {
    if (!node) return

    if (node.component === 'agent' && typeof node.config?.agentId === 'string' && node.config.agentId.trim()) {
      const id = node.config.agentId.trim()
      if (!seen.has(id)) {
        seen.add(id)
        agents.push({
          id,
          name: typeof node.name === 'string' && node.name.trim() ? node.name.trim() : undefined,
        })
      }
    }

    node.children?.forEach(collect)
  }

  collect(layout.layout as LayoutAgentTabNode)
  layout.borders?.forEach((border) => collect(border as LayoutAgentTabNode))

  return agents
}

export function createWorkspacesSlice(
  set: WorkspacesSliceSet,
  deps: WorkspacesSliceDependencies,
  // The current state, for the actions that have to DECIDE before they
  // write: a `set` whose draft goes untouched still notifies every
  // subscriber through this store's middleware, and a refused agent move
  // tells its caller so.
  getState: () => WorkspacesSliceCarrier,
): WorkspacesSlice {
  // A hand gesture on a chat's rest, already applied here, is asked of the
  // chat's Studio (`conversation.settle` / `conversation.snooze`, over the
  // window's own client), one at a time per chat, as a gesture on any other
  // environment's chat is. A no puts the row back where it was before the
  // gesture and says why; a yes stands, and the chat's record comes back as
  // its Studio wrote it on the registry the window mirrors.
  //
  // `unavailable` (no Studio to ask, as in a test harness) leaves it as applied.
  // The chat a change is asked of: its record as the window has it, for where it lives.
  const chatOf = (id: WorkspaceId): Pick<Workspace, 'id' | 'environment'> =>
    getState().workspaces.find((w) => w.id === id) ?? { id }
  const inFlight = new Map<WorkspaceId, Promise<WorkspaceLifecycleResult>>()
  // A star, colour, name or Auto-settle asked of the chat's own Studio. The
  // record moved at once; a refusal puts back what it held before, field by
  // field where nothing has moved it again since, and says why, as a refused
  // settle or snooze does. A window with no Studio to ask keeps its record.
  const askChatChange = (
    id: WorkspaceId,
    change: MeshConversationChange,
    asked: Partial<Workspace>,
    before: Partial<Workspace>,
  ): void => {
    void changeLocalChat(chatOf(id), change).then((answer) => {
      if (answer.ok || answer.code === 'unavailable') return
      let name: string | null = null
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws) return
        name = ws.name
        for (const key of Object.keys(asked) as (keyof Workspace)[])
          if (sameField(ws[key], asked[key])) Object.assign(ws, { [key]: before[key] })
      })
      if (name !== null)
        showToast({
          tone: 'neutral',
          title: copy.store.workspacesSlice.wasNotChanged(name),
          description: answer.message,
        })
    })
  }
  const adoptRest = (workspaceId: WorkspaceId, rest: WorkspaceLifecycleSnapshot): void => {
    const { settledAt, settledOverride, snoozedUntil } = rest
    set((state) => {
      const ws = state.workspaces.find((w) => w.id === workspaceId)
      if (ws) Object.assign(ws, { settledAt, settledOverride, snoozedUntil })
    })
  }
  // The chat as its row was drawn goes with the gesture (`seen`), so its
  // Studio refuses one asked on a chat that has moved on since. A gesture
  // queued behind this window's own earlier one was asked on the window's own
  // optimistic reading, which that answer's stamps replace: it goes without.
  const sendLifecycleIntent = (
    request: WorkspaceLifecycleRequest,
    /** The chat as its row was drawn; null asks regardless of what it did since (opening a chat wakes it). */
    seen: StudioChatSeen | null,
  ): Promise<WorkspaceLifecycleResult> => {
    const { workspaceId } = request
    const before = inFlight.get(workspaceId)
    const ask = async (): Promise<WorkspaceLifecycleResult> => {
      if (before) await before
      const lastInputAt = request.intent.kind === 'settle' ? request.intent.lastInputAt : undefined
      const answer = await restLocalChat(chatOf(workspaceId), request.intent, {
        seen: before ? null : seen,
        lastInputAt,
      })
      if (!answer.ok) {
        if (answer.code !== 'unavailable' && inFlight.get(workspaceId) === sent)
          adoptRest(workspaceId, request.snapshot)
        return answer
      }
      const now = getState().workspaces.find((w) => w.id === workspaceId)
      return { ok: true, workspaceId, committed: now ? workspaceLifecycleSnapshot(now) : request.snapshot }
    }
    const sent = ask()
    inFlight.set(workspaceId, sent)
    void sent.finally(() => {
      if (inFlight.get(workspaceId) === sent) inFlight.delete(workspaceId)
    })
    return sent
  }
  return {
    workspaces: [],
    chatViews: [],
    activeChat: null,
    ownEnvironmentId: null,
    convertedChats: [],
    workspaceWindows: [
      {
        id: PRIMARY_WORKSPACE_WINDOW_ID,
        kind: 'primary',
        chats: [],
        activeChat: null,
        bounds: null,
        isMaximized: false,
        displayId: null,
        createdAt: Date.now(),
        lastFocusedAt: Date.now(),
      },
    ],
    primaryWorkspaceWindowId: PRIMARY_WORKSPACE_WINDOW_ID,
    workspaceRegistryEmptyState: null,

    reorderWorkspaces: (orderedIds) =>
      set((state) => {
        const byId = new Map(state.workspaces.map((ws) => [ws.id, ws] as const))
        const next: Workspace[] = []
        for (const id of orderedIds) {
          const ws = byId.get(id)
          if (ws) {
            next.push(ws)
            byId.delete(id)
          }
        }
        for (const remaining of byId.values()) next.push(remaining)
        state.workspaces = next
        normalizeWindowAssignments(state)
      }),

    registerWorkspaceWindow: (windowId, kind) =>
      set((state) => {
        if (!windowId.trim()) return
        ensureWorkspaceWindow(state, windowId.trim(), kind)
        normalizeWindowAssignments(state)
      }),

    updateWorkspaceWindowPlacement: (windowId, placement) => {
      set((state) => {
        const windowState = ensureWorkspaceWindow(state, windowId)
        windowState.bounds = normalizeBounds(placement.bounds)
        windowState.isMaximized = placement.isMaximized === true
        windowState.displayId = typeof placement.displayId === 'number' ? placement.displayId : null
        windowState.lastFocusedAt = Date.now()
      })
      // Local state is the functional path; storage-event sync still mirrors it
      // to other windows as rollback. Also broadcast the placement through main.
      // Callers pass only their own window id, and these calls already arrive
      // pre-debounced by the 250 ms window placement debounce in
      // window-factory.ts/window-ipc.ts, so dispatch frequency stays bounded.
      // Fire-and-forget: an unseeded/rejecting main service is a logged no-op.
      void workspaceSyncClient.dispatchUpdatePlacement({
        windowId,
        bounds: placement.bounds ?? null,
        isMaximized: placement.isMaximized === true,
        displayId: typeof placement.displayId === 'number' ? placement.displayId : null,
      })
    },

    closeWorkspaceWindow: (windowId, fallbackWindowId) => {
      let resolvedFallbackWindowId: WorkspaceWindowId | null = null
      set((state) => {
        if (windowId === state.primaryWorkspaceWindowId) return
        const closing = state.workspaceWindows.find((windowState) => windowState.id === windowId)
        if (!closing) return
        resolvedFallbackWindowId = fallbackWindowId ?? state.primaryWorkspaceWindowId
        const target = ensureWorkspaceWindow(
          state,
          resolvedFallbackWindowId,
          resolvedFallbackWindowId !== state.primaryWorkspaceWindowId ? 'detached' : 'primary',
        )
        for (const key of closing.chats) {
          if (!target.chats.includes(key)) target.chats.push(key)
        }
        if (!target.activeChat && target.chats.length > 0) {
          target.activeChat =
            closing.activeChat && target.chats.includes(closing.activeChat)
              ? closing.activeChat
              : (target.chats[0] ?? null)
        }
        state.workspaceWindows = state.workspaceWindows.filter((windowState) => windowState.id !== windowId)
        normalizeWindowAssignments(state)
      })
      // Broadcast the detached-window close through main (functional path stays
      // local + storage-event rollback). Only dispatch when a close actually
      // happened: a non-existent or primary window short-circuits above.
      if (resolvedFallbackWindowId) {
        void workspaceSyncClient.dispatchCloseWorkspaceWindow(windowId, resolvedFallbackWindowId)
      }
    },

    moveWorkspaceToWindow: (workspaceId, targetWindowId, sourceWindowId, options) => {
      // A chat with no view is opened there by the registry, which makes one.
      if (!chatViewOfWorkspace(getState(), workspaceId)) {
        void openChatOfRecord(getState(), targetWindowId, workspaceId, true, options)
        return
      }
      let moved: ChatViewKey | null = null
      set((state) => {
        const chat = chatViewOfWorkspace(state, workspaceId)?.key
        if (!chat) return
        const target = ensureWorkspaceWindow(
          state,
          targetWindowId,
          targetWindowId === state.primaryWorkspaceWindowId ? 'primary' : 'detached',
        )
        for (const windowState of state.workspaceWindows) {
          if (windowState.id === targetWindowId) continue
          windowState.chats = windowState.chats.filter((key) => key !== chat)
          if (windowState.activeChat === chat) windowState.activeChat = windowState.chats[0] ?? null
        }
        if (!target.chats.includes(chat)) target.chats.push(chat)
        target.activeChat = chat
        target.lastFocusedAt = Date.now()
        const currentWindowId = getCurrentWorkspaceWindowIdForSlice()
        if (targetWindowId === currentWindowId) {
          // The chat landed in THIS renderer's own window — focus it. This
          // covers same-window moves and the failed move-out rollback
          // (createWorkspaceWindow failure) that restores the chat to the
          // current window using the failed target id as sourceWindowId.
          state.activeChat = chat
        } else if (state.activeChat === chat || state.activeChat == null) {
          // The chat moved to another window. Keep this renderer's active chat
          // on the window it displays (its own/source window's fallback,
          // already advanced off the moved chat by the loop).
          const anchorWindow =
            state.workspaceWindows.find((windowState) => windowState.id === currentWindowId) ??
            (sourceWindowId
              ? state.workspaceWindows.find((windowState) => windowState.id === sourceWindowId)
              : undefined)
          state.activeChat = anchorWindow?.activeChat ?? null
        }
        normalizeWindowAssignments(state)
        moved = chat
      })
      // A user move always focuses the moved chat in its destination, so
      // dispatch makeActive: true. Skip when the chat has no view.
      if (moved) {
        void workspaceSyncClient.dispatchMoveChatToWindow(moved, sourceWindowId ?? null, targetWindowId, true)
      }
    },

    setActiveWorkspaceForWindow: (windowId, workspaceId) => {
      let changed: ChatViewKey | null = null
      let wake: WorkspaceLifecycleRequest | null = null
      const before = getState()
      const chat = chatViewOfWorkspace(before, workspaceId)?.key
      const holder = before.workspaceWindows.find((candidate) => candidate.id === windowId)
      if (!chat && before.workspaces.some((workspace) => workspace.id === workspaceId)) {
        // No view yet: the registry opens the chat in this window, in front.
        noteWorkspaceOpening(before, workspaceId)
        set((state) => {
          clearRoutedSurfaces(state)
          wake = spendSnoozeOnOpening(state, workspaceId)
        })
        if (wake) void sendLifecycleIntent(wake, null)
        void openChatOfRecord(getState(), windowId, workspaceId, true)
        return
      }
      if (chat && holder?.chats.includes(chat)) noteWorkspaceOpening(before, workspaceId)
      set((state) => {
        const windowState = state.workspaceWindows.find((candidate) => candidate.id === windowId)
        if (!chat || !windowState?.chats.includes(chat)) return
        if (windowState.activeChat !== chat) changed = chat
        windowState.activeChat = chat
        windowState.lastFocusedAt = Date.now()
        state.activeChat = chat
        // Leaving a door-routed full-page surface for a workspace (epic 1704);
        // an open modal closes with it so the workspace lands unobscured.
        clearRoutedSurfaces(state)
        // The same opening as `setActiveWorkspace`'s: every door spends the
        // snooze and says the opening (`noteWorkspaceOpening`).
        wake = spendSnoozeOnOpening(state, workspaceId)
      })
      // A hand gesture, asked once of the chat's Studio by the window that
      // made it, as the row menu's Wake is. The active change below is a
      // separate event.
      if (wake) void sendLifecycleIntent(wake, null)
      // Re-focusing the already-active chat bumps lastFocusedAt locally but
      // emits no cross-window event. Fire-and-forget: dispatch failures are
      // logged, never thrown.
      // Only this renderer's own window says what it has in front.
      if (changed && windowId === getCurrentWorkspaceWindowIdForSlice())
        void workspaceSyncClient.dispatchSetActiveChat(windowId, changed)
    },

    // Applies an accepted/broadcast active_changed event without re-dispatching,
    // so an imported event never re-emits a new command. Updates only the
    // targeted window's active chat; this renderer's active chat moves only
    // when this renderer owns the targeted window.
    applyWorkspaceActiveChangedEvent: ({ windowId, chat, createdAt, isCurrentWindow }) =>
      set((state) => {
        const windowState = state.workspaceWindows.find((candidate) => candidate.id === windowId)
        if (!windowState) return
        if (chat !== null && !windowState.chats.includes(chat)) return
        windowState.activeChat = chat
        if (Number.isFinite(createdAt)) windowState.lastFocusedAt = createdAt
        if (isCurrentWindow && chat) state.activeChat = chat
      }),

    // Applies an accepted/broadcast moved_to_window event without re-dispatching.
    // Only claims this renderer's active chat when this renderer owns the
    // destination window.
    applyWorkspaceMovedEvent: ({ chat, fromWindowId, toWindowId, makeActive, createdAt, isCurrentWindowTarget }) =>
      set((state) => {
        if (!chatViewByKey(state, chat)) return
        const target = ensureWorkspaceWindow(
          state,
          toWindowId,
          toWindowId === state.primaryWorkspaceWindowId ? 'primary' : 'detached',
        )
        for (const windowState of state.workspaceWindows) {
          if (windowState.id === toWindowId) continue
          windowState.chats = windowState.chats.filter((key) => key !== chat)
          if (windowState.activeChat === chat) windowState.activeChat = windowState.chats[0] ?? null
        }
        if (!target.chats.includes(chat)) target.chats.push(chat)
        if (makeActive) {
          target.activeChat = chat
          if (Number.isFinite(createdAt)) target.lastFocusedAt = createdAt
          if (isCurrentWindowTarget) state.activeChat = chat
        } else if (!target.activeChat) {
          target.activeChat = target.chats[0] ?? null
        }
        if (fromWindowId && fromWindowId !== toWindowId) {
          const source = state.workspaceWindows.find((windowState) => windowState.id === fromWindowId)
          if (source && source.activeChat === chat) source.activeChat = source.chats[0] ?? null
        }
        normalizeWindowAssignments(state)
      }),

    // Applies an accepted/broadcast closed event without re-dispatching. Routes
    // the moved chats to the fallback window and drops the closing window.
    // The event can reach a renderer that never held the closing window
    // (routing drift) — `movedChats` carries the keys the service routed to the
    // fallback so the transfer still completes. This renderer's active chat is
    // left alone: closing a foreign window must not flip it.
    applyWorkspaceClosedEvent: ({ windowId, fallbackWindowId, movedChats, createdAt }) =>
      set((state) => {
        if (windowId === state.primaryWorkspaceWindowId) return
        const closing = state.workspaceWindows.find((windowState) => windowState.id === windowId)
        const routed = movedChats.length > 0 ? movedChats : (closing?.chats ?? [])
        if (!closing && routed.length === 0) return
        const fallback = ensureWorkspaceWindow(
          state,
          fallbackWindowId,
          fallbackWindowId !== state.primaryWorkspaceWindowId ? 'detached' : 'primary',
        )
        for (const key of routed) {
          if (!fallback.chats.includes(key)) fallback.chats.push(key)
        }
        if (!fallback.activeChat && fallback.chats.length > 0) {
          fallback.activeChat =
            closing?.activeChat && fallback.chats.includes(closing.activeChat)
              ? closing.activeChat
              : (fallback.chats[0] ?? null)
        }
        if (Number.isFinite(createdAt)) fallback.lastFocusedAt = createdAt
        if (closing) {
          state.workspaceWindows = state.workspaceWindows.filter((windowState) => windowState.id !== windowId)
        }
        normalizeWindowAssignments(state)
      }),

    // Applies an accepted/broadcast placement event without re-dispatching.
    // Touches only the target window's placement fields.
    applyWorkspacePlacementEvent: ({ windowId, bounds, isMaximized, displayId, createdAt }) =>
      set((state) => {
        const windowState = ensureWorkspaceWindow(state, windowId)
        windowState.bounds = normalizeBounds(bounds)
        windowState.isMaximized = isMaximized === true
        windowState.displayId = typeof displayId === 'number' ? displayId : null
        if (Number.isFinite(createdAt)) windowState.lastFocusedAt = createdAt
      }),

    // Applies an accepted/broadcast workspace.created event without re-dispatching.
    // Inserts the record at its project's head and its chat's view at the head
    // of the target window. A renderer that already has the record (the source
    // applying its own accepted event, or a duplicate broadcast) keeps its local
    // object; a view key it guessed before the registry answered is moved to
    // the registry's, keeping this window's panels. Only the renderer that owns
    // the target window moves its active chat. A retired-mode record
    // (`RETIRED_WORKSPACE_MODES`) is ignored: main refuses to mint one, and an
    // older main's broadcast must not bring a dropped row back.
    applyWorkspaceCreatedEvent: ({ workspace, view, windowId, createdAt, isCurrentWindowTarget, activate }) =>
      set((state) => {
        if (isRetiredWorkspaceMode(workspace.mode)) return
        if (!state.workspaces.some((candidate) => candidate.id === workspace.id)) {
          // The event's `folderPath` is the workspace's own folder, which for a
          // worktree chat is the worktree; the block it belongs in is the
          // project it was cut from, which the workspace object itself carries.
          const insertFolderKey = workspaceFolderKey(workspaceProjectRoot(workspace))
          const blockStart = state.workspaces.findIndex(
            (candidate) => workspaceFolderKey(workspaceProjectRoot(candidate)) === insertFolderKey,
          )
          if (blockStart === -1) {
            state.workspaces.unshift(workspace)
          } else {
            state.workspaces.splice(blockStart, 0, workspace)
          }
        }
        state.workspaceRegistryEmptyState = null
        if (!view) {
          normalizeWindowAssignments(state)
          return
        }
        const guessed = chatKeyOfWorkspace(state, workspace.id)
        if (guessed && guessed !== view.key) rekeyChatView(state, guessed, view.key)
        takeChatView(state, view)
        if (view.route === null && view.environmentId !== null) state.ownEnvironmentId ??= view.environmentId
        for (const windowState of state.workspaceWindows) {
          windowState.chats = windowState.chats.filter((key) => key !== view.key)
        }
        const target = ensureWorkspaceWindow(state, windowId)
        target.chats = [view.key, ...target.chats]
        // A workspace created in the background (a scheduled run) joins the
        // list and leaves what the window shows alone, as main's reducer does.
        if (activate) {
          target.activeChat = view.key
          if (Number.isFinite(createdAt)) target.lastFocusedAt = createdAt
          if (isCurrentWindowTarget) state.activeChat = view.key
        }
        normalizeWindowAssignments(state)
      }),

    // The registry's own reducers, so a window places and forgets views by the
    // same rule main does (`shared/workspace-sync.ts`).
    // The registry's place, applied as it decided it: this window never
    // ranks two views of one address itself (`applyChatViewPlacement`).
    applyChatViewsPlacedEvent: ({ environmentId, becomes, views, createdAt }) =>
      set((state) => {
        applyChatViewPlacement(
          state,
          { environmentId, becomes, views: views.map((view) => windowChatView(view)) },
          createdAt,
        )
        normalizeWindowAssignments(state)
      }),

    applyWorkspaceRemovedEvent: (workspaceId, droppedChats) =>
      set((state) => {
        const idx = state.workspaces.findIndex((w) => w.id === workspaceId)
        const [removed] = idx === -1 ? [] : state.workspaces.splice(idx, 1)
        // The registry names the views that went with it; a window that
        // removed the record itself already dropped what it could tell.
        if (droppedChats) state.chatViews = state.chatViews.filter((view) => !droppedChats.includes(view.key))
        else if (removed) dropViewsOfRemovedRecords(state, [removed], windowAddressing(state))
        else return
        fallBackFromRemovedActiveChat(state)
        normalizeWindowAssignments(state)
      }),

    applyChatViewsForgottenEvent: ({ route, createdAt }) =>
      set((state) => {
        forgetChatViews(state, route, createdAt)
        normalizeWindowAssignments(state)
      }),

    // The registry's open, as the registry applied it; this window's own
    // active chat moves only when the chat opened in front here.
    applyChatViewOpenedEvent: ({ view, windowId, activate, createdAt, isCurrentWindow }) =>
      set((state) => {
        const shown = state.activeChat
        takeChatView(state, view)
        openChatView(state, { view, windowId, activate }, createdAt)
        if (activate && isCurrentWindow) {
          state.activeChat = view.key
          clearRoutedSurfaces(state)
        } else {
          // What this window showed stays, unless the open took it to another
          // window: then this window shows its own window's active chat.
          const own = state.workspaceWindows.find(
            (windowState) => windowState.id === getCurrentWorkspaceWindowIdForSlice(),
          )
          state.activeChat = !own || (shown !== null && own.chats.includes(shown)) ? shown : own.activeChat
        }
        normalizeWindowAssignments(state)
      }),

    applyChatViewClosedEvent: ({ chat, createdAt }) =>
      set((state) => {
        const shown = state.activeChat
        closeChatView(state, chat, createdAt)
        // This window shows its own window's active chat when the closed one was in front here.
        if (shown === chat) {
          const own = state.workspaceWindows.find(
            (windowState) => windowState.id === getCurrentWorkspaceWindowIdForSlice(),
          )
          state.activeChat = own?.activeChat ?? null
        }
        normalizeWindowAssignments(state)
      }),

    openWorkspaceInWindow: async (windowId, workspaceId) => {
      const actions = getState() as unknown as Pick<
        WorkspacesSliceActions,
        'moveWorkspaceToWindow' | 'setActiveWorkspaceForWindow'
      >
      const before = getState()
      // A record's chat, or another machine's held by address (a layer by its view's key).
      const isRecord = before.workspaces.some((workspace) => workspace.id === workspaceId)
      if (!isRecord && !chatViewByKey(before, workspaceId)) return false
      const holder = windowOfWorkspace(before, workspaceId)
      if (holder && holder.id !== windowId) actions.moveWorkspaceToWindow(workspaceId, windowId, holder.id)
      actions.setActiveWorkspaceForWindow(windowId, workspaceId)
      const record = getState().workspaces.find((workspace) => workspace.id === workspaceId)
      const target = record ? chatTargetOfRecord(record) : null
      if (target) await openingChats.get(`${windowId}\u0000${target.route ?? ''}\u0000${target.chatId}`)
      return windowOfWorkspace(getState(), workspaceId)?.id === windowId
    },

    openChatInWindow: async (windowId, chat, options = {}) => {
      await openChatAt(getState(), windowId, chat, options.activate !== false, {
        ...(options.newWindow ? { newWindow: true as const } : {}),
        ...(options.revealAgent ? { revealAgent: options.revealAgent } : {}),
      })
      const state = getState()
      const view = viewAtAddress(state, chat)
      if (!view || !state.workspaceWindows.some((each) => each.id === windowId && each.chats.includes(view.key)))
        return null
      return layerIdOfChatView(state, view)
    },

    closeChatAtAddress: (chat) => {
      const view = viewAtAddress(getState(), chat)
      if (view) void workspaceSyncClient.dispatchCloseChatView(view.key)
    },

    // A star and a colour are the person's marks on the record, reported as
    // every hand-edited field is: main keeps them across a restart, the other
    // windows learn them from its broadcast, and a paired device reads them
    // off the chat list.
    setWorkspaceHighlight: (id, highlight) => {
      let next: WorkspaceHighlight | null = null
      let before: WorkspaceHighlight | undefined
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws) return
        before = ws.highlight ? { ...ws.highlight } : undefined
        const current: WorkspaceHighlight = ws.highlight ?? { starred: false, color: null }
        next = {
          starred: highlight.starred ?? current.starred,
          color: highlight.color === undefined ? current.color : highlight.color,
        }
        ws.highlight = next
      })
      if (next) {
        const { starred, color } = next as WorkspaceHighlight
        askChatChange(id, { kind: 'highlight', starred, color }, { highlight: next }, { highlight: before })
      }
    },

    clearWorkspaceHighlight: (id) => {
      let cleared = false
      let before: WorkspaceHighlight | undefined
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws) return
        before = ws.highlight ? { ...ws.highlight } : undefined
        ws.highlight = undefined
        cleared = true
      })
      if (cleared)
        askChatChange(
          id,
          { kind: 'highlight', starred: false, color: null },
          { highlight: undefined },
          { highlight: before },
        )
    },

    // A hand decision about rest (settled-chats, 2026-09-07). Settle parks the
    // row in its folder's Settled shelf and records the decision so the sweep
    // leaves it alone; Un-settle brings it back and HOLDS it back — without
    // the override the sweep would re-settle a three-day-idle row on its next
    // tick. Applied locally at once, then sent to main as the gesture it is,
    // with the reading of the row it was made on: main decides it, with its
    // own clock, and refuses one made on a chat that moved on meanwhile
    // (`fromWindow`), which puts the row back where main has it.
    setWorkspaceSettled: (id, settled) => {
      let request: WorkspaceLifecycleRequest | null = null
      let seen: StudioChatSeen | null = null
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws) return
        const snapshot = workspaceLifecycleSnapshot(ws)
        const now = Date.now()
        seen = chatRestSeen(ws, now)
        Object.assign(ws, settled ? settleWorkspacePatch(ws, now, 'settled') : wakeWorkspacePatch('active', ws, now))
        request = {
          workspaceId: id,
          snapshot,
          intent: settled
            ? typeof ws.lastTerminalActivityAt === 'number'
              ? { kind: 'settle', lastInputAt: ws.lastTerminalActivityAt }
              : { kind: 'settle' }
            : { kind: 'unsettle' },
        }
      })
      // A hand gesture is this window's to report, whichever window routes the row.
      return request && seen ? sendLifecycleIntent(request, seen) : Promise.resolve(null)
    },

    // Not a hand gesture: the primary window's cleanup sweep stamps it when it
    // gives a settled chat's worktree back, and whichever window brings the
    // worktree back clears it. Either is the only window that knows, so it
    // reports whatever window routes the row.
    setWorkspaceWorktreeReclaimed: (id, reclaimedAt) => {
      let patch: WorkspaceFieldsPatch | null = null
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws?.worktree || (ws.worktree.reclaimedAt ?? null) === reclaimedAt) return
        const { reclaimedAt: _previous, ...rest } = ws.worktree
        const worktree = reclaimedAt === null ? rest : { ...rest, reclaimedAt }
        ws.worktree = worktree
        patch = { worktree }
      })
      if (patch) void workspaceSyncClient.dispatchUpdateWorkspaceFields(id, patch)
    },

    // A New chat on a worktree opens before its worktree exists, folderless;
    // the window that made the worktree gives it the folder, which only it
    // knows, so it reports whatever window routes the row.
    setWorkspaceChatFolder: (id, folderPath, worktree) => {
      const patch: WorkspaceFieldsPatch = { folderPath, worktree }
      let changed = false
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws) return
        ws.folderPath = folderPath
        ws.worktree = worktree
        changed = true
      })
      if (changed) void workspaceSyncClient.dispatchUpdateWorkspaceFields(id, patch)
    },

    // The row menu's Auto-settle switch. Settles and wakes nothing by itself:
    // the sweep reads it on its next tick.
    setWorkspaceAutoSettle: (id, enabled) => {
      let changed = false
      let before: Workspace['autoSettleEnabled']
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws || (ws.autoSettleEnabled === true) === enabled) return
        before = ws.autoSettleEnabled
        Object.assign(ws, { autoSettleEnabled: enabled ? true : null })
        changed = true
      })
      if (changed)
        askChatChange(
          id,
          { kind: 'auto-settle', enabled },
          { autoSettleEnabled: enabled ? true : null },
          { autoSettleEnabled: before },
        )
    },

    // The row menu's Auto compact switch: `true` or `false` for this chat,
    // `null` to follow the app-wide default again. Compacts nothing by
    // itself: main's scheduler reads it the next time it looks.
    setWorkspaceAutoCompact: (id, enabled) => {
      const patch: WorkspaceFieldsPatch = { autoCompactEnabled: enabled }
      let changed = false
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws || (ws.autoCompactEnabled ?? null) === enabled) return
        Object.assign(ws, patch)
        changed = true
      })
      if (changed) void workspaceSyncClient.dispatchUpdateWorkspaceFields(id, patch)
    },

    // Sleep by hand (snooze, 2026-09-10): the row leaves the active list for
    // its folder's Snoozed shelf until `wakeAt`, and `null` brings it back now.
    //
    // The RECORD only. Suspending the chat's terminals is the sidebar's half
    // (`snoozeWorkspaceById`), which is also the layer that kills them for
    // Settle — the store never talks to a pty.
    //
    // Nothing schedules the wake: the row simply stops reading as asleep once
    // the stamp is in the past. A hand gesture, so it reports from whichever
    // window made it, and main decides it, exactly as Settle does.
    setWorkspaceSnoozed: (id, wakeAt) => {
      let request: WorkspaceLifecycleRequest | null = null
      let seen: StudioChatSeen | null = null
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws) return
        // Waking a row that was never asleep is a no-op, not a write. The menu
        // only offers Wake on a sleeping row, but a write here would broadcast
        // a field patch — and wake every other window's copy of the row — to
        // say nothing.
        if (wakeAt === null && !hasSnooze(ws)) return
        const snapshot = workspaceLifecycleSnapshot(ws)
        seen = chatRestSeen(ws, Date.now())
        Object.assign(ws, wakeAt === null ? wakeSnoozedWorkspacePatch() : snoozeWorkspacePatch(wakeAt))
        request = {
          workspaceId: id,
          snapshot,
          intent: wakeAt === null ? { kind: 'wake' } : { kind: 'snooze', until: wakeAt },
        }
      })
      return request && seen ? sendLifecycleIntent(request, seen) : Promise.resolve(null)
    },

    // Monotonic: `lastTerminalActivityAt` only moves forward, and is fed from the
    // session's last input (a keystroke, or an automation driving the chat),
    // not terminal output — so reopening a workspace never advances it. See
    // deriveWorkspaceLastInputAt.
    //
    // Input wakes a resting workspace: it leaves the Settled shelf, and any
    // hand decision about its rest is spent with it (new activity resumes the
    // usual rules). Only input that ADVANCES the clock counts — the sessions
    // are re-listed on every window mount with the same stamps they had, and a
    // replay must not un-settle a row the person put to rest after typing.
    //
    // Main's copy of the clock is what a restart rebuilds the row from, so it
    // is refreshed here too, on a coarse cadence (the sweep needs days, not
    // seconds): the first report per window, then whenever the clock has
    // moved a minute past the last copy sent. A rest decision sends the clock
    // with it (`settleWorkspacePatch`), so main is never behind a decision.
    recordWorkspaceTerminalActivity: (id, lastInputAt) => {
      let patch: WorkspaceFieldsPatch | null = null
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws) return
        const previous = ws.lastTerminalActivityAt
        if (typeof previous === 'number' && previous >= lastInputAt) return
        ws.lastTerminalActivityAt = lastInputAt
        const synced = activityClockSyncedAt.get(id)
        const syncClock = synced === undefined || lastInputAt - synced >= WORKSPACE_ACTIVITY_CLOCK_SYNC_MS
        const speaks = thisWindowSpeaksFor(state, id)
        if (isSettledWorkspace(ws) || ws.settledOverride != null) {
          const wake = wakeWorkspacePatch(null, ws, lastInputAt)
          Object.assign(ws, wake)
          if (speaks) patch = { ...wake, lastTerminalActivityAt: lastInputAt }
        } else if (syncClock && speaks) {
          patch = { lastTerminalActivityAt: lastInputAt }
        }
      })
      if (patch) {
        activityClockSyncedAt.set(id, lastInputAt)
        void workspaceSyncClient.dispatchUpdateWorkspaceFields(id, patch)
      }
    },

    // Monotonic like the stamp above, fed from the hook-reported
    // `UserPromptSubmit` of any agent in the workspace (WorkspaceManager
    // mirrors it off the session snapshots) and, for a conversation-runtime
    // chat that has no pty to report one, from the chat pane's own send.
    //
    // This is what the sidebar orders by, so it goes to main on every advance
    // rather than on the coarse cadence the keystroke clock uses: messages are
    // rare, and a restart that rebuilt the row from a minute-old copy would
    // deal the list a different order than the one the person left.
    //
    // A message wakes a resting row exactly as a keystroke does — it is the
    // person returning, and it spends any hand decision about rest with them.
    // Only a message that ADVANCES the clock counts, for the reason the
    // keystroke path gives: a re-listed session replays the stamp it already
    // had, and that must not un-settle a row the person put to rest after
    // speaking.
    recordWorkspaceUserMessage: (id, at) => {
      let patch: WorkspaceFieldsPatch | null = null
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws) return
        if (typeof ws.lastUserMessageAt === 'number' && ws.lastUserMessageAt >= at) return
        ws.lastUserMessageAt = at
        const speaks = thisWindowSpeaksFor(state, id)
        if (isSettledWorkspace(ws) || ws.settledOverride != null) {
          // The wake lands locally whichever window saw the message; only the
          // window that speaks for the row tells main, exactly as the
          // keystroke path does.
          const wake = wakeWorkspacePatch(null, ws, at)
          Object.assign(ws, wake)
          if (speaks) patch = { ...wake, lastUserMessageAt: at }
        } else if (speaks) {
          patch = { lastUserMessageAt: at }
        }
      })
      if (patch) void workspaceSyncClient.dispatchUpdateWorkspaceFields(id, patch)
    },

    // Monotonic like the stamp above, fed from the hook-reported turn end of any
    // agent in the workspace (WorkspaceManager mirrors it off the session
    // snapshots). An agent finishing is not the person returning, so it never
    // wakes a resting row — but it is activity for the rest sweep, so main's
    // copy is kept current; turn ends are rare enough to send every advance.
    recordWorkspaceTurnEnd: (id, at) => {
      let report = false
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws) return
        if (typeof ws.lastTurnEndedAt === 'number' && ws.lastTurnEndedAt >= at) return
        ws.lastTurnEndedAt = at
        report = thisWindowSpeaksFor(state, id)
      })
      if (report) void workspaceSyncClient.dispatchUpdateWorkspaceFields(id, { lastTurnEndedAt: at })
    },

    speaksForWorkspace: (id) => thisWindowSpeaksFor(getState(), id),

    forgetFolder: (folderPath) =>
      set((state) => {
        if (!folderPath) return
        const normalize = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/u, '').toLowerCase()
        const key = normalize(folderPath)
        const before = state.workspaces
        state.workspaces = state.workspaces.filter((ws) => {
          // Matched on the project the workspace files under, not its own
          // folder, so forgetting a project also takes its worktree chats with
          // it. The forget dialog counts the group's rows and promises to close
          // them; a surviving worktree row would re-found the header it just
          // said goodbye to.
          const projectRoot = workspaceProjectRoot(ws)
          if (!projectRoot) return true
          return normalize(projectRoot) !== key
        })
        dropViewsOfRemovedRecords(
          state,
          before.filter((ws) => !state.workspaces.includes(ws)),
          windowAddressing(state),
        )
        fallBackFromRemovedActiveChat(state)
        normalizeWindowAssignments(state)
        // Recents are bare paths with no marker to read, so a worktree path that
        // predates the project rule is recognised by the container convention
        // alone. Without this the forgotten project comes straight back in New
        // chat's picker as a project named after the worktree slug.
        state.appSettings.recentWorkspaceFolders = state.appSettings.recentWorkspaceFolders.filter(
          (folder) => normalize(workspaceProjectRootOf({ folderPath: folder }) ?? folder) !== key,
        )
        if (state.workspaces.length === 0) {
          // forgetFolder is the second explicit removal path that can leave
          // workspaces=[]. Mirror removeWorkspace's intent record so the
          // empty-snapshot guard treats this as a valid intentional empty
          // rather than a dangerous wipe.
          state.workspaceRegistryEmptyState = {
            reason: 'user_removed_all',
            updatedAt: new Date().toISOString(),
          }
        }
      }),

    addWorkspace: (template, options) => {
      let id = nanoid()
      // Captured so creation is broadcast through main as a workspace.created
      // event. Local creation stays the functional path; storage-event sync is
      // the rollback. Fire-and-forget after the synchronous set().
      let createdEventPayload: {
        workspace: Workspace & { layoutModel: IJsonModel }
        windowId: WorkspaceWindowId
        folderPath: string | null
        activate: boolean
      } | null = null
      // Started without being looked at (⌘⏎ from New chat): the window keeps
      // what it shows, and main is told so, or its echo would bring it front.
      const activate = options?.activate !== false
      // The agents that moved in from `moveLayoutAgentsFrom`, removed from that
      // workspace in main once the create that carries them has been sent.
      const movedInAgentIds: AgentId[] = []

      set((state) => {
        const folderPath = options?.folderPath ?? null
        const recordedHostId = hostIdToRecord(options?.hostId, folderPath)
        const fallbackName = `${template.name} ${state.workspaces.length + 1}`
        const explicitMode = options?.mode
        const targetWindowId =
          options?.windowId ??
          (state.activeChat
            ? state.workspaceWindows.find((windowState) => windowState.chats.includes(state.activeChat!))?.id
            : null) ??
          state.primaryWorkspaceWindowId
        const workspaceName = options?.name?.trim() || fallbackName
        // Only a workspace on an app-minted name ("Chat 44", "Solo 3") is a
        // candidate for auto-titling. A wizard-typed name or a chained run's
        // name is already meaningful and is locked here so the first prompt
        // never overwrites it. A SHAPE test, deliberately: the New chat button
        // passes its own per-folder ordinal ("Chat 63") while `fallbackName`
        // numbers globally, so comparing the two strings locked every new chat
        // at birth and the first prompt never named anything.
        const titleLocked = !isDefaultWorkspaceName(workspaceName, template.name)
        // The template's agent ids (`agent-1`, `agent-2`) are placeholders every
        // workspace made from it would share; this one's agents take ids of
        // their own, and the layout's tabs follow them.
        const moveFrom = options?.moveLayoutAgentsFrom
          ? state.workspaces.find((candidate) => candidate.id === options.moveLayoutAgentsFrom)
          : undefined
        const templateLayout = options?.moveLayoutAgentsFrom
          ? template.layout
          : instantiateTemplateAgentIds(template.layout).layout
        const agents: Workspace['agents'] = {}
        if (options?.moveLayoutAgentsFrom) {
          // Each record moves within this one write, so no reader ever sees the
          // agent in both chats or in neither.
          for (const { id: agentId } of collectTemplateAgentTabs(templateLayout)) {
            const record = moveFrom?.agents[agentId]
            if (!moveFrom || !record) continue
            // A plain copy: the record also rides the create command, which must
            // not carry a draft that is revoked when this write ends.
            agents[agentId] = isDraft(record) ? current(record) : record
            delete moveFrom.agents[agentId]
            movedInAgentIds.push(agentId)
          }
        } else if (options?.seedAgent?.terminal) {
          // A terminal seed: the lone agent tab is swapped for a terminal tab
          // in the layout below, so no agent record is created for it.
        } else {
          const templateAgentCli =
            typeof options?.templateAgentCli === 'string' && options.templateAgentCli.trim()
              ? options.templateAgentCli.trim()
              : state.appSettings.lastSelectedCli
          const agentPatch = options?.seedAgent?.agentPatch
          collectTemplateAgentTabs(templateLayout).forEach((agent, index) => {
            // A generic template tab label ("Agent", "Agent 2", "A1") is a slot
            // placeholder, never an identity — every agent gets a real picked
            // name (the layout tab renames itself to agent.name on render). A
            // distinctive name from a user-saved template survives.
            const templateName = agent.name && !isPlaceholderAgentName(agent.name) ? agent.name : undefined
            const base = {
              ...deps.defaultAgent(agent.id, templateName ?? deps.pickWorkspaceAgentName(agents)),
              cli: templateAgentCli,
            }
            // The solo-chat template has a single agent tab; merge the seed patch
            // onto it so an Open-in-new-chat agent (a conversation agent, an
            // agent with a skill attached) is initialized at creation time,
            // race-free before first render.
            agents[agent.id] = index === 0 && agentPatch ? { ...base, ...agentPatch } : base
          })
        }
        // Standard/dev templates: when a seed renames the lone tab or swaps it
        // for a terminal, apply that transform.
        const standardLayout =
          options?.seedAgent && (options.seedAgent.tabName || options.seedAgent.terminal)
            ? applySoloChatSeed(templateLayout, options.seedAgent)
            : templateLayout
        const newWorkspace: Workspace = {
          id,
          name: workspaceName,
          ...(titleLocked ? { titleLocked: true } : {}),
          // Module-contributed workspace types: the explicit mode from
          // buildModuleTypeCreation IS the identity every mode-derived surface
          // (panel scopes, run glyphs, the not-installed state, creation
          // re-resolution) keys on — dropping it to 'standard' silently strips
          // all of them.
          mode: explicitMode ?? 'standard',
          folderPath,
          folderMissing: false,
          // Only a machine its folder would not imply is written: an absent
          // hostId already means this machine (or, for a folder inside a
          // distribution, that distribution), so every workspace on macOS and
          // Linux stays exactly the record it always was.
          ...(recordedHostId ? { hostId: recordedHostId } : {}),
          // A chat on a WSL distribution is that distribution's Studio's from
          // the start (design-wsl-ssh-direct PR 3c): its record here is the
          // copy main makes there, and its chat view asks the distribution.
          ...(options?.environment
            ? { environment: options.environment }
            : recordedHostId && isWslHostId(recordedHostId)
              ? {
                  environment: {
                    kind: 'wsl' as const,
                    id: distroOfHostId(recordedHostId)!,
                    label: executionHostLabel(recordedHostId, 'win32'),
                  },
                }
              : {}),
          ...(options?.worktree ? { worktree: options.worktree } : {}),
          templateId: template.id,
          agents,
          worktreeState: deps.defaultWorkspaceWorktreeState(),
          createdAt: Date.now(),
        }
        // Its chat's view, keyed as this window can tell before the registry
        // answers; the registry's created event confirms or moves the key. A
        // second record of a chat a view already holds keeps that view.
        const made = viewOfRecord(
          newWorkspace,
          { layoutModel: standardLayout },
          newWorkspace.createdAt,
          windowAddressing(state),
        )
        const chat = made.key
        if (!chatViewByKey(state, chat)) {
          state.chatViews.push(
            windowChatView(made, {
              editorState: deps.defaultEditorState(),
              fileExplorerState: defaultWorkspaceFileExplorerState(),
            }),
          )
        }
        // New workspaces appear at the top of their folder's block (newest
        // first), matching the recency-ordered sidebar. A brand-new folder
        // lands at the head of the registry so its group renders first. Manual
        // drag-reorder still rewrites this order afterward.
        //
        // The block is the workspace's PROJECT, so a worktree chat lands at the
        // head of the project it was cut from rather than at the head of the
        // whole registry, which would yank that project's group to the top.
        const insertFolderKey = workspaceFolderKey(workspaceProjectRoot(newWorkspace))
        const blockStart = state.workspaces.findIndex(
          (existing) => workspaceFolderKey(workspaceProjectRoot(existing)) === insertFolderKey,
        )
        if (blockStart === -1) {
          state.workspaces.unshift(newWorkspace)
        } else {
          state.workspaces.splice(blockStart, 0, newWorkspace)
        }
        // Recents feed New chat's project picker, so a worktree chat contributes
        // the PROJECT it was cut from — its own folder would show up there as a
        // project named after the worktree slug. A chat started without a
        // project adds nothing: "No project" is a row of the picker's own.
        const recentFolder = workspaceProjectRoot(newWorkspace) ?? folderPath
        if (recentFolder && !isProjectlessChatsRoot(recentFolder)) {
          state.appSettings.recentWorkspaceFolders = normalizeRecentWorkspaceFolders(
            [recentFolder],
            state.appSettings.recentWorkspaceFolders,
          )
        }
        if (activate) {
          state.activeChat = chat
          if (!options?.background) clearRoutedSurfaces(state)
        }
        for (const windowState of state.workspaceWindows) {
          windowState.chats = windowState.chats.filter((key) => key !== chat)
        }
        const targetWindow = ensureWorkspaceWindow(state, targetWindowId)
        targetWindow.chats = [chat, ...targetWindow.chats]
        // Not activated, a window that had nothing to show still comes to
        // show it (normalizeWindowAssignments): a window never has workspaces
        // and none active.
        if (activate || !targetWindow.activeChat) targetWindow.activeChat = chat
        normalizeWindowAssignments(state)
        state.workspaceRegistryEmptyState = null
        // The create carries the layout it was made with: the registry takes
        // it out of the record into the chat's view.
        createdEventPayload = {
          workspace: { ...newWorkspace, layoutModel: standardLayout },
          windowId: targetWindowId,
          folderPath,
          activate,
        }
      })

      if (createdEventPayload) {
        const { workspace, windowId, folderPath, activate: activated } = createdEventPayload
        void workspaceSyncClient.dispatchCreateWorkspace(
          workspace,
          windowId,
          folderPath,
          activated ? {} : { activate: false },
        )
        // Sent after the create, so main holds the agent in one chat or the
        // other throughout, never in neither.
        for (const agentId of movedInAgentIds) {
          void workspaceSyncClient.dispatchUpdateWorkspaceAgent(options!.moveLayoutAgentsFrom!, agentId, null)
        }
      }
      return id
    },

    // Main tombstones the id as it removes the record, so a lagging window's
    // optimistic edit against this workspace is rejected rather than
    // resurrecting it.
    removeWorkspace: (id) => {
      void workspaceSyncClient.dispatchRemoveWorkspace(id)
      set((state) => {
        const idx = state.workspaces.findIndex((w) => w.id === id)
        if (idx === -1) return
        const [removed] = state.workspaces.splice(idx, 1)
        dropViewsOfRemovedRecords(state, removed ? [removed] : [], windowAddressing(state))
        fallBackFromRemovedActiveChat(state)
        normalizeWindowAssignments(state)
        if (state.workspaces.length === 0) {
          // Explicit registry empty-state record: the one thing that tells main
          // an empty registry is intent rather than a fault, so hydration seeds
          // empty instead of refusing. addWorkspace clears it.
          state.workspaceRegistryEmptyState = {
            reason: 'user_removed_all',
            updatedAt: new Date().toISOString(),
          }
        }
      })
    },

    // Applied optimistically, then asked of main. Main decides with
    // per-field last-write-wins on the name stamp: the later gesture wins
    // whatever order the two commands arrive in, and the window that loses
    // converges on main's broadcast. The lock travels with the name — without
    // it the winning rename would still be auto-titled over.
    renameWorkspace: (id, name) => {
      let accepted: string | null = null
      let before: Pick<Workspace, 'name' | 'titleLocked'> | null = null
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws) return
        before = { name: ws.name, titleLocked: ws.titleLocked }
        ws.name = name.trim() || ws.name
        // A hand-typed name is final: auto-titling must never overwrite it, and
        // the lock is set even when the rename was a no-op (the user retyping
        // the same name is still them settling on it).
        ws.titleLocked = true
        accepted = ws.name
      })
      if (accepted && before)
        askChatChange(id, { kind: 'rename', name: accepted }, { name: accepted, titleLocked: true }, before)
    },

    // Name a still-default workspace after the first real prompt sent inside it.
    // A no-op once the name is locked — by an earlier auto-title, a manual
    // rename, or an explicit name at creation — which is what stops the title
    // moving when a second prompt or a second terminal arrives.
    //
    // Takes the raw prompt rather than a finished title so the derivation stays
    // in one place and a rejected prompt (an app-injected skill drop, filler)
    // leaves the workspace unlocked for the next one.
    autoTitleWorkspaceFromPrompt: (id, prompt) => {
      let accepted: string | null = null
      let before: Pick<Workspace, 'name' | 'titleLocked'> | null = null
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws || ws.titleLocked) return
        const title = deriveWorkspaceTitle(prompt)
        if (!title) return
        before = { name: ws.name, titleLocked: ws.titleLocked }
        ws.name = title
        ws.titleLocked = true
        accepted = title
      })
      if (accepted && before)
        askChatChange(id, { kind: 'rename', name: accepted }, { name: accepted, titleLocked: true }, before)
      return accepted
    },

    applyGeneratedWorkspaceTitle: (id, rawTitle, replacing) => {
      // The service guards its answer, but this is a public action, and the
      // two beside it (rename, auto-title) each refuse an empty name themselves.
      const title = rawTitle.trim()
      if (!title) return false
      let landed = false
      let before: Pick<Workspace, 'name' | 'titleLocked'> | null = null
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws) return
        // `titleLocked` is the one gate every other path uses for "still the
        // app's name"; a hand rename and an explicit name at birth both set it.
        const stillOurs = replacing !== null ? ws.name === replacing : !ws.titleLocked
        if (!stillOurs || ws.name === title) return
        before = { name: ws.name, titleLocked: ws.titleLocked }
        ws.name = title
        ws.titleLocked = true
        landed = true
      })
      if (landed && before)
        askChatChange(id, { kind: 'rename', name: title }, { name: title, titleLocked: true }, before)
      return landed
    },

    setActiveWorkspace: (id) => {
      // Opening a chat spends its snooze and says its opening, whichever door
      // it came through (`noteWorkspaceOpening`, `spendSnoozeOnOpening`).
      let wake: WorkspaceLifecycleRequest | null = null
      noteWorkspaceOpening(getState(), id)
      // A chat with no view is opened in this window by the registry; what
      // the window shows meanwhile stays.
      const opening = !chatViewOfWorkspace(getState(), id) && getState().workspaces.some((w) => w.id === id)
      set((state) => {
        const chat = chatViewOfWorkspace(state, id)?.key ?? null
        if (opening) {
          clearRoutedSurfaces(state)
          wake = spendSnoozeOnOpening(state, id)
          return
        }
        state.activeChat = chat
        // Leaving a door-routed full-page surface for a workspace (epic 1704);
        // an open modal closes with it so the workspace lands unobscured.
        clearRoutedSurfaces(state)
        const windowState = findWorkspaceWindow(state, id)
        const seenAt = Date.now()
        if (windowState) {
          windowState.activeChat = chat
          windowState.lastFocusedAt = seenAt
        }
        wake = spendSnoozeOnOpening(state, id)
      })
      // Selecting is a hand gesture, asked of the chat's Studio by the window
      // that made it — the rule `setWorkspaceSettled` follows, for the same reason.
      if (wake) void sendLifecycleIntent(wake, null)
      if (opening) void openChatOfRecord(getState(), getCurrentWorkspaceWindowIdForSlice(), id, true)
    },

    setFolderPath: (id, folderPath) =>
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        // A chat another environment holds (an SSH machine's, a WSL
        // distribution's) keeps the folder that environment gives it: this
        // record is its copy (none is left since data format 10). A folder picked here
        // would re-root it to this computer, and its chat would be read under
        // a key the machine never wrote.
        if (ws?.environment) return
        if (ws) {
          const folderChanged = ws.folderPath !== folderPath
          ws.folderPath = folderPath
          ws.folderMissing = false
          const view = folderChanged ? chatViewOfWorkspace(state, id) : undefined
          if (view) {
            // The new folder invalidates folder/repo-scoped view state: the file
            // selection, the Backlog item (keyed by folder-relative path), and the
            // Git scope/commit drafts all belong to the previous folder.
            view.fileExplorerState = defaultWorkspaceFileExplorerState()
            view.backlogState = undefined
            view.gitPanelState = undefined
          }
          if (folderPath) {
            state.appSettings.recentWorkspaceFolders = normalizeRecentWorkspaceFolders(
              [folderPath],
              state.appSettings.recentWorkspaceFolders,
            )
          }
        }
      }),

    setFolderMissing: (id, folderMissing) =>
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (ws) ws.folderMissing = folderMissing
      }),

    setFileExplorerExpandedPaths: (id, expandedPaths) =>
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        // Preserve the persisted selection; only the expanded set is changing here.
        ws.fileExplorerState = normalizeWorkspaceFileExplorerState({
          expandedPaths,
          selectedPath: ws.fileExplorerState?.selectedPath ?? null,
          folderRoles: ws.fileExplorerState?.folderRoles,
        })
      }),

    setFileExplorerFolderRole: (id, folderPath, role) =>
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        const folderRoles = { ...ws.fileExplorerState?.folderRoles }
        // A null role CLEARS the mark rather than storing "none": the absence
        // of an entry is what lets a folder inherit from an ancestor again.
        if (role) folderRoles[folderPath] = role
        else delete folderRoles[folderPath]
        ws.fileExplorerState = normalizeWorkspaceFileExplorerState({
          expandedPaths: ws.fileExplorerState?.expandedPaths ?? [],
          selectedPath: ws.fileExplorerState?.selectedPath ?? null,
          folderRoles,
        })
      }),

    setFileExplorerSelectedPath: (id, selectedPath) =>
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        ws.fileExplorerState = normalizeWorkspaceFileExplorerState({
          expandedPaths: ws.fileExplorerState?.expandedPaths ?? [],
          selectedPath,
          folderRoles: ws.fileExplorerState?.folderRoles,
        })
      }),

    setBacklogViewState: (id, patch) =>
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        const current = ws.backlogState ?? defaultWorkspaceBacklogState()
        ws.backlogState = normalizeWorkspaceBacklogState({ ...current, ...patch })
      }),

    setGitPanelState: (id, patch) =>
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws) return
        const current = ws.gitPanelState ?? defaultWorkspaceGitPanelState()
        ws.gitPanelState = normalizeWorkspaceGitPanelState({ ...current, ...patch })
      }),

    setLastActiveAgent: (id, agentId) =>
      set((state) => {
        const ws = state.workspaces.find((w) => w.id === id)
        if (!ws) return
        const next = typeof agentId === 'string' && agentId.trim().length > 0 ? agentId.trim() : null
        // The guard is the point: selection fires on mount, on every layout
        // change and on every programmatic focus, and an unconditional write
        // would mark the registry dirty on each one.
        if ((ws.lastActiveAgentId ?? null) === next) return
        ws.lastActiveAgentId = next
      }),

    setGitCommitDraft: (id, scopeId, text) =>
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws || scopeId.length === 0) return
        const current = ws.gitPanelState ?? defaultWorkspaceGitPanelState()
        const commitDraftsByScopeId = { ...current.commitDraftsByScopeId }
        if (text.trim().length > 0) commitDraftsByScopeId[scopeId] = text
        else delete commitDraftsByScopeId[scopeId]
        ws.gitPanelState = normalizeWorkspaceGitPanelState({ ...current, commitDraftsByScopeId })
      }),

    clearGitCommitDraft: (id, scopeId) =>
      set((state) => {
        const ws = chatViewOfWorkspace(state, id)
        if (!ws?.gitPanelState) return
        if (!(scopeId in ws.gitPanelState.commitDraftsByScopeId)) return
        const commitDraftsByScopeId = { ...ws.gitPanelState.commitDraftsByScopeId }
        delete commitDraftsByScopeId[scopeId]
        ws.gitPanelState = { ...ws.gitPanelState, commitDraftsByScopeId }
      }),

    setWorkspaceModuleState: (workspaceId, moduleId, moduleStateValue) => {
      let updated = false
      set((state) => {
        const ws = chatViewOfWorkspace(state, workspaceId)
        if (!ws) return
        if (moduleStateValue === undefined || moduleStateValue === null) {
          if (ws.moduleState && moduleId in ws.moduleState) {
            delete ws.moduleState[moduleId]
            if (Object.keys(ws.moduleState).length === 0) delete ws.moduleState
          }
        } else {
          ;(ws.moduleState ??= {})[moduleId] = moduleStateValue
        }
        updated = true
      })
      return updated
    },

    moveAgentToWorkspace: (sourceWorkspaceId, destWorkspaceId, agentId) => {
      if (sourceWorkspaceId === destWorkspaceId) return false
      // Decided before the write. An agent of the same id already in the
      // destination is a different agent (template-built chats all began with
      // an `agent-1`), and writing over it would lose its record while its
      // transcript and process live on with nothing pointing at them. Renaming
      // the arriving agent is no safer: its running process, transcript and
      // checkpoints are all filed under the id it has. So the move is refused
      // and both agents stay as they are.
      const workspaces = getState().workspaces
      const source = workspaces.find((w) => w.id === sourceWorkspaceId)
      const dest = workspaces.find((w) => w.id === destWorkspaceId)
      if (!source?.agents[agentId] || !dest || dest.agents[agentId]) return false
      let moved: AgentState | undefined
      set((state) => {
        const sourceDraft = state.workspaces.find((w) => w.id === sourceWorkspaceId)
        const destDraft = state.workspaces.find((w) => w.id === destWorkspaceId)
        const agent = sourceDraft?.agents[agentId]
        if (!sourceDraft || !destDraft || !agent || destDraft.agents[agentId]) return
        destDraft.agents[agentId] = agent
        delete sourceDraft.agents[agentId]
        moved = { ...(isDraft(agent) ? current(agent) : agent) }
      })
      if (!moved) return false
      // Main owns the registry: without these the move lived only in this
      // window, and main, every other window and the next start all kept the
      // agent in the chat it left. The whole record goes to the destination
      // first, as a new agent's seed does, and only then leaves the source, so
      // main never holds the agent in neither chat.
      void workspaceSyncClient.dispatchUpdateWorkspaceAgent(destWorkspaceId, agentId, moved)
      void workspaceSyncClient.dispatchUpdateWorkspaceAgent(sourceWorkspaceId, agentId, null)
      return true
    },

    removeAgent: (workspaceId, agentId) => {
      set((state) => {
        const workspace = state.workspaces.find((w) => w.id === workspaceId)
        if (!workspace?.agents[agentId]) return
        delete workspace.agents[agentId]
        // The agent's worktree is released with it: no longer `assigned`, so
        // the agent worktree cleanup may reclaim it once it is clean and its
        // work is merged (the cleanup decides that, never this). Left assigned,
        // it would be protected for ever by an owner that no longer exists.
        releaseWorktreeEntriesOwnedBy(workspace, agentId)
      })
      void workspaceSyncClient.dispatchUpdateWorkspaceAgent(workspaceId, agentId, null)
    },

    moveOpenFileToWorkspace: (sourceWorkspaceId, destWorkspaceId, path) => {
      if (sourceWorkspaceId === destWorkspaceId) return
      moveEditorBuffer(sourceWorkspaceId, destWorkspaceId, path)
      set((state) => {
        const source = chatViewOfWorkspace(state, sourceWorkspaceId)
        const dest = chatViewOfWorkspace(state, destWorkspaceId)
        if (!source || !dest) return
        const sourceEditor = source.editorState
        if (!sourceEditor) return
        const idx = sourceEditor.openFiles.findIndex((file) => file.path === path)
        if (idx === -1) return
        const [openFile] = sourceEditor.openFiles.splice(idx, 1)
        if (sourceEditor.activeFilePath === path) {
          sourceEditor.activeFilePath = sourceEditor.openFiles.at(-1)?.path ?? null
        }
        if (!dest.editorState) dest.editorState = deps.defaultEditorState()
        const destEditor = dest.editorState
        const existing = destEditor.openFiles.findIndex((file) => file.path === path)
        if (existing !== -1) {
          destEditor.openFiles[existing] = openFile
        } else {
          destEditor.openFiles.push(openFile)
        }
        destEditor.activeFilePath = path
      })
    },
  }
}
