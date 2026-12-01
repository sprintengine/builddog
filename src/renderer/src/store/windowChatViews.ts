import { parseEnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import { environmentOfRoute } from '../../../shared/environments'
import {
  chatTargetOfRecord,
  chatViewKeyOfRecord,
  isOwnChatView,
  viewIsOfRecord,
  type ChatView,
  type ChatViewAddressing,
  type ChatViewKey,
} from '../../../shared/chat-views'
import type {
  EditorState,
  Workspace,
  WorkspaceBacklogState,
  WorkspaceFileExplorerState,
  WorkspaceGitPanelState,
  WorkspaceId,
  WorkspaceWindowState,
} from '../../../shared/workspace'
import { currentEnvironments } from '../hooks/useEnvironments'

// A window arranges chats by view (design-environments PR 3c-4b,
// `shared/chat-views.ts`): its windows list view keys, its active chat is a
// view key, and each view keeps the chat's layout, pane tabs and module state.
// The records (a chat's name, folder, agents) stay records. What is here is how
// the window's store reads one from the other.

/**
 * What a window keeps of a view beyond what the registry keeps: the open files
 * and the Files, Backlog and Git panels' view. In memory only, as before views
 * (the registry never kept them).
 */
export type WindowViewPanels = {
  editorState: EditorState
  fileExplorerState?: WorkspaceFileExplorerState
  backlogState?: WorkspaceBacklogState
  gitPanelState?: WorkspaceGitPanelState
}

/** A view as this window's store holds it. */
export type WindowChatView = ChatView & WindowViewPanels

/** The part of the store the readers below need. */
export type WindowViewsState = {
  workspaces: readonly Workspace[]
  chatViews: readonly WindowChatView[]
  activeChat: ChatViewKey | null
  workspaceWindows: readonly WorkspaceWindowState[]
}

export function defaultEditorState(): EditorState {
  return { openFiles: [], activeFilePath: null }
}

/** A view the registry sent, as this window keeps it: with the panels it had here, or fresh ones. */
export function windowChatView(view: ChatView, panels?: Partial<WindowViewPanels>): WindowChatView {
  return {
    ...view,
    editorState: panels?.editorState ?? defaultEditorState(),
    ...(panels?.fileExplorerState ? { fileExplorerState: panels.fileExplorerState } : {}),
    ...(panels?.backlogState ? { backlogState: panels.backlogState } : {}),
    ...(panels?.gitPanelState ? { gitPanelState: panels.gitPanelState } : {}),
  }
}

export function chatViewByKey<V extends ChatView>(
  state: { chatViews: readonly V[] },
  key: ChatViewKey | null | undefined,
): V | undefined {
  if (!key) return undefined
  return state.chatViews.find((view) => view.key === key)
}

/**
 * The record behind a view: the one whose chat it is. This Studio's own chat's
 * record has the chat's id; another machine's chat may be stood for by a copy
 * or an attached record here (format 10 deleted them; the read stays until nothing names them),
 * and by more than one when two routes reach one machine (`viewIsOfRecord`, by
 * address). Of several, the record the view was made from, then the one with
 * the chat's id, then the first: so a rename, a settle or an agent's change
 * made through a shared view lands on one record, always the same.
 */
export function workspaceOfChatView(
  state: { workspaces: readonly Workspace[]; chatViews?: readonly ChatView[]; ownEnvironmentId?: string | null },
  view: Pick<ChatView, 'route' | 'chatId' | 'environmentId' | 'fromRecord'> | undefined,
): Workspace | undefined {
  if (!view) return undefined
  const addressing = windowAddressing({ chatViews: state.chatViews ?? [], ownEnvironmentId: state.ownEnvironmentId })
  let byChatId: Workspace | undefined
  let first: Workspace | undefined
  for (const workspace of state.workspaces) {
    if (!viewIsOfRecord(view, workspace, addressing)) continue
    if (view.fromRecord !== undefined && workspace.id === view.fromRecord) return workspace
    if (workspace.id === view.chatId) byChatId ??= workspace
    first ??= workspace
  }
  return byChatId ?? first
}

export function workspaceOfChat(
  state: { workspaces: readonly Workspace[]; chatViews: readonly ChatView[]; ownEnvironmentId?: string | null },
  key: ChatViewKey | null | undefined,
): Workspace | undefined {
  return workspaceOfChatView(state, chatViewByKey(state, key))
}

/**
 * What a window's layer of a view is called: the record behind it, when a
 * record here stands for its chat, else the view's own key. Another
 * machine's chat is opened by its address (`chat_view.open`) and no record
 * here stands for it (a paired desktop's never has one), so its view is a
 * layer by its key. Every reader of "the chat this layer shows" that takes a
 * workspace id takes either (`chatViewOfWorkspace`).
 */
export function layerIdOfChatView(
  state: { workspaces: readonly Workspace[]; chatViews: readonly ChatView[]; ownEnvironmentId?: string | null },
  view: ChatView | undefined,
): WorkspaceId | null {
  if (!view) return null
  return workspaceOfChatView(state, view)?.id ?? view.key
}

/** `layerIdOfChatView` of the view at `key`. */
export function layerIdOfChat(
  state: { workspaces: readonly Workspace[]; chatViews: readonly ChatView[]; ownEnvironmentId?: string | null },
  key: ChatViewKey | null | undefined,
): WorkspaceId | null {
  return layerIdOfChatView(state, chatViewByKey(state, key))
}

/**
 * The view of the chat a record here stands for, by its address (a view two
 * records share is each one's): the one a window holds when there are two (a
 * second record's view still waiting on a route the first's answered).
 */
export function chatViewOfWorkspace<V extends ChatView>(
  state: {
    workspaces: readonly Workspace[]
    chatViews: readonly V[]
    workspaceWindows: readonly WorkspaceWindowState[]
    ownEnvironmentId?: string | null
  },
  workspaceId: WorkspaceId | null | undefined,
): V | undefined {
  if (!workspaceId) return undefined
  const record = state.workspaces.find((workspace) => workspace.id === workspaceId)
  // A layer no record stands for is its view's key (`layerIdOfChatView`).
  if (!record) return chatViewByKey(state, workspaceId)
  const addressing = windowAddressing(state)
  const views = state.chatViews.filter((view) => viewIsOfRecord(view, record, addressing))
  if (views.length <= 1) return views[0]
  return (
    views.find((view) => state.workspaceWindows.some((windowState) => windowState.chats.includes(view.key))) ?? views[0]
  )
}

/**
 * The key the view of a record's chat has, or would have: its view's when
 * there is one, else the address this window can tell (this Studio's id for
 * its own chats, and the id the environment list or a placed view gives its
 * route), else a waiting key. The registry's answer to a create replaces a
 * guess (`applyWorkspaceCreatedEvent`).
 */
export function chatKeyOfWorkspace(
  state: {
    workspaces: readonly Workspace[]
    chatViews: readonly ChatView[]
    workspaceWindows: readonly WorkspaceWindowState[]
    ownEnvironmentId: string | null
  },
  workspaceId: WorkspaceId | null | undefined,
  record?: Pick<Workspace, 'id' | 'environment' | 'remoteOrigin'>,
): ChatViewKey | null {
  if (!workspaceId) return null
  const view = record ? undefined : chatViewOfWorkspace(state, workspaceId)
  if (view) return view.key
  const of = record ?? state.workspaces.find((workspace) => workspace.id === workspaceId)
  if (!of) return null
  return chatViewKeyOfRecord(of, windowAddressing(state))
}

/**
 * Where this window can tell a chat's address before the registry answers:
 * this Studio's id as the store or its views say it, and the id the
 * environment list names a route by, else the id a route's placed views
 * have. The registry's own answer (the created event's view) is what holds.
 */
export function windowAddressing(state: {
  chatViews: readonly ChatView[]
  ownEnvironmentId?: string | null
}): ChatViewAddressing {
  return {
    ownEnvironmentId: () => state.ownEnvironmentId ?? ownEnvironmentIdOf(state.chatViews) ?? '',
    environmentOfRoute: (route) => {
      const parsed = parseEnvironmentRoute(route)
      const listed = parsed ? environmentOfRoute(currentEnvironments(), parsed)?.environmentId : null
      if (listed) return listed
      return (
        state.chatViews.find((candidate) => candidate.route === route && candidate.environmentId !== null)
          ?.environmentId ?? null
      )
    },
  }
}

/**
 * Whether a detached window has been left with no chat: the registry holds
 * no chat in it (it drops such a window). That window closes itself, as one
 * whose last chat moved out does, rather than show another window's chats.
 * The primary window is never left empty this way.
 */
export function windowLeftEmpty(
  state: { workspaceWindows: readonly WorkspaceWindowState[]; primaryWorkspaceWindowId: string },
  windowId: string,
): boolean {
  if (windowId === state.primaryWorkspaceWindowId) return false
  const own = state.workspaceWindows.find((windowState) => windowState.id === windowId)
  return !own || own.chats.length === 0
}

/** This Studio's id, as the views a snapshot holds tell it: any view of its own chats. */
export function ownEnvironmentIdOf(views: readonly ChatView[]): string | null {
  return views.find((view) => isOwnChatView(view))?.environmentId ?? null
}

let activeMemo: {
  activeChat: ChatViewKey | null
  chatViews: readonly ChatView[]
  workspaces: readonly Workspace[]
  environments: readonly unknown[]
  id: WorkspaceId | null
} | null = null

/**
 * The layer of the chat this window shows, by its active view: its record's
 * id, or the view's key when no record stands for it (`layerIdOfChatView`). Selected on
 * every store change by many readers, so the last answer is kept while the
 * three inputs and the environment list (which tells a route's address) are
 * the same objects.
 */
export function selectActiveWorkspaceId(state: {
  activeChat: ChatViewKey | null
  chatViews: readonly ChatView[]
  workspaces: readonly Workspace[]
}): WorkspaceId | null {
  const environments = currentEnvironments()
  if (
    activeMemo &&
    activeMemo.activeChat === state.activeChat &&
    activeMemo.chatViews === state.chatViews &&
    activeMemo.workspaces === state.workspaces &&
    activeMemo.environments === environments
  ) {
    return activeMemo.id
  }
  const id = layerIdOfChat(state, state.activeChat)
  activeMemo = {
    activeChat: state.activeChat,
    chatViews: state.chatViews,
    workspaces: state.workspaces,
    environments,
    id,
  }
  return id
}

export function selectActiveWorkspace(state: {
  activeChat: ChatViewKey | null
  chatViews: readonly ChatView[]
  workspaces: readonly Workspace[]
}): Workspace | undefined {
  const id = selectActiveWorkspaceId(state)
  return id === null ? undefined : state.workspaces.find((workspace) => workspace.id === id)
}

export function selectActiveChatView<V extends ChatView>(state: {
  activeChat: ChatViewKey | null
  chatViews: readonly V[]
}): V | undefined {
  return chatViewByKey(state, state.activeChat)
}

/** The layer of a window's active view (`layerIdOfChatView`). */
export function activeWorkspaceIdOfWindow(
  state: { workspaces: readonly Workspace[]; chatViews: readonly ChatView[] },
  windowState: Pick<WorkspaceWindowState, 'activeChat'> | undefined,
): WorkspaceId | null {
  return layerIdOfChat(state, windowState?.activeChat)
}

/**
 * The layers of the views a window holds, in its order: the record behind
 * each, or the view's key where no record here stands for its chat.
 */
export function workspaceIdsOfWindow(
  state: { workspaces: readonly Workspace[]; chatViews: readonly ChatView[] },
  windowState: Pick<WorkspaceWindowState, 'chats'> | undefined,
): WorkspaceId[] {
  const ids: WorkspaceId[] = []
  for (const key of windowState?.chats ?? []) {
    const id = layerIdOfChat(state, key)
    if (id && !ids.includes(id)) ids.push(id)
  }
  return ids
}

/** The window holding the view of a record's chat. */
export function windowOfWorkspace(
  state: {
    workspaces: readonly Workspace[]
    chatViews: readonly ChatView[]
    workspaceWindows: readonly WorkspaceWindowState[]
  },
  workspaceId: WorkspaceId,
): WorkspaceWindowState | undefined {
  const view = chatViewOfWorkspace(state, workspaceId)
  if (!view) return undefined
  return state.workspaceWindows.find((windowState) => windowState.chats.includes(view.key))
}

/**
 * `workspaceIdsOfWindow`, keeping its last answer while the records, the views
 * and the window are the same objects: for a selector that runs on every store
 * change over a window holding hundreds of chats. One per caller.
 */
export function memoizedWorkspaceIdsOfWindow(): (
  state: { workspaces: readonly Workspace[]; chatViews: readonly ChatView[] },
  windowState: WorkspaceWindowState | undefined,
) => WorkspaceId[] | null {
  let last: {
    workspaces: readonly Workspace[]
    chatViews: readonly ChatView[]
    windowState: WorkspaceWindowState
    environments: readonly unknown[]
    ids: WorkspaceId[]
  } | null = null
  return (state, windowState) => {
    if (!windowState) return null
    const environments = currentEnvironments()
    if (
      last &&
      last.workspaces === state.workspaces &&
      last.chatViews === state.chatViews &&
      last.windowState === windowState &&
      last.environments === environments
    ) {
      return last.ids
    }
    const ids = workspaceIdsOfWindow(state, windowState)
    last = { workspaces: state.workspaces, chatViews: state.chatViews, windowState, environments, ids }
    return ids
  }
}

let viewIndexMemo: {
  workspaces: readonly Workspace[]
  chatViews: readonly ChatView[]
  workspaceWindows: readonly WorkspaceWindowState[]
  ownEnvironmentId: string | null | undefined
  environments: readonly unknown[]
  byWorkspaceId: ReadonlyMap<WorkspaceId, ChatView>
} | null = null

/**
 * `chatViewOfWorkspace` for selectors: the same answer, from an index built
 * once per records/views/windows (or environment list) change rather than a
 * scan per call, so a list of rows can each select its own view on every
 * store change. Not for immer drafts (the index keys on the arrays' identity).
 */
export function selectChatViewOfWorkspace<V extends ChatView>(
  state: {
    workspaces: readonly Workspace[]
    chatViews: readonly V[]
    workspaceWindows: readonly WorkspaceWindowState[]
    ownEnvironmentId?: string | null
  },
  workspaceId: WorkspaceId | null | undefined,
): V | undefined {
  if (!workspaceId) return undefined
  const environments = currentEnvironments()
  if (
    !viewIndexMemo ||
    viewIndexMemo.workspaces !== state.workspaces ||
    viewIndexMemo.chatViews !== state.chatViews ||
    viewIndexMemo.workspaceWindows !== state.workspaceWindows ||
    viewIndexMemo.ownEnvironmentId !== state.ownEnvironmentId ||
    viewIndexMemo.environments !== environments
  ) {
    const held = new Set(state.workspaceWindows.flatMap((windowState) => windowState.chats))
    const byTarget = new Map<string, ChatView[]>()
    const byKey = new Map<ChatViewKey, ChatView>()
    for (const view of state.chatViews) {
      const target = `${view.route ?? ''}|${view.chatId}`
      byTarget.set(target, [...(byTarget.get(target) ?? []), view])
      byKey.set(view.key, view)
    }
    const addressing = windowAddressing(state)
    const byWorkspaceId = new Map<WorkspaceId, ChatView>()
    for (const workspace of state.workspaces) {
      const target = chatTargetOfRecord(workspace)
      // Its route's views, and the view at its address whichever route made
      // it (a copy and an attached record of one machine's chat share one
      // view), each kept only when it is the record's (`viewIsOfRecord`: a
      // placed view by address once the route has answered).
      const views = (byTarget.get(`${target.route ?? ''}|${target.chatId}`) ?? []).filter((candidate) =>
        viewIsOfRecord(candidate, workspace, addressing),
      )
      const atAddress = byKey.get(chatViewKeyOfRecord(workspace, addressing))
      if (atAddress && !views.includes(atAddress) && viewIsOfRecord(atAddress, workspace, addressing))
        views.push(atAddress)
      // Two views of one chat: the one a window holds, as `chatViewOfWorkspace` picks.
      const view = views.length <= 1 ? views[0] : (views.find((candidate) => held.has(candidate.key)) ?? views[0])
      if (view) byWorkspaceId.set(workspace.id, view)
    }
    viewIndexMemo = {
      workspaces: state.workspaces,
      chatViews: state.chatViews,
      workspaceWindows: state.workspaceWindows,
      ownEnvironmentId: state.ownEnvironmentId,
      environments,
      byWorkspaceId,
    }
  }
  return (viewIndexMemo.byWorkspaceId.get(workspaceId) ??
    (state.workspaces.some((workspace) => workspace.id === workspaceId)
      ? undefined
      : chatViewByKey(state, workspaceId))) as V | undefined
}
