// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

vi.mock('../../../store/workspaceStore', () => ({ useWorkspaceStore: { getState: () => ({}) } }))
vi.mock('../../../store/windowChatViews', () => ({ selectActiveWorkspaceId: () => 'ws' }))

const { registerMountedChatView } = await import('./mountedChatViews')
const { carryKeyboardToStartedChat } = await import('./startedChatKeyboard')

const undo: Array<() => void> = []
beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.advanceTimersByTime(20_000)
  undo.splice(0).forEach((each) => each())
  document.body.innerHTML = ''
  vi.useRealTimers()
})

/** The chat's view, drawn with its message box. */
function drawChat(): HTMLTextAreaElement {
  const box = document.body.appendChild(document.createElement('textarea'))
  undo.push(
    registerMountedChatView({
      workspaceId: 'ws',
      agentId: 'chat-1',
      isFocused: () => document.activeElement === box,
      toggleModelPicker: () => undefined,
      focusComposer: () => box.focus(),
      takeWords: (words, focus) => {
        box.value += words
        if (focus) box.focus()
        return true
      },
    }),
  )
  return box
}
const press = (...keys: string[]) =>
  keys.forEach((key) =>
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    ),
  )
const field = () => {
  const other = document.body.appendChild(document.createElement('input'))
  other.focus()
  return other
}

test('the box of a chat that opened takes the focus, and what was typed before it was drawn', () => {
  const keyboard = carryKeyboardToStartedChat()
  press('a', 'n')
  keyboard.openedAs('ws')
  press('d', ' ', 'x', 'Backspace', 't')
  const box = drawChat()
  vi.advanceTimersByTime(100)
  expect(document.activeElement).toBe(box)
  expect(box.value).toBe('and t')
  press('o')
  expect(box.value).toBe('and t')
})

test('a chat takes the focus when nothing was typed', () => {
  carryKeyboardToStartedChat().openedAs('ws')
  const box = drawChat()
  vi.advanceTimersByTime(100)
  expect(document.activeElement).toBe(box)
  expect(box.value).toBe('')
})

test('a field that the person went to keeps the focus, and the words typed before still reach the chat', () => {
  const keyboard = carryKeyboardToStartedChat()
  keyboard.openedAs('ws')
  press('o', 'k')
  const other = field()
  const box = drawChat()
  vi.advanceTimersByTime(100)
  expect(document.activeElement).toBe(other)
  expect(box.value).toBe('ok')
  other.blur()
  vi.advanceTimersByTime(1_000)
  expect(document.activeElement).toBe(document.body)
})

test('New chat’s own box, still there for a moment, does not keep the focus from the chat', () => {
  const door = document.body.appendChild(document.createElement('div'))
  door.setAttribute('data-new-chat-door', '')
  const old = door.appendChild(document.createElement('textarea'))
  old.focus()
  carryKeyboardToStartedChat().openedAs('ws')
  const box = drawChat()
  vi.advanceTimersByTime(100)
  expect(document.activeElement).toBe(old)
  door.remove()
  vi.advanceTimersByTime(100)
  expect(document.activeElement).toBe(box)
})

test('keys are left alone after a click, and when no chat opened', () => {
  const seen = vi.fn()
  document.body.addEventListener('keydown', seen)
  undo.push(() => document.body.removeEventListener('keydown', seen))
  carryKeyboardToStartedChat()
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  press('a')
  expect(seen).toHaveBeenCalledTimes(1)
  carryKeyboardToStartedChat().drop()
  press('b')
  expect(seen).toHaveBeenCalledTimes(2)
})
