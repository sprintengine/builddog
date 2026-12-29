import { createContext, useSyncExternalStore } from 'react'

import type { RemoteSessionOpenSpec } from '../workspace/otherMachines/remoteSessionsModel'

// Where the Projects page is: making one, changing one, or a project that
// nothing was said in yet. A project with a chat has no page of its own, since
// its chat opens like any other. The place is kept for this session of the
// window. A project is named with the route of the machine that keeps it, since
// two machines can both have projects.

export type ProjectsPlace = { kind: 'new' } | { kind: 'project' | 'edit'; route: string; id: string }

let place: ProjectsPlace | null = null
let inPlace = false
const listeners = new Set<() => void>()

/**
 * The caller then shows the page. `inPlace` for a step that finished the page
 * before it, as a project that was just made: Back then passes over the form
 * that made it.
 */
export function goToProjectsPlace(next: ProjectsPlace | null, step: { inPlace?: true } = {}): void {
  place = next
  inPlace = step.inPlace === true
  for (const listener of [...listeners]) listener()
}

/** Whether the last step takes the place of the one before it in the window's history. */
export const projectsPlaceMovedInPlace = (): boolean => inPlace

/** A place as an entry of the window's history names it, so that Back returns to that one. */
export function projectsPlaceView(at: ProjectsPlace | null): string | null {
  return at && JSON.stringify(at.kind === 'new' ? [at.kind] : [at.kind, at.route, at.id])
}

export function projectsPlaceOfView(view: string | undefined): ProjectsPlace | null {
  if (!view) return null
  const [kind, route, id] = JSON.parse(view) as [ProjectsPlace['kind'], string, string]
  return kind === 'new' ? { kind } : { kind, route, id }
}

/**
 * Whether Back or Forward has something to show there: a project that was
 * deleted has no page, and one whose chat has started is its chat.
 */
export function projectsPlaceStands(
  at: ProjectsPlace | null,
  projects: readonly { route: string; id: string; chatId?: string }[],
): boolean {
  if (!at) return false
  if (at.kind === 'new') return true
  const project = projects.find((each) => each.route === at.route && each.id === at.id)
  return project !== undefined && (at.kind === 'edit' || project.chatId === undefined)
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
