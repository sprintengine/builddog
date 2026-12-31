import { useEffect, useSyncExternalStore } from 'react'

import type { McpBrandIcon } from './mcpBrandIcons'

// The brand marks are close to 90 KB of drawings, and a launch draws none of
// them, so they are a chunk of their own. The window fetches it once it has
// painted (main.tsx), and a slot that is drawn before then asks for it.

type Lookup = (slug: string) => McpBrandIcon | null

let lookup: Lookup | null = null
let pending: Promise<void> | null = null
const listeners = new Set<() => void>()

export function loadMcpBrandIcons(): Promise<void> {
  return (pending ??= import('./mcpBrandIcons')
    .then(
      (module) => void (lookup = module.mcpBrandIcon),
      () => {
        // Every slot wears its monogram, and the next slot to be drawn tries again.
        lookup = () => null
        pending = null
      },
    )
    .then(() => listeners.forEach((listener) => listener())))
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The shipped mark for a slug, null when the app ships none, and undefined while that is not known yet. */
export function useMcpBrandIcon(slug: string | null | undefined): McpBrandIcon | null | undefined {
  const find = useSyncExternalStore(
    subscribe,
    () => lookup,
    () => lookup,
  )
  useEffect(() => {
    if (slug) void loadMcpBrandIcons()
  }, [slug])
  return slug ? find?.(slug) : null
}
