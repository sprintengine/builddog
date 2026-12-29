import React from 'react'

import { FilterMenu, Tooltip, type FilterMenuGroup } from '../../ui'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { ChatListView, SidebarShows } from '../../../store/slices/settingsSlice'
import { CHAT_ROW_PRESETS, chatRowPresetOf, type ChatRowPreset } from './chatRowLayout'
import { copy } from '../../../../../shared/copy'

const menuCopy = copy.workspace.sidebar.chatListGroupingMenu

const SHOWS_ITEMS: ReadonlyArray<{ value: SidebarShows; label: string }> = [
  { value: 'both', label: menuCopy.projectsAndChats },
  { value: 'projects', label: menuCopy.onlyProjects },
  { value: 'chats', label: menuCopy.onlyChats },
]

const CHAT_LIST_VIEW_ITEMS: ReadonlyArray<{ value: ChatListView; label: string }> = [
  { value: 'projects', label: menuCopy.byProject },
  { value: 'status', label: menuCopy.byStatus },
  { value: 'date', label: menuCopy.byDate },
  { value: 'machines', label: menuCopy.byConnection },
  { value: 'all', label: menuCopy.allChats },
]

const ROW_PRESET_ITEMS: ReadonlyArray<{ value: ChatRowPreset; label: string }> = [
  { value: 'condensed', label: menuCopy.condensed },
  { value: 'medium', label: menuCopy.medium },
  { value: 'verbose', label: menuCopy.verbose },
]

/**
 * What the sidebar lists (projects, chats or both), how the chat list groups
 * its chats and how tall each row is. Grouping is by
 * project, by status, by the day the person last wrote to each, by the
 * connection each runs on, or all together (owner requests 2026-11-02,
 * 2026-11-10 and 2026-12-10). Rows take one of the row presets; a row a person
 * built piece by piece in Settings shows here with no preset ticked, and
 * picking one replaces it (owner request 2026-12-13).
 *
 * It sits on New chat's row beside the scheduled clock. Every pick is saved,
 * and each is the same setting as the one in Settings ▸ Sidebar, so the two
 * always agree and the list opens the same way after the window closes or the
 * app restarts (owner request 2026-12-06). There is no default to be off, so
 * the glyph never tints.
 *
 * Its own component, reading the store itself, so the sidebar's every render
 * (a chat switch, an agent's tick) does not re-render the menu with it.
 */
export const ChatListGroupingMenu = React.memo(function ChatListGroupingMenu() {
  const shows = useWorkspaceStore((s) => s.sidebarShows)
  const setShows = useWorkspaceStore((s) => s.setSidebarShows)
  const view = useWorkspaceStore((s) => s.chatListView)
  const setChatListView = useWorkspaceStore((s) => s.setChatListView)
  const rowPreset = useWorkspaceStore((s) => chatRowPresetOf(s.chatRowLayout))
  const setChatRowLayout = useWorkspaceStore((s) => s.setChatRowLayout)
  const groups: FilterMenuGroup[] = [
    {
      label: menuCopy.show,
      items: SHOWS_ITEMS,
      value: shows,
      onChange: (value) => setShows(value as SidebarShows),
    },
    {
      label: menuCopy.groupChats,
      items: CHAT_LIST_VIEW_ITEMS,
      value: view,
      onChange: (value) => setChatListView(value as ChatListView),
    },
    {
      label: menuCopy.rows,
      items: ROW_PRESET_ITEMS,
      value: rowPreset ?? '',
      onChange: (value) => setChatRowLayout(CHAT_ROW_PRESETS[value as ChatRowPreset]),
    },
  ]
  return (
    <Tooltip content={menuCopy.groupChats} placement="right">
      <FilterMenu ariaLabel={menuCopy.groupChats} size="md" className="shrink-0" groups={groups} />
    </Tooltip>
  )
})
