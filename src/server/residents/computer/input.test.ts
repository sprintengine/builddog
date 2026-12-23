import assert from 'node:assert/strict'
import { test } from 'vitest'

import { createInputMapper } from './input'

test('a letter types itself, and a shortcut types nothing', () => {
  const mapper = createInputMapper()
  const [letter] = mapper.commandsOf({ kind: 'key', type: 'down', key: 'a', code: 'KeyA' })
  assert.deepEqual(letter?.params, {
    type: 'keyDown',
    key: 'a',
    code: 'KeyA',
    modifiers: 0,
    windowsVirtualKeyCode: 65,
    text: 'a',
  })
  // Command and A on a Mac is Control and A on the Linux computer.
  const [shortcut] = mapper.commandsOf({ kind: 'key', type: 'down', key: 'a', code: 'KeyA', modifiers: 4 })
  assert.equal(shortcut?.params.type, 'rawKeyDown')
  assert.equal(shortcut?.params.modifiers, 2)
  assert.equal(shortcut?.params.text, undefined)
  const [enter] = mapper.commandsOf({ kind: 'key', type: 'down', key: 'Enter' })
  assert.equal(enter?.params.text, '\r')
})

test('a drag keeps its button down, and is let go when control ends', () => {
  const mapper = createInputMapper()
  mapper.commandsOf({ kind: 'pointer', type: 'down', x: 1, y: 2 })
  const [moved] = mapper.commandsOf({ kind: 'pointer', type: 'move', x: 5, y: 6 })
  assert.equal(moved?.params.buttons, 1)
  const [released] = mapper.letGo()
  assert.deepEqual([released?.params.type, released?.params.x, released?.params.y], ['mouseReleased', 5, 6])
  assert.deepEqual(mapper.letGo(), [])
})
