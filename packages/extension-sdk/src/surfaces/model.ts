// A surface's data in the worker: JSON Pointers into it, and the smallest
// partial updates that turn one copy of it into another.
//
// A2UI 1.0 changes data by a path and a value, where a missing or null value
// removes the key, and it cannot insert into a list or move an item in one.
// So a change to a list is sent as the whole list, and an object is sent
// key by key, unless sending it whole is smaller.
//
// Plain TypeScript with no dependencies.

import type { JsonValue } from '../json-value.js'
import { measureSurfaceValue } from './measure.js'

/** A JSON object: what a surface's data and each of its models are. */
export type JsonObject = { [key: string]: JsonValue }

/** One partial update: the value at a path, or null to remove the key. */
export type SurfacePatch = { path: string; value: JsonValue }

/**
 * What the reader's data model takes: no key `__proto__`, `constructor` or
 * `prototype` anywhere, and paths of at most 1,024 characters and 32
 * segments. An update to an item of a list names its index, and the reader
 * takes an index of at most 10,000.
 */
export const SURFACE_DATA_LIMITS = {
  forbiddenKeys: new Set(['__proto__', 'constructor', 'prototype']) as ReadonlySet<string>,
  maxPathLength: 1024,
  maxPathSegments: 32,
  maxIndex: 10_000,
} as const

/**
 * Why a surface's data cannot hold `value`, naming where, or null. A key
 * `__proto__`, `constructor` or `prototype` cannot be held, and neither can
 * null, which on the wire removes a key. Iterative.
 */
export function unholdableIn(value: JsonValue | undefined, what: string, base: readonly string[] = []): string | null {
  const pending: Array<{ at: JsonValue | undefined; keys: readonly string[] }> = [{ at: value, keys: base }]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { at, keys } = next
    if (at === null)
      return `${what} holds null at ${pointerOf(keys).slice(0, 80)}, and null removes a key on the way to a viewer: remove the key instead.`
    if (Array.isArray(at)) at.forEach((each, index) => pending.push({ at: each, keys: [...keys, String(index)] }))
    else if (isObject(at))
      for (const key of Object.keys(at)) {
        if (SURFACE_DATA_LIMITS.forbiddenKeys.has(key))
          return `${what} holds the key at ${pointerOf([...keys, key]).slice(0, 80)}: __proto__, constructor and prototype are keys that a panel's data cannot hold.`
        pending.push({ at: at[key], keys: [...keys, key] })
      }
  }
  return null
}

/** Why a pointer's keys cannot name a place in a surface's data, or null. */
export function pointerProblem(keys: readonly string[], path: string): string | null {
  if (keys.some((key) => SURFACE_DATA_LIMITS.forbiddenKeys.has(key)))
    return `"${path.slice(0, 80)}" passes through __proto__, constructor or prototype, which a panel's data cannot hold.`
  if (path.length > SURFACE_DATA_LIMITS.maxPathLength || keys.length > SURFACE_DATA_LIMITS.maxPathSegments)
    return `"${path.slice(0, 80)}" is longer than a path to a panel's data may be: at most ${SURFACE_DATA_LIMITS.maxPathLength} characters and ${SURFACE_DATA_LIMITS.maxPathSegments} segments.`
  return null
}

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A key as a JSON Pointer writes it. */
export function escapePointer(key: string): string {
  return key.replace(/~/gu, '~0').replace(/\//gu, '~1')
}

/** A JSON Pointer's keys, or null when it is not one. `/` and `` are the root. */
export function parsePointer(path: string): string[] | null {
  if (path === '' || path === '/') return []
  if (!path.startsWith('/')) return null
  const keys = path
    .slice(1)
    .split('/')
    .map((key) => key.replace(/~1/gu, '/').replace(/~0/gu, '~'))
  // A pointer that escapes wrongly (`~2`) is not one.
  if (/~[^01]/u.test(path) || path.endsWith('~')) return null
  return keys
}

/** The value at a path, or undefined. */
export function readPointer(root: JsonValue, keys: readonly string[]): JsonValue | undefined {
  let at: JsonValue | undefined = root
  for (const key of keys) {
    if (Array.isArray(at)) {
      if (!/^(0|[1-9][0-9]*)$/u.test(key)) return undefined
      at = at[Number(key)]
    } else if (isObject(at)) {
      at = Object.hasOwn(at, key) ? at[key] : undefined
    } else return undefined
  }
  return at
}

/**
 * A copy of `root` with the value at `keys` set, or removed when `value` is
 * undefined or null. Missing objects on the way are made. An index into a
 * list may name an item or the place just after the last; anything else
 * throws with a sentence.
 */
export function writePointer(root: JsonObject, keys: readonly string[], value: JsonValue | undefined): JsonObject {
  if (keys.length === 0) {
    if (!isObject(value)) throw new Error('The root of a model is an object.')
    return value
  }
  const write = (at: JsonValue | undefined, depth: number): JsonValue | undefined => {
    const key = keys[depth]!
    const last = depth === keys.length - 1
    if (Array.isArray(at)) {
      if (!/^(0|[1-9][0-9]*)$/u.test(key) || Number(key) > at.length)
        throw new Error(`The list at ${pointerOf(keys.slice(0, depth))} has no item ${key}.`)
      const copy = [...at]
      const index = Number(key)
      if (last) {
        if (value === undefined || value === null)
          throw new Error(
            `An item of a list is not removed by its path: write the list at ${pointerOf(keys.slice(0, depth))} again without it.`,
          )
        copy[index] = value
      } else copy[index] = write(copy[index], depth + 1) as JsonValue
      return copy
    }
    if (at !== undefined && at !== null && !isObject(at))
      throw new Error(`${pointerOf(keys.slice(0, depth))} holds a ${typeof at}, which has no key ${key}.`)
    const copy: JsonObject = { ...at }
    if (last) {
      if (value === undefined || value === null) delete copy[key]
      else copy[key] = value
    } else {
      const next = write(copy[key], depth + 1)
      if (next === undefined) delete copy[key]
      else copy[key] = next
    }
    return copy
  }
  return write(root, 0) as JsonObject
}

/** A JSON Pointer from keys. */
export function pointerOf(keys: readonly string[]): string {
  return keys.length === 0 ? '/' : `/${keys.map(escapePointer).join('/')}`
}

/** Whether two JSON values are equal, member by member. */
export function jsonEqual(a: JsonValue | undefined, b: JsonValue | undefined): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const other = b as JsonValue[]
    return a.length === other.length && a.every((each, index) => jsonEqual(each, other[index]))
  }
  const left = a as JsonObject
  const right = b as JsonObject
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  return keys.every((key) => Object.hasOwn(right, key) && jsonEqual(left[key], right[key]))
}

function fitsPath(path: string): boolean {
  if (path.length > SURFACE_DATA_LIMITS.maxPathLength) return false
  let segments = 1
  for (let index = path.indexOf('/', 1); index !== -1; index = path.indexOf('/', index + 1)) segments += 1
  return segments <= SURFACE_DATA_LIMITS.maxPathSegments
}

/** The size of a patch, as the reader measures a message. */
function patchSize(patch: SurfacePatch): number {
  return measureSurfaceValue(patch).size
}

/**
 * The partial updates that turn `before` into `after`, below `base` (a
 * pointer). An object changes key by key; a list of the same length changes
 * item by item; a list whose length changed is sent whole, since A2UI cannot
 * insert into one. Wherever sending the whole value is no larger than the
 * pieces, it is sent whole. A key that is gone is sent as null.
 */
function diffValue(before: JsonValue | undefined, after: JsonValue | undefined, keys: string[]): SurfacePatch[] {
  if (jsonEqual(before, after)) return []
  const whole: SurfacePatch = { path: pointerOf(keys), value: after ?? null }
  let pieces: SurfacePatch[] | null = null
  if (isObject(before) && isObject(after)) {
    pieces = []
    for (const key of Object.keys(before))
      if (!Object.hasOwn(after, key)) pieces.push({ path: pointerOf([...keys, key]), value: null })
    for (const key of Object.keys(after)) pieces.push(...diffValue(before[key], after[key], [...keys, key]))
  } else if (
    Array.isArray(before) &&
    Array.isArray(after) &&
    before.length === after.length &&
    // An item past the reader's highest index is sent with its list.
    after.length <= SURFACE_DATA_LIMITS.maxIndex + 1
  ) {
    pieces = []
    after.forEach((item, index) => pieces!.push(...diffValue(before[index], item, [...keys, String(index)])))
  }
  if (!pieces) return [whole]
  // A piece whose path the reader would refuse goes with the value that holds it.
  if (pieces.some((patch) => !fitsPath(patch.path))) return [whole]
  const piecesSize = pieces.reduce((total, patch) => total + patchSize(patch), 0)
  return piecesSize < patchSize(whole) ? pieces : [whole]
}

/**
 * The partial updates that turn one model into the other. The root is never
 * sent whole, since the surface's data holds more than this model (each
 * viewer's own `/view`): each top-level key is sent on its own.
 */
export function diffModel(before: JsonObject, after: JsonObject): SurfacePatch[] {
  const patches: SurfacePatch[] = []
  for (const key of Object.keys(before))
    if (!Object.hasOwn(after, key)) patches.push({ path: pointerOf([key]), value: null })
  for (const key of Object.keys(after)) patches.push(...diffValue(before[key], after[key], [key]))
  return patches
}

/** A deep copy of a JSON value. */
export function cloneJson<T extends JsonValue>(value: T): T {
  return structuredClone(value)
}

/** A JSON value frozen through and through, so that what a reader is handed cannot change the model. */
export function deepFreeze<T>(value: T): T {
  // Iterative, so that a deep value cannot run out of stack. A part that is frozen already was frozen through.
  const pending: unknown[] = [value]
  while (pending.length > 0) {
    const next = pending.pop()
    if (next === null || typeof next !== 'object' || Object.isFrozen(next)) continue
    Object.freeze(next)
    for (const each of Object.values(next)) pending.push(each)
  }
  return value
}
