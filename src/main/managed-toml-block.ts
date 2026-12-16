/**
 * A block this app owns inside someone else's TOML file, bracketed by a pair of
 * comment markers. The markers are how a block already on disk is found again,
 * so they are file format, not branding: a writer that stops recognising its
 * own block appends a second one beside it, and a table listed in both is a
 * duplicate key the CLI refuses to load. A marker pair that is retired goes on
 * the writer's legacy list, so the next write removes the old block.
 */
export type ManagedBlockMarkers = { readonly start: string; readonly end: string }

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function blockPattern(markers: ManagedBlockMarkers): RegExp {
  return new RegExp(`${escapeRegExp(markers.start)}[\\s\\S]*?${escapeRegExp(markers.end)}\\n?`, 'gm')
}

/** Whether the text holds a block bracketed by any of these marker pairs. */
export function hasManagedBlock(text: string, markers: readonly ManagedBlockMarkers[]): boolean {
  return markers.some((pair) => {
    const start = text.indexOf(pair.start)
    return start >= 0 && text.indexOf(pair.end, start) >= 0
  })
}

/** Every block bracketed by any of these marker pairs, removed. */
export function stripManagedBlocks(text: string, markers: readonly ManagedBlockMarkers[]): string {
  return markers.reduce((current, pair) => current.replace(blockPattern(pair), ''), text)
}
