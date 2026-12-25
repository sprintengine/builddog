import { useEffect, useState } from 'react'

import { askEnvironment, environmentStudioOutdated, WINDOW_STUDIO_ROUTE } from './environmentStudio'
import { useManagedPolicy, welcomeManagedPolicy, type WindowManagedPolicy } from './managedPolicy'

// The policy that each machine's welcome last said, so that a picker that
// opens again on a machine does not first offer what its policy refuses.
const lastSaid = new Map<string, WindowManagedPolicy | null>()

/**
 * The managed policy of the machine that an agent will run on: this window's
 * own Studio for no route, else the one that the route `machine` reaches. Null until that
 * machine answers, and when it does not answer.
 */
export function useMachineManagedPolicy(machine: string | null, name: string): WindowManagedPolicy | null {
  const route = machine === WINDOW_STUDIO_ROUTE ? null : machine
  const own = useManagedPolicy()
  const [said, setSaid] = useState<{ route: string; managed: WindowManagedPolicy | null } | null>(null)
  useEffect(() => {
    if (!route) return
    let cancelled = false
    void askEnvironment(
      { route, name },
      null,
      (called) => ({ code: 'outdated', message: environmentStudioOutdated(called) }),
      async (client) => welcomeManagedPolicy(client.welcome),
    ).then((answer) => {
      if (!answer.ok) return
      lastSaid.set(route, answer.value)
      if (!cancelled) setSaid({ route, managed: answer.value })
    })
    return () => {
      cancelled = true
    }
  }, [route, name])
  if (!route) return own
  return said?.route === route ? said.managed : (lastSaid.get(route) ?? null)
}
