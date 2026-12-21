import type { WorkspaceId } from '../../../../../shared/workspace'

// A request to bring a tool tab, or the agent's summary, to the front of a
// chat's layout. The store writes what tabs there are; which one is in front of
// its strip is the layout's, so the store asks for it here and the layout
// (usePaneTabDocking) answers once it has the tab. One waits for a layout not
// drawn yet: the next one drawn for that chat takes it.

/** Asks for the agent's summary rather than a tool tab. */
export const AGENT_CARD_REVEAL = '\u0000agent-card'

type Listener = (workspaceId: WorkspaceId) => void

const pending = new Map<WorkspaceId, string>()
const listeners = new Set<Listener>()

export function requestPaneReveal(workspaceId: WorkspaceId, target: string): void {
  pending.set(workspaceId, target)
  for (const listener of listeners) listener(workspaceId)
}

/** The tab a chat's layout was last asked to bring forward, once. */
export function takePaneReveal(workspaceId: WorkspaceId): string | null {
  const target = pending.get(workspaceId) ?? null
  pending.delete(workspaceId)
  return target
}

export function subscribePaneReveal(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
