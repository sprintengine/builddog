// A slash command the chat composer can offer, and the list for one CLI in one
// folder. The list for a chat is what its CLI reports it will run in that
// folder — the chat never expands a command file itself, so a command that is
// listed and one that works stay the same set. The shapes are the contract's
// (`@builddog/conversation-protocol`), which the Studio protocol's
// `conversation.commands` answers with.
import type { ConversationSlashCommand } from '../../../packages/conversation-protocol/src/public'

export type {
  ConversationSlashCommand as ConversationCommand,
  ConversationCommandCatalog,
} from '../../../packages/conversation-protocol/src/public'

/**
 * The spelling a command list is kept under for a folder, so the list a
 * runtime publishes for its session's folder is the one the composer asks for
 * whatever small differences the two spellings carry: a trailing separator,
 * doubled separators, `.` segments, and on a Windows path the drive's case and
 * the direction of its slashes (the file system ignores both). Main keys its
 * registry and disk cache by it and the renderer its cache, so a catalog's
 * `cwd` as published and the folder a chat asks with meet on the same key.
 *
 * Lexical only: symlinks are not resolved, because every publisher and the
 * composer take the folder from the same place (the workspace's folder, handed
 * to the session when it starts) and never from what a CLI reports back.
 */
export function conversationCommandsFolderKey(cwd: string): string {
  const unc = cwd.startsWith('\\\\')
  const windows = unc || /^[A-Za-z]:[\\/]/.test(cwd)
  let path = windows ? cwd.replace(/\\/g, '/') : cwd
  const lead = unc ? '//' : path.startsWith('/') ? '/' : ''
  const segments = path.split('/').filter((segment) => segment && segment !== '.')
  path = lead + segments.join('/')
  if (windows && !unc && segments.length === 1) path += '/'
  if (!path) path = cwd
  return windows ? path.toLowerCase() : path
}

// The top-level folders a message is likely to open with when it is talking
// about a path rather than running a command: "/tmp is full", "/Users is on
// the other disk". Only consulted while no command list is known for the chat.
const PATH_ROOTS = new Set([
  'applications',
  'bin',
  'etc',
  'home',
  'library',
  'mnt',
  'opt',
  'private',
  'proc',
  'root',
  'sbin',
  'srv',
  'system',
  'tmp',
  'users',
  'usr',
  'var',
  'volumes',
])

/**
 * The slash command a message opens with — `review` for `/review HEAD~1` — or
 * null for prose. A path such as `/Users/dev/app` is not a command: a command
 * name never contains a second slash, and the CLI would not run it as one.
 *
 * A CLI runs a command only when the message starts with it and reads the rest
 * of the message as its arguments, so anything Studio adds to a turn has to
 * stay clear of a message this matches.
 *
 * `known` is the command list the chat's CLI reported for its folder. With
 * one, a name counts only when the list has it (by name or alias): the CLI
 * treats any other `/word` as prose too. Without one the name is judged by its
 * look, and a name with a dot in it (`/etc.conf`) or a top-level folder's name
 * (`/tmp is full`) reads as the path it is.
 */
export function leadingSlashCommand(
  message: string,
  known?: readonly ConversationSlashCommand[] | null,
): string | null {
  const name = /^\/([^\s/]+)(?=\s|$)/.exec(message)?.[1] ?? null
  if (!name) return null
  if (known?.length)
    return known.some((command) => command.name === name || command.aliases?.includes(name)) ? name : null
  if (name.includes('.') || PATH_ROOTS.has(name.toLowerCase())) return null
  return name
}
