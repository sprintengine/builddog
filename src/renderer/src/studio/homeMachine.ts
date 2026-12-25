import {
  STUDIO_HOME_MACHINE_CAPABILITY,
  studioGrantAllows,
  type HomeMachineReplaced,
  type HomeMachineState,
} from '../../../../packages/studio-protocol/src/public'
import { formatEnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import type { EnvironmentEntry } from '../../../shared/environments'
import {
  environmentCommandId,
  environmentRouteAvailable,
  followEnvironmentStudio,
  withEnvironmentStudio,
  WINDOW_STUDIO_ROUTE,
  type EnvironmentTarget,
} from './environmentStudio'

// The home machine as one desktop knows it (docs/design/home-machine.md): this
// window's own, or a paired one over the window's connection to it. Only the
// owner reads it, so a desktop that is someone else's says nothing.

/** What a desktop says of the home machine, or that its BuildDog is too old to say. */
export type HomeMachineAnswer = { needsUpdate: true } | { needsUpdate?: undefined; state: HomeMachineState }

/** This window's own desktop, as it is asked. */
export const OWN_DESKTOP: EnvironmentTarget = { route: WINDOW_STUDIO_ROUTE, name: 'BuildDog' }

const nothing = () => undefined

/** Follow what a desktop says of the home machine, read again each time that its connection is back. */
export function followHomeMachine(target: EnvironmentTarget, deliver: (answer: HomeMachineAnswer) => void): () => void {
  if (!environmentRouteAvailable(target.route)) return nothing
  return followEnvironmentStudio(target, (client, hold) => {
    if (!studioGrantAllows(client.grant, 'homeMachine.state')) return nothing
    if (!client.supports(STUDIO_HOME_MACHINE_CAPABILITY)) {
      deliver({ needsUpdate: true })
      return nothing
    }
    let live = true
    // Each push and each read is newer than every read that was asked for before it.
    let latest = 0
    const read = () => {
      const asked = ++latest
      client.request('homeMachine.state', {}).then((state) => {
        if (live && asked === latest) deliver({ state })
      }, nothing)
    }
    const stop = client.subscribe(
      'homeMachine.changed',
      {},
      {
        onPayload: (state) => {
          latest += 1
          if (live) deliver({ state })
        },
      },
    )
    const unwatch = hold.onState((state) => {
      if (state === 'open') read()
    })
    read()
    return () => {
      live = false
      stop()
      unwatch()
    }
  })
}

/** Hear each sync on a desktop that wrote over something there. */
export function followHomeMachineReplaced(
  target: EnvironmentTarget,
  deliver: (replaced: HomeMachineReplaced) => void,
): () => void {
  if (!environmentRouteAvailable(target.route)) return nothing
  return followEnvironmentStudio(target, (client) =>
    studioGrantAllows(client.grant, 'homeMachine.state') && client.supports(STUDIO_HOME_MACHINE_CAPABILITY)
      ? client.subscribe('homeMachine.replaced', {}, { onPayload: deliver })
      : nothing,
  )
}

/** Choose the home machine, from the ones that this window's own desktop offers. */
export function chooseHomeMachine(environmentId: HomeMachineState['candidates'][number]['environmentId']) {
  const commandId = environmentCommandId()
  return withEnvironmentStudio(OWN_DESKTOP, (client) =>
    client.request('homeMachine.choose', { commandId, environmentId }),
  )
}

/** Whether a desktop shares settings with the home machine, or keeps its own. */
export function setDesktopTakesPart(target: EnvironmentTarget, takesPart: boolean): Promise<HomeMachineState> {
  const commandId = environmentCommandId()
  return withEnvironmentStudio(target, (client) => client.request('homeMachine.setTakesPart', { commandId, takesPart }))
}

/** The pairing that a desktop of the owner's own is asked by, or null for any other kind of machine. */
export function pairedDesktopTarget(entry: EnvironmentEntry): EnvironmentTarget | null {
  const route = entry.routes.find((candidate) => candidate.kind === 'tailnet')
  if (!route || entry.guest || entry.routes.some((candidate) => candidate.kind === 'local')) return null
  return { route: formatEnvironmentRoute(route), name: entry.displayName }
}
