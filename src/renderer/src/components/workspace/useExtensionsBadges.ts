import { useMemo } from 'react'

import { useNotificationStore } from '../../store/notificationStore'
import { extensionsRowBadge, unreadByExtensionsRow, type ModuleNotificationRows } from '../../utils/railBadges'
import type { RailBadge } from './AppRail'
import { EXTENSIONS_ROW_IDS, isExtensionsRowId, type ExtensionsRowId } from './extensionsPage'
import { useExtensionDoorRows } from './extensionDoorRows'
import {
  doorBadgeModuleFallbackRows,
  doorBadgeSourceRows,
  useDoorBadgeContributions,
  useDoorBadgeWaitingCounts,
} from './useDoorBadges'
import { copy } from '../../../../shared/copy'

/**
 * Every part's count, keyed by row id: Design, Plugins and Skills always
 * present, and one key per installed door (its surface id).
 */
export type ExtensionsBadges = Readonly<Record<ExtensionsRowId, RailBadge | null>> &
  Readonly<Partial<Record<string, RailBadge | null>>>

const NO_BADGES: Record<ExtensionsRowId, null> = Object.fromEntries(
  EXTENSIONS_ROW_IDS.map((row) => [row, null]),
) as Record<ExtensionsRowId, null>

/**
 * Where module news lands: each installed door with the module that owns it,
 * and the door each module's badge claimed for its untargeted news. Shared by
 * the counting below and the reading in `useRailBadges`, so a door counts
 * exactly what opening it reads.
 */
export function useModuleNotificationRows(): ModuleNotificationRows {
  const rows = useExtensionDoorRows()
  const doorBadges = useDoorBadgeContributions()
  return useMemo(() => {
    const doors = new Map<string, string>()
    for (const row of rows) {
      if (row.rowId && !isExtensionsRowId(row.rowId)) doors.set(row.rowId, row.moduleId)
    }
    return { doors, fallbackByModule: doorBadgeModuleFallbackRows(doorBadges) }
  }, [rows, doorBadges])
}

// The count each part of Extensions wears (owner, 2026-09-08: "put the
// notification on whatever row it came from"). One hook, read by the
// Extensions page for its rows and by the rail hook for the square's sum, so
// the square and the page are one derivation and cannot disagree.
//
//   Design       — its unread news. The design-system entries that arrived
//                  since it was last open are news that waits on nobody, so
//                  they are not counted (owner, 2026-12-03).
//   Plugins,
//   Skills       — their unread news, worn by Browse catalogue on the page.
//   Module doors — waiting counts from the owning module's door-badge
//                  contribution (`rowId` = the door's surface id), plus the
//                  module's own unread `notify` rows filed under the door.
//
// Reading happens in `useRailBadges`, which marks a part's news read while the
// part is on screen. This hook only counts.
export function useExtensionsBadges(): ExtensionsBadges {
  const notifications = useNotificationStore((s) => s.notifications)
  const doorBadges = useDoorBadgeContributions()
  const waitingByRow = useDoorBadgeWaitingCounts()
  const sourceRows = useMemo(() => doorBadgeSourceRows(doorBadges), [doorBadges])
  const moduleRows = useModuleNotificationRows()
  const rows = useExtensionDoorRows()

  const unread = useMemo(
    () => unreadByExtensionsRow(notifications, sourceRows, moduleRows),
    [notifications, sourceRows, moduleRows],
  )
  const labels = useMemo(() => {
    const byRow: Partial<Record<string, string>> = {
      plugins: copy.workspace.useExtensionsBadges.plugins,
      skills: copy.workspace.useExtensionsBadges.skills,
    }
    for (const row of rows) if (row.rowId) byRow[row.rowId] = row.label
    return byRow
  }, [rows])

  // An installed door wears only its own module's waiting count: a badge
  // another module registered under the door's id is not that door's news.
  const badgeOwnerByRow = useMemo(() => new Map(doorBadges.map((badge) => [badge.rowId, badge.moduleId])), [doorBadges])

  return useMemo(() => {
    const badges: Record<string, RailBadge | null> = { ...NO_BADGES }
    for (const [rowId, label] of Object.entries(labels)) {
      // A part that is not on the page counts nothing, whatever its news says:
      // a count with nowhere to open is a count that can never be read.
      if (!label) continue
      const doorOwner = moduleRows.doors.get(rowId)
      const waiting =
        doorOwner === undefined || badgeOwnerByRow.get(rowId) === doorOwner ? (waitingByRow[rowId] ?? 0) : 0
      badges[rowId] = extensionsRowBadge({ label, unread: unread[rowId] ?? [], waiting })
    }
    return badges as ExtensionsBadges
  }, [labels, unread, waitingByRow, moduleRows, badgeOwnerByRow])
}
