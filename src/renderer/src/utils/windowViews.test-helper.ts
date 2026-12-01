import type { IJsonModel } from 'flexlayout-react'

import {
  splitRecordArrangement,
  viewOfRecord,
  waitingChatViewKey,
  type ChatView,
  type ChatViewKey,
} from '../../../shared/chat-views'
import { TEST_OWN_ENVIRONMENT_ID, testChatViewAddressing } from '../../../shared/chat-views.test-helper'
import type {
  EditorState,
  Workspace,
  WorkspaceBacklogState,
  WorkspaceFileExplorerState,
  WorkspaceGitPanelState,
  WorkspacePaneState,
  WorkspaceWindowState,
} from '../../../shared/workspace'
import { windowChatView, type WindowChatView } from '../store/windowChatViews'

// Seeding a window's store the way it holds chats since views: records, and a
// view per record's chat carrying its layout, pane and panels, all in one
// window. Tests write a record with its arrangement on it, as before views,
// and this splits it. It does not import the store, so a test's module mocks
// still apply to the store it imports later.

/** A record as a test writes it: its arrangement on it, as before views. */
export type SeedRecord = Partial<Workspace> & {
  id: string
  layoutModel?: unknown
  paneState?: WorkspacePaneState
  moduleState?: Record<string, unknown>
  editorState?: EditorState
  fileExplorerState?: WorkspaceFileExplorerState
  backlogState?: WorkspaceBacklogState
  gitPanelState?: WorkspaceGitPanelState
}

export const TEST_WINDOW_ID = 'primary'

const EMPTY_LAYOUT = { global: {}, borders: [], layout: { type: 'row', children: [] } } as unknown as IJsonModel

/** A record's view as the window holds it (this Studio's own chats are at `TEST_OWN_ENVIRONMENT_ID`). */
export function seedViewOf(record: SeedRecord, known: Record<string, string> = {}): WindowChatView {
  const { arrangement } = splitRecordArrangement(record)
  const view: ChatView = viewOfRecord(
    { id: record.id },
    { ...arrangement, layoutModel: (record.layoutModel as IJsonModel | undefined) ?? EMPTY_LAYOUT },
    1,
    testChatViewAddressing(known),
  )
  return windowChatView(view, record)
}

/**
 * A view of another machine's chat, held by its address with no record here
 * (its layer is its key): placed when `environmentId` is given, else waiting.
 */
export function farViewOf(route: string, chatId: string, environmentId: string | null = null): WindowChatView {
  const view: ChatView = {
    key: environmentId ? `${environmentId}:${chatId}` : waitingChatViewKey(route, chatId),
    chatId,
    route,
    environmentId,
    layoutModel: EMPTY_LAYOUT,
    layoutEditedAt: 1,
  }
  return windowChatView(view)
}

/**
 * The store fields for `records` held in one window, in order; `active` is the
 * record in front (the first unless given; null for none).
 */
export function windowViewsOf(
  records: readonly SeedRecord[],
  options: { active?: string | null; windowId?: string; known?: Record<string, string> } = {},
): {
  workspaces: Workspace[]
  chatViews: WindowChatView[]
  activeChat: ChatViewKey | null
  ownEnvironmentId: string
  workspaceWindows: WorkspaceWindowState[]
  primaryWorkspaceWindowId: string
} {
  const windowId = options.windowId ?? TEST_WINDOW_ID
  const chatViews: WindowChatView[] = []
  const keyOf = new Map<string, ChatViewKey>()
  const workspaces = records.map((record) => {
    const view = seedViewOf(record, options.known)
    keyOf.set(record.id, view.key)
    if (!chatViews.some((candidate) => candidate.key === view.key)) chatViews.push(view)
    return splitRecordArrangement(record).record as unknown as Workspace
  })
  const activeId = options.active === undefined ? (records[0]?.id ?? null) : options.active
  const activeChat = activeId ? (keyOf.get(activeId) ?? null) : null
  return {
    workspaces,
    chatViews,
    activeChat,
    ownEnvironmentId: TEST_OWN_ENVIRONMENT_ID,
    workspaceWindows: [
      {
        id: windowId,
        kind: 'primary',
        chats: chatViews.map((view) => view.key),
        activeChat,
        bounds: null,
        isMaximized: false,
        displayId: null,
        createdAt: 1,
        lastFocusedAt: 1,
      },
    ],
    primaryWorkspaceWindowId: windowId,
  }
}
