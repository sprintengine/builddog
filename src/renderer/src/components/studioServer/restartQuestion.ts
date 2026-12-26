import type { ConversationSessionSummary } from '../../../../shared/conversation-runtime'
import type { TerminalSessionSnapshot } from '../../../../shared/ipc/terminal'
import { conversationSessionWorking, terminalAgentWorking } from '../../../../shared/conversation/phase'
import { copy } from '../../../../shared/copy'

/** How many chats the question names before "and N more". */
const NAMED = 3

/**
 * What a restart of the server stops, in words, or null when nothing works.
 * A chat's turn is sent on after the restart (`recordRestart`); an agent in a
 * terminal is not, so the two are said apart.
 */
export function restartQuestionBody(
  chats: readonly ConversationSessionSummary[],
  terminals: readonly Pick<TerminalSessionSnapshot, 'kind' | 'workspaceId' | 'processAlive' | 'activity'>[],
  workspaces: readonly { id: string; name: string }[],
): string | null {
  const words = copy.settings.studioServerSettings
  const names = new Map(workspaces.map((workspace) => [workspace.id, workspace.name]))
  // A workspace with two sessions at work is one chat to the person.
  const listed = (ids: Iterable<string | null | undefined>, say: (count: number, list: string) => string): string[] => {
    const all = [...new Set(ids)].map((id) => {
      const name = id ? names.get(id) : undefined
      return name ? `“${name}”` : words.unnamedChat
    })
    if (all.length === 0) return []
    const shown = all.slice(0, NAMED)
    return [say(all.length, copy.main.quitConfirmation.namedList(shown, all.length - shown.length))]
  }
  const lines = [
    ...listed(
      chats.filter(conversationSessionWorking).map((chat) => chat.workspaceId),
      words.chatsStopAndCarryOn,
    ),
    ...listed(
      terminals
        .filter((terminal) => terminal.kind === 'agent' && terminalAgentWorking(terminal))
        .map((terminal) => terminal.workspaceId),
      words.terminalsStop,
    ),
  ]
  return lines.length > 0 ? lines.join(' ') : null
}
