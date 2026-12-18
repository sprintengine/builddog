import type { StudioCatalogueListing, StudioCatalogueView } from '../../../../../packages/studio-protocol/src/public'
import type { ThirdPartyModuleView } from '../../../../shared/modules/manifest'
import { copy } from '../../../../shared/copy'

// What Settings › Extensions shows of the catalogues, without the DOM: which
// listings the one list shows under its search and filter, and the words for
// what an extension adds and how it runs.

// Catalogues spell one kind of extension several ways (`syntax`, `syntaxes`,
// `languages`); Browse folds them into one category, for its chips and its
// filter. A slug it does not know stands as its own category.
const CATEGORY_BY_SLUG: Readonly<Record<string, string>> = {
  themes: 'themes',
  'app-themes': 'themes',
  'terminal-themes': 'themes',
  icons: 'icons',
  'icon-themes': 'icons',
  languages: 'languages',
  syntax: 'languages',
  syntaxes: 'languages',
  'language-packs': 'translations',
  localization: 'translations',
  i18n: 'translations',
  translations: 'translations',
  editors: 'editors',
  'file-viewers': 'editors',
  commands: 'commands',
  keybindings: 'commands',
  panels: 'commands',
  agents: 'agents',
  skills: 'agents',
  mcp: 'agents',
  'mcp-servers': 'agents',
  providers: 'models',
  models: 'models',
}

const CATEGORY_WORDS: Readonly<Record<string, string>> = {
  themes: copy.settings.extensionCatalogueModel.themes,
  icons: copy.settings.extensionCatalogueModel.icons,
  languages: copy.settings.extensionCatalogueModel.codeLanguages,
  translations: copy.settings.extensionCatalogueModel.translations,
  editors: copy.settings.extensionCatalogueModel.editors,
  commands: copy.settings.extensionCatalogueModel.commandsPanels,
  agents: copy.settings.extensionCatalogueModel.skillsMCP,
  models: copy.settings.extensionCatalogueModel.modelProviders,
}

/** The category a catalogue's slug folds into. */
export function categoryOf(slug: string): string {
  const lower = slug.toLowerCase()
  return CATEGORY_BY_SLUG[lower] ?? lower
}

/** A category in words: a known one's name, else its slug as words (`music-tools` is "Music tools"). */
export function categoryWords(category: string): string {
  const known = CATEGORY_WORDS[category]
  if (known) return known
  const words = category.replace(/[-_]+/g, ' ').trim()
  return words ? `${words[0]!.toUpperCase()}${words.slice(1)}` : category
}

/** A listing's categories, folded, each once. */
const listingCategorySet = (listing: Pick<StudioCatalogueListing, 'categories'>) =>
  new Set(listing.categories.map(categoryOf))

/** A listing matches when every word of the query is in its name, id, publisher or description. */
export function listingMatches(listing: StudioCatalogueListing, query: string, category: string | null): boolean {
  if (category && !listingCategorySet(listing).has(categoryOf(category))) return false
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const haystack = [
    listing.name,
    listing.id,
    listing.publisher,
    listing.description ?? '',
    ...listing.categories,
    ...[...listingCategorySet(listing)].map(categoryWords),
  ]
    .join(' ')
    .toLowerCase()
  return words.every((word) => haystack.includes(word))
}

/** Every category the listings name, folded, most used first, then by name. */
export function listingCategories(listings: readonly StudioCatalogueListing[]): string[] {
  const counts = new Map<string, number>()
  for (const listing of listings)
    for (const category of listingCategorySet(listing)) counts.set(category, (counts.get(category) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([category]) => category)
}

const CONTRIBUTION_WORDS: Record<string, string> = {
  commands: copy.settings.extensionCatalogueModel.command,
  menus: copy.settings.extensionCatalogueModel.menuItem,
  topBarItems: copy.settings.extensionCatalogueModel.topBarItem,
  panels: copy.settings.extensionCatalogueModel.panel,
  doors: copy.settings.extensionCatalogueModel.door,
  settingsSections: copy.settings.extensionCatalogueModel.settingsSection,
  mcpTools: copy.settings.extensionCatalogueModel.toolForAgents,
  hooks: copy.settings.extensionCatalogueModel.agentHook,
  syntaxes: copy.settings.extensionCatalogueModel.syntaxHighlighting,
  themes: copy.settings.extensionCatalogueModel.colourTheme,
  customEditors: copy.settings.extensionCatalogueModel.editor,
  keybindings: copy.settings.extensionCatalogueModel.keyboardShortcut,
  statusBarItems: copy.settings.extensionCatalogueModel.statusBarItem,
  settings: copy.settings.extensionCatalogueModel.setting,
  skills: copy.settings.extensionCatalogueModel.skill,
  agentContext: copy.settings.extensionCatalogueModel.agentContext,
  mcpServers: copy.settings.extensionCatalogueModel.mCPServer,
  speechProviders: copy.settings.extensionCatalogueModel.speechProvider,
  usageLimitsProviders: copy.settings.extensionCatalogueModel.usageLimitsProvider,
  providers: copy.settings.extensionCatalogueModel.modelProvider,
}

// A slug or kind is the catalogue's word, so a lookup must not reach an
// object's inherited members: `constructor` is a category like any other.
for (const map of [CATEGORY_BY_SLUG, CATEGORY_WORDS, CONTRIBUTION_WORDS]) Object.setPrototypeOf(map, null)

/** What one listed contribution is, in words. */
export function contributionWords(kind: string): string {
  return CONTRIBUTION_WORDS[kind] ?? kind
}

/** How an extension of this tier runs, said plainly; a worker's code has full access. */
export function tierWords(tier: StudioCatalogueListing['tier']): string {
  switch (tier) {
    case 'content':
      return copy.settings.extensionCatalogueModel.contentOnlyNothingRuns
    case 'declarative':
      return copy.settings.extensionCatalogueModel.declarativeItAddsWhatIts
    case 'ui':
      return copy.settings.extensionCatalogueModel.drawsItsOwnSurfacesIn
    case 'worker':
      return copy.settings.extensionCatalogueModel.runsCodeOnThisMachine
  }
}

/** What a listing's install button says, or why there is none. */
export function installState(
  listing: Pick<StudioCatalogueListing, 'installed' | 'installable' | 'needsStudio' | 'killed' | 'version'>,
):
  | { kind: 'install' }
  | { kind: 'installed' }
  | { kind: 'update'; version: string }
  | { kind: 'elsewhere' }
  | { kind: 'blocked'; words: string } {
  if (listing.killed)
    return { kind: 'blocked', words: copy.settings.extensionCatalogueModel.removedByBuildDogsKillList }
  if (listing.installed && !listing.installed.fromHere) return { kind: 'elsewhere' }
  if (!listing.installable)
    return { kind: 'blocked', words: copy.settings.extensionCatalogueModel.needsBuildDog(listing.needsStudio) }
  if (!listing.installed) return { kind: 'install' }
  return listing.installed.version === listing.version
    ? { kind: 'installed' }
    : { kind: 'update', version: listing.version }
}

/** A listing, and the catalogue that it is read from. */
export type ShownListing = { catalogue: string; listing: StudioCatalogueListing }

/**
 * The catalogue listings that the Extensions list shows after what is
 * installed: every catalogue that the filter keeps, in the catalogues' order,
 * with the listings that match the search. An extension that is installed is
 * left out, because its own row stands for it, and so is an id that an earlier
 * catalogue already listed, so that one extension is one row.
 */
export function shownListings(
  catalogues: readonly StudioCatalogueView[],
  hidden: ReadonlySet<string>,
  installedIds: ReadonlySet<string>,
  query: string,
): ShownListing[] {
  const seen = new Set<string>(installedIds)
  const shown: ShownListing[] = []
  for (const catalogue of catalogues) {
    if (hidden.has(catalogue.id)) continue
    for (const listing of catalogue.entries) {
      if (seen.has(listing.id) || !listingMatches(listing, query, null)) continue
      seen.add(listing.id)
      shown.push({ catalogue: catalogue.id, listing })
    }
  }
  return shown
}

/**
 * Whether an installed extension came from a catalogue that the filter hides.
 * One installed from a git URL, a folder or a development folder came from no
 * catalogue, so no catalogue's box hides it.
 */
export function fromHiddenCatalogue(
  module: Pick<ThirdPartyModuleView, 'origin'>,
  hidden: ReadonlySet<string>,
): boolean {
  const catalogue = module.origin?.catalogue
  return catalogue !== undefined && hidden.has(catalogue)
}
