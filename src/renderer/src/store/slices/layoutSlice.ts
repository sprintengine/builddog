import type { IJsonModel } from 'flexlayout-react'
import { workspaceSyncClient } from '../workspaceSyncClient'
import type { Workspace, WorkspaceId, WorkspaceWindowState } from '../../../../shared/workspace'
import { chatViewOfWorkspace, type WindowChatView } from '../windowChatViews'
import { getCurrentWorkspaceWindowIdForSlice } from './workspacesSlice'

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

export function createLayoutSlice(set: LayoutSliceSet): LayoutSlice {
  return {
    // `layoutModel` is renderer-AUTHORED and main-PERSISTED. Only a
    // window can compute a layout change — FlexLayout lives here — so the model
    // is applied locally and then sent as a command; main stores it. Main needs
    // the field at all because a workspace it mints headlessly must be fully
    // formed, and a workspace with no layout is not.
    updateLayout: (id, model) => {
      let chat: string | null = null
      let held = false
      set((state) => {
        const view = chatViewOfWorkspace(state, id)
        if (!view) return
        view.layoutModel = model
        view.layoutEditedAt = Date.now()
        chat = view.key
        // Only the window holding a view writes its layout to the registry.
        held =
          state.workspaceWindows
            .find((windowState) => windowState.id === getCurrentWorkspaceWindowIdForSlice())
            ?.chats.includes(view.key) ?? false
      })
      if (chat && held) void workspaceSyncClient.dispatchUpdateChatLayout(chat, model)
    },
  }
}
