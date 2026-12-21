import { useSyncExternalStore } from 'react'

import type { WorkspaceId } from '../../../../../shared/workspace'

// The Diff tab's count, the files its viewer lists, as the viewer reports it
// while it is mounted. The viewer is in the workspace's pane and the tab that
// shows the count is in the layout, so the count is kept here between them.

const counts = new Map<WorkspaceId, number | null>()
const listeners = new Set<() => void>()

export function setPaneDiffCount(workspaceId: WorkspaceId, count: number | null): void {
  if ((counts.get(workspaceId) ?? null) === count) return
  counts.set(workspaceId, count)
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function usePaneDiffCount(workspaceId: WorkspaceId): number | null {
  return useSyncExternalStore(subscribe, () => counts.get(workspaceId) ?? null)
}
