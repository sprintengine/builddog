// The command palette's rows for the chat in front that its row's menu also
// has: Mark unread, and a Snooze for each wake time still ahead, with the time
// that it lands on. Each runs its command (`commandRegistry.ts`), as a key
// bound to it does.

import type { PaletteCommand } from './paletteProvider'
import { SNOOZE_COMMAND_PREFIX, resolveSnoozePresets } from '../../utils/workspaceSnooze'
import { copy } from '../../../../shared/copy'

export function chatPaletteCommands(
  now: number,
  shell: { shortcutFor: (commandId: string) => string | undefined; run: (commandId: string) => () => void },
): Omit<PaletteCommand, 'group'>[] {
  const words = copy.commands.commandRegistry
  const row = (id: string, label: string, keywords: string, description?: string) => ({
    id,
    label,
    description,
    keywords,
    shortcut: shell.shortcutFor(id),
    run: shell.run(id),
  })
  return [
    // not-copy: these are search words that the palette matches a typed query against, and nothing shows them.
    row('chat.markUnread', words.markChatUnread, 'chat unread new later'),
    ...resolveSnoozePresets(now).map((preset) =>
      row(
        `${SNOOZE_COMMAND_PREFIX}${preset.id}`,
        words.snoozeChat[preset.id],
        // not-copy: these are search words that the palette matches a typed query against, and nothing shows them.
        'chat sleep later remind pause hide',
        preset.whenLabel,
      ),
    ),
  ]
}
