import type { AgentCliAvailabilityMap, PluginCatalogEntry } from '../../../../shared/workspace'
import { cliInstalls, useCliInstalls, type CliInstallRun } from '../settings/cliInstalls'

// What the agents step of first-run setup knows beyond what it draws: which
// agents it lists first, which one is the default, and the installs that are
// running. The installs themselves are held in settings/cliInstalls.ts, so
// pressing Continue neither waits for one nor loses it, and going Back shows it
// where it has got to.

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
 *
 * `ready` is the agents that were found as the step opened. They lead, so that
 * the small setup window shows what a person has already. It does not follow
 * the installs of the step itself: a row does not move under the pointer.
 */
export function splitAgentRows(
  entries: readonly PluginCatalogEntry[],
  availability: Readonly<Partial<AgentCliAvailabilityMap>>,
  ready: readonly string[] = [],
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
    .sort((a, b) => Number(ready.includes(b.id)) - Number(ready.includes(a.id)) || rank(a.id) - rank(b.id))
  const rest = agents.filter((entry) => !first.includes(entry))
  return { first, rest }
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

/** The install of an agent that this window started, as it stands now. */
export type AgentInstall = CliInstallRun

export const setupAgentInstall = (cli: string): AgentInstall | undefined => cliInstalls.get(cli)

/** Every install that this window started, by CLI, redrawn as one moves. */
export function useSetupAgentInstalls(): (cli: string) => AgentInstall | undefined {
  const installs = useCliInstalls()
  return (cli) => installs.get(cli)
}
