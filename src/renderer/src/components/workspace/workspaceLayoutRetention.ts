// Retention policy tuning. Kept beside the policy function so tests can guard
// the production values without importing the WorkspaceManager React module.
//
// Memory tradeoff is deliberate: idle layouts stay mounted (hidden) for the
// idle window, and up to the busy cap of busy layouts stay mounted regardless
// of age. The idle cap for a layout that holds a terminal stays at 4 until
// memory measurements on realistic terminal-heavy workspaces show that a
// higher cap is acceptable.
export const WORKSPACE_LAYOUT_IDLE_UNLOAD_MS = 60 * 60_000
export const WORKSPACE_LAYOUT_RETAINED_INACTIVE_LIMIT = 4
// How many idle layouts stay mounted in all, counting the ones that hold a
// terminal. A chat with no terminal in it is cheap to keep and slow to build:
// measured on a profile of long chats, a mounted idle chat held about 4 MB of
// heap and a thousand DOM nodes, and coming back to it took about 55 ms, where
// building its view again took 110 to 340 ms before the first paint and up to
// 1.4 s to settle. With only four kept, flicking through more than five chats
// rebuilt a view on most clicks.
export const WORKSPACE_LAYOUT_RETAINED_IDLE_CHAT_LIMIT = 12
export const WORKSPACE_LAYOUT_BUSY_RETAINED_LIMIT = 10

// How many hidden (retained-but-inactive) layouts stay "warm" — i.e. fully
// rendered/composited behind the active layer so switching to them is instant.
// Layers retained beyond this warm set stay mounted (DOM + JS + xterm buffers
// preserved) but render with `content-visibility: hidden`, so the compositor
// skips their layout/paint/composite work every frame. That removes the
// per-frame compositor cost of the deep retained layers (the scroll-jank
// driver) while the most-recently-used layers you are likely to switch back to
// stay sharp. Cold layers pay a cheap one-time render on reveal, after which
// the existing WORKSPACE_LAYER_REVEAL_EVENT re-fits their terminals.
export const WORKSPACE_LAYOUT_WARM_HIDDEN_LIMIT = 3

export type WorkspaceLayoutRetentionReason = 'active' | 'busy' | 'recent-inactive'

type WorkspaceLayoutEvictionReason = 'not-visible' | 'inactive-limit' | 'busy-limit' | 'expired'

type Decision<Reason> = { workspaceId: string; reason: Reason; busy: boolean }

type WorkspaceLayoutRetentionResult = {
  retainedWorkspaceIds: string[]
  retained: Decision<WorkspaceLayoutRetentionReason>[]
  evicted: Decision<WorkspaceLayoutEvictionReason>[]
}

type WorkspaceLayoutRetentionInput = {
  visibleWorkspaceIds: string[]
  activeWorkspaceId: string | null
  mountedWorkspaceIds: string[]
  busyWorkspaceIds: Set<string>
  lastFocusedAtByWorkspaceId: Record<string, number>
  now: number
  idleUnloadMs: number
  /** How many idle layouts that hold a terminal stay mounted. */
  inactiveLimit: number
  busyLimit: number
  /** The layouts that hold a terminal: a terminal agent, or a shell. All of them when absent. */
  terminalWorkspaceIds?: ReadonlySet<string>
  /** How many idle layouts stay mounted in all; `inactiveLimit` when absent. */
  idleChatLimit?: number
}

/**
 * Which mounted layouts stay mounted, and why each of the others goes: the
 * active one always, then the busy ones up to their cap whatever their age,
 * then the idle ones up to theirs until they expire. Each cap keeps the most
 * recently focused.
 */
export function computeRetainedWorkspaceLayoutIds(
  input: WorkspaceLayoutRetentionInput,
): WorkspaceLayoutRetentionResult {
  const visible = new Set(input.visibleWorkspaceIds)
  const active = input.activeWorkspaceId && visible.has(input.activeWorkspaceId) ? input.activeWorkspaceId : null
  const focusedAt = (workspaceId: string) => input.lastFocusedAtByWorkspaceId[workspaceId] ?? 0
  const retained: WorkspaceLayoutRetentionResult['retained'] = []
  const evicted: WorkspaceLayoutRetentionResult['evicted'] = []
  const keep = (workspaceId: string, reason: WorkspaceLayoutRetentionReason) =>
    retained.push({ workspaceId, reason, busy: input.busyWorkspaceIds.has(workspaceId) })
  const evict = (workspaceId: string, reason: WorkspaceLayoutEvictionReason) =>
    evicted.push({ workspaceId, reason, busy: input.busyWorkspaceIds.has(workspaceId) })

  if (active) keep(active, 'active')

  // A layout that holds a terminal counts against both idle caps, a chat
  // without one against the overall cap only.
  const idleLimit = input.idleChatLimit ?? input.inactiveLimit
  let busyKept = 0
  let idleKept = 0
  let terminalsKept = 0
  const newestFirst = input.mountedWorkspaceIds
    .filter((workspaceId) => workspaceId !== active)
    .sort((first, second) => focusedAt(second) - focusedAt(first))
  for (const workspaceId of newestFirst) {
    if (!visible.has(workspaceId)) {
      evict(workspaceId, 'not-visible')
    } else if (input.busyWorkspaceIds.has(workspaceId)) {
      if (busyKept >= input.busyLimit) evict(workspaceId, 'busy-limit')
      else {
        busyKept += 1
        keep(workspaceId, 'busy')
      }
    } else if (input.now - focusedAt(workspaceId) >= input.idleUnloadMs) {
      evict(workspaceId, 'expired')
    } else {
      const holdsTerminal = input.terminalWorkspaceIds?.has(workspaceId) ?? true
      if (idleKept >= idleLimit || (holdsTerminal && terminalsKept >= input.inactiveLimit)) {
        evict(workspaceId, 'inactive-limit')
      } else {
        idleKept += 1
        if (holdsTerminal) terminalsKept += 1
        keep(workspaceId, 'recent-inactive')
      }
    }
  }

  const retainedIds = new Set(retained.map((decision) => decision.workspaceId))
  return {
    retainedWorkspaceIds: input.visibleWorkspaceIds.filter((workspaceId) => retainedIds.has(workspaceId)),
    retained,
    evicted,
  }
}

/**
 * The workspace layers a window draws, and which of the hidden ones are warm.
 *
 * Drawn: the active layer, every retained one, and every chat starting in the
 * background (⌘⏎ from New chat, `newChatStay.ts`), which is never the active
 * layer and has to be mounted for the agent its view starts to start.
 *
 * Warm layers stay fully composited behind the active one so switching back
 * to a recently-used workspace is instant. Everything beyond the warm set is
 * kept mounted but rendered with `content-visibility: hidden`, so the
 * compositor skips its per-frame work (the scroll-jank fix). Warm = the
 * most-recently-focused inactive layers, ranked by the same last-focused clock
 * the retention policy uses, and on top of those every chat starting a
 * terminal agent in the background: laid out, so the agent measures the size
 * it starts at. A chat starting a conversation agent needs only to be mounted
 * (its view starts the agent) and is not warm, so ⌘⏎ pressed many times over
 * does not add as many composited layers.
 */
export function workspaceLayers(input: {
  visibleWorkspaceIds: readonly string[]
  activeWorkspaceId: string | null
  mountedWorkspaceIds: readonly string[]
  startingWorkspaceIds: readonly string[]
  /** Whether a chat starting in the background starts a terminal agent, which has to be laid out to size itself. */
  startsTerminalAgent: (workspaceId: string) => boolean
  lastFocusedAtByWorkspaceId: Readonly<Record<string, number>>
  warmLimit: number
}): { rendered: string[]; warm: Set<string> } {
  const rendered = input.visibleWorkspaceIds.filter(
    (workspaceId) =>
      workspaceId === input.activeWorkspaceId ||
      input.mountedWorkspaceIds.includes(workspaceId) ||
      input.startingWorkspaceIds.includes(workspaceId),
  )
  const hidden = rendered.filter((workspaceId) => workspaceId !== input.activeWorkspaceId)
  const lastFocusedAt = input.lastFocusedAtByWorkspaceId
  const recent = [...hidden]
    .sort((a, b) => (lastFocusedAt[b] ?? 0) - (lastFocusedAt[a] ?? 0))
    .slice(0, Math.max(0, input.warmLimit))
  const starting = hidden.filter(
    (workspaceId) => input.startingWorkspaceIds.includes(workspaceId) && input.startsTerminalAgent(workspaceId),
  )
  return { rendered, warm: new Set([...recent, ...starting]) }
}

/**
 * Which layers retention weighs, and which of them are busy: every chat the
 * window holds, its records' and the views no record here stands for
 * (another machine's chats, opened by their address, `layerIdOfChatView`).
 * A layer is busy while its record says so, a live terminal or a chat turn
 * runs in it, a browser tab is open in it, it is starting in the background,
 * or (a chat no record keeps) its machine lists it as working.
 */
export function layerRetentionInputs(input: {
  recordIds: readonly string[]
  viewOnlyLayerIds: readonly string[]
  /** Records whose own activity is not idle. */
  activeRecordIds: Iterable<string>
  /** Layers whose view holds a browser tab. */
  browserLayerIds: Iterable<string>
  /** Layers with a live terminal or a running chat turn. */
  sessionLayerIds: Iterable<string>
  /** Layers no record keeps whose machine lists them as working. */
  workingLayerIds: Iterable<string>
  startingIds: Iterable<string>
}): { visibleWorkspaceIds: string[]; busyWorkspaceIds: Set<string> } {
  const visibleWorkspaceIds = [...input.recordIds, ...input.viewOnlyLayerIds]
  const visible = new Set(visibleWorkspaceIds)
  const busyWorkspaceIds = new Set<string>(input.activeRecordIds)
  for (const id of input.browserLayerIds) if (visible.has(id)) busyWorkspaceIds.add(id)
  for (const id of input.sessionLayerIds) busyWorkspaceIds.add(id)
  for (const id of input.workingLayerIds) if (visible.has(id)) busyWorkspaceIds.add(id)
  for (const id of input.startingIds) busyWorkspaceIds.add(id)
  return { visibleWorkspaceIds, busyWorkspaceIds }
}

/**
 * The layers that hold a terminal, which the idle cap counts apart from chats:
 * a terminal agent's layer, and any layer a terminal session runs or ran in
 * (a shell beside a chat). A record whose agents are not known yet is taken to
 * hold one, so a layout is never kept as a chat on a guess. A layer that no
 * record stands for is another machine's chat, and holds none.
 */
export function layersHoldingTerminals(input: {
  records: readonly { id: string; agentRuntimeKinds: readonly string[] }[]
  terminalSessionLayerIds: Iterable<string>
}): Set<string> {
  const holding = new Set<string>(input.terminalSessionLayerIds)
  for (const record of input.records)
    if (record.agentRuntimeKinds.length === 0 || record.agentRuntimeKinds.includes('terminal')) holding.add(record.id)
  return holding
}
