import { expect, test, vi } from 'vitest'

import { getCommandDefinition } from '../../commands/commandRegistry'
import { chatPaletteCommands } from './chatCommands'

const at = (hour: number) => new Date(2026, 8, 9, hour, 0).getTime()

test('the palette offers Mark unread and each Snooze time still ahead, as commands a key can be bound to', () => {
  const ran: string[] = []
  const shell = { shortcutFor: vi.fn(() => undefined), run: (id: string) => () => void ran.push(id) }
  const rows = chatPaletteCommands(at(10), shell)
  expect(rows.map((row) => row.label)).toEqual([
    'Mark chat unread',
    'Snooze chat for 1 hour',
    'Snooze chat for 3 hours',
    'Snooze chat until this evening',
    'Snooze chat until tomorrow',
    'Snooze chat until next week',
  ])
  for (const row of rows) {
    expect(getCommandDefinition(row.id)?.title).toBe(row.label)
    expect(getCommandDefinition(row.id)?.defaultKeybindings).toEqual([])
  }
  rows[4].run()
  expect(ran).toEqual(['chat.snooze.tomorrow'])
  // In the evening itself there is no "this evening" left to offer.
  expect(chatPaletteCommands(at(19), shell).map((row) => row.id)).not.toContain('chat.snooze.evening')
})
