import { leadingSlashCommand } from '../../shared/conversation/commands'
import { conversationCommandsFor } from './registry'

/**
 * `leadingSlashCommand` against the list the chat's CLI last reported for its
 * folder, as the runtime and the adapters judge a message they are about to
 * send.
 */
export function leadingCommandFor(
  message: string,
  chat: { cli: string | null; cwd: string | null | undefined },
): string | null {
  const known = chat.cli && chat.cwd ? conversationCommandsFor(chat.cli, chat.cwd).commands : null
  return leadingSlashCommand(message, known)
}
