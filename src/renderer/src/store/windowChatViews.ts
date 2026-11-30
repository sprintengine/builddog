import {
  chatTargetOfRecord,
  chatViewKeyOf,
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
 * or an attached record here (until design-environments PR 3c-5 removes them).
 */
export function workspaceOfChatView(
  state: { workspaces: readonly Workspace[] },
  view: Pick<ChatView, 'route' | 'chatId'> | undefined,
): Workspace | undefined {
  if (!view) return undefined
  const byId = state.workspaces.find((workspace) => workspace.id === view.chatId)
  if (byId && viewIsOfRecord(view, byId)) return byId
  return state.workspaces.find((workspace) => viewIsOfRecord(view, workspace))
}

export function workspaceOfChat(
  state: { workspaces: readonly Workspace[]; chatViews: readonly ChatView[] },
  key: ChatViewKey | null | undefined,
): Workspace | undefined {
  return workspaceOfChatView(state, chatViewByKey(state, key))
}

/**
 * The view of the chat a record here stands for: the one a window holds when
 * there are two (a second record of one paired chat merged into one view).
 */
export function chatViewOfWorkspace<V extends ChatView>(
  state: {
    workspaces: readonly Workspace[]
    chatViews: readonly V[]
    workspaceWindows: readonly WorkspaceWindowState[]
  },
  workspaceId: WorkspaceId | null | undefined,
): V | undefined {
  if (!workspaceId) return undefined
  const record = state.workspaces.find((workspace) => workspace.id === workspaceId)
  if (!record) return undefined
  const target = chatTargetOfRecord(record)
  const views = state.chatViews.filter((view) => view.route === target.route && view.chatId === target.chatId)
  if (views.length <= 1) return views[0]
  return views.find((view) => state.workspaceWindows.some((windowState) => windowState.chats.includes(view.key)))
}

/**
 * The key the view of a record's chat has, or would have: its view's when
 * there is one, else the address this window can tell (this Studio's id for
 * its own chats, and the id a route's other views were placed at), else a
 * waiting key. The registry's answer to a create replaces a guess
 * (`applyWorkspaceCreatedEvent`).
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
  const target = chatTargetOfRecord(of)
  const addressing = windowAddressing(state)
  const environmentId = target.route === null ? state.ownEnvironmentId : addressing.environmentOfRoute(target.route)
  return chatViewKeyOf({ chatId: target.chatId, route: target.route, environmentId })
}

/**
 * Where this window can tell a new view's address before the registry answers:
 * this Studio's id as its views say it, and the id a route's placed views have.
 * The registry's own answer (the created event's view) is what holds.
 */
export function windowAddressing(state: {
  chatViews: readonly ChatView[]
  ownEnvironmentId: string | null
}): ChatViewAddressing {
  return {
    ownEnvironmentId: () => state.ownEnvironmentId ?? '',
    environmentOfRoute: (route) =>
      state.chatViews.find((candidate) => candidate.route === route && candidate.environmentId !== null)
        ?.environmentId ?? null,
  }
}

/** This Studio's id, as the views a snapshot holds tell it: any view of its own chats. */
export function ownEnvironmentIdOf(views: readonly ChatView[]): string | null {
  return views.find((view) => view.route === null && view.environmentId !== null)?.environmentId ?? null
}

let activeMemo: {
  activeChat: ChatViewKey | null
  chatViews: readonly ChatView[]
  workspaces: readonly Workspace[]
  id: WorkspaceId | null
} | null = null

/**
 * The record of the chat this window shows, by its active view. Selected on
 * every store change by many readers, so the last answer is kept while the
 * three inputs are the same objects.
 */
export function selectActiveWorkspaceId(state: {
  activeChat: ChatViewKey | null
  chatViews: readonly ChatView[]
  workspaces: readonly Workspace[]
}): WorkspaceId | null {
  if (
    activeMemo &&
    activeMemo.activeChat === state.activeChat &&
    activeMemo.chatViews === state.chatViews &&
    activeMemo.workspaces === state.workspaces
  ) {
    return activeMemo.id
  }
  const id = workspaceOfChat(state, state.activeChat)?.id ?? null
  activeMemo = { activeChat: state.activeChat, chatViews: state.chatViews, workspaces: state.workspaces, id }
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

/** The record behind a window's active view. */
export function activeWorkspaceIdOfWindow(
  state: { workspaces: readonly Workspace[]; chatViews: readonly ChatView[] },
  windowState: Pick<WorkspaceWindowState, 'activeChat'> | undefined,
): WorkspaceId | null {
  return workspaceOfChat(state, windowState?.activeChat)?.id ?? null
}

/** The records behind the views a window holds, in its order; a view with no record here is skipped. */
export function workspaceIdsOfWindow(
  state: { workspaces: readonly Workspace[]; chatViews: readonly ChatView[] },
  windowState: Pick<WorkspaceWindowState, 'chats'> | undefined,
): WorkspaceId[] {
  const ids: WorkspaceId[] = []
  for (const key of windowState?.chats ?? []) {
    const id = workspaceOfChat(state, key)?.id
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
    ids: WorkspaceId[]
  } | null = null
  return (state, windowState) => {
    if (!windowState) return null
    if (
      last &&
      last.workspaces === state.workspaces &&
      last.chatViews === state.chatViews &&
      last.windowState === windowState
    ) {
      return last.ids
    }
    const ids = workspaceIdsOfWindow(state, windowState)
    last = { workspaces: state.workspaces, chatViews: state.chatViews, windowState, ids }
    return ids
  }
}

let viewIndexMemo: {
  workspaces: readonly Workspace[]
  chatViews: readonly ChatView[]
  workspaceWindows: readonly WorkspaceWindowState[]
  byWorkspaceId: ReadonlyMap<WorkspaceId, ChatView>
} | null = null

/**
 * `chatViewOfWorkspace` for selectors: the same answer, from an index built
 * once per records/views/windows change rather than a scan per call, so a
 * list of rows can each select its own view on every store change. Not for
 * immer drafts (the index keys on the arrays' identity).
 */
export function selectChatViewOfWorkspace<V extends ChatView>(
  state: {
    workspaces: readonly Workspace[]
    chatViews: readonly V[]
    workspaceWindows: readonly WorkspaceWindowState[]
  },
  workspaceId: WorkspaceId | null | undefined,
): V | undefined {
  if (!workspaceId) return undefined
  if (
    !viewIndexMemo ||
    viewIndexMemo.workspaces !== state.workspaces ||
    viewIndexMemo.chatViews !== state.chatViews ||
    viewIndexMemo.workspaceWindows !== state.workspaceWindows
  ) {
    const held = new Set(state.workspaceWindows.flatMap((windowState) => windowState.chats))
    const byTarget = new Map<string, ChatView[]>()
    for (const view of state.chatViews) {
      const target = `${view.route ?? ''}|${view.chatId}`
      byTarget.set(target, [...(byTarget.get(target) ?? []), view])
    }
    const byWorkspaceId = new Map<WorkspaceId, ChatView>()
    for (const workspace of state.workspaces) {
      const target = chatTargetOfRecord(workspace)
      const views = byTarget.get(`${target.route ?? ''}|${target.chatId}`) ?? []
      // Two views of one chat (a second record of one paired chat): the one a
      // window holds, as `chatViewOfWorkspace` picks.
      const view = views.length <= 1 ? views[0] : views.find((candidate) => held.has(candidate.key))
      if (view) byWorkspaceId.set(workspace.id, view)
    }
    viewIndexMemo = {
      workspaces: state.workspaces,
      chatViews: state.chatViews,
      workspaceWindows: state.workspaceWindows,
      byWorkspaceId,
    }
  }
  return viewIndexMemo.byWorkspaceId.get(workspaceId) as V | undefined
}
