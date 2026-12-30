import type { ConversationEvent } from '../../shared/conversation-runtime'

/** The chat that artifact links name. Without an environment, the one that a link names stays. */
type Named = { environmentId?: string; workspaceId: string; agentId: string }

/**
 * A chat's events with the links to its own artifacts naming the chat that
 * they now belong to: a fork, or a chat that moved to another machine, has the
 * artifacts itself, and a link that still named the chat it came from would
 * open that one, and send it the comments. Links to other chats' artifacts
 * stay as they are, and so does a link to one that `came` says did not come
 * along: the chat that it was in still has it.
 */
export function withArtifactsOf(
  events: ConversationEvent[],
  from: Named,
  to: Named,
  came: (artifactId: string) => boolean = () => true,
): ConversationEvent[] {
  const own = `/${from.workspaceId}/${from.agentId}/`
  return events.map((event) => {
    const json = JSON.stringify(event.payload ?? null)
    if (!json.includes(own)) return event
    const payload = json.replace(
      /(builddog:\/\/artifact\/)([\w-]+)(\/[\w-]+\/[\w-]+\/)(?=([\w-]*))/giu,
      (link, start: string, environmentId: string, chat: string, artifactId: string) =>
        chat === own && came(artifactId) && (from.environmentId ?? environmentId) === environmentId
          ? `${start}${to.environmentId ?? environmentId}/${to.workspaceId}/${to.agentId}/`
          : link,
    )
    return { ...event, payload: JSON.parse(payload) as ConversationEvent['payload'] }
  })
}
