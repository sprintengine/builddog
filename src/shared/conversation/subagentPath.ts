import type { ConversationSubagent } from '../../../packages/conversation-protocol/src/public'

// Where a sub-agent stands in its chat, for a press that names it by its own
// id alone. Every client opens a sub-agent on the agents above it, so each one
// has to find those first: from the chat's record where it has one, and from
// the chat's own server where it does not.

/**
 * The agents above `agentId` by the records of its chat, the chat's own agent
 * first. Empty for an agent of the chat itself, and null when the way up ends
 * at an agent that is not there.
 */
export function agentsAbove(
  agents: Readonly<Record<string, { subagentOf?: { agentId: string } } | undefined>>,
  agentId: string,
): string[] | null {
  const above: string[] = []
  const seen = new Set<string>()
  for (let at = agentId; ;) {
    if (seen.has(at) || !Object.hasOwn(agents, at)) return null
    seen.add(at)
    const parent = agents[at]?.subagentOf?.agentId
    if (parent === undefined) return above
    above.unshift(parent)
    at = parent
  }
}

type Listed = Pick<ConversationSubagent, 'agentId' | 'elsewhere'>

/**
 * The same for a chat of another server, asked of it one level at a time.
 * `chatAgents` is the chat's own agents, as that server lists them. A thread
 * that runs on yet another machine is a chat there, and ends the way down.
 */
export async function findAgentsAbove(
  chatAgents: readonly string[],
  subagentsOf: (agentId: string) => Promise<readonly Listed[]>,
  agentId: string,
): Promise<string[] | null> {
  if (chatAgents.includes(agentId)) return []
  const seen = new Set(chatAgents)
  let level = chatAgents.map((id) => [id])
  while (level.length > 0) {
    const listed = await Promise.all(level.map((path) => subagentsOf(path.at(-1)!)))
    const next: string[][] = []
    for (const [index, subagents] of listed.entries())
      for (const subagent of subagents) {
        if (subagent.elsewhere || seen.has(subagent.agentId)) continue
        if (subagent.agentId === agentId) return level[index]!
        seen.add(subagent.agentId)
        next.push([...level[index]!, subagent.agentId])
      }
    level = next
  }
  return null
}
