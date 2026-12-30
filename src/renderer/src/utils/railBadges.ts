// The app rail's badges (owner ruling 2026-09-07): the unread activity count on the
// rail, as the kit's corner counter. Each square carries the number of things
// in its area that the person has not seen or that are waiting on them, so a
// person on the Extensions page still knows a chat finished, and a person in a
// chat knows an extension is waiting on them. Pure derivations over data
// the stores already hold — no second source of truth about what an agent is
// doing (that is `getWorkspaceActivity`), what finished while you were away
// (the sidebar's unseen-done mark), or what a notification is (the log's own
// list). The hook that feeds these is `useRailBadges`.
//
// Counts, not toasts. A glass toast for every chat that finished would be over
// the top; the count says "come back here" without interrupting what the person
// is doing, and the section's own surface does the telling once they arrive.

import type { RailBadge } from '../components/workspace/AppRail'
import {
  EXTENSIONS_ROW_IDS,
  isExtensionsRowId,
  type ExtensionsRowId,
  type InstalledDoorRows,
} from '../components/workspace/extensionsPage'
import type { AppNotification, DiagnosticSource } from '../../../shared/workspace'
import { copy } from '../../../shared/copy'

// Which log entries belong under which part. A source that is not listed here
// (a git failure, a terminal crash, an auth problem) is a workspace-level or
// window-level fact and badges no section.
//
// Plugins and skills (marketplace).
//
// A CLI update and hosted-model news badged an Agent CLIs row here until that
// row left the Extensions drawer (owner ruling 2026-09-25). Both are about Settings ▸
// Agents now: a CLI update wears the Settings badges while it is outstanding
// (settingsUpdateBadges.ts), and model news is a toast and the picker's own mark.
/** Core source → part. */
export const CORE_NOTIFICATION_SOURCE_ROWS: Readonly<Partial<Record<DiagnosticSource, ExtensionsRowId>>> = {
  marketplace: 'plugins',
}

/**
 * The part a piece of news belongs to — the row that wears its count and
 * the row whose opening reads it (owner, 2026-09-08: "put the notification on
 * whatever row it came from"). An emitter that knows says so on the
 * notification; otherwise the source decides via `CORE_NOTIFICATION_SOURCE_ROWS`.
 *
 * A capability module's own row (source `module`) is filed by its stamped
 * module id instead, against the installed `doors`: its `notify` target's door
 * when that door is the module's own, else its one door when it has exactly
 * one. A module's news only ever lands on one of ITS rows.
 *
 * Null for everything else: a git failure or a terminal crash is a workspace
 * fact and badges no row.
 */
export function extensionsRowOfNotification(
  notification: Pick<AppNotification, 'source' | 'extensionsRow' | 'sourceModule'>,
  doors?: InstalledDoorRows,
): string | null {
  if (notification.source === 'module') {
    const moduleId = notification.sourceModule?.id
    if (!moduleId || !doors) return null
    const named = notification.extensionsRow
    if (named && doors.get(named) === moduleId) return named
    // A module with one door files its untargeted news there: that is the
    // row it came from.
    let only: string | null = null
    for (const [row, owner] of doors) {
      if (owner !== moduleId) continue
      if (only !== null) return null
      only = row
    }
    return only
  }
  if (isExtensionsRowId(notification.extensionsRow)) return notification.extensionsRow
  return CORE_NOTIFICATION_SOURCE_ROWS[notification.source] ?? null
}

/**
 * The unread news under each part. Every fixed row is present, empty or
 * not, and so is every installed door row in `doors`.
 */
export function unreadByExtensionsRow(
  notifications: readonly AppNotification[],
  doors?: InstalledDoorRows,
): Readonly<Record<string, AppNotification[]>> {
  const byRow: Record<string, AppNotification[]> = {}
  for (const row of EXTENSIONS_ROW_IDS) byRow[row] = []
  for (const row of doors?.keys() ?? []) byRow[row] = []
  for (const notification of notifications) {
    if (notification.read) continue
    const row = extensionsRowOfNotification(notification, doors)
    if (row && byRow[row]) byRow[row].push(notification)
  }
  return byRow
}

// The loudest level decides the badge's tone: a failure is red, something
// blocked or waiting is gold, and plain news is the accent.
function notificationsTone(unread: readonly AppNotification[]): RailBadge['tone'] {
  if (unread.some((notification) => notification.level === 'error')) return 'error'
  if (unread.some((notification) => notification.level === 'warning')) return 'warn'
  return 'accent'
}

// Danger, then warn, then the rest — the order principles.md gives the rail.
const TONE_RANK: Readonly<Record<RailBadge['tone'], number>> = { error: 3, warn: 2, good: 1, accent: 1, neutral: 0 }
function loudestTone(tones: readonly RailBadge['tone'][]): RailBadge['tone'] {
  let loudest: RailBadge['tone'] = 'accent'
  for (const tone of tones) if (TONE_RANK[tone] > TONE_RANK[loudest]) loudest = tone
  return loudest
}

/**
 * Home: the chats that want you — blocked on a prompt, crashed, or finished
 * while you were away — other than the one on screen, which you are looking
 * at. Gold when any is waiting on a prompt (the row's own gold outranks the
 * green the same way), red when one crashed, green when the news is only that
 * something finished.
 */
export function homeRailBadge(input: { needsInput: number; failed: number; finished: number }): RailBadge | null {
  const count = input.needsInput + input.failed + input.finished
  if (count <= 0) return null
  const tone = input.needsInput > 0 ? 'warn' : input.failed > 0 ? 'error' : 'good'
  return {
    count,
    tone,
    label: count === 1 ? copy.utils.railBadges.n1ChatWantsYou : copy.utils.railBadges.chatsWantYou(count),
  }
}

/**
 * One part's count: its unread news, which clears when the part opens. Nothing
 * counts news that waits on nobody, such as design-system entries that arrived
 * since Design was last open (owner, 2026-12-03: a number is for something the
 * person should go and look at). Gold when a warning is unread, red when a
 * failure is, the accent for plain news.
 *
 * The label names the row because the badge is its own live region: a screen
 * reader hears "Design: 2 new", not a bare "2".
 */
export function extensionsRowBadge(input: {
  /** The row's name, as its module declares it. */
  label: string
  unread: readonly AppNotification[]
}): RailBadge | null {
  const count = input.unread.length
  if (count <= 0) return null
  const detail = copy.utils.railBadges.newCount(count)
  return { count, tone: notificationsTone(input.unread), label: `${input.label}: ${detail}`, detail }
}

/**
 * Extensions: the sum of its parts' counts. The square says how much is under
 * the glyph, and the page says where: each extension's row wears its own, and
 * Browse plugins and skills wears the plugins' and skills' news.
 */
export function extensionsRailBadge(input: {
  rows: Readonly<Partial<Record<string, RailBadge | null>>>
}): RailBadge | null {
  const rows = Object.values(input.rows).filter((row): row is RailBadge => Boolean(row))
  const count = rows.reduce((sum, row) => sum + row.count, 0)
  if (count <= 0) return null
  const tone = loudestTone(rows.map((row) => row.tone))
  return {
    count,
    tone,
    label: count === 1 ? copy.utils.railBadges.n1NewInExtensions : copy.utils.railBadges.newInExtensions(count),
  }
}
