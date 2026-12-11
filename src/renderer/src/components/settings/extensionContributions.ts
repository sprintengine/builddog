// What an installed extension adds to the app, for its details popover and
// its trust review: read from its extension.json, which declares every panel,
// door, settings section, command, menu item, top bar control and agent tool
// it adds. So the review says what an extension adds before any of its code
// has run, and what it says is what the shell will register on its behalf.

import type { ComponentType } from 'react'

import type { ExtensionManifestView } from '../../../../shared/modules/manifest'
import { extensionGlyph } from '../../modules/extension-glyphs'
import { copy } from '../../../../shared/copy'
import { EXTENSION_PATH_TOKEN } from '../../../../../packages/extension-sdk/src/agent-contributions'

export type ContributionKind = 'door' | 'panel' | 'command' | 'settings' | 'top-bar' | 'action' | 'tools'

export type ExtensionContribution = { kind: ContributionKind; label: string }

/** What the extension's manifest adds, or null when it adds nothing. */
export function deriveContributions(
  extension: Pick<ExtensionManifestView, 'contributes'>,
): ExtensionContribution[] | null {
  const { contributes } = extension
  const adds: ExtensionContribution[] = []
  for (const door of contributes.doors) {
    adds.push({ kind: 'door', label: copy.settings.extensionContributions.door2(door.title) })
  }
  for (const panel of contributes.panels)
    adds.push({ kind: 'panel', label: copy.settings.extensionContributions.panel(panel.title) })
  for (const section of contributes.settingsSections) {
    adds.push({ kind: 'settings', label: copy.settings.extensionContributions.settings(section.title) })
  }
  const topBar = contributes.topBarItems.length
  if (topBar > 0) adds.push({ kind: 'top-bar', label: copy.settings.extensionContributions.topBarControls(topBar) })
  const commands = contributes.commands.length
  if (commands > 0) adds.push({ kind: 'command', label: copy.settings.extensionContributions.commands(commands) })
  const backlog = contributes.menus.filter((menu) => menu.where === 'backlog.item').length
  if (backlog > 0) adds.push({ kind: 'action', label: copy.settings.extensionContributions.backlogActions(backlog) })
  const files = contributes.menus.filter((menu) => menu.where === 'file').length
  if (files > 0) adds.push({ kind: 'action', label: copy.settings.extensionContributions.fileActions(files) })
  const tools = contributes.mcpTools.length
  if (tools > 0) adds.push({ kind: 'tools', label: copy.settings.extensionContributions.agentTools(tools) })
  return adds.length > 0 ? adds : null
}

/** The glyph an extension's row wears: its first door's, else its first panel's. */
export function moduleDoorIcon(
  extension: Pick<ExtensionManifestView, 'contributes'>,
): ComponentType<{ className?: string }> | null {
  const surface = extension.contributes.doors[0] ?? extension.contributes.panels[0]
  return surface ? extensionGlyph(surface.icon) : null
}

/** One thing an extension hands the person's agents or chats, with what the person should see about it. */
export type AgentContributionLine = {
  kind: 'skill' | 'agent-context' | 'mcp-hosted' | 'mcp-local'
  title: string
  /** What it runs, reaches or sends where, each a line of its own. */
  details: string[]
}

/**
 * The skills, agent context and MCP servers an extension hands agents and
 * chats, as its install review and its details list them: a skill's
 * frontmatter keys agents are not handed (`ignoredSkillKeys`, by skill id),
 * the file a project must hold for agent context to be added, a local server's
 * whole command line and environment, and a hosted one's URL.
 */
export function agentContributionLines(
  extension: Pick<ExtensionManifestView, 'contributes'>,
  ignoredSkillKeys: Readonly<Record<string, readonly string[]>> = {},
): AgentContributionLine[] {
  const t = copy.settings.extensionContributions
  const quoted = (value: string) => (/[\s"']/.test(value) ? JSON.stringify(value) : value)
  const { skills = [], agentContext = [], mcpServers = [] } = extension.contributes
  const lines: AgentContributionLine[] = []
  for (const skill of skills) {
    const ignored = Object.hasOwn(ignoredSkillKeys, skill.id) ? (ignoredSkillKeys[skill.id] ?? []) : []
    lines.push({
      kind: 'skill',
      title: t.skill(skill.id),
      details: ignored.length > 0 ? [t.ignoredKeys(ignored.join(', '))] : [],
    })
  }
  for (const entry of agentContext)
    lines.push({ kind: 'agent-context', title: t.agentContext(entry.match), details: [] })
  for (const server of mcpServers) {
    if (server.transport === 'http') {
      lines.push({ kind: 'mcp-hosted', title: t.hostedMcpServer(server.name), details: [t.reaches(server.url ?? '')] })
      continue
    }
    const parts = [server.command ?? '', ...(server.args ?? [])]
    const env = (server.env ?? []).map((variable) => `${variable.name}=${quoted(variable.value)}`)
    const usesFolder = [...parts, ...env].some((part) => part.includes(EXTENSION_PATH_TOKEN))
    lines.push({
      kind: 'mcp-local',
      title: t.localMcpServer(server.name),
      details: [
        t.runs(parts.map(quoted).join(' ')),
        ...(env.length > 0 ? [t.withEnvironment(env.join(' '))] : []),
        ...(usesFolder ? [t.extensionPathMeans(EXTENSION_PATH_TOKEN)] : []),
      ],
    })
  }
  return lines
}
