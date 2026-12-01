import assert from 'node:assert/strict'
import { test } from 'vitest'

import { isCommandAvailable } from './availability'
import { getCommandDefinition } from './commandRegistry'

// Another machine's chat held by its address (no record here) in front: the
// window's chat commands act on it, and what needs this computer's record of
// the chat is not offered, so no command is enabled and then does nothing.

const offered = (id: string, context: Parameters<typeof isCommandAvailable>[1]) => {
  const command = getCommandDefinition(id)
  assert.ok(command, id)
  return isCommandAvailable(command, context)
}

test("with another machine's chat in front, commands that need this computer's record are not offered", () => {
  const recordless = { activeWorkspace: true }
  const record = { activeWorkspace: true, activeRecord: true }
  for (const id of ['workspace.folder.reveal', 'chat.regenerateTitle', 'terminal.new']) {
    assert.equal(offered(id, recordless), false, `${id} needs a record`)
    assert.equal(offered(id, record), true, `${id} with a record`)
  }
  // Settle is the chat's machine's, and Close Tab and the pane act on the layer: offered either way.
  for (const id of ['chat.settle', 'layout.tab.close', 'pane.toggle']) assert.equal(offered(id, recordless), true, id)
})
