import assert from 'node:assert/strict'

import { test } from 'vitest'

import {
  readTabDragSignal,
  tabDragSignalType,
  windowTakesDrag,
  type DropWindow,
  type TabDragSignal,
} from './tabDragSignal'

// The tab that a drag carries, read by another window from the names of the
// drag's types alone, and whether that window lights up for it.

const fileFromPrimary: TabDragSignal = { tab: { kind: 'file' }, workspaceId: 'chat-a', windowId: 'primary' }
const toolOfChatA: TabDragSignal = {
  tab: { kind: 'tool', paneTabId: 'git-1', poppedOut: false },
  workspaceId: 'chat-a',
  windowId: 'primary',
}
const chatFromPrimary: TabDragSignal = { tab: { kind: 'chat' }, workspaceId: 'chat-a', windowId: 'primary' }

const primary: DropWindow = { at: { kind: 'workspace', windowId: 'primary' }, workspaceId: null }
const secondWindow: DropWindow = { at: { kind: 'workspace', windowId: 'workspace-b' }, workspaceId: null }
const editor: DropWindow = { at: { kind: 'file' }, workspaceId: null }
const popOutOfChatA: DropWindow = { at: { kind: 'pane', popOutId: 'p1' }, workspaceId: 'chat-a' }
const popOutOfChatB: DropWindow = { at: { kind: 'pane', popOutId: 'p2' }, workspaceId: 'chat-b' }

/** The types a drag shows to another window: the browser lowers the case of every name. */
const typesOf = (signal: TabDragSignal): string[] =>
  ['text/plain', 'application/x-builddog-tab', tabDragSignalType(signal)].map((type) => type.toLowerCase())

test('the tab survives the trip through a type name, whose case the browser lowers', () => {
  const signal: TabDragSignal = { ...toolOfChatA, workspaceId: 'Chat-Ä 1' }
  const type = tabDragSignalType(signal)
  assert.equal(type, type.toLowerCase())
  assert.deepEqual(readTabDragSignal(['text/plain', type]), signal)
})

test('a drag that carries no tab, or a broken one, carries nothing', () => {
  // FlexLayout's own drags inside a window name no tab.
  assert.equal(readTabDragSignal(['text/plain']), null)
  assert.equal(readTabDragSignal(['application/x-builddog-tab-drag.zz']), null)
  assert.equal(readTabDragSignal(['application/x-builddog-tab-drag.' + '7b7d']), null)
  assert.equal(windowTakesDrag(['text/plain'], editor), false)
})

test('an open file lights up the editor window and no other', () => {
  assert.equal(windowTakesDrag(typesOf(fileFromPrimary), editor), true)
  for (const window of [primary, secondWindow, popOutOfChatA]) {
    assert.equal(windowTakesDrag(typesOf(fileFromPrimary), window), false)
  }
})

test('a file that is read from its chat’s server says so, and lights up no window', () => {
  const onServer: TabDragSignal = { ...fileFromPrimary, tab: { kind: 'file', onServer: true } }
  assert.deepEqual(readTabDragSignal(typesOf(onServer)), onServer)
  assert.equal(windowTakesDrag(typesOf(onServer), editor), false)
})

test('a tool lights up a pop-out of its own chat and no other window', () => {
  assert.equal(windowTakesDrag(typesOf(toolOfChatA), popOutOfChatA), true)
  for (const window of [popOutOfChatB, primary, secondWindow, editor]) {
    assert.equal(windowTakesDrag(typesOf(toolOfChatA), window), false)
  }
  const outAlready: TabDragSignal = { ...toolOfChatA, tab: { kind: 'tool', paneTabId: 'git-1', poppedOut: true } }
  assert.equal(windowTakesDrag(typesOf(outAlready), popOutOfChatA), false)
})

test('a chat lights up another workspace window, never the window that it came from', () => {
  assert.equal(windowTakesDrag(typesOf(chatFromPrimary), secondWindow), true)
  for (const window of [primary, editor, popOutOfChatA]) {
    assert.equal(windowTakesDrag(typesOf(chatFromPrimary), window), false)
  }
})
