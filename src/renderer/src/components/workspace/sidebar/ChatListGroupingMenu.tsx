import React from 'react'

import { FilterMenu, Tooltip } from '../../ui'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { ChatListView } from '../../../store/slices/settingsSlice'
import { copy } from '../../../../../shared/copy'

const CHAT_LIST_VIEW_ITEMS: ReadonlyArray<{ value: ChatListView; label: string }> = [
  { value: 'projects', label: copy.workspace.sidebar.chatListGroupingMenu.byProject },
  { value: 'status', label: copy.workspace.sidebar.chatListGroupingMenu.byStatus },
  { value: 'date', label: copy.workspace.sidebar.chatListGroupingMenu.byDate },
  { value: 'all', label: copy.workspace.sidebar.chatListGroupingMenu.allChats },
]

/**
 * How the chat list groups its chats: by project, by status, by the day the
 * person last wrote to each, or all together (owner requests 2026-11-02 and
 * 2026-11-10). It sits on New chat's row beside the scheduled clock. The pick
 * is saved, and it is the same setting as the one in Settings ▸ Appearance
 * (`chatListView`), so the two always agree and the list opens grouped the
 * same way after the window closes or the app restarts (owner request
 * 2026-12-06). There is no default to be off, so the glyph never tints.
 *
 * Its own component, reading the store itself, so the sidebar's every render
 * (a chat switch, an agent's tick) does not re-render the menu with it.
 */
export const ChatListGroupingMenu = React.memo(function ChatListGroupingMenu() {
  const view = useWorkspaceStore((s) => s.chatListView)
  const setChatListView = useWorkspaceStore((s) => s.setChatListView)
  return (
    <Tooltip content={copy.workspace.sidebar.chatListGroupingMenu.groupChats} placement="right">
      <FilterMenu
        ariaLabel={copy.workspace.sidebar.chatListGroupingMenu.groupChats}
        size="md"
        className="shrink-0"
        groups={[
          {
            label: copy.workspace.sidebar.chatListGroupingMenu.groupChats,
            items: CHAT_LIST_VIEW_ITEMS,
            value: view,
            onChange: (value) => setChatListView(value as ChatListView),
          },
        ]}
      />
    </Tooltip>
  )
})
