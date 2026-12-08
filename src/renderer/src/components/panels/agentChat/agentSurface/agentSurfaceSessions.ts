import type { StudioAgentSurfaceState } from '../../../../../../../packages/studio-protocol/src/public'
import type { SurfacePanelSession } from '../../../extensions/surfaces/surfacePanelSession'

// The sessions of the surfaces that a chat view draws, kept outside the
// transcript's rows: the transcript unmounts a row that scrolls out of view,
// and what the person typed into a surface lives in its session. A session
// lasts until the chat's view closes (`closeAgentSurfaces`, from the view's
// link context).

/** What the card draws beside the session's tree. */
export type AgentSurfaceExtra = { surface: StudioAgentSurfaceState | null; canPress: boolean; stopped: string | null }

export type AgentSurfaceHeld = {
  session: SurfacePanelSession
  read(): AgentSurfaceExtra
  subscribe(listener: () => void): () => void
}

const held = new Map<string, { viewKey: string; value: AgentSurfaceHeld }>()

/** The view's session for a surface, made by `make` the first time; `make` is handed a way to change what the card reads. */
export function holdAgentSurface(
  viewKey: string,
  key: string,
  make: (set: (next: Partial<AgentSurfaceExtra>) => void) => SurfacePanelSession,
): AgentSurfaceHeld {
  const known = held.get(`${viewKey}\n${key}`)
  if (known) return known.value
  let extra: AgentSurfaceExtra = { surface: null, canPress: false, stopped: null }
  const listeners = new Set<() => void>()
  const set = (next: Partial<AgentSurfaceExtra>) => {
    extra = { ...extra, ...next }
    for (const listener of [...listeners]) listener()
  }
  const value: AgentSurfaceHeld = {
    session: make(set),
    read: () => extra,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  held.set(`${viewKey}\n${key}`, { viewKey, value })
  return value
}

/** The chat's view closed: its surfaces' sessions end with it. */
export function closeAgentSurfaces(viewKey: string): void {
  for (const [key, each] of held)
    if (each.viewKey === viewKey) {
      held.delete(key)
      each.value.session.close()
    }
}
