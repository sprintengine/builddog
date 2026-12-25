import assert from 'node:assert/strict'

import { test } from 'vitest'

import { tabDropAction, windowTakesTab, type DraggedTab, type TabDropContext } from './tabDropTarget'

// A tab let go outside its window, by the kind of tab and the window under the pointer.

const context: TabDropContext = { ownWindowId: 'primary', isPopOutOfChat: (popOutId) => popOutId === 'mine' }
const file: DraggedTab = { kind: 'file' }
const tool: DraggedTab = { kind: 'tool', paneTabId: 'git-1', poppedOut: false }
const chat: DraggedTab = { kind: 'chat' }

const desktop = null
const thisWindow = { kind: 'workspace', windowId: 'primary' } as const
const otherWindow = { kind: 'workspace', windowId: 'workspace-b' } as const
const ownPopOut = { kind: 'pane', popOutId: 'mine' } as const
const otherPopOut = { kind: 'pane', popOutId: 'theirs' } as const
const editor = { kind: 'file' } as const
const other = { kind: 'other' } as const

test('an open file opens in the editor window wherever it is let go', () => {
  for (const target of [desktop, editor, otherWindow, ownPopOut, other]) {
    assert.deepEqual(tabDropAction(file, target, context), { type: 'pop-out-file' })
  }
})

test('a file that is read from its chat’s server stays wherever it is let go, and no window takes it', () => {
  const onServer: DraggedTab = { kind: 'file', onServer: true }
  for (const target of [desktop, editor, otherWindow, ownPopOut, other]) {
    assert.deepEqual(tabDropAction(onServer, target, context), { type: 'none' })
  }
  assert.equal(windowTakesTab(onServer, editor, context), false)
})

test('a tool joins a pop-out of its own chat, pops out over the desktop, and stays anywhere else', () => {
  assert.deepEqual(tabDropAction(tool, ownPopOut, context), {
    type: 'join-pop-out',
    paneTabId: 'git-1',
    popOutId: 'mine',
  })
  assert.deepEqual(tabDropAction(tool, desktop, context), { type: 'pop-out-tool', paneTabId: 'git-1' })
  for (const target of [otherPopOut, otherWindow, thisWindow, editor, other]) {
    assert.deepEqual(tabDropAction(tool, target, context), { type: 'none' })
  }
})

test('a tool that is out in a window already stays where it is', () => {
  const out: DraggedTab = { ...tool, poppedOut: true }
  assert.deepEqual(tabDropAction(out, desktop, context), { type: 'none' })
  assert.deepEqual(tabDropAction(out, ownPopOut, context), { type: 'none' })
})

test('a chat moves into another workspace window, or a new one over the desktop, and stays anywhere else', () => {
  assert.deepEqual(tabDropAction(chat, otherWindow, context), { type: 'move-chat', windowId: 'workspace-b' })
  assert.deepEqual(tabDropAction(chat, desktop, context), { type: 'move-chat', windowId: null })
  for (const target of [thisWindow, ownPopOut, editor, other]) {
    assert.deepEqual(tabDropAction(chat, target, context), { type: 'none' })
  }
})

test('a window takes a tab only when letting the tab go there puts it in that window', () => {
  // An open file goes into the editor window, and into no other.
  assert.equal(windowTakesTab(file, editor, context), true)
  for (const target of [thisWindow, otherWindow, ownPopOut, other]) {
    assert.equal(windowTakesTab(file, target, context), false)
  }
  // A tool goes into a pop-out of its own chat, and into no other window.
  assert.equal(windowTakesTab(tool, ownPopOut, context), true)
  for (const target of [otherPopOut, thisWindow, otherWindow, editor, other]) {
    assert.equal(windowTakesTab(tool, target, context), false)
  }
  assert.equal(windowTakesTab({ ...tool, poppedOut: true }, ownPopOut, context), false)
  // A chat goes into another workspace window, and not into its own.
  assert.equal(windowTakesTab(chat, otherWindow, context), true)
  for (const target of [thisWindow, ownPopOut, editor, other]) {
    assert.equal(windowTakesTab(chat, target, context), false)
  }
})
