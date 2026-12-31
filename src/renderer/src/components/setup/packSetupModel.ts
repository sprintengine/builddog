import { copy } from '../../../../shared/copy'
import type { StudioCatalogueView } from '../../../../../packages/studio-protocol/src/public'
import type { InstalledPluginRecord } from '../../../../shared/electron-api'
import {
  findScannedPlugin,
  OFFICIAL_PLUGINS_SKILL_SOURCE_ID,
  type ScannedPlugin,
  type SkillSource,
} from '../../../../shared/skills'
import { STUDIO_PLUGIN_ID } from '../../../../shared/studio-plugin'
import { listingRefusalOf } from '../../studio/extensionsPolicy'
import type { WindowManagedPolicy } from '../../studio/managedPolicy'
import { installState } from '../settings/extensionCatalogueModel'
import { orderCatalogueSources } from '../workspace/globalSurface/extensions/catalogue/catalogueTabs'
import { derivePluginRows } from '../workspace/globalSurface/extensions/plugins/pluginsSurfaceModel'
import type { SkillScanLoad } from '../workspace/globalSurface/extensions/skills/skillsSurfaceModel'
import { POPULAR_PLUGIN_IDS } from './popularPlugins'

// What the extensions and plugins steps of first-run setup list, without the
// DOM: which catalogue entries become cards, and which plugins show for a
// search or before one. The steps draw these and install through the services
// that Settings and the Extensions door already use.

/** The first sentence of a catalogue's description, which is all that a card has room for. */
export function firstSentence(text: string | undefined): string {
  const flat = (text ?? '').replace(/\s+/gu, ' ').trim()
  const end = flat.search(/[.!?](\s|$)/u)
  return end === -1 ? flat : flat.slice(0, end + 1)
}

export type SetupExtensionChoice = {
  catalogue: string
  id: string
  name: string
  sentence: string
  /** Installed from this catalogue already, so there is nothing to tick. */
  installed: boolean
  /** Why the managed policy refuses it, in words; absent when it may be installed. */
  refused?: string
}

/**
 * The extensions that setup offers: every one that the official catalogue
 * lists and that this copy of the app can install, each once. A tick installs
 * and approves an extension without showing its permissions, and that is
 * consent enough only for the official catalogue, so the community one and
 * the ones the person added are not offered here. One that cannot be
 * installed here (too new, withdrawn, or installed from somewhere else) is
 * left out rather than shown as a card that does nothing.
 */
export function setupExtensionChoices(
  catalogues: readonly StudioCatalogueView[],
  managed: WindowManagedPolicy | null = null,
): SetupExtensionChoice[] {
  const seen = new Set<string>()
  const choices: SetupExtensionChoice[] = []
  for (const catalogue of catalogues) {
    if (catalogue.kind !== 'official') continue
    for (const listing of catalogue.entries) {
      if (seen.has(listing.id)) continue
      const state = installState(listing)
      if (state.kind !== 'install' && state.kind !== 'installed' && state.kind !== 'update') continue
      seen.add(listing.id)
      const refused = listingRefusalOf(managed, catalogue.kind, listing)
      choices.push({
        catalogue: catalogue.id,
        id: listing.id,
        name: listing.name,
        sentence: firstSentence(listing.description),
        installed: state.kind !== 'install',
        ...(refused && state.kind === 'install' ? { refused } : {}),
      })
    }
  }
  return choices
}

export type SetupPluginRow = {
  source: SkillSource
  plugin: ScannedPlugin
  sourceId: string
  pluginId: string
  name: string
  sentence: string
  installed: boolean
}

/**
 * The plugins that the plugins step lists. With no search, the popular ones
 * from Anthropic's catalogue, in the order of `POPULAR_PLUGIN_IDS`. With a
 * search, every plugin in every catalogue that has been read and that matches,
 * the popular ones first. The app's own plugin is never listed, because the
 * app installs it into every project by itself.
 */
export function setupPluginRows(input: {
  sources: readonly SkillSource[]
  scans: Readonly<Record<string, SkillScanLoad>>
  installed: readonly InstalledPluginRecord[]
  query: string
}): SetupPluginRow[] {
  const query = input.query.trim()
  const sources = query ? orderCatalogueSources(input.sources) : input.sources.filter(isOfficial)
  const rows: SetupPluginRow[] = []
  for (const source of sources) {
    const load = input.scans[source.id]
    if (load?.status !== 'ready') continue
    for (const row of derivePluginRows({ source, scan: load.scan, installed: input.installed, query })) {
      const plugin = findScannedPlugin(load.scan, row.pluginId)
      if (!plugin || row.pluginId === STUDIO_PLUGIN_ID) continue
      rows.push({
        source,
        plugin,
        sourceId: source.id,
        pluginId: row.pluginId,
        name: (isOfficial(source) && row.name === row.pluginId && copy.setup.plugins.names[row.pluginId]) || row.name,
        sentence: firstSentence(row.description),
        installed: row.install.kind !== 'not-installed',
      })
    }
  }
  const rank = (row: SetupPluginRow): number => {
    const index = isOfficial({ id: row.sourceId }) ? POPULAR_PLUGIN_IDS.indexOf(row.pluginId) : -1
    return index === -1 ? POPULAR_PLUGIN_IDS.length : index
  }
  const ranked = rows.map((row, order) => ({ row, order, rank: rank(row) }))
  const shown = query ? ranked : ranked.filter((entry) => entry.rank < POPULAR_PLUGIN_IDS.length)
  return shown.sort((a, b) => a.rank - b.rank || a.order - b.order).map((entry) => entry.row)
}

function isOfficial(source: Pick<SkillSource, 'id'>): boolean {
  return source.id === OFFICIAL_PLUGINS_SKILL_SOURCE_ID
}
