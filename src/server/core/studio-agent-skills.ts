import { existsSync } from 'node:fs'
import { join } from 'node:path'

import type { SkillSourceUpdateCheck } from '../../../packages/studio-protocol/src/public'
import { createAgentSkillInstaller, type AgentSkillInstaller } from '../../main/agent-skill-installer'
import { createCapabilityWatcher } from '../../main/capability-watcher'
import { createGitTransportProbe } from '../../main/git-transport-probe'
import { sharedGhRunner } from '../../main/github/gh'
import { createGhHostTokenResolver } from '../../main/github/host-token'
import { GitHubTokenStore } from '../../main/github-token-store'
import { createInstalledSkillsService } from '../../main/installed-skills-service'
import { createMcpServerResolver } from '../../main/mcp-config-readers/resolve-servers'
import { getPluginManifest, listPluginRegistryEntries } from '../../main/plugin-registry-instance'
import { createSkillsService, type SkillsService } from '../../main/skills'
import { sweepGitRepoCache } from '../../main/skills/git-repo-reader'
import { STUDIO_MARKETPLACE_RESOURCE_DIR } from '../../main/skills/studio-plugin'
import { ensureDefaultUserSkillsDir } from '../../main/skills/user-skills-dir'
import { probeWslHome } from '../../main/wsl-home'
import {
  createAgentCapabilityService,
  createFsSkillDirectoryReader,
  createWorkspaceSkillsService,
  type AgentCapabilityService,
  type WorkspaceSkillsService,
} from '../../main/workspace-skills-service'
import type { StudioPlatform } from '../platform/platform'
import { createStudioSkillArtwork, type StudioSkillArtwork } from './studio-skill-artwork'
import { copy } from '../../shared/copy'

// The skills a Studio's agents are given
// (`agent-skills`), composed in the core so every server serves them about
// its own machine: the desktop in process or in a process of its own, and a
// server on a WSL or SSH machine.
//
// What only a desktop can do is handed in, and a server without it answers in
// words: moving a removed skill to the Trash (Electron's `shell`).
// Everything else (git and the GitHub token) is the server's own.

/** A clone nobody has read in sixty days is not worth the disk; the reader rebuilds it on the next read. */
const SKILL_REPO_CACHE_IDLE_MS = 60 * 24 * 60 * 60 * 1000

export type StudioAgentSkillsDeps = {
  /** The GitHub token a source on github.com reads with; the core's own store when not given. */
  resolveGitHubToken?: () => Promise<string>
  /** When the git probe may first run (the desktop waits for its window); at once when not given. */
  whenGitMayRun?: Promise<unknown>
  /** A window of the desktop came forward: the capability answers re-check what they watch. */
  onWorkspaceFocus?: (listener: () => void) => () => void
  /** Move a folder to the Trash, where the Studio's machine has a shell that can. */
  trash?: (path: string) => Promise<void>
}

/** What the Studio protocol's `agent-skills` handlers answer from. */
export type StudioAgentSkills = {
  skills: SkillsService
  onSourcesUpdated(listener: (check: SkillSourceUpdateCheck) => void): () => void
  ensureUserSkillsFolder(): string
  workspaceSkills: WorkspaceSkillsService
  /** The plugin artwork each skill wears, on installed skills and on a CLI's skill commands. */
  skillArtwork: StudioSkillArtwork
  agentCapabilities: AgentCapabilityService
  agentSkillInstaller: AgentSkillInstaller
  installedSkills: ReturnType<typeof createInstalledSkillsService>
}

export function createStudioAgentSkills(platform: StudioPlatform, deps: StudioAgentSkillsDeps): StudioAgentSkills {
  const dataDir = platform.paths.dataDir()
  const tokens = deps.resolveGitHubToken ? null : new GitHubTokenStore()
  const resolveToken = deps.resolveGitHubToken ?? (() => tokens!.resolveToken())
  // Repositories are read over git, not the GitHub API: the API's anonymous
  // limit capped a Sync at twenty linked repositories. A machine without a
  // usable git keeps the API reader, and the door says to install git.
  const skillRepoCacheDir = join(dataDir, 'skill-repos')
  const gitTransport = createGitTransportProbe({
    cacheDir: skillRepoCacheDir,
    resolveToken,
    resolveHostToken: createGhHostTokenResolver(sharedGhRunner()),
  })
  void Promise.resolve(deps.whenGitMayRun).then(async () => {
    await gitTransport.refresh()
    await sweepGitRepoCache(skillRepoCacheDir, SKILL_REPO_CACHE_IDLE_MS).catch(() => undefined)
  })
  const sourceListeners = new Set<(check: SkillSourceUpdateCheck) => void>()
  const skills = createSkillsService(dataDir, {
    resolveToken,
    get repoReader() {
      return gitTransport.reader
    },
    get repoTransport() {
      return gitTransport.reader ? ('git' as const) : ('api' as const)
    },
    get gitInstalled() {
      return gitTransport.installed
    },
    refreshTransport: () => gitTransport.refresh(),
    // The bundled plugin tree, read as the offline seed of Studio's own tab.
    studioMarketplaceSeedRoot: () => bundledStudioPluginRoot(platform),
    broadcastSourceUpdates: (check) => {
      for (const listener of [...sourceListeners]) listener(check)
    },
  })

  const capabilityWatcher = createCapabilityWatcher({
    listPlugins: () => listPluginRegistryEntries(),
    lookupManifest: (pluginId) => getPluginManifest(pluginId),
    ...(deps.onWorkspaceFocus ? { onWorkspaceFocus: deps.onWorkspaceFocus } : {}),
  })
  const agentCapabilities = createAgentCapabilityService({
    reader: createFsSkillDirectoryReader(),
    listPlugins: () => listPluginRegistryEntries(),
    lookupManifest: (pluginId) => getPluginManifest(pluginId),
    mcpResolver: createMcpServerResolver(),
    freshness: capabilityWatcher,
  })
  const agentSkillInstaller = createAgentSkillInstaller({
    listPlugins: () => listPluginRegistryEntries(),
    invalidate: (workspaceRoot, harnessId) => capabilityWatcher.invalidate(workspaceRoot, harnessId),
  })
  const trash = deps.trash
  const installedSkills = createInstalledSkillsService({
    listPlugins: listPluginRegistryEntries,
    pluginArtwork: () => skillArtwork.lookup(),
    trashItem: async (path) => {
      if (!trash) throw new Error(copy.server.core.studioAgentSkills.thisBuildDogCannotMoveTo(path))
      await trash(path)
    },
    // The machine's distribution's home (else the default's), cached for a minute.
    ...(process.platform === 'win32' ? { probeWsl: (distro?: string | null) => probeWslHome(distro) } : {}),
  })

  // An installed skill and a CLI's skill command wear the artwork of the
  // plugin they came from, read off the same scans the catalogue shows.
  const workspaceSkills = createWorkspaceSkillsService({ pluginArtwork: () => skillArtwork.lookup() })
  const skillArtwork = createStudioSkillArtwork({
    cachedScans: () => skills.cachedScans(),
    listInstalled: (folder) => workspaceSkills.listWorkspaceSkills({ workspaceRoot: folder, includeGlobal: true }),
  })

  return {
    skills,
    onSourcesUpdated(listener) {
      sourceListeners.add(listener)
      return () => void sourceListeners.delete(listener)
    },
    ensureUserSkillsFolder: () => ensureDefaultUserSkillsDir(),
    workspaceSkills,
    skillArtwork,
    agentCapabilities,
    agentSkillInstaller,
    installedSkills,
  }
}

/** `resources/studio-plugin` in this build: beside the other resources when packaged, in the checkout otherwise. */
function bundledStudioPluginRoot(platform: StudioPlatform): string | null {
  const { paths } = platform
  const resources = paths.resourcesDir()
  const candidates = [
    ...(paths.isPackaged() && resources ? [join(resources, STUDIO_MARKETPLACE_RESOURCE_DIR)] : []),
    join(paths.appRoot() ?? process.cwd(), 'resources', STUDIO_MARKETPLACE_RESOURCE_DIR),
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}
