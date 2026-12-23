import { customAgentNameFromId } from '../../../shared/custom-agents'

// What the agents that the person added are called, for the many places that
// draw an agent from its id alone: a chat's row, its icon, a sub-agent's card.
// Filled as the agent catalogue is read, and by what another machine said of
// its own. An agent that is in neither (one that was removed, or of a machine
// that was not asked) is named by the words in its id.
const names = new Map<string, string>()

export function rememberCustomAgentNames(agents: Iterable<{ id: string; name: string }>): void {
  for (const { id, name } of agents) names.set(id, name)
}

export function customAgentName(cli: string): string {
  return names.get(cli) ?? customAgentNameFromId(cli)
}
