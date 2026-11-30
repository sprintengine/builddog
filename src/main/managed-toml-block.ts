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

/**
 * The text with its legacy blocks resolved into at most one current block. A
 * current block wins and every legacy block beside it goes. With no current
 * block, the first legacy block is taken over in place (its markers renamed,
 * its contents kept) and any further legacy blocks go, so a caller that edits
 * the block's contents, rather than rewriting it, still finds it.
 */
export function adoptLegacyManagedBlocks(
  text: string,
  current: ManagedBlockMarkers,
  legacy: readonly ManagedBlockMarkers[],
): string {
  if (!hasManagedBlock(text, legacy)) return text
  if (hasManagedBlock(text, [current])) return stripManagedBlocks(text, legacy)
  for (const [index, pair] of legacy.entries()) {
    const match = new RegExp(blockPattern(pair).source, 'm').exec(text)
    if (!match) continue
    const adopted = current.start + match[0].slice(pair.start.length).replace(pair.end, current.end)
    const rest = stripManagedBlocks(text.slice(match.index + match[0].length), legacy.slice(index))
    return stripManagedBlocks(text.slice(0, match.index), legacy) + adopted + rest
  }
  return text
}
