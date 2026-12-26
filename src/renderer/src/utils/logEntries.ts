import type { ShowToastInput } from '../store/toastStore'
import type { AppNotification, DiagnosticLevel, DiagnosticLogEntry, DiagnosticSource } from '../../../shared/workspace'
import { copy } from '../../../shared/copy'

// Settings ▸ Log and the failure toast, as plain functions over the entries the
// window already keeps (store/notificationStore: the errors and warnings that
// `publishDiagnostic`, a module's `notify` and an undelivered first message
// file). The bell read the same list until it was removed (owner, 2026-11-30:
// "I use the sidebar for notifications"); the Log page reads it now, and a
// failure says so in the corner within a second instead of in a badge.

export type LogFilter = 'all' | 'error' | 'warning'

export function filterLogEntries<T extends Pick<DiagnosticLogEntry, 'level'>>(
  entries: readonly T[],
  filter: LogFilter,
): T[] {
  return filter === 'all' ? [...entries] : entries.filter((entry) => entry.level === filter)
}

export function logCounts(entries: readonly Pick<DiagnosticLogEntry, 'level'>[]): Record<LogFilter, number> {
  let error = 0
  let warning = 0
  for (const entry of entries) {
    if (entry.level === 'error') error += 1
    else if (entry.level === 'warning') warning += 1
  }
  return { all: entries.length, error, warning }
}

const SOURCE_NAME: Record<DiagnosticSource, string> = {
  agents: copy.utils.logEntries.sourceAgents,
  auth: copy.utils.logEntries.sourceAccount,
  cli: copy.utils.logEntries.sourceAgentClis,
  filesystem: copy.utils.logEntries.sourceFiles,
  marketplace: copy.utils.logEntries.sourcePlugins,
  models: copy.utils.logEntries.sourceModels,
  module: copy.utils.logEntries.sourceExtension,
  settings: copy.utils.logEntries.sourceSettings,
  terminal: copy.utils.logEntries.sourceTerminal,
  update: copy.utils.logEntries.sourceUpdates,
  workspace: copy.utils.logEntries.sourceChats,
}

/** What part of the app the entry came from, in a word: an extension says its own name. */
export function logSourceName(entry: Pick<DiagnosticLogEntry, 'source' | 'sourceModule'>): string {
  if (entry.source === 'module' && entry.sourceModule?.name) return entry.sourceModule.name
  return SOURCE_NAME[entry.source] ?? entry.source
}

export function logLevelName(level: DiagnosticLevel): string {
  if (level === 'error') return copy.utils.logEntries.error
  if (level === 'warning') return copy.utils.logEntries.warning
  return copy.utils.logEntries.info
}

/** The chat it happened in, when the entry names one: one quiet line under the message. */
export function logEntryWhere(entry: Pick<DiagnosticLogEntry, 'workspaceName'>): string | null {
  return entry.workspaceName?.trim() || null
}

/** One entry as text, for Copy and for a bug report. The person's own message is never in it. */
export function logEntryCopyText(entry: DiagnosticLogEntry): string {
  return [
    `[${entry.level.toUpperCase()}] ${entry.timestamp} ${entry.title}`,
    entry.message,
    entry.details,
    entry.sourceModule ? copy.utils.logEntries.copiedExtension(entry.sourceModule.name) : null,
    entry.workspaceName ? copy.utils.logEntries.copiedChat(entry.workspaceName) : null,
    entry.agentId ? copy.utils.logEntries.copiedAgent(entry.agentId) : null,
    entry.sessionId ? copy.utils.logEntries.copiedSession(entry.sessionId) : null,
    entry.logPath ? copy.utils.logEntries.copiedLogFile(entry.logPath) : null,
  ]
    .filter(Boolean)
    .join('\n')
}

// Entries whose toast is already up, with a better answer on it than the log: a
// setting that would not change offers Try again there. They are filed so that
// the raw words can be found later, and not told a second time.
const toldAlready = new Set<string>()

export function markLogEntryTold(entryId: string): void {
  toldAlready.add(entryId)
}

/** Every entry shown, newest first, a blank line apart. */
export function logCopyAllText(entries: readonly DiagnosticLogEntry[]): string {
  return entries.map(logEntryCopyText).join('\n\n')
}

/**
 * The toast for a failure that just reached the log, or null when it needs
 * none. Only errors: a warning is something to read later, and the Log has it.
 *
 * Three errors stay quiet. One whose own toast is up (`markLogEntryTold`). One about an agent of the chat on screen, because
 * that chat already shows it where it happened (a turn that failed, a terminal
 * that exited), and a toast would say it twice. And a first message that never
 * reached its agent, which has a toast of its own that says where the message
 * is kept.
 *
 * The toast has the one fix action an error may carry, Open chat for an agent's
 * failure in a chat this window can show and Open the log otherwise, beside the
 * Copy error that every error toast draws. Pressing it takes the toast down and
 * opens the page. The toast's id names the failure and where it happened, not
 * the entry, so a failure that repeats replaces its toast rather than stacking
 * copies.
 */
export function failureToastFor(
  entry: AppNotification | DiagnosticLogEntry,
  context: {
    onScreenWorkspaceId: string | null
    /** Open the log in Settings ▸ Advanced at this entry. */
    openLog: (entryId: string) => void
    /** How to open a chat this window can show, or null when it holds no such chat. */
    openChat?: (workspaceId: string) => (() => void) | null
    dismiss: (toastId: string) => void
  },
): ShowToastInput | null {
  if (entry.level !== 'error') return null
  if (entry.returnedPrompt !== undefined) return null
  if (toldAlready.delete(entry.id)) return null
  if (entry.agentId && entry.workspaceId && entry.workspaceId === context.onScreenWorkspaceId) return null
  const id = failureToastId(entry)
  // A failed agent says more in its own chat, with what to do next, than its
  // line in the log does. A chat that cannot be opened from here leaves the log.
  const openChat = entry.agentId && entry.workspaceId ? (context.openChat?.(entry.workspaceId) ?? null) : null
  return {
    id,
    tone: 'error',
    title: entry.title,
    description: entry.message,
    ...(entry.details ? { detail: entry.details } : {}),
    actions: [
      openChat
        ? {
            id: 'open-chat',
            label: copy.utils.logEntries.openChat,
            run: () => {
              context.dismiss(id)
              openChat()
            },
          }
        : {
            id: 'open-log',
            label: copy.utils.logEntries.openTheLog,
            run: () => {
              context.dismiss(id)
              context.openLog(entry.id)
            },
          },
    ],
  }
}

// The chat and agent are part of the id: two chats whose agents share a name
// can fail with the same title, and one must not replace the other's toast.
export function failureToastId(
  entry: Pick<DiagnosticLogEntry, 'source' | 'title' | 'workspaceId' | 'agentId'>,
): string {
  return `failure:${entry.source}:${entry.workspaceId ?? ''}:${entry.agentId ?? ''}:${entry.title}`
}

// The entry a toast's Open the log asked for: the Log page opens that row
// rather than the newest, which may be a later warning. A request is taken
// once, by the page that shows it, whether the page was already open or opens
// because of it.
let requestedLogEntryId: string | null = null
const logEntryListeners = new Set<() => void>()

// Whether the Settings page should leave the scrolling to the requested row:
// the row brings itself into view, and a scroll to the top of the Log part
// after it would move it off screen again. Taken once, by the page.
let logEntryRevealPending = false

export function requestLogEntry(entryId: string): void {
  requestedLogEntryId = entryId
  logEntryRevealPending = true
  for (const listener of logEntryListeners) listener()
}

/** True once after a request for a row, which then scrolls itself into view. */
export function takeLogEntryReveal(): boolean {
  const pending = logEntryRevealPending
  logEntryRevealPending = false
  return pending
}

export function takeRequestedLogEntry(): string | null {
  const taken = requestedLogEntryId
  requestedLogEntryId = null
  return taken
}

export function onLogEntryRequested(listener: () => void): () => void {
  logEntryListeners.add(listener)
  return () => logEntryListeners.delete(listener)
}
