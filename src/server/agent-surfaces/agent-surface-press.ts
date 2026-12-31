import { isDeepStrictEqual } from 'node:util'

import type { JsonObject } from '../../../packages/extension-sdk/src/surfaces/model'
import { isRecord } from '../../shared/records'

// What a press on a surface means to the agent that wrote it. Clients draw a
// surface with the person's saved values masked, and many of those are plain
// settings, such as a region's name. So a button's value can come back from a
// client as the mask, and is looked up here in the surface as it was written.

/** What the mask leaves where a saved value stood. */
const REDACTED = '[redacted]'

/** A press as a client sends it, or as the agent wrote it. */
export type SurfacePress = { name: string; source: string; context: JsonObject; userMessage?: string }

type Written = {
  components: readonly Record<string, unknown>[]
  data: JsonObject
  /** The surface was read back from its masked copy, so a mask in it stands for a value that is gone. */
  masked?: boolean
}

class Unknown extends Error {}

const hides = (value: unknown): boolean =>
  typeof value === 'string'
    ? value.includes(REDACTED)
    : value !== null && typeof value === 'object' && Object.values(value).some(hides)

/** Calls `visit` with every value in `value`, itself included, and the key that it is under. */
function walk(value: unknown, visit: (value: unknown, key: string) => void, key = ''): void {
  visit(value, key)
  if (value !== null && typeof value === 'object')
    for (const [name, each] of Object.entries(value)) walk(each, visit, name)
}

/**
 * The press as the agent wrote it, or null when that cannot be told: the value
 * is gone, or two values of the surface look the same once they are masked.
 */
export function pressAsWritten(surface: Written, press: SurfacePress, masked: <T>(value: T) => T): SurfacePress | null {
  const { components, data } = surface
  if (!hides([press.name, press.source, press.context, press.userMessage])) return press
  // Nothing of this surface is masked, so the agent or the person wrote those very characters.
  if (!surface.masked && isDeepStrictEqual(masked([components, data]), [components, data])) return press

  /** The one string of the surface that is drawn as `text`. */
  const written = (text: string): string => {
    const found = new Set<string>()
    walk([components, data], (each) => {
      if (typeof each === 'string' && masked(each) === text) found.add(each)
    })
    const [only] = found
    if (found.size !== 1 || only === undefined || (surface.masked && only.includes(REDACTED))) throw new Unknown()
    return only
  }

  /** A value that a client sent, by what the button has in its place: the value itself, or where it is read from. */
  const restored = (own: unknown, sent: unknown): unknown => {
    if (own !== undefined && (own === null || typeof own !== 'object') && masked(own) !== sent) throw new Unknown()
    if (!hides(sent)) return sent
    if (isDeepStrictEqual(masked(own), sent)) {
      if (surface.masked && hides(own)) throw new Unknown()
      return own
    }
    if (typeof sent === 'string') return written(sent)
    if (Array.isArray(sent))
      return sent.map((each, index) => restored(Array.isArray(own) ? own[index] : undefined, each))
    const parts = isRecord(own) ? own : {}
    return Object.fromEntries(Object.entries(sent as object).map(([key, each]) => [key, restored(parts[key], each)]))
  }

  const meant: SurfacePress[] = []
  for (const component of components) {
    if (typeof component.id !== 'string' || masked(component.id) !== press.source) continue
    walk(component, (event, key) => {
      if (key !== 'event' || !isRecord(event) || typeof event.name !== 'string') return
      if (masked(event.name) !== press.name) return
      try {
        const as: SurfacePress = {
          name: restored(event.name, press.name) as string,
          source: component.id as string,
          context: restored(event.context, press.context) as JsonObject,
          ...(press.userMessage === undefined
            ? {}
            : { userMessage: restored(event.userMessage, press.userMessage) as string }),
        }
        if (!meant.some((other) => isDeepStrictEqual(other, as))) meant.push(as)
      } catch (error) {
        if (!(error instanceof Unknown)) throw error
      }
    })
  }
  return meant.length === 1 ? meant[0]! : null
}
