// How big a surface's message or data is, measured the way the reader that
// every client runs measures a message before it validates one: the lengths
// of its strings and keys, plus a fixed cost for each value, and how many
// objects and lists it holds and how deeply they nest. The worker measures
// with the same rule, so that what it sends is never refused for its size.
//
// Plain TypeScript with no dependencies.

/**
 * The most that one message may measure, as the reader reads it
 * (`SURFACE_MESSAGE_LIMITS` in packages/surface-reader/src/messages.ts; a test
 * holds the two equal).
 */
export const SURFACE_MESSAGE_SIZE_LIMITS = {
  maxSize: 512 * 1024,
  maxObjects: 50_000,
  maxDepth: 128,
} as const

/** What a value measures: its size, its objects and lists, and how deeply they nest. */
export type SurfaceMeasure = { size: number; objects: number; depth: number }

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/**
 * A value's measure, walked iteratively. The walk stops once the value is
 * past `stopAt` (by default the message limits), so a huge value costs no
 * more than the limit to measure; the measure returned is then past it.
 */
export function measureSurfaceValue(
  value: unknown,
  stopAt: { maxSize: number; maxObjects: number; maxDepth: number } = SURFACE_MESSAGE_SIZE_LIMITS,
): SurfaceMeasure {
  let size = 0
  let objects = 0
  let deepest = 0
  const pending: { item: unknown; depth: number }[] = [{ item: value, depth: 0 }]
  for (let next = pending.pop(); next; next = pending.pop()) {
    const { item, depth } = next
    size += typeof item === 'string' ? 8 + item.length : 8
    if (size > stopAt.maxSize) break
    if (item === null || typeof item !== 'object') continue
    objects += 1
    deepest = Math.max(deepest, depth + 1)
    if (objects > stopAt.maxObjects || depth >= stopAt.maxDepth) break
    if (Array.isArray(item)) {
      for (const each of item) pending.push({ item: each, depth: depth + 1 })
      continue
    }
    if (!isPlainObject(item)) continue
    for (const [key, each] of Object.entries(item)) {
      if (each === undefined) continue
      size += key.length
      pending.push({ item: each, depth: depth + 1 })
    }
  }
  return { size, objects, depth: deepest }
}

/** Whether a measure is within limits. */
export function fitsSurfaceLimits(
  measure: SurfaceMeasure,
  limits: { maxSize: number; maxObjects: number; maxDepth: number },
): boolean {
  return measure.size <= limits.maxSize && measure.objects <= limits.maxObjects && measure.depth <= limits.maxDepth
}

/** A size in KiB, for a sentence. */
export function kib(bytes: number): string {
  return `${Math.ceil(bytes / 1024)} KiB`
}
