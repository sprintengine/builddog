import { createContext, useSyncExternalStore } from 'react'

import type { RemoteSessionOpenSpec } from '../workspace/otherMachines/remoteSessionsModel'

// Where the Projects page is: making one, changing one, or a project that
// nothing was said in yet. A project with a chat has no page of its own, since
// its chat opens like any other. The place is kept for this session of the
// window. A project is named with the route of the machine that keeps it, since
// two machines can both have projects.

export type ProjectsPlace = { kind: 'new' } | { kind: 'project' | 'edit'; route: string; id: string }

let place: ProjectsPlace | null = null
const listeners = new Set<() => void>()

/** The caller then shows the page. */
export function goToProjectsPlace(next: ProjectsPlace | null): void {
  place = next
  for (const listener of [...listeners]) listener()
}

/** Where the page is, or null before anything was picked, as in a window that was just opened. */
export function useProjectsPlace(): ProjectsPlace | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => place,
  )
}

/** What the page asks of the window around it. */
export type ProjectsOpeners = {
  /** Close the page and bring a project's chat to the front. Resolves once it is there, or with false. */
  openChat: (chat: RemoteSessionOpenSpec) => Promise<boolean>
  /** Close the page, back to what was behind it. */
  leave: () => void
}

export const ProjectsOpenersContext = createContext<ProjectsOpeners | null>(null)
