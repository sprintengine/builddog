import type { BrowserConfig } from '../../../../../../shared/browser'

// Where a browser tab's guest is made: the partition, and for a tab beside an
// SSH machine's chat, that machine's.

let configPromise: Promise<BrowserConfig> | null = null
/**
 * This computer's partition is asked once. A tab beside another machine's
 * chat asks by the route of the chat's address every time a tab is made: for
 * an SSH machine, main opens that machine's forward for it, and lets it go
 * after the machine's last tab (phase 8); any other route keeps this
 * computer's partition.
 */
export function browserConfig(route: string | null): Promise<BrowserConfig> {
  if (route) return window.api.browserConfig({ route })
  configPromise ??= window.api.browserConfig().catch((error: unknown) => {
    // A failed read must not brick every later tab: forget it and retry.
    configPromise = null
    throw error
  })
  return configPromise
}
