import { useSyncExternalStore } from 'react'

import type { CliInstallMethodInfo, CliInstallResult } from '../../../../shared/electron-api'
import type { AgentCliAvailabilityMap, PluginCatalogEntry } from '../../../../shared/workspace'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import { agentSettingsApi } from '../../studio/agentSettings'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { preferredMethodId } from '../settings/CliInstallControl'
import { cliRuntimeForPlugin } from '../workspace/newWorkspace/cliRuntimeOptions'

// What the agents step of first-run setup knows beyond what it draws: which
// agents it lists first, which one is the default, and the installs that it
// started.
//
// An install is held here rather than in the step's body, because pressing
// Continue must not wait for one and must not lose it. The body is gone once
// the person moves on, but the install goes on in the server. When it ends,
// what it found is kept, as Settings ▸ Agents keeps it, whichever step is
// showing then. Going Back to the step shows the install where it has got to,
// so nobody starts a second one.

/** The plain terminal is in the catalogue too, but it is not an agent that anyone installs. */
const NOT_AN_AGENT = 'generic-shell'

/** The agents that most people use, in the order that the step lists them. The rest wait behind one row. */
export const COMMON_AGENTS: readonly string[] = ['claude-code', 'codex', 'antigravity', 'cursor', 'opencode', 'grok']

/**
 * The agents to list, split into the ones shown first and the rest. The common
 * ones come first, in their own order, and so does any other agent that is
 * already on this computer. An agent that runs another one's command against
 * another provider (`hostedVia`) reads as installed whenever that command is,
 * so being installed does not bring it forward.
 */
export function splitAgentRows(
  entries: readonly PluginCatalogEntry[],
  availability: Readonly<Partial<AgentCliAvailabilityMap>>,
): { first: PluginCatalogEntry[]; rest: PluginCatalogEntry[] } {
  const agents = entries.filter((entry) => entry.id !== NOT_AN_AGENT)
  const rank = (id: string) => {
    const at = COMMON_AGENTS.indexOf(id)
    return at === -1 ? COMMON_AGENTS.length : at
  }
  const first = agents
    .filter(
      (entry) => COMMON_AGENTS.includes(entry.id) || (!entry.hostedVia && availability[entry.id]?.installed === true),
    )
    .sort((a, b) => rank(a.id) - rank(b.id))
  const rest = agents.filter((entry) => !first.includes(entry))
  return { first, rest }
}

/**
 * The version number in what a CLI prints for its version, such as
 * `codex-cli 0.61.0` or `2.4.1 (Claude Code)`, or the whole of it when no
 * number can be found.
 */
export function shortVersion(printed: string): string {
  return /\d+(?:\.\d+)+(?:[-+][0-9A-Za-z.-]+)?/u.exec(printed)?.[0] ?? printed.trim()
}

/**
 * The agent that a new chat starts with, as the step shows it: the one that
 * the person picked, else the app's own default, as long as it is installed,
 * else the first installed agent in the list. Null when none is installed.
 */
export function shownDefaultAgent(
  picked: string | null,
  stored: string | null | undefined,
  installedInOrder: readonly string[],
): string | null {
  if (picked && installedInOrder.includes(picked)) return picked
  if (stored && installedInOrder.includes(stored)) return stored
  return installedInOrder[0] ?? null
}

export type AgentInstall =
  { status: 'installing' } | { status: 'installed'; version: string | null } | { status: 'failed'; message: string }

type AgentInstallDeps = {
  methods(cli: string, command: string): Promise<CliInstallMethodInfo[]>
  install(cli: string, methodId: string, command: string): Promise<CliInstallResult>
  /** The command set for the CLI in Settings, or '' for the one on PATH. */
  command(cli: string): string
  /** Keep what an install found: the path it put the CLI at, and the fresh availability. */
  installed(cli: string, result: CliInstallResult, command: string): void
}

/** The installs that setup started, and a way to start one. */
export function createAgentInstalls(deps: AgentInstallDeps) {
  const installs = new Map<string, AgentInstall>()
  const listeners = new Set<() => void>()
  let version = 0

  const put = (cli: string, install: AgentInstall) => {
    installs.set(cli, install)
    version += 1
    for (const listener of listeners) listener()
  }

  /**
   * Install an agent by the method that Settings would pick for it: the
   * recommended one that can run here, else any that can. A second press while
   * one is running does nothing.
   */
  async function install(cli: string, displayName: string): Promise<void> {
    if (installs.get(cli)?.status === 'installing') return
    put(cli, { status: 'installing' })
    const words = copy.setup.agents
    try {
      const command = deps.command(cli)
      const methods = await deps.methods(cli, command)
      const method = methods.find((candidate) => candidate.id === preferredMethodId(methods))
      if (!method) {
        put(cli, { status: 'failed', message: words.noInstaller(displayName) })
        return
      }
      if (!method.available) {
        put(cli, {
          status: 'failed',
          message: words.methodUnavailable(displayName, method.label, method.unavailableReason),
        })
        return
      }
      const result = await deps.install(cli, method.id, command)
      if (!result.installed) {
        put(cli, { status: 'failed', message: words.installFailed(displayName, result.error) })
        return
      }
      deps.installed(cli, result, command)
      put(cli, { status: 'installed', version: result.version })
    } catch (error) {
      put(cli, {
        status: 'failed',
        message: words.installFailed(displayName, errorMessage(error)),
      })
    }
  }

  return {
    install,
    get: (cli: string): AgentInstall | undefined => installs.get(cli),
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    version: () => version,
  }
}

const agentInstalls = createAgentInstalls({
  methods: (cli, command) => agentSettingsApi.cliInstallMethods(cli, { command }),
  install: (cli, methodId, command) => agentSettingsApi.cliInstall({ cli, methodId }, { command }),
  command: (cli) => cliRuntimeForPlugin(cli, useWorkspaceStore.getState().appSettings.cliRuntimes).command,
  installed: (cli, result, command) => {
    const store = useWorkspaceStore.getState()
    // As Settings ▸ Agents does: an install that put the CLI somewhere is
    // remembered there, unless a command was set by hand.
    if (result.resolvedPath && !command) store.setCliRuntime(cli, { command: result.resolvedPath })
    void store.refreshPluginCatalog()
    void store.refreshCliAvailability({ cliRuntimes: useWorkspaceStore.getState().appSettings.cliRuntimes })
  },
})

/** Start installing an agent. It keeps going whichever step is showing. */
export const installSetupAgent = agentInstalls.install

/** The install that setup started for an agent, as it stands now. */
export const setupAgentInstall = agentInstalls.get

/** Every install that setup started, by CLI, redrawn as one moves. */
export function useSetupAgentInstalls(): (cli: string) => AgentInstall | undefined {
  useSyncExternalStore(agentInstalls.subscribe, agentInstalls.version, agentInstalls.version)
  return agentInstalls.get
}
