import { useSyncExternalStore } from 'react'

import { RESIDENT_CHOICES } from '../../../../shared/resident-drawing'
import { copy } from '../../../../shared/copy'
import { residentOfChat } from '../../studio/residents'

// Where the Dog bots page is: which agent, making one, or changing one. It is
// kept for this session of the window, so leaving the page and coming back
// shows what was there. An agent is named with the route of the desktop that
// keeps it, since two desktops can both have agents.

export type ResidentsPlace =
  // `routines`: its routines were asked for with it. The page opens them and takes the ask away.
  | { kind: 'resident'; route: string; id: string; routines?: true }
  | { kind: 'edit'; route: string; id: string }
  | { kind: 'new' }

let place: ResidentsPlace | null = null
const listeners = new Set<() => void>()

export function goToResidentsPlace(next: ResidentsPlace | null): void {
  place = next
  for (const listener of [...listeners]) listener()
}

/**
 * Go to the agent whose chat a link names. False for a link to any other chat.
 * The caller then shows the page.
 */
export function goToResidentOfLink(link: { environmentId: string | null; chatId: string }): boolean {
  const resident = residentOfChat(link)
  if (resident) goToResidentsPlace({ kind: 'resident', ...resident })
  return resident !== null
}

/** Where the page is, or null before anything was picked. */
export function useResidentsPlace(): ResidentsPlace | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => place,
  )
}

export type ResidentPart = keyof typeof RESIDENT_CHOICES

/** What a choice is called, by its id; the id itself for one that has no name here. */
export function choiceName(id: string): string {
  const names: Record<string, string> = copy.residents.choiceNames
  return names[id] ?? id
}
