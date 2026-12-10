import React from 'react'

import { FilterMenu, Tooltip, type FilterMenuGroup } from '../../ui'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { ChatLineDetail, ChatListRowStyle, ChatListView } from '../../../store/slices/settingsSlice'
import { copy } from '../../../../../shared/copy'

const menuCopy = copy.workspace.sidebar.chatListGroupingMenu

const CHAT_LIST_VIEW_ITEMS: ReadonlyArray<{ value: ChatListView; label: string }> = [
  { value: 'projects', label: menuCopy.byProject },
  { value: 'status', label: menuCopy.byStatus },
  { value: 'date', label: menuCopy.byDate },
  { value: 'machines', label: menuCopy.byConnection },
  { value: 'all', label: menuCopy.allChats },
]

const ROW_STYLE_ITEMS: ReadonlyArray<{ value: ChatListRowStyle; label: string }> = [
  { value: 'full', label: menuCopy.twoLines },
  { value: 'line', label: menuCopy.oneLine },
]

const LINE_DETAIL_ITEMS: ReadonlyArray<{ value: ChatLineDetail; label: string }> = [
  { value: 'title', label: menuCopy.nothing },
  { value: 'project', label: menuCopy.project },
  { value: 'connection', label: menuCopy.connection },
  { value: 'both', label: menuCopy.projectAndConnection },
]

/**
 * How the chat list groups its chats and how tall each row is. Grouping is by
 * project, by status, by the day the person last wrote to each, by the
 * connection each runs on, or all together (owner requests 2026-11-02,
 * 2026-11-10 and 2026-12-10). Rows are the full row or one line per chat, and
 * a one-line row may show its project, its connection, both or neither before
 * its title (owner request 2026-12-10). The last group shows only while rows
 * are one line, because it changes nothing otherwise.
 *
 * It sits on New chat's row beside the scheduled clock. Every pick is saved,
 * and each is the same setting as the one in Settings ▸ Appearance, so the two
 * always agree and the list opens the same way after the window closes or the
 * app restarts (owner request 2026-12-06). There is no default to be off, so
 * the glyph never tints.
 *
 * Its own component, reading the store itself, so the sidebar's every render
 * (a chat switch, an agent's tick) does not re-render the menu with it.
 */
export const ChatListGroupingMenu = React.memo(function ChatListGroupingMenu() {
  const view = useWorkspaceStore((s) => s.chatListView)
  const setChatListView = useWorkspaceStore((s) => s.setChatListView)
  const rowStyle = useWorkspaceStore((s) => s.chatListRowStyle)
  const setChatListRowStyle = useWorkspaceStore((s) => s.setChatListRowStyle)
  const lineDetail = useWorkspaceStore((s) => s.chatLineDetail)
  const setChatLineDetail = useWorkspaceStore((s) => s.setChatLineDetail)
  const groups: FilterMenuGroup[] = [
    {
      label: menuCopy.groupChats,
      items: CHAT_LIST_VIEW_ITEMS,
      value: view,
      onChange: (value) => setChatListView(value as ChatListView),
    },
    {
      label: menuCopy.rows,
      items: ROW_STYLE_ITEMS,
      value: rowStyle,
      onChange: (value) => setChatListRowStyle(value as ChatListRowStyle),
    },
  ]
  if (rowStyle === 'line') {
    groups.push({
      label: menuCopy.besideTheTitle,
      items: LINE_DETAIL_ITEMS,
      value: lineDetail,
      onChange: (value) => setChatLineDetail(value as ChatLineDetail),
    })
  }
  return (
    <Tooltip content={menuCopy.groupChats} placement="right">
      <FilterMenu ariaLabel={menuCopy.groupChats} size="md" className="shrink-0" groups={groups} />
    </Tooltip>
  )
})
