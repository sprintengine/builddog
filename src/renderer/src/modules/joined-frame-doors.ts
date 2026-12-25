import { useSyncExternalStore } from 'react'

import type { ExtensionDoorNavEventName, ExtensionDoorNavEvents } from '../../../../packages/extension-sdk/src/door-nav'
import {
  createJoinedFrameDoor,
  type JoinedFrameDelivery,
  type JoinedFrameDoor,
} from '../../../../packages/surface-reader/src/frame-door'
import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import { copy } from '../../../shared/copy'
import { currentEnvironments } from '../hooks/useEnvironments'
import { holdEnvironmentStudio, WINDOW_STUDIO_ROUTE } from '../studio/environmentStudio'
import { windowStudioClient } from '../studio/windowStudioClient'
import { attachDoorNavFrame, chooseDoorNavMenu, pressDoorNavCreate, pressDoorNavRow, setDoorNav } from './door-nav'
import { getDoorServers, getServersWithoutDoor, subscribeDoorServers } from './door-servers'

// The frame doors that the window shows once, joined from every server that it
// reaches and that has the extension, for a door whose worker sets its sidebar
// list (`"sidebarFromWorker": true`,
// docs/decisions/0002-one-door-for-each-extension.md). machine-doors.tsx says
// which doors these are (`setJoinedFrameDoors`), whether the window's own
// server has each, and the other servers that have it (door-servers.ts).
//
// For each door, the window follows every server's list as its worker set it
// (`extension.doorNav`), and the join (packages/surface-reader/src/frame-door.ts)
// makes one list of them, which the window's store of door lists keeps under
// the door's surface id (door-nav.ts). So the sidebar and the rail's pop-out
// draw it as they draw any door's list, before any page has loaded.
//
// What the person does with the list goes to the join, which answers which
// server's page hears it. That page is the one that the door draws
// (JoinedFrameDoor.tsx), and it hears the press through the store, under an
// id of its own for each server (`joinedFrameNavId`), so a press waits there
// while the page loads. A page that says which row it shows is followed
// (`followJoinedFrame`).
//
// A door is followed for as long as it is on the rail, so that its list is
// whole while the door is closed too.

/** Whether a door is a frame door whose worker sets its sidebar list, which the window joins across servers. */
export function joinsFrameDoor(door: { ui?: string; sidebar?: boolean; sidebarFromWorker?: boolean }): boolean {
  return door.ui !== 'surface' && door.sidebar === true && door.sidebarFromWorker === true
}

/** One door that the window joins: its surface id, its extension and door, and whether the window's own server has it. */
export type JoinedFrameDoorSpec = { surfaceId: string; extensionId: string; doorId: string; own: boolean }

/** The server whose page a joined door draws: its route, its name, and whether it is the window's own. */
export type JoinedFrameShown = { route: string; name: string; own: boolean }

type Followed = { stop: () => void }

type Joined = {
  spec: JoinedFrameDoorSpec
  join: JoinedFrameDoor
  servers: Map<string, { name: string; own: boolean; followed: Followed }>
  shown: JoinedFrameShown | null
  stop: () => void
}

const doors = new Map<string, Joined>()
const listeners = new Set<() => void>()

function changed(): void {
  for (const listener of [...listeners]) listener()
}

/** What the window's own server is called in a joined door's sidebar. */
export function ownServerName(): string {
  const own = currentEnvironments().find((entry) => entry.routes[0]?.kind === 'local')
  return own?.displayName ?? copy.extensions.surfaceDoor.thisComputer
}

/** The id that the page of one server of a joined door hears the list by, in the window's store of door lists. */
export function joinedFrameNavId(surfaceId: string, route: string): string {
  return `${surfaceId}\n${route}`
}

/** Follow one server's list for a door, as its worker sets it. Returns the stop. */
function followList(
  route: string,
  name: string,
  spec: JoinedFrameDoorSpec,
  heard: (nav: Parameters<JoinedFrameDoor['setList']>[1]) => void,
): Followed {
  let ended = false
  let unsubscribe: (() => void) | null = null
  const subscribe = (studio: StudioClient): void => {
    if (ended) return
    unsubscribe = studio.subscribe(
      'extension.doorNav',
      { moduleId: spec.extensionId, doorId: spec.doorId },
      { onPayload: (payload) => heard(payload.nav) },
    )
  }
  const warn = (error: unknown): void =>
    console.warn(`[extensions] the list of ${spec.extensionId} door ${spec.doorId} on ${name}: ${String(error)}`)
  if (route === WINDOW_STUDIO_ROUTE) {
    windowStudioClient().then(subscribe, warn)
    return {
      stop: () => {
        ended = true
        unsubscribe?.()
      },
    }
  }
  const hold = holdEnvironmentStudio({ route, name })
  hold.client.then(subscribe, warn)
  return {
    stop: () => {
      ended = true
      unsubscribe?.()
      hold.release()
    },
  }
}

/** Tell one server's page what the person did with the joined list. */
function deliver(surfaceId: string, delivery: JoinedFrameDelivery): void {
  const id = joinedFrameNavId(surfaceId, delivery.key)
  if (delivery.event === 'nav.select')
    pressDoorNavRow(id, (delivery.payload as ExtensionDoorNavEvents['nav.select']).id)
  else if (delivery.event === 'nav.create') pressDoorNavCreate(id)
  else {
    const { id: row, action } = delivery.payload as ExtensionDoorNavEvents['nav.menu']
    chooseDoorNavMenu(id, row, action)
  }
}

function start(spec: JoinedFrameDoorSpec): Joined {
  const join = createJoinedFrameDoor({
    onMachine: (label, machine) => copy.modules.machineDoors.onMachine(label, machine),
  })
  const joined: Joined = { spec, join, servers: new Map(), shown: null, stop: () => undefined }
  const sync = (): void => {
    const wanted = [
      ...(spec.own ? [{ route: WINDOW_STUDIO_ROUTE, name: ownServerName(), own: true }] : []),
      ...getDoorServers(spec.extensionId, spec.doorId).map((server) => ({
        route: server.route,
        name: server.name,
        own: false,
      })),
    ]
    for (const [route, held] of [...joined.servers]) {
      if (wanted.some((each) => each.route === route && each.name === held.name)) continue
      held.followed.stop()
      joined.servers.delete(route)
    }
    for (const server of wanted) {
      if (joined.servers.has(server.route)) continue
      joined.servers.set(server.route, {
        name: server.name,
        own: server.own,
        followed: followList(server.route, server.name, spec, (nav) => join.setList(server.route, nav)),
      })
    }
    join.setServers(
      wanted.map((server) => ({ key: server.route, name: server.name, own: server.own })),
      getServersWithoutDoor(spec.extensionId, spec.doorId),
    )
  }
  const publish = (): void => {
    const { nav, shown } = join.state()
    if (nav) setDoorNav(spec.surfaceId, nav)
    const held = shown === null ? undefined : joined.servers.get(shown)
    const next = shown !== null && held ? { route: shown, name: held.name, own: held.own } : null
    if (JSON.stringify(next) !== JSON.stringify(joined.shown)) {
      joined.shown = next
      changed()
    }
  }
  const stopJoin = join.subscribe(publish)
  const stopServers = subscribeDoorServers(sync)
  // The window's store hands the join what the person did with the list, and what waited there for it.
  const detach = attachDoorNavFrame(
    spec.surfaceId,
    <E extends ExtensionDoorNavEventName>(event: E, payload: ExtensionDoorNavEvents[E]) => {
      for (const delivery of join.use(event, payload)) deliver(spec.surfaceId, delivery)
    },
  )
  joined.stop = () => {
    stopJoin()
    stopServers()
    detach()
    for (const held of joined.servers.values()) held.followed.stop()
    joined.servers.clear()
  }
  sync()
  return joined
}

/** The doors that the window joins now. One that is no longer here stops being followed; its last list stays stored. */
export function setJoinedFrameDoors(specs: readonly JoinedFrameDoorSpec[]): void {
  let moved = false
  for (const [surfaceId, joined] of [...doors]) {
    const wanted = specs.find((spec) => spec.surfaceId === surfaceId)
    if (wanted && JSON.stringify(wanted) === JSON.stringify(joined.spec)) continue
    joined.stop()
    doors.delete(surfaceId)
    moved = true
  }
  for (const spec of specs) {
    if (doors.has(spec.surfaceId)) continue
    doors.set(spec.surfaceId, start(spec))
    moved = true
  }
  if (moved) changed()
}

/** A joined door's page said which row it shows, or none: the join follows it on that page's server. */
export function followJoinedFrame(surfaceId: string, route: string, selected: string | null): void {
  doors.get(surfaceId)?.join.follow(route, selected)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The row that is chosen on one server's page of a joined door, which a page of that server drawn again is told first. */
export function joinedFrameChosen(surfaceId: string, route: string): string | null {
  return doors.get(surfaceId)?.join.chosen(route) ?? null
}

/** The server whose page a joined door draws now, or null while none is here. */
export function joinedFrameShown(surfaceId: string): JoinedFrameShown | null {
  return doors.get(surfaceId)?.shown ?? null
}

/** The server whose page a joined door draws, as a React hook. */
export function useJoinedFrameDoor(surfaceId: string): JoinedFrameShown | null {
  const read = (): JoinedFrameShown | null => joinedFrameShown(surfaceId)
  return useSyncExternalStore(subscribe, read, read)
}

/** For tests: stop following every door. */
export function resetJoinedFrameDoors(): void {
  setJoinedFrameDoors([])
}
