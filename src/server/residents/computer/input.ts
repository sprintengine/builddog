import type { ComputerInput } from '../../../../packages/studio-protocol/src/public'

// What a person does on a client's picture of the page, as the DevTools
// commands that do it in the page. Nothing here is ever logged: it may be a
// password.

export type InputCommand = { method: string; params: Record<string, unknown> }

/** The Windows key codes of the keys that type nothing, which Chrome acts on by code. */
const KEY_CODES: Readonly<Record<string, number>> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  Shift: 16,
  Control: 17,
  Alt: 18,
  Escape: 27,
  ' ': 32,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Insert: 45,
  Delete: 46,
}

const ALT = 1
const CONTROL = 2
const META = 4
const BUTTONS = { left: 1, right: 2 } as const

function keyCodeOf(key: string, code: string | undefined): number {
  const named = KEY_CODES[key]
  if (named !== undefined) return named
  const functionKey = /^F(\d{1,2})$/u.exec(key)
  if (functionKey) return 111 + Number(functionKey[1])
  const physical = /^(?:Key([A-Z])|Digit(\d))$/u.exec(code ?? '')
  if (physical) return (physical[1] ?? physical[2]!).charCodeAt(0)
  return /^[a-z0-9]$/iu.test(key) ? key.toUpperCase().charCodeAt(0) : 0
}

export type InputMapper = {
  commandsOf(event: ComputerInput): InputCommand[]
  /** Let go of a mouse button that is still down, for when control ends in the middle of a drag. */
  letGo(): InputCommand[]
}

export function createInputMapper(): InputMapper {
  let held: { button: 'left' | 'right'; x: number; y: number } | null = null
  const mouse = (params: Record<string, unknown>): InputCommand => ({ method: 'Input.dispatchMouseEvent', params })
  const release = (x: number, y: number, button: 'left' | 'right', clickCount: number) =>
    mouse({ type: 'mouseReleased', x, y, button, buttons: 0, clickCount })
  return {
    commandsOf(event) {
      if (event.kind === 'text') return [{ method: 'Input.insertText', params: { text: event.text } }]
      if (event.kind === 'wheel')
        return [mouse({ type: 'mouseWheel', x: event.x, y: event.y, deltaX: event.dx, deltaY: event.dy })]
      if (event.kind === 'pointer') {
        const { type, x, y } = event
        const button = event.button ?? held?.button ?? 'left'
        const clickCount = event.clicks ?? 1
        if (type === 'move') {
          if (held) held = { ...held, x, y }
          return [
            mouse({
              type: 'mouseMoved',
              x,
              y,
              button: held?.button ?? 'none',
              buttons: held ? BUTTONS[held.button] : 0,
            }),
          ]
        }
        if (type === 'down') {
          held = { button, x, y }
          return [mouse({ type: 'mousePressed', x, y, button, buttons: BUTTONS[button], clickCount })]
        }
        held = null
        return [release(x, y, button, clickCount)]
      }
      // The computer is a Linux one, where a Mac's Command shortcuts are Control's.
      const sent = event.modifiers ?? 0
      const modifiers = sent & META ? (sent & ~META) | CONTROL : sent
      // not-copy: these are the names of keys, which Chrome reads.
      const key = event.key === 'Meta' ? 'Control' : event.key
      const windowsVirtualKeyCode = keyCodeOf(key, event.code)
      const text = key === 'Enter' ? '\r' : [...key].length === 1 && !(modifiers & (ALT | CONTROL)) ? key : undefined
      const typed = event.type === 'down' && text !== undefined
      return [
        {
          method: 'Input.dispatchKeyEvent',
          params: {
            type: event.type === 'up' ? 'keyUp' : typed ? 'keyDown' : 'rawKeyDown',
            key,
            modifiers,
            windowsVirtualKeyCode,
            ...(event.code ? { code: event.code } : {}),
            ...(typed ? { text } : {}),
          },
        },
      ]
    },
    letGo() {
      const last = held
      held = null
      return last ? [release(last.x, last.y, last.button, 1)] : []
    },
  }
}
