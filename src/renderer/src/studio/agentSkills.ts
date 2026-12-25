import {
  STUDIO_AGENT_SKILLS_CAPABILITY,
  type AgentCapabilitiesInput,
  type AgentCapabilitiesResult,
  type AgentSkillWriteInput,
  type AgentSkillWriteResult,
  type InstalledSkillRemoveInput,
  type InstalledSkillRemoveResult,
  type InstalledSkillsInput,
  type InstalledSkillsResult,
  type SkillAddLocalSourceInput,
  type SkillAddSourceInput,
  type SkillAddSourceResult,
  type SkillInstallInput,
  type SkillInstallOutcome,
  type SkillInstalledPluginsInput,
  type SkillInstalledPluginsOutcome,
  type SkillPluginInstallInput,
  type SkillPluginInstallOutcome,
  type SkillPluginScanLinkedInput,
  type SkillPluginScanLinkedOutcome,
  type SkillPluginUninstallInput,
  type SkillPluginUninstallOutcome,
  type SkillPopularReposOutcome,
  type SkillReadFileInput,
  type SkillReadFileResult,
  type SkillRemoveSourceInput,
  type SkillRemoveSourceResult,
  type SkillScanInput,
  type SkillScanOutcome,
  type SkillSearchInput,
  type SkillSearchOutcome,
  type SkillSourceUpdateCheck,
  type SkillSourcesResult,
  type SkillSyncSourceInput,
  type SkillSyncSourceOutcome,
  type SkillUninstallInput,
  type SkillUninstallOutcome,
  type WorkspaceSkillsListInput,
  type WorkspaceSkillsListResult,
} from '../../../../packages/studio-protocol/src/public'
import { followWindowStudioPush } from './windowStudioPush'
import { windowStudioAsk } from './windowStudioAsk'
import { copy } from '../../../shared/copy'

// The window's way to the skills and cards its Studio's agents are given: the
// Studio protocol's `agent-skills` methods, over the window's own connection,
// as every other client reaches them. The members keep the names the window
// has always called them by, so a caller changes only where it imports them
// from. A follow (`on…`) is kept across reconnects and returns
// its unsubscriber.

export type AgentSkillsApi = {
  skillsListSources(): Promise<SkillSourcesResult>
  skillsCheckSourceUpdates(): Promise<SkillSourceUpdateCheck>
  skillsAddSource(input: SkillAddSourceInput): Promise<SkillAddSourceResult>
  skillsAddLocalSource(input: SkillAddLocalSourceInput): Promise<SkillAddSourceResult>
  skillsRemoveSource(input: SkillRemoveSourceInput): Promise<SkillRemoveSourceResult>
  skillsGetScan(input: SkillScanInput): Promise<SkillScanOutcome>
  skillsReadFile(input: SkillReadFileInput): Promise<SkillReadFileResult>
  skillsInstall(input: SkillInstallInput): Promise<SkillInstallOutcome>
  skillsUninstall(input: SkillUninstallInput): Promise<SkillUninstallOutcome>
  skillsSyncSource(input: SkillSyncSourceInput): Promise<SkillSyncSourceOutcome>
  skillsSearch(input: SkillSearchInput): Promise<SkillSearchOutcome>
  skillsListPopularRepos(): Promise<SkillPopularReposOutcome>
  skillsScanLinkedPlugin(input: SkillPluginScanLinkedInput): Promise<SkillPluginScanLinkedOutcome>
  skillsInstallPlugin(input: SkillPluginInstallInput): Promise<SkillPluginInstallOutcome>
  skillsUninstallPlugin(input: SkillPluginUninstallInput): Promise<SkillPluginUninstallOutcome>
  skillsListInstalledPlugins(input: SkillInstalledPluginsInput): Promise<SkillInstalledPluginsOutcome>
  /** Every check of the sources, the hourly one's and Check now's. */
  onSkillSourcesUpdated(cb: (check: SkillSourceUpdateCheck) => void): () => void
  installedSkillsList(input: InstalledSkillsInput): Promise<InstalledSkillsResult>
  installedSkillRemove(input: InstalledSkillRemoveInput): Promise<InstalledSkillRemoveResult>
  workspaceSkillsList(input: WorkspaceSkillsListInput): Promise<WorkspaceSkillsListResult>
  agentCapabilities(input: AgentCapabilitiesInput): Promise<AgentCapabilitiesResult>
  agentSkillAttach(input: AgentSkillWriteInput): Promise<AgentSkillWriteResult>
  /** The folder hand-written skills are kept in, made when it is not there yet. */
  ensureDefaultUserSkillsDir(): Promise<string>
}

const { call, act } = windowStudioAsk(STUDIO_AGENT_SKILLS_CAPABILITY, copy.studio.agentSkills.thisCopyOfBuildDogIs)

export { windowHasStudio } from './windowStudioClient'

export const agentSkillsApi: AgentSkillsApi = {
  skillsListSources: () => call('skillSources.list', {}),
  skillsCheckSourceUpdates: () => call('skillSources.checkUpdates', {}),
  skillsAddSource: (input) => act('skillSources.add', input),
  skillsAddLocalSource: ({ path, replace }) =>
    act('skillSources.addLocal', { folder: path, ...(replace ? { replace } : {}) }),
  skillsRemoveSource: (input) => act('skillSources.remove', input),
  skillsGetScan: (input) => call('skills.scan', input),
  skillsReadFile: (input) => call('skills.readFile', input),
  skillsInstall: ({ sourceId, skillId, workspaceRoot, scope }) =>
    act('skills.install', {
      sourceId,
      skillId,
      ...(workspaceRoot === undefined ? {} : { workspaceFolder: workspaceRoot }),
      ...(scope ? { scope } : {}),
    }),
  skillsUninstall: ({ workspaceRoot, dirName }) => act('skills.uninstall', { workspaceFolder: workspaceRoot, dirName }),
  skillsSyncSource: ({ sourceId, workspaceRoot, mcpServers }) =>
    act('skillSources.sync', {
      sourceId,
      workspaceFolder: workspaceRoot,
      ...(mcpServers ? { mcpServers } : {}),
    }),
  skillsSearch: (input) => call('skills.search', input),
  skillsListPopularRepos: () => call('skills.popularRepos', {}),
  skillsScanLinkedPlugin: (input) => call('skillPlugins.scanLinked', input),
  skillsInstallPlugin: (input) => act('skillPlugins.install', input),
  skillsUninstallPlugin: (input) => act('skillPlugins.uninstall', input),
  skillsListInstalledPlugins: ({ workspaceRoot }) =>
    call('skillPlugins.listInstalled', { workspaceFolder: workspaceRoot }),
  onSkillSourcesUpdated: (cb) =>
    followWindowStudioPush({
      topic: 'skillSources.updated',
      params: {},
      capability: STUDIO_AGENT_SKILLS_CAPABILITY,
      onPayload: (payload) => cb(payload as SkillSourceUpdateCheck),
    }),
  installedSkillsList: ({ workspaceRoot, ...cli }) =>
    call('installedSkills.list', { workspaceFolder: workspaceRoot, ...cli }),
  installedSkillRemove: ({ workspaceRoot, ...rest }) =>
    act('installedSkills.remove', { workspaceFolder: workspaceRoot, ...rest }),
  workspaceSkillsList: ({ workspaceRoot, includeGlobal }) =>
    call('workspaceSkills.list', { workspaceFolder: workspaceRoot, ...(includeGlobal ? { includeGlobal } : {}) }),
  agentCapabilities: ({ workspaceRoot, pluginId, includeGlobal }) =>
    call('agentCapabilities.resolve', {
      workspaceFolder: workspaceRoot,
      pluginId,
      ...(includeGlobal ? { includeGlobal } : {}),
    }),
  agentSkillAttach: ({ workspaceRoot, skillId }) =>
    act('agentSkills.attach', { workspaceFolder: workspaceRoot, skillId }),
  ensureDefaultUserSkillsDir: async () => (await act('skills.ensureUserFolder', {})).folder,
}
