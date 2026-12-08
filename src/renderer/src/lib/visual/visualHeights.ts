// The height each visual was last drawn at, so that one drawn again starts at
// that height and not at the reserved one. A transcript recycles its rows and
// a chat's layout is unloaded and rebuilt, and each time a visual's frame is
// made afresh: without this the frame opens short, is measured, and grows,
// which moves everything under it.
//
// The height is where the frame starts, never where it stays: the frame is
// measured again once it has loaded, and that measure wins. A visual in a
// narrower column than last time therefore starts a little off and settles.
//
// Keyed by a digest of the source and not the source, which can be tens of
// kilobytes: holding a few hundred of those to remember a number each is the
// wrong trade. Two sources sharing a digest would only lend each other a
// starting height.

const REMEMBERED_LIMIT = 256

const heights = new Map<string, number>()

function digest(source: string): string {
  // FNV-1a over the UTF-16 units, with the length beside it.
  let hash = 0x811c9dc5
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return `${source.length}:${hash >>> 0}`
}

/** The height that this source was last drawn at, or null when it has not been drawn. */
export function rememberedVisualHeight(source: string): number | null {
  return heights.get(digest(source)) ?? null
}

/** Keeps the height that a source was just measured at, dropping the one remembered longest ago when full. */
export function rememberVisualHeight(source: string, height: number): void {
  if (!Number.isFinite(height) || height <= 0) return
  const key = digest(source)
  heights.delete(key)
  heights.set(key, height)
  if (heights.size <= REMEMBERED_LIMIT) return
  const oldest = heights.keys().next()
  if (!oldest.done) heights.delete(oldest.value)
}

/** For tests: forgets every height. */
export function forgetVisualHeights(): void {
  heights.clear()
}
