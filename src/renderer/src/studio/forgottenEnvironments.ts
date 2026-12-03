import { parseChatAddress } from '../../../../packages/studio-protocol/src/environment'

// The machines the person removed from this computer (an SSH machine
// forgotten, a container deleted, a desktop unpaired), each with when. Kept in
// the window's storage, which every window of this app shares, so a write in
// one window is refused in all of them the moment the removal is recorded:
// a pane of a forgotten machine's chat closing late, in any window, does not
// write its draft back. A machine is let back in only by itself: a list of its
// chats asked for after it was removed (`rememberEnvironment`), so a slow or
// partial environment list never decides anything here.

export const FORGOTTEN_ENVIRONMENTS_KEY = 'sprintengine-forgotten-environments'

type Forgotten = Record<string, number>

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : (window.localStorage ?? null)
  } catch {
    // A sandboxed or storage-disabled context throws on the accessor itself.
    return null
  }
}

/** The environments removed, by when; an unreadable record reads as none. */
export function forgottenEnvironments(): Forgotten {
  const raw = storage()?.getItem(FORGOTTEN_ENVIRONMENTS_KEY)
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const forgotten: Forgotten = {}
    for (const [id, at] of Object.entries(parsed)) if (typeof at === 'number') forgotten[id] = at
    return forgotten
  } catch {
    return {}
  }
}

function write(forgotten: Forgotten): void {
  try {
    storage()?.setItem(FORGOTTEN_ENVIRONMENTS_KEY, JSON.stringify(forgotten))
  } catch {
    // A full store cannot record the removal; what was cleared is still gone.
  }
}

/** Record environments as removed, now. */
export function markEnvironmentsForgotten(environmentIds: Iterable<string>, at: number): void {
  const forgotten = forgottenEnvironments()
  for (const id of environmentIds) forgotten[id] = at
  write(forgotten)
}

// The removals this computer's windows have let go of, by Studio and when
// the removal was. Unlike the record above it stays when the machine is let
// back in, so a removal the Studio still keeps (`removedEnvironments` in its
// snapshot) is applied once, never again over what came after it.
export const APPLIED_REMOVALS_KEY = 'sprintengine-applied-removals'

/** How long an applied removal is remembered: as long as the Studio keeps the removal itself. */
const APPLIED_REMOVAL_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** When each Studio's latest removal this computer applied was; an unreadable record reads as none. */
export function appliedRemovals(): Record<string, number> {
  const raw = storage()?.getItem(APPLIED_REMOVALS_KEY)
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const applied: Record<string, number> = {}
    for (const [id, at] of Object.entries(parsed)) if (typeof at === 'number') applied[id] = at
    return applied
  } catch {
    return {}
  }
}

/** Record removals as applied here, and let go of the ones past the bound. */
export function markRemovalsApplied(environmentIds: Iterable<string>, at: number, now = Date.now()): void {
  const applied = appliedRemovals()
  for (const id of environmentIds) applied[id] = Math.max(applied[id] ?? 0, at)
  for (const [id, when] of Object.entries(applied)) if (when < now - APPLIED_REMOVAL_TTL_MS) delete applied[id]
  try {
    storage()?.setItem(APPLIED_REMOVALS_KEY, JSON.stringify(applied))
  } catch {
    // A full store: the removal may be applied again, which clears nothing new.
  }
}

/** Let an environment back in: a list of its chats asked for after its removal answered. */
export function rememberEnvironment(environmentId: string, askedAt: number): void {
  const forgotten = forgottenEnvironments()
  const at = forgotten[environmentId]
  if (at === undefined || at >= askedAt) return
  delete forgotten[environmentId]
  write(forgotten)
}

/**
 * Whether a key a chat's memory is filed under (`chatMemoryKey`: its address,
 * then its agent) is a removed machine's chat's.
 */
export function isForgottenChatKey(key: string, forgotten: Record<string, number> = forgottenEnvironments()): boolean {
  let parsed: unknown
  try {
    parsed = JSON.parse(key)
  } catch {
    return false
  }
  const environmentId = Array.isArray(parsed) ? parseChatAddress(parsed[0])?.environmentId : undefined
  return environmentId !== undefined && forgotten[environmentId] !== undefined
}

/** Whether a chat, by its address, is one of a removed machine's; nothing is written for one. */
export function isForgottenChat(address: string): boolean {
  const environmentId = parseChatAddress(address)?.environmentId
  return environmentId !== undefined && forgottenEnvironments()[environmentId] !== undefined
}
