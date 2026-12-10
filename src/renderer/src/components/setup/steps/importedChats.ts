import type { ConversationImportFolder, ConversationImportSession } from '../../../../../shared/electron-api'
import { copy } from '../../../../../shared/copy'
import { importableSessions, sessionKey } from '../../onboarding/conversationImport'
import { chatDateSectionOf } from '../../workspace/sidebar/dateSections'

// What the projects and chats steps of first-run setup make of the import
// scan: the sessions that Claude Code and Codex saved, cut into four groups by
// age, which of them start ticked, and how long ago a folder was last used.
// The scan and the import are the ones that Settings uses
// (onboarding/conversationImport.ts); only the grouping is setup's own.

export type ChatAgeGroup = 'today' | 'week' | 'month' | 'older'

const GROUP_ORDER: readonly ChatAgeGroup[] = ['today', 'week', 'month', 'older']

/**
 * The groups whose chats start ticked. Together they reach thirty days back,
 * as the import in Settings does (`RECENT_IMPORT_DAYS`).
 */
const TICKED_TO_BEGIN: ReadonlySet<ChatAgeGroup> = new Set(['today', 'week', 'month'])

/** The group that a chat last used at `at` falls in. Yesterday belongs to the week. */
export function chatAgeGroupOf(at: number, now: number): ChatAgeGroup {
  const section = chatDateSectionOf(at, now)
  return section === 'yesterday' ? 'week' : section
}

export type ChatAgeGroupRow = { group: ChatAgeGroup; sessions: ConversationImportSession[] }

/** The sessions that can still be brought in, newest first, in their groups. A group with none is left out. */
export function groupSessionsByAge(folders: readonly ConversationImportFolder[], now: number): ChatAgeGroupRow[] {
  const sessions = folders.flatMap(importableSessions).sort((a, b) => b.updatedAt - a.updatedAt)
  return GROUP_ORDER.flatMap((group) => {
    const inGroup = sessions.filter((session) => chatAgeGroupOf(session.updatedAt, now) === group)
    return inGroup.length > 0 ? [{ group, sessions: inGroup }] : []
  })
}

/** The keys of the sessions that start ticked: every one in the groups of the last thirty days. */
export function defaultChatSelection(groups: readonly ChatAgeGroupRow[]): string[] {
  return groups.filter((row) => TICKED_TO_BEGIN.has(row.group)).flatMap((row) => row.sessions.map(sessionKey))
}

/** A group's tick: on when all of its chats are, mixed when some are. */
export function groupTickState(
  sessions: readonly ConversationImportSession[],
  selected: ReadonlySet<string>,
): boolean | 'mixed' {
  const ticked = sessions.filter((session) => selected.has(sessionKey(session))).length
  if (ticked === 0) return false
  return ticked === sessions.length ? true : 'mixed'
}

/** The selection with a whole group ticked or unticked. */
export function withGroup(
  selected: readonly string[],
  sessions: readonly ConversationImportSession[],
  ticked: boolean,
): string[] {
  const keys = new Set(sessions.map(sessionKey))
  const rest = selected.filter((key) => !keys.has(key))
  return ticked ? [...rest, ...keys] : rest
}

/** The selection with one chat ticked or unticked. */
export function withSession(selected: readonly string[], key: string, ticked: boolean): string[] {
  const rest = selected.filter((other) => other !== key)
  return ticked ? [...rest, key] : rest
}

function dayStart(at: number, daysBack = 0): number {
  const day = new Date(at)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() - daysBack).getTime()
}

/**
 * When a folder was last used, as the end of "last used …": today,
 * yesterday, on Friday within the week, and in October before that (with the
 * year once it is more than eleven months back).
 */
export function lastUsedPhrase(at: number, now: number): string {
  const words = copy.setup.projects
  if (at >= dayStart(now)) return words.lastUsedToday
  if (at >= dayStart(now, 1)) return words.lastUsedYesterday
  const date = new Date(at)
  if (at >= dayStart(now, 6)) return words.lastUsedOnDay(date.toLocaleDateString(undefined, { weekday: 'long' }))
  const yearAgo = new Date(now)
  yearAgo.setMonth(yearAgo.getMonth() - 11, 1)
  const month = date.toLocaleDateString(
    undefined,
    at >= dayStart(yearAgo.getTime()) ? { month: 'long' } : { month: 'long', year: 'numeric' },
  )
  return words.lastUsedInMonth(month)
}
