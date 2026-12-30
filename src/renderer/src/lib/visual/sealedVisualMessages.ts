// What a sealed visual (`shared/sealed-visual-document.ts`) may say to the app, and
// what the app does with it. The frame runs an agent's script, so every
// message is read as untrusted: one from anywhere but the frame's own window,
// or of any shape but the four below, is dropped without a word.

import { SEALED_VISUAL_CHANNEL } from '../../../../shared/sealed-visual'
import { readVisualPick, type VisualPick } from '../../../../shared/visual-pick'

export type SealedVisualMessage =
  | { type: 'height'; height: number }
  | { type: 'open-link'; href: string }
  /** What is at the point that the app asked about under `id`; null for nothing. */
  | { type: 'picked'; id: number; element: VisualPick | null }
  /** Where the person right-clicked, in the frame's own CSS px. */
  | { type: 'right-click'; x: number; y: number }

/** Past this length a link is not one anybody clicked. */
const MAX_LINK_LENGTH = 2048

/** The message, when `data` is one of the four a sealed visual may send; null otherwise. */
export function readSealedVisualMessage(data: unknown): SealedVisualMessage | null {
  if (typeof data !== 'object' || data === null) return null
  const message = data as Record<string, unknown>
  if (message.channel !== SEALED_VISUAL_CHANNEL) return null
  if (message.type === 'height') {
    const height = message.height
    return typeof height === 'number' && Number.isFinite(height) ? { type: 'height', height } : null
  }
  if (message.type === 'open-link') {
    const href = message.href
    return typeof href === 'string' && href.length > 0 && href.length <= MAX_LINK_LENGTH
      ? { type: 'open-link', href }
      : null
  }
  if (message.type === 'picked')
    return typeof message.id === 'number' && Number.isSafeInteger(message.id)
      ? { type: 'picked', id: message.id, element: readVisualPick(message.element) }
      : null
  if (message.type === 'right-click') {
    const { x, y } = message
    return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
      ? { type: 'right-click', x, y }
      : null
  }
  return null
}

/** The height a frame takes for a reported one: none for nothing, and never past `max`. */
export function clampVisualHeight(reported: number, max: number): number | null {
  if (!Number.isFinite(reported) || reported <= 0) return null
  return Math.min(Math.ceil(reported), max)
}

/** A web address a visual may hand out, normalised; null for any other scheme, or for no address at all. */
export function externalVisualLink(href: string): string | null {
  try {
    const url = new URL(href)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    // Credentials in a link are a way to make one address read as another.
    if (url.username || url.password) return null
    return url.href
  } catch {
    return null
  }
}

/**
 * One link per click: after a link opens, the frame's next request waits this
 * long, so a script cannot turn one click into a burst of tabs inside the
 * window a click's activation lasts.
 */
export const LINK_OPEN_COOLDOWN_MS = 1000

export type PressGate = {
  /** The frame element the request came from. */
  frame: HTMLIFrameElement
  /** The app's document, where a click inside the frame leaves it focused. */
  document: Pick<Document, 'activeElement'>
  /** The app window's activation, which a click inside a child frame grants its ancestors. */
  userActivation: { isActive: boolean } | undefined
}

/**
 * Whether the person just pressed inside this frame: the window holds a fresh
 * activation, and the frame has the focus that a press gives it. A browser that
 * cannot say whether there was a press counts as none.
 */
export function pressedInFrame({ frame, document, userActivation }: PressGate): boolean {
  return userActivation?.isActive === true && document.activeElement === frame
}

export type LinkGate = PressGate & {
  now: number
  lastOpenedAt: number | null
}

/**
 * The address to open for a frame's link request, or null to ignore it. Only
 * just after the person clicked inside this frame (`pressedInFrame`), only a
 * web address, and not again within the cooldown.
 */
export function linkToOpen(href: string, gate: LinkGate): string | null {
  if (!pressedInFrame(gate)) return null
  if (gate.lastOpenedAt !== null && gate.now - gate.lastOpenedAt < LINK_OPEN_COOLDOWN_MS) return null
  return externalVisualLink(href)
}
