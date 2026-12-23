import type {
  ConversationImportFolder,
  ConversationImportResult,
  ConversationImportSession,
  ConversationImportSource,
} from '../../../../shared/electron-api'
import { copy } from '../../../../shared/copy'

// The import picker's model: the ranges it offers and what each holds, which
// sessions are ticked, what a folder's box shows, and what the screen says
// about what it did. Pure, so the setup step, the card and the dialog that all
// show the picker agree on every line.

// not-copy: these are the names of the agent tools that a session came from, which are names and not words.
export const IMPORT_SOURCE_LABEL: Record<ConversationImportSource, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  grok: 'Grok Build',
}

/** The spans of time that the picker offers to bring in whole. */
export type ImportRange = 'day' | 'week' | 'month'

export const IMPORT_RANGES: readonly ImportRange[] = ['day', 'week', 'month']

const RANGE_DAYS: Record<ImportRange, number> = { day: 1, week: 7, month: 30 }

/**
 * The range that is ticked to begin with. An older session is listed and can
 * be ticked, but is not ticked for the person: a first import brings what they
 * were working on, not every experiment they ever ran.
 */
export const DEFAULT_IMPORT_RANGE: ImportRange = 'week'

export function sessionKey(session: Pick<ConversationImportSession, 'source' | 'sessionId'>): string {
  return `${session.source}:${session.sessionId}`
}

/** Every session of a range that is not a chat here yet: those last active within it. */
export function rangeSelection(
  folders: readonly ConversationImportFolder[],
  range: ImportRange,
  now: number,
): Set<string> {
  const since = now - RANGE_DAYS[range] * 24 * 60 * 60 * 1000
  const selected = new Set<string>()
  for (const folder of folders)
    for (const session of importableSessions(folder)) if (session.updatedAt >= since) selected.add(sessionKey(session))
  return selected
}

/** The sessions ticked to begin with: the default range's. */
export function defaultImportSelection(folders: readonly ConversationImportFolder[], now: number): Set<string> {
  return rangeSelection(folders, DEFAULT_IMPORT_RANGE, now)
}

/** Whether two selections hold the same sessions, which is how a range shows as the one picked. */
export function sameSelection(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const key of a) if (!b.has(key)) return false
  return true
}

/**
 * How many of `sessions` are ticked and how many bytes they take. The size is
 * null when a session does not say its own, as a BuildDog before sizes does
 * not, so a total is never passed off as whole when it is not.
 */
export function selectionTotals(
  sessions: readonly ConversationImportSession[],
  selected: ReadonlySet<string> | null = null,
): { count: number; size: number | null } {
  let count = 0
  let size: number | null = 0
  for (const session of sessions) {
    if (session.imported || (selected && !selected.has(sessionKey(session)))) continue
    count += 1
    size = size === null || session.size === undefined ? null : size + session.size
  }
  return { count, size }
}

/** How many conversations, and how big they are when that is known: "46 conversations, 337 MB". */
export function describeTotals(totals: { count: number; size: number | null }): string {
  const words = copy.onboarding.conversationImport
  if (totals.count === 0) return words.noConversations
  const count = words.conversations(totals.count)
  return totals.size === null ? count : words.countAndSize(count, formatImportSize(totals.size))
}

/** A size on disk, in the unit that keeps it short. */
export function formatImportSize(bytes: number): string {
  const words = copy.onboarding.conversationImport
  if (bytes >= 1e9) return words.gigabytes((bytes / 1e9).toFixed(1))
  if (bytes >= 1e6) return words.megabytes(String(Math.round(bytes / 1e6)))
  return words.kilobytes(String(Math.max(1, Math.round(bytes / 1e3))))
}

/** The sessions a folder offers: the ones not imported already. */
export function importableSessions(folder: ConversationImportFolder): ConversationImportSession[] {
  return folder.sessions.filter((session) => !session.imported)
}

/** A folder's box: ticked when all it offers is, mixed when some is. */
export function folderCheckState(folder: ConversationImportFolder, selected: ReadonlySet<string>): boolean | 'mixed' {
  const offered = importableSessions(folder)
  const ticked = offered.filter((session) => selected.has(sessionKey(session))).length
  if (ticked === 0) return false
  return ticked === offered.length ? true : 'mixed'
}

/** Tick or untick every session a folder offers. */
export function withFolder(
  selected: ReadonlySet<string>,
  folder: ConversationImportFolder,
  checked: boolean,
): Set<string> {
  const next = new Set(selected)
  for (const session of importableSessions(folder))
    if (checked) next.add(sessionKey(session))
    else next.delete(sessionKey(session))
  return next
}

/** How many sessions the scan offers in all. */
export function importableCount(folders: readonly ConversationImportFolder[]): number {
  return folders.reduce((total, folder) => total + importableSessions(folder).length, 0)
}

/** The toast an import ends with: what it made, and what it could not. */
export function describeImportResult(result: ConversationImportResult): {
  tone: 'neutral' | 'error'
  title: string
  description?: string
} {
  if (!result.ok) return { tone: 'error', title: copy.onboarding.conversationImport.couldnTImport(result.message) }
  const made = result.imported.length
  const failed = result.failed.length
  if (made === 0 && failed === 0)
    return { tone: 'neutral', title: copy.onboarding.conversationImport.thoseConversationsAreAlreadyChats }
  const title =
    made > 0
      ? copy.onboarding.conversationImport.importedConversations(made)
      : copy.onboarding.conversationImport.couldNotImportConversations(failed)
  if (failed === 0) return { tone: 'neutral', title }
  const first = result.failed[0]!
  return {
    tone: made > 0 ? 'neutral' : 'error',
    title,
    description: `${made > 0 ? copy.onboarding.conversationImport.failed(failed) : ''}${first.title}: ${first.message}`,
  }
}
