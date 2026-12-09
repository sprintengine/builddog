import type { SkillPluginInstallOutcome } from '../../../../../../shared/ipc/skills'
import type { ScannedPlugin } from '../../../../../../shared/skills'
import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { agentSetupApi } from '../../../../studio/agentSetup'
import { agentSkillsApi } from '../../../../studio/agentSkills'

/**
 * Install the chosen skills and servers of a plugin that has been read whole,
 * as the install dialog does: the servers go into Studio's MCP settings, as
 * the Extensions door's install puts them, and from there into the
 * workspace's config. Both lists are always passed, even empty, because a
 * chosen install is the one that never brings a plugin's hooks along.
 * First-run setup's plugins step installs the same way, with the dialog's
 * usual choices.
 */
export async function installChosenPlugin(input: {
  sourceId: string
  plugin: ScannedPlugin
  workspaceRoot: string
  selection: { skillIds: ReadonlySet<string>; serverIds: ReadonlySet<string> }
}): Promise<SkillPluginInstallOutcome> {
  const { plugin, selection, workspaceRoot } = input
  const result = await agentSkillsApi.skillsInstallPlugin({
    sourceId: input.sourceId,
    pluginId: plugin.id,
    workspaceRoot,
    skillIds: plugin.components.skills.filter((skill) => selection.skillIds.has(skill.id)).map((s) => s.id),
    mcpServerIds: plugin.components.mcpServers
      .filter((server) => selection.serverIds.has(server.id))
      .map((server) => server.id),
  })
  if (!result.ok) return result
  const { upsertMcpServer } = useWorkspaceStore.getState()
  for (const server of result.mcpServers) upsertMcpServer(server)
  const settings = useWorkspaceStore.getState().appSettings.mcp
  if (result.mcpServers.length > 0 && settings?.syncEnabled && typeof agentSetupApi.mcpSync === 'function') {
    await agentSetupApi.mcpSync({ workspaceRoot, settings }).catch(() => {})
  }
  return result
}
