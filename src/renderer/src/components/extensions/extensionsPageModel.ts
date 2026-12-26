// What the Extensions page shows for a filter and a search (owner,
// 2026-12-03): one page, five filters (All, Extensions, Plugins, MCP servers,
// Skills), and a search across all of them.
//
// A leaf, with no React and no store, so the rules are tested without a
// renderer:
//
//   - The count on each filter is how many of that kind match the search, so
//     a filter says what picking it would show.
//   - All lists each kind in the order of the filters, and only the first few
//     rows of each; the rest are one click away ("Show all"), which picks that
//     kind's filter. A kind with nothing in it says what it is. While a person
//     searches, only the kinds that have a match are listed.
//   - A kind's own filter lists every row it has, and says so when it has
//     none, rather than showing an empty page.

export type ExtensionsKind = 'extensions' | 'plugins' | 'mcp' | 'skills'
export type ExtensionsFilter = 'all' | ExtensionsKind

export const EXTENSIONS_KINDS: readonly ExtensionsKind[] = ['extensions', 'plugins', 'mcp', 'skills']
export const EXTENSIONS_FILTERS: readonly ExtensionsFilter[] = ['all', ...EXTENSIONS_KINDS]

/** How many rows of each kind All shows before "Show all". */
export const ALL_PREVIEW_ROWS = 4

/** What a row is found by: its name, and any other words it shows. */
export type ExtensionsPageEntry = {
  key: string
  name: string
  /** Its description, its source, its state: anything else a person might type. */
  words?: readonly (string | undefined)[]
}

export function entryMatches(entry: ExtensionsPageEntry, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [entry.name, ...(entry.words ?? [])].some((text) => text?.toLowerCase().includes(needle))
}

export type ExtensionsPageSection<T> = {
  kind: ExtensionsKind
  /** How many rows of this kind match. */
  total: number
  /** The rows to draw. */
  shown: readonly T[]
  /** How many more there are behind "Show all". */
  more: number
}

export type ExtensionsPageView<T> = {
  counts: Readonly<Record<ExtensionsKind, number>>
  sections: readonly ExtensionsPageSection<T>[]
  /** Nothing of any kind matches the search. */
  nothingMatches: boolean
}

export function extensionsPageView<T extends ExtensionsPageEntry>(
  lists: Readonly<Record<ExtensionsKind, readonly T[]>>,
  filter: ExtensionsFilter,
  query: string,
): ExtensionsPageView<T> {
  const matching = {} as Record<ExtensionsKind, readonly T[]>
  const counts = {} as Record<ExtensionsKind, number>
  for (const kind of EXTENSIONS_KINDS) {
    matching[kind] = lists[kind].filter((entry) => entryMatches(entry, query))
    counts[kind] = matching[kind].length
  }
  const searching = query.trim() !== ''
  const kinds = filter === 'all' ? EXTENSIONS_KINDS.filter((kind) => counts[kind] > 0 || !searching) : [filter]
  const sections = kinds.map((kind): ExtensionsPageSection<T> => {
    const rows = matching[kind]
    const shown = filter === 'all' ? rows.slice(0, ALL_PREVIEW_ROWS) : rows
    return { kind, total: rows.length, shown, more: rows.length - shown.length }
  })
  const nothingMatches = searching && EXTENSIONS_KINDS.every((kind) => counts[kind] === 0)
  return { counts, sections, nothingMatches }
}
