import {
  COMPUTER_INPUT_MAX_EVENTS,
  COMPUTER_INPUT_MAX_TEXT,
  type ComputerInput,
} from '../../../../packages/studio-protocol/src/public'
import { withEnvironmentStudio, type EnvironmentTarget } from './environmentStudio'

// What a person does with the mouse and the keys on an agent's page, sent in
// the order they did it. One request is out at a time. What happens meanwhile
// waits for the next one, and a run of moves or of wheel turns becomes one, so
// a slow connection never falls behind the hand. The events are never logged,
// because a password is among them.

/** Put an event at the end of what waits, joined to the one before it where only the sum matters. */
export function queueInput(waiting: ComputerInput[], event: ComputerInput): void {
  const last = waiting.at(-1)
  if (event.kind === 'pointer' && event.type === 'move' && last?.kind === 'pointer' && last.type === 'move')
    waiting[waiting.length - 1] = event
  else if (event.kind === 'wheel' && last?.kind === 'wheel')
    waiting[waiting.length - 1] = { ...event, dx: last.dx + event.dx, dy: last.dy + event.dy }
  else if (event.kind === 'text')
    for (let at = 0; at < event.text.length; at += COMPUTER_INPUT_MAX_TEXT)
      waiting.push({ kind: 'text', text: event.text.slice(at, at + COMPUTER_INPUT_MAX_TEXT) })
  else waiting.push(event)
}

export type ComputerInputSender = { send: (event: ComputerInput) => void; stop: () => void }

export function computerInputSender(
  target: EnvironmentTarget,
  resident: string,
  onRefused: (error: unknown) => void,
): ComputerInputSender {
  let waiting: ComputerInput[] = []
  let sending = false
  let stopped = false
  const flush = async (): Promise<void> => {
    if (sending) return
    sending = true
    try {
      while (waiting.length > 0 && !stopped) {
        const events = waiting.splice(0, COMPUTER_INPUT_MAX_EVENTS)
        await withEnvironmentStudio(target, (client) => client.request('computer.input', { resident, events }), {
          onlyWhenConnected: true,
        })
      }
    } catch (error) {
      // Keys typed after a refusal must not arrive later, on a page that has moved on.
      waiting = []
      if (!stopped) onRefused(error)
    } finally {
      sending = false
    }
  }
  return {
    send: (event) => {
      if (stopped) return
      queueInput(waiting, event)
      void flush()
    },
    stop: () => {
      stopped = true
      waiting = []
    },
  }
}

const MODIFIERS = { alt: 1, control: 2, meta: 4, shift: 8 }
/** The Command shortcuts that mean the same on the page, whose computer calls them Control. */
const COMMAND_KEYS = new Set(['a', 'c', 'x', 'z', 'y'])

type Key = Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>

/**
 * A key as the page takes it, or null for one that stays here: a paste, which
 * arrives as text, any other Command shortcut, which is this app's, and a
 * character made with Option on a Mac or with AltGr. The page gives a key that
 * is held with Alt or Control no text, so such a character goes as text too.
 */
export function computerKey(type: 'down' | 'up', event: Key, mac: boolean): ComputerInput | null {
  const { key, code } = event
  if (!key || key === 'Dead' || key === 'Process' || key === 'Unidentified' || key === 'Meta') return null
  const lower = key.toLowerCase()
  if (lower === 'v' && (event.metaKey || event.ctrlKey)) return null
  if (event.metaKey && !COMMAND_KEYS.has(lower)) return null
  if (event.altKey && !event.metaKey && (event.ctrlKey || mac) && [...key].length === 1) return null
  const modifiers =
    (event.altKey ? MODIFIERS.alt : 0) |
    (event.ctrlKey || event.metaKey ? MODIFIERS.control : 0) |
    (event.shiftKey ? MODIFIERS.shift : 0)
  return { kind: 'key', type, key, ...(code ? { code } : {}), ...(modifiers ? { modifiers } : {}) }
}

/** A point in the window as a point on the page, in the page's own pixels. */
export function pagePoint(
  at: { clientX: number; clientY: number },
  box: { left: number; top: number; width: number; height: number },
  page: { width: number; height: number },
): { x: number; y: number } {
  const scaled = (offset: number, shown: number, whole: number): number =>
    shown > 0 ? Math.round(Math.min(Math.max((offset / shown) * whole, 0), whole - 1)) : 0
  return {
    x: scaled(at.clientX - box.left, box.width, page.width),
    y: scaled(at.clientY - box.top, box.height, page.height),
  }
}

/** An address as a person types it, as one that the page can open; null for one that is not on the web. */
export function webAddress(typed: string): string | null {
  const text = typed.trim()
  if (!text || /\s/u.test(text)) return null
  if (/^https?:\/\//iu.test(text)) return text
  return /^[a-z][a-z0-9+.-]*:(?!\d)/iu.test(text) ? null : `https://${text}`
}
