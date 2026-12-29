// Where a chat shows the sign-in that its sub-agents wait for, on the desktop
// and on the phone. It goes under the row that says a sub-agent failed, since
// that row is what the person reads last. A sub-agent that has no such row yet
// (its start waited for it, say) has the sign-in under the step that gave it
// its task. Signing in to a CLI once serves every sub-agent on that machine
// that waits for it, so each CLI of a machine has one place: under the newest
// of those rows.

import type { ConversationAgentNotice } from '../../packages/conversation-protocol/src/public'

/** One thing a transcript shows about sub-agents: a step that tasked one, or a row of news about some. */
export type SubagentMention =
  { step: string; subagentId: string | null } | { row: string; notices: readonly ConversationAgentNotice[] }

/** What names the place under one agent's news in a row that may carry several. */
export function noticePlace(row: string, index: number): string {
  return `${row}:${index}`
}

/**
 * The sub-agent to sign in for at each place, by the step's id or by
 * `noticePlace`. `mentions` runs from the oldest to the newest, and `waiting`
 * holds only the sub-agents that wait for a sign-in.
 */
export function placeSubagentSignIns<S extends { providerId: string; elsewhere?: { environmentId: string } }>(
  mentions: Iterable<SubagentMention>,
  waiting: ReadonlyMap<string, S>,
): ReadonlyMap<string, S> {
  const places = new Map<string, S>()
  if (waiting.size === 0) return places
  const tasked = new Map<string, string>()
  const failed = new Map<string, string>()
  // Set again rather than in place, so that a map's last entry is the newest.
  const put = (map: Map<string, string>, id: string, place: string) => {
    map.delete(id)
    map.set(id, place)
  }
  for (const mention of mentions) {
    if ('step' in mention) {
      const id = mention.subagentId
      if (!id || !waiting.has(id)) continue
      put(tasked, id, mention.step)
      // A row from before this task tells of an earlier round.
      failed.delete(id)
      continue
    }
    mention.notices.forEach((notice, index) => {
      if (notice.subagent && notice.kind === 'failed' && notice.agentId && waiting.has(notice.agentId))
        put(failed, notice.agentId, noticePlace(mention.row, index))
    })
  }
  const served = new Set<string>()
  for (const [id, place] of [...[...failed].reverse(), ...[...tasked].reverse()]) {
    const subagent = waiting.get(id)!
    const signIn = `${subagent.elsewhere?.environmentId ?? ''} ${subagent.providerId}`
    if (served.has(signIn)) continue
    served.add(signIn)
    places.set(place, subagent)
  }
  return places
}
