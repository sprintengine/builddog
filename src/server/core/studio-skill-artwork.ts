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

import type { ConversationCommandCatalog } from '../../shared/conversation/commands'
import type { WorkspaceSkillsListResult } from '../../shared/electron-api'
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

export type StudioSkillArtwork = {
  /** The lookup over every source's scan, read again at most every half a minute. */
  lookup(): Promise<SkillPluginArtworkLookup>
  /** A command list with each skill's plugin artwork on it. Never fails: a list it cannot read artwork for goes out as it is. */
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
  return {
    lookup,
    async decorate(catalog) {
      if (!catalog.commands.some((command) => command.source === 'skill')) return catalog
      try {
        const [artwork, listed] = await Promise.all([lookup(), deps.listInstalled(catalog.cwd).catch(() => null)])
        const installed = listed?.ok ? installedSkillArtwork(listed.skills) : new Map()
        return { ...catalog, commands: withSkillPluginArtwork(catalog.commands, artwork, installed) }
      } catch {
        return catalog
      }
    },
  }
}
