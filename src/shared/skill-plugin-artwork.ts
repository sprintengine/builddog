// Which plugin a skill ships inside, and that plugin's artwork, worked out
// once on the machine that has the skill, so every client draws the same
// mark: the catalogue, the skill's page and the palette here, and the
// Extensions page, the Skills and MCP cards, a paired machine and the phone,
// which only see the skill's name.
//
// The catalogue knows a skill's plugin because it lists skills under their
// source's scan. Everywhere else a skill arrives as an installed copy (with
// the provenance marker that names its source and its path there) or as a
// CLI's command (`plugin:name`). Both are answered from the same scans the
// catalogue reads, so the answer cannot drift from what the catalogue shows.
//
// Renderer-safe: no node imports, so the catalogue runs the same lookups.

import type { ScanResult, ScannedPlugin, SkillPluginArtwork } from '../../packages/studio-protocol/src/public'
import { readConversationSkillArtwork } from '../../packages/conversation-protocol/src/skillArtwork'
import { chatSkillPlugin } from '../../packages/conversation-timeline/src/chatSkills'
import { scanPlugins } from './skills'

/**
 * The plugin a skill's directory sits inside, read off its path: a marketplace
 * lays a plugin's skills out as `<plugin>/skills/<skill>`, so the segment
 * before `skills` names the plugin. '' for a skill not laid out that way.
 */
export function skillPluginFolder(skillId: string): string {
  const segments = skillId.split('/').filter(Boolean)
  const skillsAt = segments.lastIndexOf('skills')
  return skillsAt >= 1 && skillsAt === segments.length - 2 ? segments[skillsAt - 1] : ''
}

/**
 * Scanned plugins by every name a skill's directory could name them with: the
 * plugin's id, and the last segment of its in-tree directory. They are usually
 * the same string and are not required to be: a marketplace names the entry,
 * the repository names the folder, and a lookup that only knew one of them
 * would silently give half the plugin's skills no artwork.
 */
export function pluginsByFolder<T extends Pick<ScannedPlugin, 'id' | 'origin'>>(plugins: readonly T[]): Map<string, T> {
  const byFolder = new Map<string, T>()
  for (const plugin of plugins) {
    if (plugin.origin.kind === 'in-tree' && plugin.origin.path !== '') {
      const path = plugin.origin.path
      byFolder.set(path.slice(path.lastIndexOf('/') + 1), plugin)
    }
    // The id last, so it wins a collision: it is the name the marketplace and
    // every install receipt use.
    if (plugin.id !== '') byFolder.set(plugin.id, plugin)
  }
  return byFolder
}

/**
 * Which scanned plugin a source's skill belongs to: the plugin whose scan
 * lists it among its skills, which also covers a plugin at the repository's
 * root and one that names its skills' paths; else the plugin its directory
 * sits inside (`<plugin>/skills/<skill>`), for a scan whose plugins list no
 * skills. The catalogue, the palette and the server's lookup all ask this.
 */
export function skillPluginFinder<T extends Pick<ScannedPlugin, 'id' | 'origin' | 'components'>>(
  plugins: readonly T[],
): (skillId: string) => T | undefined {
  const bySkill = new Map<string, T>()
  for (const plugin of plugins)
    for (const skill of plugin.components?.skills ?? []) if (!bySkill.has(skill.id)) bySkill.set(skill.id, plugin)
  const byFolder = pluginsByFolder(plugins)
  return (skillId) => bySkill.get(skillId) ?? byFolder.get(skillPluginFolder(skillId))
}

/**
 * A plugin's own artwork, checked: its glyph and its https picture, or
 * undefined when it publishes neither (or neither passes). The repository
 * owner's avatar and the plugin's letters are not its artwork, and a skill
 * never wears them: they would give every skill one account publishes the
 * same face, which is what the skill glyphs are there to avoid.
 */
export function pluginArtworkOf(
  plugin: Pick<ScannedPlugin, 'icon' | 'logo'> | null | undefined,
): SkillPluginArtwork | undefined {
  return plugin ? readConversationSkillArtwork({ icon: plugin.icon, logo: plugin.logo }) : undefined
}

/** One source's scan, as the lookup reads it. */
export type SkillArtworkScan = { sourceId: string; scan: Pick<ScanResult, 'plugins'> }

/** Where a skill's plugin artwork is looked up, built once from every source's scan. */
export type SkillPluginArtworkLookup = {
  /**
   * An installed copy's plugin artwork, by the source its marker names and
   * the skill's path in that source, which is how the catalogue finds it.
   */
  forCopy(sourceId: string, skillId: string): SkillPluginArtwork | undefined
  /**
   * The artwork of the plugin a CLI names a skill after (`plugin:name`), by
   * the plugin's name. Every source that lists a plugin by that name must
   * agree on its artwork; when they do not, nothing answers.
   */
  forPlugin(pluginName: string): SkillPluginArtwork | undefined
}

function sameArtwork(a: SkillPluginArtwork | null, b: SkillPluginArtwork | null): boolean {
  return a?.icon === b?.icon && a?.logo === b?.logo
}

/** The lookup over these scans. A source with no plugins, or none with artwork, adds nothing. */
export function skillPluginArtworkLookup(scans: Iterable<SkillArtworkScan>): SkillPluginArtworkLookup {
  const bySource = new Map<string, (skillId: string) => ScannedPlugin | undefined>()
  const byName = new Map<string, SkillPluginArtwork | null>()
  for (const { sourceId, scan } of scans) {
    const plugins = scanPlugins(scan)
    if (plugins.length > 0) bySource.set(sourceId, skillPluginFinder(plugins))
    for (const plugin of plugins) {
      const name = plugin.id.toLowerCase()
      if (name === '') continue
      const artwork = pluginArtworkOf(plugin) ?? null
      const known = byName.get(name)
      // Two sources that list a plugin by one name with different artwork
      // leave the name unanswered: a CLI says only the plugin's name, so
      // either could be the one installed, and the glyph is safer than the
      // wrong logo. A plugin listed with no artwork counts as different too.
      if (known === undefined) byName.set(name, artwork)
      else if (!sameArtwork(known, artwork)) byName.set(name, null)
    }
  }
  return {
    forCopy(sourceId, skillId) {
      return skillId === '' ? undefined : pluginArtworkOf(bySource.get(sourceId)?.(skillId))
    },
    forPlugin(pluginName) {
      return pluginName === '' ? undefined : (byName.get(pluginName.toLowerCase()) ?? undefined)
    },
  }
}

/** A lookup that knows no plugin: for a machine with no sources read yet, and for tests. */
export const NO_SKILL_PLUGIN_ARTWORK: SkillPluginArtworkLookup = {
  forCopy: () => undefined,
  forPlugin: () => undefined,
}

/**
 * The plugin a CLI's skill command comes from: the one its name says
 * (`plugin:name`), else the one a plugin-qualified alias says, as a CLI
 * lists a plugin's skill under its bare name with `plugin:name` beside it.
 * Null for a skill no plugin brings.
 */
export function skillCommandPlugin(command: { name: string; aliases?: readonly string[] }): string | null {
  const named = chatSkillPlugin(command.name)
  if (named) return named
  for (const alias of command.aliases ?? []) {
    const plugin = chatSkillPlugin(alias)
    if (plugin) return plugin
  }
  return null
}

/**
 * A CLI's command list with each skill's plugin artwork on it. A skill a
 * plugin brings (`plugin:name`, or a `plugin:name` alias) wears that plugin's; any other skill wears the
 * artwork of the installed copy it is, found in `installed` by its name in
 * lower case. Every other command, and a skill with no plugin artwork, is
 * left as it is, and artwork a list already carried is replaced, so a stale
 * one never outlives a change in the scans.
 */
export function withSkillPluginArtwork<
  Command extends { name: string; source: string; aliases?: string[]; pluginArtwork?: SkillPluginArtwork },
>(
  commands: readonly Command[],
  lookup: SkillPluginArtworkLookup,
  installed: ReadonlyMap<string, SkillPluginArtwork> = new Map(),
): Command[] {
  return commands.map((command) => {
    if (command.source !== 'skill') return command
    const { pluginArtwork: _stale, ...rest } = command
    const plugin = skillCommandPlugin(command)
    const artwork = plugin ? lookup.forPlugin(plugin) : installed.get(command.name.toLowerCase())
    return (artwork ? { ...rest, pluginArtwork: artwork } : rest) as Command
  })
}

/**
 * Installed skills' artwork by every name a CLI could list them under: the
 * copy's folder name and the name its SKILL.md gives, in lower case.
 */
export function installedSkillArtwork(
  skills: readonly { id: string; name: string; pluginArtwork?: SkillPluginArtwork }[],
): Map<string, SkillPluginArtwork> {
  const byName = new Map<string, SkillPluginArtwork>()
  for (const skill of skills) {
    if (!skill.pluginArtwork) continue
    byName.set(skill.id.toLowerCase(), skill.pluginArtwork)
    byName.set(skill.name.toLowerCase(), skill.pluginArtwork)
  }
  return byName
}
