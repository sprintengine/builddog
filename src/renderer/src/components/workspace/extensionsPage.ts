import type { RegisteredGlobalSurface } from '../../modules/renderer-host'

// Where Extensions lives, as data (owner, 2026-12-03 and 2026-12-04).
//
// Extensions is one page in the main area. The rail's Extensions glyph opens
// it, and the sidebar keeps the chats beside it. The page lists what is
// installed under five filters, and its "Browse catalogue" opens the plugins
// and skills catalogue in the same main area. There is no drawer in the
// sidebar any more and no landing page of tiles, and the catalogue is never a
// pop-up.
//
// A leaf: pure data and a few predicates, with no React and no store, so the
// store, the rail and the page can share one answer.

/**
 * The Extensions page: what the rail's Extensions glyph opens. It belongs to
 * the app rather than to a module, so no module toggle can take it away, and
 * renderer-host reserves the id. The id is older than the page and kept so
 * that the reservation does not move.
 */
export const EXTENSIONS_PAGE_SURFACE_ID = 'extensions-home'

/**
 * The plugins and skills catalogue, which the page's "Browse catalogue" opens.
 * The agent runtime module registers it, and it opens in the main area like
 * every other page (owner, 2026-12-03: no pop-up windows).
 */
export const EXTENSIONS_CATALOGUE_SURFACE_ID = 'extensions'

/**
 * Whether the main area is showing Extensions: the page, or the catalogue that
 * the page browses. The rail's Extensions glyph stays selected while either
 * is up. An extension that the page opened (Design, say) is its own place and
 * does not light the glyph.
 */
export function isExtensionsPageSurface(surfaceId: string | null): boolean {
  return surfaceId === EXTENSIONS_PAGE_SURFACE_ID || surfaceId === EXTENSIONS_CATALOGUE_SURFACE_ID
}

/**
 * The names that news and counts are filed under, for the product's own
 * parts. Two things address a part by it: the count it wears, and a
 * notification's `extensionsRow`, which says which part a piece of news
 * belongs to. Plugins and Skills are two views of one catalogue surface, so a
 * count keyed on the surface would light both.
 */
export type ExtensionsRowId = 'design' | 'plugins' | 'skills'

export const EXTENSIONS_ROW_IDS: readonly ExtensionsRowId[] = ['design', 'plugins', 'skills']

export function isExtensionsRowId(value: unknown): value is ExtensionsRowId {
  return typeof value === 'string' && (EXTENSIONS_ROW_IDS as readonly string[]).includes(value)
}

/**
 * The installed doors' rows, by row id, with the module that owns each. An
 * installed door's row id is its surface id, which is the same id that its
 * module's `registerDoorBadge({ rowId })` names and its `notify` rows target.
 */
export type InstalledDoorRows = ReadonlyMap<string, string>

const NO_INSTALLED_DOOR_ROWS: InstalledDoorRows = new Map()

/**
 * Which part the main area is showing, from the open surface and, for the
 * catalogue, the view it stands on. Null while no part is open (a chat, the
 * Extensions page itself, a surface that is not a part). Opening a part is
 * what reads its news.
 */
export function openExtensionsRow(
  activeGlobalSurface: string | null,
  activeView: string | null,
  installedDoorRows: InstalledDoorRows = NO_INSTALLED_DOOR_ROWS,
): string | null {
  if (!activeGlobalSurface) return null
  if (activeGlobalSurface === 'design') return 'design'
  if (activeGlobalSurface === EXTENSIONS_CATALOGUE_SURFACE_ID) {
    return activeView === 'plugins' || activeView === 'skills' ? activeView : null
  }
  // An installed door is one row to its count, whichever of its views is up.
  return installedDoorRows.has(activeGlobalSurface) ? activeGlobalSurface : null
}

/**
 * Whether this door's rail replaces the sidebar column or renders beside its
 * own canvas. The default is `sidebar`. Design declares `inline`, because the
 * sidebar keeps the chats while an extension is open.
 */
export function surfaceTakesSidebarColumn(
  surface: Pick<RegisteredGlobalSurface, 'railPlacement'> | null | undefined,
): boolean {
  return (surface?.railPlacement ?? 'sidebar') === 'sidebar'
}

/**
 * Where leaving a page lands, when it is not the chat. The catalogue the
 * Extensions page opened returns to that page with its back chevron and
 * Escape. A catalogue opened from anywhere else (a chat's "Manage skills",
 * Settings, the palette, a notification) leaves for the chat, as every other
 * page does, so null.
 */
export function surfaceParentOf(surfaceId: string | null, openedFrom: string | null): string | null {
  return surfaceId === EXTENSIONS_CATALOGUE_SURFACE_ID && openedFrom === EXTENSIONS_PAGE_SURFACE_ID
    ? EXTENSIONS_PAGE_SURFACE_ID
    : null
}
