import { SNOOZE_COMMAND_PREFIX } from './workspaceSnooze'

const CHAT_ROW_COMMANDS: ReadonlySet<string> = new Set([
  'chat.settle',
  'chat.star',
  'chat.regenerateTitle',
  'chat.markUnread',
])

/**
 * Whether a command puts a chat's row away or marks it, as the row's own menu
 * does. The sidebar carries these out for the chat in front, and a project's
 * chat, which has no row, answers that it is a project.
 */
export const isChatRowCommand = (commandId: string): boolean =>
  CHAT_ROW_COMMANDS.has(commandId) || commandId.startsWith(SNOOZE_COMMAND_PREFIX)
