import type React from 'react'
import type { Workspace, WorkspaceId } from '../../../../../shared/workspace'
import type { RemoteConversation } from '../otherMachines/remoteSessionsModel'
import type { FlatProjectLine } from './rowParts'

// What the sidebar hands each chat's row, on whichever machine the chat lives.

export type DropSide = 'before' | 'after'

export type ChatRowOptions = {
  keyPrefix?: string
  /** A row in its folder's Snoozed shelf: the same compact row, wearing the countdown to its wake. */
  snoozed?: boolean
  /**
   * The row is in the flat stream, where there is no
   * folder header above it: it grows a line for the project it belongs to,
   * and that line takes the row's clock and its hover actions. Null in the
   * tree, where the header says the project once for all its chats.
   */
  flatProject?: FlatProjectLine
  /**
   * The row sits under a By connection fold, which names its machine, so a
   * one-line row leaves the machine out even where it would show it.
   */
  inConnectionFold?: boolean
}

export function rowOptionsEqual(left: ChatRowOptions, right: ChatRowOptions): boolean {
  const a = left.flatProject
  const b = right.flatProject
  return (
    left.keyPrefix === right.keyPrefix &&
    left.snoozed === right.snoozed &&
    left.inConnectionFold === right.inConnectionFold &&
    (a === b ||
      (a !== undefined &&
        b !== undefined &&
        a.name === b.name &&
        a.folderPath === b.folderPath &&
        a.color === b.color &&
        a.unfiled === b.unfiled))
  )
}

/** What a row can ask of the sidebar, held in one object whose identity never changes. */
export type ChatRowHandlers = {
  /** A click on a chat's row: a selection change with Shift or Cmd, else `open`. */
  clickRow: (event: React.MouseEvent, key: string, open: () => void) => void
  openRowMenu: (key: string, x: number, y: number) => void
  startRename: (key: string) => boolean
  typeRename: (value: string) => void
  commitRename: () => void
  cancelRename: () => void
  setWorkspaceSnoozed: (workspaceId: WorkspaceId, until: number | null) => void
  settleWorkspaceById: (workspaceId: WorkspaceId) => void
  setWorkspaceSettled: (workspaceId: WorkspaceId, settled: boolean) => void
  handleRowDragStart: (event: React.DragEvent, workspace: Workspace, fKey: string) => void
  handleRowDragOver: (event: React.DragEvent, workspace: Workspace, fKey: string) => void
  handleRowDrop: (event: React.DragEvent, workspace: Workspace, fKey: string) => void
  handleDragEnd: (event: React.DragEvent) => void
  offerTabDrop: (event: React.DragEvent, target: string) => void
  leaveTabDrop: (target: string) => void
  handleTabDropOnRow: (event: React.DragEvent, workspace: Workspace) => void
  onSelectWorkspace: (workspaceId: WorkspaceId) => void
  /** Open another machine's chat, following the agent asked for, else its first. */
  openRemoteConversation: (conversation: RemoteConversation, agentId?: string | null) => void
  settleRemoteConversation: (conversation: RemoteConversation) => void
  wakeRemoteConversation: (conversation: RemoteConversation) => void
}
