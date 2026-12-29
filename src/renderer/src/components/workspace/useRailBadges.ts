import { useEffect, useMemo } from 'react'

import { useNotificationStore } from '../../store/notificationStore'
import type { Workspace } from '../../../../shared/workspace'
import { extensionsRailBadge, extensionsRowOfNotification, homeRailBadge } from '../../utils/railBadges'
import type { RailBadges } from './AppRail'
import type { ChatsWanting } from './sidebar/railChats'
import { openExtensionsRow } from './extensionsPage'
import { useSurfaceView } from './surfaceView'
import { doorBadgeSourceRows, useDoorBadgeContributions } from './useDoorBadges'
import { useExtensionsBadges, useModuleNotificationRows } from './useExtensionsBadges'
import type { WorkspaceActivity } from './workspaceManagerHelpers'

// The rail's three badges, and what clears them. One hook rather than three
// because the clearing IS the reading: opening a place marks everything its
// count was counting as seen, and the count that comes back on the next
// render is what is still waiting on the person.
//
//   Home         — chats blocked on a prompt, crashed, or finished while you
//                  were away (the sidebar's own unseen-done mark, reported up),
//                  minus the chat on screen and the ones the sidebar is hiding
//                  because they are asleep. Every machine's chats count.
//                  Cleared per chat, by opening it —
//                  the sidebar already owns that, so nothing here writes.
//   Automations  — unread log rows from the automations source. Cleared by
//                  opening the Automations door.
//   Extensions   — the sum of its parts (`useExtensionsBadges`). Opening the
//                  Extensions page reads nothing (owner, 2026-09-08): a part
//                  reads its own news when its page is on screen, which is what
//                  this hook writes. A run waiting on an answer stays counted
//                  until it is answered.
//
// Nothing here hides a count while its place is on screen: the reading lands a
// frame after the page does, and a count that was already showing going out one
// frame later is not a flash. Forcing it to zero in the same render used to be
// how the section read its rows, and that is the behaviour being retired.
export function useRailBadges(input: {
  workspaces: readonly Workspace[]
  activityByWorkspaceId: Readonly<Record<string, WorkspaceActivity>>
  unseenDoneIds: ReadonlySet<string>
  /**
   * The chats the sidebar is hiding because they are asleep (snooze,
   * 2026-09-10). The badge counts what the sidebar SHOWS: a number that
   * survives the gesture that hid the chat is a number the person cannot
   * clear, and following it leads to a list the chat is not in. A snoozed chat
   * whose agent is blocked on the person is not in this set — that raises its
   * hand and puts it back on screen — so the one attention state a snooze
   * really covers is the only one it silences.
   */
  snoozedWorkspaceIds: ReadonlySet<string>
  /**
   * The chats here that another machine's project runs as its threads
   * (`threadsRunHere`). They count only while blocked, as they do from every
   * other machine (`chatsWantingYou`): no list here has a row that clears them.
   */
  threadsHere: ReadonlySet<string>
  /** How many of the other machines' chats want the person (`chatsWantingYou`); none of them is in `workspaces`. */
  environmentChatsWanting: ChatsWanting
  /** The chat actually on screen, or null while a door holds the card region. */
  onScreenWorkspaceId: string | null
  activeGlobalSurface: string | null
}): RailBadges {
  const {
    workspaces,
    activityByWorkspaceId,
    unseenDoneIds,
    snoozedWorkspaceIds,
    threadsHere,
    environmentChatsWanting,
    onScreenWorkspaceId,
    activeGlobalSurface,
  } = input

  const notifications = useNotificationStore((s) => s.notifications)
  const markReadWhere = useNotificationStore((s) => s.markReadWhere)
  const rowBadges = useExtensionsBadges()
  const doorBadges = useDoorBadgeContributions()
  const sourceRows = useMemo(() => doorBadgeSourceRows(doorBadges), [doorBadges])
  const moduleRows = useModuleNotificationRows()

  // The part whose page is on screen. For the catalogue it is the view it
  // stands on, so opening Plugins reads Plugins and not the Skills news beside
  // it. An installed door is one part whichever of its views is up.
  const activeView = useSurfaceView(activeGlobalSurface ?? '')
  const openRow = openExtensionsRow(activeGlobalSurface, activeView, moduleRows.doors)

  const openRowHasUnread = useMemo(
    () =>
      openRow !== null &&
      notifications.some(
        (notification) =>
          !notification.read && extensionsRowOfNotification(notification, sourceRows, moduleRows) === openRow,
      ),
    [notifications, openRow, sourceRows, moduleRows],
  )

  // Reading. An open part reads its own, and keeps doing so while it is open,
  // so a push that lands mid-visit is seen rather than badged behind the
  // person.
  useEffect(() => {
    if (openRow === null || !openRowHasUnread) return
    markReadWhere((notification) => extensionsRowOfNotification(notification, sourceRows, moduleRows) === openRow)
  }, [openRow, openRowHasUnread, markReadWhere, sourceRows, moduleRows])
  return useMemo<RailBadges>(() => {
    let { needsInput, failed, finished } = environmentChatsWanting
    for (const workspace of workspaces) {
      if (workspace.id === onScreenWorkspaceId) continue
      if (snoozedWorkspaceIds.has(workspace.id)) continue
      const activity = activityByWorkspaceId[workspace.id] ?? 'idle'
      if (activity === 'needs-input') needsInput += 1
      else if (threadsHere.has(workspace.id)) continue
      else if (activity === 'failed') failed += 1
      else if (unseenDoneIds.has(workspace.id)) finished += 1
    }
    return {
      home: homeRailBadge({ needsInput, failed, finished }),
      extensions: extensionsRailBadge({ rows: rowBadges }),
    }
  }, [
    workspaces,
    activityByWorkspaceId,
    unseenDoneIds,
    snoozedWorkspaceIds,
    threadsHere,
    environmentChatsWanting,
    onScreenWorkspaceId,
    rowBadges,
  ])
}
