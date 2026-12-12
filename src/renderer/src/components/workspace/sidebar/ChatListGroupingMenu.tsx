import React from 'react'

import { FilterMenu, Tooltip, type FilterMenuGroup, type FilterMenuToggleGroup } from '../../ui'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { ChatListRowStyle, ChatListView } from '../../../store/slices/settingsSlice'
import { CHAT_LINE_PARTS, type ChatLinePart } from '../../../../../shared/chat-line-parts'
import { copy } from '../../../../../shared/copy'
import { CHAT_LINE_PART_GLYPH } from './chatLinePartGlyphs'

const menuCopy = copy.workspace.sidebar.chatListGroupingMenu

const CHAT_LIST_VIEW_ITEMS: ReadonlyArray<{ value: ChatListView; label: string }> = [
  { value: 'projects', label: menuCopy.byProject },
  { value: 'status', label: menuCopy.byStatus },
  { value: 'date', label: menuCopy.byDate },
  { value: 'machines', label: menuCopy.byConnection },
  { value: 'all', label: menuCopy.allChats },
]

const ROW_STYLE_ITEMS: ReadonlyArray<{ value: ChatListRowStyle; label: string }> = [
  { value: 'line', label: menuCopy.oneLine },
  { value: 'full', label: menuCopy.verbose },
]

const LINE_PART_LABEL: Record<ChatLinePart, string> = {
  icon: menuCopy.projectIcon,
  name: menuCopy.projectName,
  connection: menuCopy.connection,
}

/**
 * How the chat list groups its chats and how tall each row is. Grouping is by
 * project, by status, by the day the person last wrote to each, by the
 * connection each runs on, or all together (owner requests 2026-11-02,
 * 2026-11-10 and 2026-12-10). Rows are one line per chat or the full row,
 * called Verbose because it is two lines or three. Before its title a one-line
 * row may show its project's icon, its project's name and its connection, each
 * a button that stays pressed while it is on (owner request 2026-12-12). Those
 * show only while rows are one line, because they change nothing otherwise.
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
  const lineParts = useWorkspaceStore((s) => s.chatLineParts)
  const setChatLinePart = useWorkspaceStore((s) => s.setChatLinePart)
  const groups: Array<FilterMenuGroup | FilterMenuToggleGroup> = [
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
      label: menuCopy.beforeTheTitle,
      toggles: CHAT_LINE_PARTS.map((part) => ({
        value: part,
        label: LINE_PART_LABEL[part],
        icon: CHAT_LINE_PART_GLYPH[part],
        on: lineParts[part],
        onChange: (on) => setChatLinePart(part, on),
      })),
    })
  }
  return (
    <Tooltip content={menuCopy.groupChats} placement="right">
      <FilterMenu ariaLabel={menuCopy.groupChats} size="md" className="shrink-0" groups={groups} />
    </Tooltip>
  )
})
