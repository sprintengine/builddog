// The plugin artwork that a skill wears in every place, found on this
// machine and carried to every client: on each installed skill
// (`workspaceSkills.list`) and on each skill a CLI lists as a command
// (`conversation.listCommands`, its push, and a paired machine's read of a
// chat here). A paired machine and the phone only see a skill's name, so
// this machine, which has the sources' scans, says which plugin's artwork it
// wears.
//
// Both answers come from the scans the catalogue shows (`shared/
// skill-plugin-artwork`), so the catalogue and every other place agree.

import { chatSkillPlugin } from '../../../packages/conversation-timeline/src/chatSkills'
import type { ConversationCommandCatalog } from '../../shared/conversation/commands'
import type { SkillPluginArtwork, WorkspaceSkillsListResult } from '../../shared/electron-api'
import {
  installedSkillArtwork,
  skillPluginArtworkLookup,
  withSkillPluginArtwork,
  type SkillArtworkScan,
  type SkillPluginArtworkLookup,
} from '../../shared/skill-plugin-artwork'

/**
 * How long one lookup answers before the scans are read again. A scan
 * changes when a source is synced, which is rare, and every open of the
 * Skills card or the `/` menu asks; reading every scan on each ask would be
 * work for nothing.
 */
const SKILL_ARTWORK_TTL_MS = 30_000

/** The most folders whose installed copies are held at once. */
const MAX_HELD_FOLDERS = 16

export type StudioSkillArtwork = {
  /** The lookup over every source's scan, read again at most every half a minute. */
  lookup(): Promise<SkillPluginArtworkLookup>
  /**
   * A command list with each skill's plugin artwork on it. Never fails: a
   * list it cannot read artwork for goes out as it is. The installed copies
   * of a folder are read again at most every half a minute too.
   */
  decorate(catalog: ConversationCommandCatalog): Promise<ConversationCommandCatalog>
}

export function createStudioSkillArtwork(deps: {
  /** Every source's scan, as `SkillsService.cachedScans` reads them. */
  cachedScans(): Promise<SkillArtworkScan[]>
  /** The skills installed in a folder and for every project, with their artwork. */
  listInstalled(folder: string): Promise<WorkspaceSkillsListResult>
  now?: () => number
  ttlMs?: number
}): StudioSkillArtwork {
  const now = deps.now ?? Date.now
  const ttlMs = deps.ttlMs ?? SKILL_ARTWORK_TTL_MS
  let held: { at: number; lookup: Promise<SkillPluginArtworkLookup> } | null = null
  const lookup = (): Promise<SkillPluginArtworkLookup> => {
    if (held && now() - held.at < ttlMs) return held.lookup
    const reading = deps.cachedScans().then((scans) => skillPluginArtworkLookup(scans))
    const entry = { at: now(), lookup: reading }
    held = entry
    // A failed read is not kept: the next ask tries again.
    reading.catch(() => {
      if (held === entry) held = null
    })
    return reading
  }
  // The installed copies' artwork for each folder, held as long as the
  // lookup: listing them walks every harness folder there and in the home
  // folder, which is the larger cost of dressing a list.
  const installedHeld = new Map<string, { at: number; artwork: Promise<Map<string, SkillPluginArtwork>> }>()
  const installedIn = (folder: string): Promise<Map<string, SkillPluginArtwork>> => {
    const known = installedHeld.get(folder)
    if (known && now() - known.at < ttlMs) return known.artwork
    const artwork = deps.listInstalled(folder).then(
      (listed) => (listed.ok ? installedSkillArtwork(listed.skills) : new Map<string, SkillPluginArtwork>()),
      () => new Map<string, SkillPluginArtwork>(),
    )
    installedHeld.delete(folder)
    installedHeld.set(folder, { at: now(), artwork })
    // A few folders are open at once; the oldest one asked about goes first.
    if (installedHeld.size > MAX_HELD_FOLDERS) installedHeld.delete(installedHeld.keys().next().value!)
    return artwork
  }
  return {
    lookup,
    async decorate(catalog) {
      const skills = catalog.commands.filter((command) => command.source === 'skill')
      if (skills.length === 0) return catalog
      // Only a skill not named after its plugin is looked up among the copies.
      const needsCopies = skills.some((command) => chatSkillPlugin(command.name) === null)
      try {
        const [artwork, installed] = await Promise.all([
          lookup(),
          needsCopies ? installedIn(catalog.cwd) : new Map<string, SkillPluginArtwork>(),
        ])
        return { ...catalog, commands: withSkillPluginArtwork(catalog.commands, artwork, installed) }
      } catch {
        return catalog
      }
    },
  }
}
