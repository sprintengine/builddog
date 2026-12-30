import { useMemo } from 'react'

import { useNotificationStore } from '../../store/notificationStore'
import { extensionsRowBadge, unreadByExtensionsRow } from '../../utils/railBadges'
import type { RailBadge } from './AppRail'
import { EXTENSIONS_ROW_IDS, isExtensionsRowId, type ExtensionsRowId, type InstalledDoorRows } from './extensionsPage'
import { useExtensionDoorRows } from './extensionDoorRows'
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
 * Where module news lands: each installed door with the module that owns it.
 * Shared by the counting below and the reading in `useRailBadges`, so a door
 * counts exactly what opening it reads.
 */
export function useInstalledDoorRows(): InstalledDoorRows {
  const rows = useExtensionDoorRows()
  return useMemo(
    () => new Map(rows.filter((row) => !isExtensionsRowId(row.rowId)).map((row) => [row.rowId, row.moduleId])),
    [rows],
  )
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
//   Skills       — their unread news, worn by Browse plugins and skills on the page.
//   Module doors — the module's own unread `notify` rows filed under the door.
//
// Reading happens in `useRailBadges`, which marks a part's news read while the
// part is on screen. This hook only counts.
export function useExtensionsBadges(): ExtensionsBadges {
  const notifications = useNotificationStore((s) => s.notifications)
  const doors = useInstalledDoorRows()
  const rows = useExtensionDoorRows()

  const unread = useMemo(() => unreadByExtensionsRow(notifications, doors), [notifications, doors])
  const labels = useMemo(() => {
    const byRow: Partial<Record<string, string>> = {
      plugins: copy.workspace.useExtensionsBadges.plugins,
      skills: copy.workspace.useExtensionsBadges.skills,
    }
    for (const row of rows) byRow[row.rowId] = row.label
    return byRow
  }, [rows])

  return useMemo(() => {
    const badges: Record<string, RailBadge | null> = { ...NO_BADGES }
    for (const [rowId, label] of Object.entries(labels)) {
      // A part that is not on the page counts nothing, whatever its news says:
      // a count with nowhere to open is a count that can never be read.
      if (!label) continue
      badges[rowId] = extensionsRowBadge({ label, unread: unread[rowId] ?? [] })
    }
    return badges as ExtensionsBadges
  }, [labels, unread])
}
