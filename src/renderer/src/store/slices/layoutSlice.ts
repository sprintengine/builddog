import type { IJsonModel } from 'flexlayout-react'
import { getCurrentWorkspaceWindowIdForSlice, workspaceSyncClient } from '../workspaceSyncClient'
import type { Workspace, WorkspaceId, WorkspaceWindowState } from '../../../../shared/workspace'
import { chatViewOfWorkspace, type WindowChatView } from '../windowChatViews'
import { partializeWorkspacePaneState } from './workspacePaneSlice'

// A chat's layout lives on its view (`chatViews`, by key); the layout slice
// owns the layout-mutation action (updateLayout).
interface LayoutSliceState {}

interface LayoutSliceActions {
  updateLayout: (id: WorkspaceId, model: IJsonModel) => void
}

export type LayoutSlice = LayoutSliceState & LayoutSliceActions

type LayoutSliceCarrier = {
  workspaces: Workspace[]
  chatViews: WindowChatView[]
  workspaceWindows: WorkspaceWindowState[]
}
type LayoutSliceSet = (mutator: (state: LayoutSliceCarrier) => void) => void

// The tools that each chat's last layout save took with it, as JSON.
const savedTools = new Map<string, string>()

/** Whether the chat's open tools are the ones that its last layout save from this window took with it. */
export function toolsAreSaved(view: WindowChatView): boolean {
  return savedTools.get(view.key) === JSON.stringify(partializeWorkspacePaneState(view.paneState))
}

export function createLayoutSlice(set: LayoutSliceSet): LayoutSlice {
  return {
    // `layoutModel` is renderer-AUTHORED and main-PERSISTED. Only a
    // window can compute a layout change — FlexLayout lives here — so the model
    // is applied locally and then sent as a command; main stores it. Main needs
    // the field at all because a workspace it mints headlessly must be fully
    // formed, and a workspace with no layout is not.
    // The open tools go with it: a layout's tool tabs mean nothing without them.
    updateLayout: (id, model) => {
      let chat: string | null = null
      let held = false
      let tools: WindowChatView['paneState']
      set((state) => {
        const view = chatViewOfWorkspace(state, id)
        if (!view) return
        view.layoutModel = model
        view.layoutEditedAt = Date.now()
        chat = view.key
        tools = partializeWorkspacePaneState(view.paneState)
        // Only the window holding a view writes its layout to the registry.
        held =
          state.workspaceWindows
            .find((windowState) => windowState.id === getCurrentWorkspaceWindowIdForSlice())
            ?.chats.includes(view.key) ?? false
      })
      if (!chat || !held) return
      if (tools) savedTools.set(chat, JSON.stringify(tools))
      void workspaceSyncClient.dispatchUpdateChatLayout(chat, model, tools)
    },
  }
}
