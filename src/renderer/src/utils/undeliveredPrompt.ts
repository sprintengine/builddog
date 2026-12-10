import type { TerminalPromptUndelivered } from '../../../shared/electron-api'
import type { DiagnosticLogEntry } from '../../../shared/workspace'
import type { ReturnedPrompt } from '../store/returnedPromptStore'
import { copy } from '../../../shared/copy'

// A first message main could not type into its agent CLI
// (src/main/deferred-prompt-delivery.ts), turned into what the person sees: a
// toast saying so, the message in its chat with Copy (store/returnedPromptStore),
// and a row in Settings ▸ Log that keeps the message too, for a chat that is
// gone.
//
// The log row is added to the store directly instead of going through
// `publishDiagnostic`, because that also writes the entry to the diagnostics
// log on disk, and the entry carries the person's message. Main already logged
// that it happened, without the text.

export type UndeliveredPromptNotice = {
  title: string
  /** The log row's line: why, and that Copy message gives it back. */
  message: string
  /** Why nothing was typed, in one sentence: the chat's line. */
  reason: string
  /** The toast's line: where the message went. */
  toastDescription: string
}

/** Why nothing was typed, in a sentence about the CLI. */
function reasonSentence(event: TerminalPromptUndelivered, cliName: string): string {
  switch (event.reason) {
    case 'exited':
      return copy.utils.undeliveredPrompt.exitedBeforeItWasReady(cliName)
    case 'not-ready':
      return copy.utils.undeliveredPrompt.didntShowItsMessageBox(cliName)
    case 'write-failed':
      return copy.utils.undeliveredPrompt.theTerminalStoppedTakingInput(cliName)
  }
}

export function undeliveredPromptNotice(
  event: TerminalPromptUndelivered,
  cliDisplayName: (cli: string) => string,
): UndeliveredPromptNotice {
  const cliName = event.cli ? cliDisplayName(event.cli) : copy.utils.undeliveredPrompt.theAgent
  const reason = reasonSentence(event, cliName)
  return {
    // Named by its CLI, never by the name the app gave its agent (`agentDisplayTitle`).
    title: copy.utils.undeliveredPrompt.didNotGetYourFirst(cliName),
    message: copy.utils.undeliveredPrompt.copyMessageGetsItBack(reason),
    reason,
    // A message that names its agent is kept in that agent's chat; one that
    // names none has only its log row.
    toastDescription:
      event.workspaceId && event.agentId
        ? copy.utils.undeliveredPrompt.yourMessageIsKeptInItsChat
        : copy.utils.undeliveredPrompt.yourMessageIsKeptInTheLog,
  }
}

/**
 * The message as its chat holds it, or null when the event names no agent to
 * show it beside. Shares the log entry's id.
 */
export function returnedPromptOf(
  event: TerminalPromptUndelivered,
  notice: UndeliveredPromptNotice,
  entry: Pick<DiagnosticLogEntry, 'id' | 'timestamp'>,
): ReturnedPrompt | null {
  if (!event.workspaceId || !event.agentId) return null
  return {
    id: entry.id,
    workspaceId: event.workspaceId,
    agentId: event.agentId,
    title: notice.title,
    reason: notice.reason,
    text: event.text,
    at: entry.timestamp,
  }
}

/** The log row for an undelivered first message, carrying the message itself. */
export function undeliveredPromptEntry(
  event: TerminalPromptUndelivered,
  notice: UndeliveredPromptNotice,
  now: Date = new Date(),
  id: string = crypto.randomUUID(),
): DiagnosticLogEntry {
  return {
    id,
    timestamp: now.toISOString(),
    level: 'error',
    source: 'terminal',
    title: notice.title,
    message: notice.message,
    returnedPrompt: event.text,
    sessionId: event.sessionId,
    ...(event.workspaceId ? { workspaceId: event.workspaceId } : {}),
    ...(event.agentId ? { agentId: event.agentId } : {}),
  }
}
