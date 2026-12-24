// Dog used to run the person's other chats from a chat of his own, which no
// list showed and only his button opened. He is gone (owner ruling
// 2026-12-24), and his chat is the person's: it becomes an ordinary one. It
// is settled, so that it waits in Settled chats with everything that was said
// in it, and it can be brought back and written to like any other. His notes
// stay in the folder that the chat runs in.
//
// `AgentState.dog` is read nowhere else, and a chat that has lost it is left
// alone from then on.

type MarkedRecord = {
  id: string
  settledAt?: number | null
  agents?: Record<string, { dog?: true } | undefined> | null
}

export function retireDogChat(deps: {
  records: () => readonly MarkedRecord[]
  /** Take the mark off the agent's record. */
  unmark: (chat: { workspaceId: string; agentId: string }) => void
  settle: (workspaceId: string) => void
}): void {
  for (const record of deps.records()) {
    const marked = Object.entries(record.agents ?? {}).flatMap(([agentId, agent]) => (agent?.dog ? [agentId] : []))
    for (const agentId of marked) deps.unmark({ workspaceId: record.id, agentId })
    if (marked.length > 0 && !record.settledAt) deps.settle(record.id)
  }
}
