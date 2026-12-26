import { afterEach, expect, test, vi } from 'vitest'

import type { ChatAsk } from '../../../studio/pendingChatChanges'
import { useToastStore } from '../../../store/toastStore'

// Every change asked of a chat from this window, as the module hears it.
const asked = vi.hoisted(() => ({ listener: null as ((chat: string, ask: ChatAsk) => void) | null }))
vi.mock('../../../studio/pendingChatChanges', () => ({
  onChatAsked: (listener: (chat: string, ask: ChatAsk) => void) => {
    asked.listener = listener
    return () => {
      asked.listener = null
    }
  },
}))

const { recordUndoable, resetChatUndo, undoNewest } = await import('./chatUndo')

const toasts = () => useToastStore.getState().toasts
const titles = () => toasts().map((toast) => toast.title)

afterEach(() => {
  resetChatUndo()
  useToastStore.setState({ toasts: [] })
})

test('actions of one kind in a row are one group, and one undo puts every chat back', () => {
  const restored: string[] = []
  for (const chat of ['a', 'b', 'c']) recordUndoable('settle', { chat, restore: () => restored.push(chat) })
  expect(titles()).toEqual(['Settled 3 chats'])
  expect(undoNewest()).toBe(true)
  expect(restored).toEqual(['a', 'b', 'c'])
  expect(toasts()).toEqual([])
  expect(undoNewest()).toBe(false)
})

test('a new kind starts a group of its own, and Undo takes the newest first', () => {
  const restored: string[] = []
  recordUndoable('settle', { chat: 'a', restore: () => restored.push('settle a') })
  recordUndoable('snooze', { chat: 'b', restore: () => restored.push('snooze b') })
  expect(titles()).toEqual(['Settled 1 chat', 'Snoozed 1 chat'])
  undoNewest()
  expect(restored).toEqual(['snooze b'])
  expect(titles()).toEqual(['Settled 1 chat'])
})

test("the toast's Undo is the same undo", () => {
  const restored: string[] = []
  recordUndoable('snooze', { chat: 'a', restore: () => restored.push('a') })
  toasts()[0]
    ?.actions?.find((action) => action.id === 'undo')
    ?.run()
  expect(restored).toEqual(['a'])
  expect(toasts()).toEqual([])
})

test('each new action shows the toast afresh, so it stays five seconds after the latest', () => {
  recordUndoable('settle', { chat: 'a', restore: () => {} })
  const first = toasts()[0]?.id
  recordUndoable('settle', { chat: 'b', restore: () => {} })
  expect(toasts()).toHaveLength(1)
  expect(toasts()[0]?.id).not.toBe(first)
})

test('a toast whose count goes down keeps the time that it had', () => {
  vi.stubGlobal('window', { localStorage: { getItem: () => null, setItem: () => {} } })
  recordUndoable('settle', { chat: 'a', restore: () => {} })
  recordUndoable('settle', { chat: 'b', restore: () => {} })
  const before = toasts()[0]!
  expect(before.autoDismissMs).toBeGreaterThan(5000)
  asked.listener?.('a', 'rest')
  expect(titles()).toEqual(['Settled 1 chat'])
  expect(toasts()[0]!.autoDismissMs).toBe(before.autoDismissMs)
  vi.unstubAllGlobals()
})

test('a newer change to a chat cancels the undo of an older one', () => {
  const restored: string[] = []
  recordUndoable('snooze', { chat: 'a', restore: () => restored.push('a') })
  recordUndoable('snooze', { chat: 'b', restore: () => restored.push('b') })
  // Woken by hand.
  asked.listener?.('a', 'snooze')
  expect(titles()).toEqual(['Snoozed 1 chat'])
  // A star is not a change to its rest.
  asked.listener?.('b', 'highlight')
  expect(titles()).toEqual(['Snoozed 1 chat'])
  asked.listener?.('b', 'rest')
  expect(toasts()).toEqual([])
  expect(undoNewest()).toBe(false)
  expect(restored).toEqual([])
})

test('a chat that no longer reads as the action left it is skipped', () => {
  const restored: string[] = []
  recordUndoable('settle', { chat: 'a', restore: () => restored.push('a'), stillAsLeft: () => false })
  recordUndoable('settle', { chat: 'b', restore: () => restored.push('b'), stillAsLeft: () => true })
  undoNewest()
  expect(restored).toEqual(['b'])
})

test('a chat deleted since is not counted when another joins its group', () => {
  let there = true
  recordUndoable('settle', { chat: 'a', restore: () => {}, stillAsLeft: () => there })
  there = false
  recordUndoable('settle', { chat: 'b', restore: () => {}, stillAsLeft: () => true })
  expect(titles()).toEqual(['Settled 1 chat'])
  recordUndoable('settle', { chat: 'c', restore: () => {}, stillAsLeft: () => true })
  expect(titles()).toEqual(['Settled 2 chats'])
})

test('a group whose toast has gone can no longer be undone', () => {
  const restored: string[] = []
  recordUndoable('settle', { chat: 'a', restore: () => restored.push('a') })
  const id = toasts()[0]!.id
  useToastStore.getState().dismissToast(id)
  expect(undoNewest()).toBe(false)
  expect(restored).toEqual([])
})

test('the first settles say where the chat went; later ones do not', () => {
  const kept = new Map<string, string>()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    },
  })
  const said: boolean[] = []
  for (const chat of ['a', 'b', 'c']) {
    recordUndoable('settle', { chat, restore: () => {} })
    said.push(toasts()[0]?.description !== undefined)
    resetChatUndo()
  }
  expect(said).toEqual([true, true, false])
  recordUndoable('snooze', { chat: 'd', restore: () => {} })
  expect(toasts()[0]?.description).toBeUndefined()
  vi.unstubAllGlobals()
})
