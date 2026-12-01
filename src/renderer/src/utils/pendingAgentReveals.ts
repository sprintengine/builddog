// Reveals asked for a chat's layer before its model has mounted: bring an
// agent's tab to the front once it does (`modelRegistry.ts` applies them).
// Kept apart from the model registry, which loads the layout library, so the
// window's store can latch one without loading it.
//
// A reveal is latched by the chat's view key when given: a layer can be
// renamed before it mounts (another machine's chat is a layer by its view's
// key until this desktop's copy of it arrives, then by the copy's id), and the
// view key names it either way. One whose layer never mounts is dropped.

type PendingReveal = { agentId: string; name: string; at: number }

const pending = new Map<string, PendingReveal>()
/** A reveal latched for a layer that never mounts (closed, moved away) is dropped after this. */
const PENDING_REVEAL_TTL_MS = 60_000

/** Applies a reveal to a mounted layer now; false when its layer has no model yet. Set by the model registry. */
let applyNow: (layerId: string, agentId: string, name: string) => boolean = () => false

export function setAgentRevealApplier(apply: (layerId: string, agentId: string, name: string) => boolean): void {
  applyNow = apply
}

/** Bring an agent's tab to the front of a layer now, or when it mounts. */
export function requestAgentReveal(layerId: string, agentId: string, name: string, viewKey?: string): void {
  if (applyNow(layerId, agentId, name)) return
  const now = Date.now()
  for (const [key, reveal] of pending) if (now - reveal.at > PENDING_REVEAL_TTL_MS) pending.delete(key)
  pending.set(viewKey ?? layerId, { agentId, name, at: now })
}

/** The reveal latched for a layer that just mounted, by its id or its view's key; null when none is (or it expired). */
export function takeAgentReveal(layerId: string, viewKey?: string): { agentId: string; name: string } | null {
  let taken: { agentId: string; name: string } | null = null
  for (const key of viewKey ? [layerId, viewKey] : [layerId]) {
    const reveal = pending.get(key)
    if (!reveal) continue
    pending.delete(key)
    if (Date.now() - reveal.at <= PENDING_REVEAL_TTL_MS) taken ??= { agentId: reveal.agentId, name: reveal.name }
  }
  return taken
}

/**
 * A place re-keyed views (`chat_view.placed`): a reveal latched under a waiting
 * key moves to the address it became, whether its view was kept there or merged
 * into the one kept; the kept view's own reveal wins.
 */
export function renamePendingAgentReveals(
  becomes: Readonly<Record<string, { address: string; kept?: boolean }>>,
): void {
  for (const [from, to] of Object.entries(becomes)) {
    const reveal = pending.get(from)
    if (!reveal || from === to.address) continue
    pending.delete(from)
    if (pending.has(to.address) && to.kept === false) continue
    pending.set(to.address, reveal)
  }
}

/** How many reveals wait for a layer to mount (for tests). */
export function pendingAgentRevealCount(): number {
  return pending.size
}
