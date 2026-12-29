import { expect, test } from 'vitest'

import { isChatRowCommand } from './chatRowCommands'

test('only what puts a chat’s row away or marks it is refused to a project', () => {
  for (const id of ['chat.settle', 'chat.star', 'chat.regenerateTitle', 'chat.markUnread', 'chat.snooze.tomorrow'])
    expect(isChatRowCommand(id)).toBe(true)
  // Sent to the chat in front the same way, and a project's chat takes them as any other does.
  for (const id of ['terminal.find', 'files.newFile', 'terminal.prompt.next', 'chat.undo'])
    expect(isChatRowCommand(id)).toBe(false)
})
