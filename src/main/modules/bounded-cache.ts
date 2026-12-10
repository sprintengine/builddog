// A small cache that keeps the most recently used entries and forgets the
// oldest once it holds too many or too much. The extension frame caches use
// it (extension-surface-entries.ts, module-lifecycle.ts): what they keep is
// text, so its size is counted in the characters of that text.

export type BoundedCache<V> = {
  get(key: string): V | undefined
  /** Keep `value`; one larger than the whole bound is not kept. */
  set(key: string, value: V): void
  readonly size: number
  /** The sum of `sizeOf` over what it holds now. */
  readonly weight: number
}

export function createBoundedCache<V>(limits: {
  maxEntries: number
  maxWeight: number
  sizeOf: (value: V) => number
}): BoundedCache<V> {
  const entries = new Map<string, { value: V; weight: number }>()
  let weight = 0
  const drop = (key: string) => {
    const entry = entries.get(key)
    if (!entry) return
    entries.delete(key)
    weight -= entry.weight
  }
  return {
    get(key) {
      const entry = entries.get(key)
      if (!entry) return undefined
      // Used again: it is now the newest.
      entries.delete(key)
      entries.set(key, entry)
      return entry.value
    },
    set(key, value) {
      drop(key)
      const size = limits.sizeOf(value)
      if (size > limits.maxWeight) return
      entries.set(key, { value, weight: size })
      weight += size
      while (entries.size > limits.maxEntries || weight > limits.maxWeight) drop(entries.keys().next().value!)
    },
    get size() {
      return entries.size
    },
    get weight() {
      return weight
    },
  }
}
