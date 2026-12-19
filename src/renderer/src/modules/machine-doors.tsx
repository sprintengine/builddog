import { useEffect, useState, type ReactElement } from 'react'

import { formatEnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import type {
  CapabilityManifest,
  ExtensionContributions,
  ExtensionContributionsResult,
  ExtensionDoorContributionView,
} from '../../../../packages/studio-protocol/src/extensions-types'
import type { EnvironmentEntry } from '../../../shared/environments'
import { copy } from '../../../shared/copy'
import { machineNameOf, resolveMachineIdentity, type MachineMarkSettings } from '../../../shared/machine-identity'
import { extensionSurfaceId } from '../../../shared/modules/extension-ids'
import { clientSupports } from '../clientCapabilities'
import { ExtensionDoorPage } from '../components/extensions/ExtensionDoorPage'
import { ExtensionSurfaceMount, type MachineSurface } from '../components/extensions/ExtensionSurfaceMount'
import { SurfaceDoorPane } from '../components/extensions/surfaces/SurfaceDoorPane'
import { followMachineContributions } from '../components/extensions/surfaces/machinePanelRows'
import { currentEnvironments, watchEnvironments } from '../hooks/useEnvironments'
import { doorServersKey, setDoorServers, type DoorServer } from './door-servers'
import { getExtensionSurface, subscribeExtensionSurfaces } from './extension-surfaces'
import { holdEnvironmentStudio, type EnvironmentTarget } from '../studio/environmentStudio'
import { holdMachineFrameStudio } from '../studio/extensionFrameStudio'
import { useWorkspaceStore } from '../store/workspaceStore'
import { extensionGlyph } from './extension-glyphs'
import { extensionRailIcon, type RailIconReader } from './extension-rail-icons'
import type { RendererKernel } from './renderer-host'

// The doors of the extensions that the other servers which this window
// reaches have installed: a paired desktop, this desktop's WSL distributions
// and SSH machines, and a paired desktop's WSL distributions and SSH machines,
// which that desktop carries this window to (`relay:` routes).
//
// Every server hosts its own extensions: the worker runs there, and the
// server sends what its doors draw. The window shows one door for each
// extension, merged from every server that has it
// (docs/decisions/0002-one-door-for-each-extension.md). Here the window
// follows each of those servers' extensions, over the connection that it
// already holds to each (environmentStudio.ts), and keeps the list of servers
// that have each surface door (door-servers.ts). The door's pane
// (SurfaceDoorPane.tsx) reads that list and draws the door through the merge
// layer, beside the window's own server's copy.
//
// - An extension that this window's own server has keeps its own door, under
//   its own module id: its pane adds the other servers.
// - An extension that only other servers have stands on the rail once, under
//   the module id `machine:<extension>`, with the doors of the first server
//   that has it.
// - A frame door is the extension's own page, which the window cannot merge.
//   Each server's frame door stands on the rail as a door of its own, named
//   for its machine ("Tasks on Ubuntu"), under a module id that names the
//   route, where the window stages another machine's frames.
//
// A chat container is left out, since it carries a copy of the desktop's own
// extensions, and so is a container made by hand on a paired desktop. A
// server is followed while it is up or reconnecting, so that a moment's
// reconnect does not take its doors away.

type DoorMachineState = EnvironmentEntry['connection']['state']

const FOLLOWED_STATES: ReadonlySet<DoorMachineState> = new Set<DoorMachineState>(['up', 'connecting'])

/**
 * The other servers whose doors this window shows, as the window reaches
 * each: the paired desktops where this one is the owner's own, this desktop's
 * WSL distributions and SSH machines, and a paired desktop's, through it. A
 * guest's desktop is someone else's machine, so its doors are not merged with
 * the owner's. In the window's own order. Each is named as the rest of the
 * window names it, and as the owner's other devices do: by the name that the
 * owner gave it (`marks`), else its own. A paired desktop's machine keeps the
 * name that the desktop sent with it.
 */
export function doorMachinesOf(
  environments: readonly EnvironmentEntry[],
  marks: MachineMarkSettings | null = null,
): EnvironmentTarget[] {
  const targets: EnvironmentTarget[] = []
  for (const entry of environments) {
    const best = entry.routes[0]
    if (!best || entry.chatContainer || entry.guest) continue
    const machine =
      best.kind === 'wsl' ||
      best.kind === 'ssh' ||
      best.kind === 'tailnet' ||
      (best.kind === 'relay' && entry.carriedMachine)
    if (!machine) continue
    if (!FOLLOWED_STATES.has(entry.connection.state)) continue
    targets.push({
      route: formatEnvironmentRoute(best),
      name: machineNameOf(resolveMachineIdentity(entry.machine, marks), entry.displayName),
    })
  }
  return targets
}

/** The module id that this window registers an extension under when only other servers have it. */
export function machineDoorModuleId(extensionId: string): string {
  return `machine:${extensionId}`
}

/** The module id of one server's frame doors, which cannot be merged. */
export function machineFrameModuleId(route: string, extensionId: string): string {
  return `machine:${route}:${extensionId}`
}

export type MachineDoorsDeps = {
  kernel: Pick<RendererKernel, 'hostFor' | 'forgetModule'>
  /** The manifests of the machines' extensions changed: the set that the window's enablement resolves. */
  changed: (manifests: CapabilityManifest[]) => void
  environments?: { current: () => readonly EnvironmentEntry[]; watch: (listener: () => void) => () => void }
  follow?: typeof followMachineContributions
  /** Whether this window draws frames from another machine (`extension-frame-staging`). */
  drawsFrames?: () => boolean
  /** Reads one glyph from a machine. */
  readContent?: (target: EnvironmentTarget) => RailIconReader
  /** Whether this window's own server has the extension's surface door, and word when that changes. */
  ownDoors?: { has: (extensionId: string, doorId: string) => boolean; watch: (listener: () => void) => () => void }
  /** The names that the owner gave the machines (`machineMarks`): a door is named again when one changes. */
  marks?: { current: () => MachineMarkSettings | null; watch: (listener: () => void) => () => void }
}

type Followed = { target: EnvironmentTarget; stop: () => void; contributions: ExtensionContributionsResult | null }

/** One registration on the rail: what it is, so that it is made again only when that changes. */
type Registered = { signature: string; manifest: CapabilityManifest }

/** Follow the other servers' doors for as long as the window lives. Returns what stops it. */
export function startMachineDoors(deps: MachineDoorsDeps): () => void {
  const { kernel, changed } = deps
  const environments = deps.environments ?? { current: currentEnvironments, watch: watchEnvironments }
  const follow = deps.follow ?? followMachineContributions
  const drawsFrames = deps.drawsFrames ?? (() => clientSupports('extension-frame-staging'))
  const readContent = deps.readContent ?? readMachineContent
  const marks = deps.marks ?? windowMachineMarks
  const ownDoors = deps.ownDoors ?? {
    has: (extensionId: string, doorId: string) => {
      const own = getExtensionSurface(extensionId, 'doors', doorId)
      return own !== undefined && own.contribution.ui === 'surface'
    },
    watch: subscribeExtensionSurfaces,
  }
  const followed = new Map<string, Followed>()
  const registered = new Map<string, Registered>()
  let published = ''

  /** Makes the rail and the list of door servers agree with what the followed servers have now. */
  const rebuild = (): void => {
    const wanted = new Map<string, { signature: string; register: () => CapabilityManifest | null }>()
    const doorServers = new Map<string, DoorServer[]>()
    // Each extension that only other servers have, with the first server that has it.
    const firstServer = new Map<string, { target: EnvironmentTarget; entry: ExtensionContributions }>()
    for (const { target, contributions } of followed.values()) {
      if (!contributions) continue
      for (const entry of contributions.extensions) {
        const doors = entry.extension.contributes.doors
        for (const door of doors) {
          if (door.ui !== 'surface') continue
          const key = doorServersKey(entry.id, door.id)
          doorServers.set(key, [...(doorServers.get(key) ?? []), { route: target.route, name: target.name, door }])
        }
        const surfaces = doors.filter((door) => door.ui === 'surface')
        if (
          surfaces.length > 0 &&
          !surfaces.some((door) => ownDoors.has(entry.id, door.id)) &&
          !firstServer.has(entry.id)
        )
          firstServer.set(entry.id, { target, entry })
        const frames = drawsFrames() ? doors.filter((door) => door.ui !== 'surface') : []
        if (frames.length > 0) {
          const moduleId = machineFrameModuleId(target.route, entry.id)
          wanted.set(moduleId, {
            signature: JSON.stringify([target.name, entry.revision ?? '', frames]),
            register: () => registerFrameDoors(kernel, moduleId, target, entry, frames, readContent),
          })
        }
      }
    }
    for (const [extensionId, { target, entry }] of firstServer) {
      const moduleId = machineDoorModuleId(extensionId)
      const doors = entry.extension.contributes.doors.filter((door) => door.ui === 'surface')
      wanted.set(moduleId, {
        signature: JSON.stringify([target.route, entry.revision ?? '', doors]),
        register: () => registerMergedDoors(kernel, moduleId, target, entry, doors, readContent),
      })
    }
    let moved = false
    for (const [moduleId, held] of [...registered]) {
      if (wanted.get(moduleId)?.signature === held.signature) continue
      kernel.forgetModule(moduleId)
      registered.delete(moduleId)
      moved = true
    }
    for (const [moduleId, want] of wanted) {
      if (registered.has(moduleId)) continue
      const manifest = want.register()
      if (manifest) registered.set(moduleId, { signature: want.signature, manifest })
      moved = true
    }
    setDoorServers(doorServers)
    const manifests = [...registered.values()].map((each) => each.manifest)
    const signature = JSON.stringify(manifests.map((manifest) => manifest.id))
    if (moved || signature !== published) {
      published = signature
      changed(manifests)
    }
  }

  const sync = (): void => {
    const wanted = new Map(
      doorMachinesOf(environments.current(), marks.current()).map((target) => [target.route, target]),
    )
    for (const [route, entry] of [...followed]) {
      if (wanted.get(route)?.name === entry.target.name) continue
      followed.delete(route)
      entry.stop()
    }
    // The window's order, so that the servers' items are joined in it.
    const order = [...wanted.keys()]
    for (const [route, target] of wanted) {
      if (followed.has(route)) continue
      const entry: Followed = { target, stop: () => undefined, contributions: null }
      followed.set(route, entry)
      entry.stop = follow(target, (contributions) => {
        if (followed.get(route) !== entry) return
        entry.contributions = contributions
        rebuild()
      })
    }
    const sorted = [...followed].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
    followed.clear()
    for (const [route, entry] of sorted) followed.set(route, entry)
    rebuild()
  }
  const unwatch = environments.watch(sync)
  const unwatchOwn = ownDoors.watch(rebuild)
  const unwatchMarks = marks.watch(sync)
  sync()
  return () => {
    unwatch()
    unwatchOwn()
    unwatchMarks()
    for (const entry of followed.values()) entry.stop()
    followed.clear()
    rebuild()
  }
}

/** The surface doors of an extension that only other servers have: one door each, merged from all of them. */
function registerMergedDoors(
  kernel: MachineDoorsDeps['kernel'],
  moduleId: string,
  target: EnvironmentTarget,
  entry: ExtensionContributions,
  doors: ExtensionDoorContributionView[],
  readContent: (target: EnvironmentTarget) => RailIconReader,
): CapabilityManifest | null {
  const manifest: CapabilityManifest = {
    id: moduleId,
    displayName: entry.extension.name,
    version: entry.manifest.version,
    defaultEnabled: true,
    ...(entry.manifest.source ? { source: entry.manifest.source } : {}),
  }
  const host = kernel.hostFor(moduleId, manifest)
  try {
    doors.forEach((door, position) => {
      const surfaceId = extensionSurfaceId(moduleId, door.id)
      const Icon = extensionGlyph(door.icon)
      host.registerGlobalSurface({
        id: surfaceId,
        label: door.title,
        Icon,
        ...(door.railIcon ? { appRail: railOf(entry, door, Icon, readContent(target), moduleId, position) } : {}),
        Component: function MergedMachineDoor() {
          const drawn = (
            <div className="relative h-full min-h-0 w-full">
              <SurfaceDoorPane
                extensionKey={entry.id}
                doorId={door.id}
                extensionName={entry.extension.name}
                surfaceId={surfaceId}
                own={false}
              />
            </div>
          )
          if (door.sidebar !== true) return drawn
          return (
            <ExtensionDoorPage extensionKey={entry.id} doorId={door.id} title={door.title} surfaceId={surfaceId}>
              {drawn}
            </ExtensionDoorPage>
          )
        },
      })
    })
  } catch (error) {
    kernel.forgetModule(moduleId)
    console.warn(`[extensions] the doors of ${entry.id} could not be added:`, error)
    return null
  }
  return manifest
}

/** One server's frame doors, each a door of its own, named for its machine. */
function registerFrameDoors(
  kernel: MachineDoorsDeps['kernel'],
  moduleId: string,
  target: EnvironmentTarget,
  entry: ExtensionContributions,
  doors: ExtensionDoorContributionView[],
  readContent: (target: EnvironmentTarget) => RailIconReader,
): CapabilityManifest | null {
  const manifest: CapabilityManifest = {
    id: moduleId,
    displayName: copy.modules.machineDoors.onMachine(entry.extension.name, target.name),
    version: entry.manifest.version,
    defaultEnabled: true,
    ...(entry.manifest.source ? { source: entry.manifest.source } : {}),
  }
  const host = kernel.hostFor(moduleId, manifest)
  try {
    doors.forEach((door, position) => {
      const surfaceId = extensionSurfaceId(moduleId, door.id)
      const title = copy.modules.machineDoors.onMachine(door.title, target.name)
      const Icon = extensionGlyph(door.icon)
      const openDoor = (doorId: string): boolean => host.openGlobalSurface(extensionSurfaceId(moduleId, doorId))
      host.registerGlobalSurface({
        id: surfaceId,
        label: title,
        Icon,
        ...(door.railIcon ? { appRail: railOf(entry, door, Icon, readContent(target), moduleId, position) } : {}),
        Component: function MachineFrameDoor() {
          return (
            <MachineFrameDoorView
              target={target}
              extension={entry}
              door={door}
              title={title}
              surfaceId={surfaceId}
              openDoor={openDoor}
            />
          )
        },
      })
    })
  } catch (error) {
    kernel.forgetModule(moduleId)
    console.warn(`[extensions] the doors of ${entry.id} on ${target.name} could not be added:`, error)
    return null
  }
  return manifest
}

/** A door's glyph on the rail, read from the server that it is registered from. */
function railOf(
  entry: ExtensionContributions,
  door: ExtensionDoorContributionView,
  Fallback: ReturnType<typeof extensionGlyph>,
  read: RailIconReader,
  cacheKey: string,
  position: number,
) {
  return {
    Icon: extensionRailIcon({
      moduleId: entry.id,
      doorId: door.id,
      revision: entry.revision ?? '',
      Fallback,
      read,
      cacheKey,
    }),
    group: entry.extension.name,
    position,
  }
}

/** A machine's glyph, read over a connection held for the one read. */
function readMachineContent(target: EnvironmentTarget): RailIconReader {
  return (request) => {
    const hold = holdEnvironmentStudio(target)
    return hold.client.then((client) => client.request('extension.content', request)).finally(() => hold.release())
  }
}

/** One frame door of another machine, drawn from that machine's server while it is open. */
function MachineFrameDoorView({
  target,
  extension,
  door,
  title,
  surfaceId,
  openDoor,
}: {
  target: EnvironmentTarget
  extension: ExtensionContributions
  door: ExtensionDoorContributionView
  title: string
  surfaceId: string
  openDoor: (doorId: string) => boolean
}): ReactElement | null {
  const sidebar = door.sidebar === true
  const [machine, setMachine] = useState<MachineSurface | null>(null)
  useEffect(() => {
    const studio = holdMachineFrameStudio(target)
    setMachine({ studio, title, ...(sidebar ? { navSurfaceId: surfaceId } : {}), openDoor })
    return () => studio.release()
  }, [target, sidebar, title, surfaceId, openDoor])
  if (!machine) return null
  const drawn = <ExtensionSurfaceMount extensionKey={extension.id} point="doors" id={door.id} machine={machine} />
  if (!sidebar) return drawn
  return (
    <ExtensionDoorPage
      extensionKey={extension.id}
      doorId={door.id}
      title={title}
      surfaceId={surfaceId}
      onRail={Boolean(door.railIcon)}
    >
      {drawn}
    </ExtensionDoorPage>
  )
}

/** The window's machine marks, and a listener told when they change. */
const windowMachineMarks: NonNullable<MachineDoorsDeps['marks']> = {
  current: () => useWorkspaceStore.getState().appSettings.machineMarks ?? null,
  watch: (listener) =>
    useWorkspaceStore.subscribe((state, previous) => {
      if (state.appSettings.machineMarks !== previous.appSettings.machineMarks) listener()
    }),
}
