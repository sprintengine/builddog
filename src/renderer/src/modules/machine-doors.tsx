import { useEffect, useState, type ReactElement } from 'react'

import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import { formatEnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import type {
  CapabilityManifest,
  ExtensionContributions,
  ExtensionContributionsResult,
  ExtensionDoorContributionView,
} from '../../../../packages/studio-protocol/src/extensions-types'
import type { EnvironmentEntry } from '../../../shared/environments'
import { machineNameOf, resolveMachineIdentity, type MachineMarkSettings } from '../../../shared/machine-identity'
import { copy } from '../../../shared/copy'
import { extensionSurfaceId } from '../../../shared/modules/extension-ids'
import { clientSupports } from '../clientCapabilities'
import { ExtensionDoorPage } from '../components/extensions/ExtensionDoorPage'
import { ExtensionSurfaceMount, type MachineSurface } from '../components/extensions/ExtensionSurfaceMount'
import { SurfaceDoorPane } from '../components/extensions/surfaces/SurfaceDoorPane'
import { followMachineContributions } from '../components/extensions/surfaces/machinePanelRows'
import { currentEnvironments, watchEnvironments } from '../hooks/useEnvironments'
import { holdEnvironmentStudio, type EnvironmentTarget } from '../studio/environmentStudio'
import { holdMachineFrameStudio } from '../studio/extensionFrameStudio'
import { useWorkspaceStore } from '../store/workspaceStore'
import { extensionGlyph } from './extension-glyphs'
import { extensionRailIcon, type RailIconReader } from './extension-rail-icons'
import type { RendererKernel } from './renderer-host'

// The doors of the extensions that are installed on this desktop's WSL
// distributions and SSH machines, on this window's rail and Extensions page.
//
// Every server hosts its own extensions: the worker runs there, and the server
// sends what its doors draw. A desktop window is a client of its own server,
// and also of each WSL and SSH server that runs its chats there. It used to ask
// only its own server for doors, so a door installed on a WSL or SSH server was
// drawn by no client at all. Here the window asks those servers too, over the
// connection that it already holds to each (environmentStudio.ts), and draws
// what they send: a surface door from its worker's data, with the window's own
// controls, and a frame door in a frame that talks only to its own worker
// there. Nothing of the extension runs in the window.
//
// Each such extension is registered under a module id of its own, which names
// its machine, so it never meets an extension of the same id on this desktop:
// both doors stand on the rail, and the machine's is named "Tasks on Ubuntu".
//
// A paired desktop's own WSL distributions and SSH machines, which that
// desktop carries this window to (`relay:` routes, owner ruling 2026-12-18),
// are followed the same way: their servers host their own extensions, and
// only a window that reaches them draws their doors. A relay route names no
// kind, so the entry says what the far server is (`carriedMachine`).
//
// A chat container is left out, since it carries a copy of the desktop's own
// extensions, and so is a container made by hand on a paired desktop. A paired
// desktop itself is left out too, since it has windows of its own. A machine
// is followed while it is up or reconnecting, so that a moment's reconnect
// does not take its doors off the rail.

type DoorMachineState = EnvironmentEntry['connection']['state']

const FOLLOWED_STATES: ReadonlySet<DoorMachineState> = new Set<DoorMachineState>(['up', 'connecting'])

/**
 * The WSL distributions and SSH machines whose doors this window shows, as the
 * window reaches each: this desktop's own, and a paired desktop's through it.
 * Each is named as the rest of the window names it, and as the owner's other
 * devices do: by the name that the owner gave it (`marks`), else its own. A
 * paired desktop's machine keeps the name that the desktop sent with it.
 */
export function doorMachinesOf(
  environments: readonly EnvironmentEntry[],
  marks: MachineMarkSettings | null = null,
): EnvironmentTarget[] {
  const targets: EnvironmentTarget[] = []
  for (const entry of environments) {
    const best = entry.routes[0]
    if (!best || entry.chatContainer) continue
    const machine = best.kind === 'wsl' || best.kind === 'ssh' || (best.kind === 'relay' && entry.carriedMachine)
    if (!machine) continue
    if (!FOLLOWED_STATES.has(entry.connection.state)) continue
    targets.push({
      route: formatEnvironmentRoute(best),
      name: machineNameOf(resolveMachineIdentity(entry.machine, marks), entry.displayName),
    })
  }
  return targets
}

/** The module id that this window registers another machine's extension under. */
export function machineDoorModuleId(route: string, extensionId: string): string {
  return `machine:${route}:${extensionId}`
}

export type MachineDoorsDeps = {
  kernel: Pick<RendererKernel, 'hostFor' | 'forgetModule'>
  /** The manifests of the machines' extensions changed: the set that the window's enablement resolves. */
  changed: (manifests: CapabilityManifest[]) => void
  environments?: { current: () => readonly EnvironmentEntry[]; watch: (listener: () => void) => () => void }
  /** The names that the owner gave the machines (`machineMarks`): a door is named again when one changes. */
  marks?: { current: () => MachineMarkSettings | null; watch: (listener: () => void) => () => void }
  follow?: typeof followMachineContributions
  /** Whether this window draws frames from another machine (`extension-frame-staging`). */
  drawsFrames?: () => boolean
  /** Reads one glyph from a machine. */
  readContent?: (target: EnvironmentTarget) => RailIconReader
}

type Followed = { name: string; stop: () => void; modules: string[]; signature: string }

/** Follow the machines' doors for as long as the window lives. Returns what stops it. */
export function startMachineDoors(deps: MachineDoorsDeps): () => void {
  const { kernel, changed } = deps
  const environments = deps.environments ?? { current: currentEnvironments, watch: watchEnvironments }
  const marks = deps.marks ?? windowMachineMarks
  const follow = deps.follow ?? followMachineContributions
  const drawsFrames = deps.drawsFrames ?? (() => clientSupports('extension-frame-staging'))
  const readContent = deps.readContent ?? readMachineContent
  const followed = new Map<string, Followed>()
  const manifests = new Map<string, CapabilityManifest>()
  const publish = (): void => changed([...manifests.values()])
  const unregister = (entry: Followed): void => {
    for (const id of entry.modules) {
      kernel.forgetModule(id)
      manifests.delete(id)
    }
    entry.modules = []
  }
  const forget = (route: string): void => {
    const entry = followed.get(route)
    if (!entry) return
    followed.delete(route)
    entry.stop()
    unregister(entry)
  }
  const sync = (): void => {
    const wanted = new Map(
      doorMachinesOf(environments.current(), marks.current()).map((target) => [target.route, target]),
    )
    let dropped = false
    for (const [route, entry] of [...followed]) {
      if (wanted.get(route)?.name === entry.name) continue
      forget(route)
      dropped = true
    }
    for (const [route, target] of wanted) {
      if (followed.has(route)) continue
      const entry: Followed = { name: target.name, stop: () => undefined, modules: [], signature: '' }
      followed.set(route, entry)
      entry.stop = follow(target, (contributions) => {
        if (followed.get(route) !== entry) return
        const signature = signatureOf(contributions)
        if (signature === entry.signature) return
        entry.signature = signature
        unregister(entry)
        entry.modules = registerMachineDoors(kernel, target, contributions, manifests, drawsFrames(), readContent)
        publish()
      })
    }
    if (dropped) publish()
  }
  const unwatch = environments.watch(sync)
  const unwatchMarks = marks.watch(sync)
  sync()
  return () => {
    unwatch()
    unwatchMarks()
    for (const route of [...followed.keys()]) forget(route)
    publish()
  }
}

/** The window's machine marks, and a listener told when they change. */
const windowMachineMarks: NonNullable<MachineDoorsDeps['marks']> = {
  current: () => useWorkspaceStore.getState().appSettings.machineMarks ?? null,
  watch: (listener) =>
    useWorkspaceStore.subscribe((state, previous) => {
      if (state.appSettings.machineMarks !== previous.appSettings.machineMarks) listener()
    }),
}

/** What decides the doors: each extension's revision and its doors as declared. */
function signatureOf(contributions: ExtensionContributionsResult): string {
  return JSON.stringify(
    contributions.extensions.map((entry) => [entry.id, entry.revision ?? '', entry.extension.contributes.doors]),
  )
}

function registerMachineDoors(
  kernel: MachineDoorsDeps['kernel'],
  target: EnvironmentTarget,
  contributions: ExtensionContributionsResult,
  manifests: Map<string, CapabilityManifest>,
  drawsFrames: boolean,
  readContent: (target: EnvironmentTarget) => RailIconReader,
): string[] {
  const registered: string[] = []
  for (const entry of contributions.extensions) {
    // A frame door is drawn only where the window stages another machine's frames in its shell.
    const doors = entry.extension.contributes.doors.filter((door) => drawsFrames || door.ui === 'surface')
    if (doors.length === 0) continue
    const moduleId = machineDoorModuleId(target.route, entry.id)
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
          ...(door.railIcon
            ? {
                appRail: {
                  Icon: extensionRailIcon({
                    moduleId: entry.id,
                    doorId: door.id,
                    revision: entry.revision ?? '',
                    Fallback: Icon,
                    read: readContent(target),
                    cacheKey: moduleId,
                  }),
                  group: entry.extension.name,
                  position,
                },
              }
            : {}),
          Component: function MachineDoor() {
            return (
              <MachineDoorView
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
      continue
    }
    manifests.set(moduleId, manifest)
    registered.push(moduleId)
  }
  return registered
}

/** A machine's glyph, read over a connection held for the one read. */
function readMachineContent(target: EnvironmentTarget): RailIconReader {
  return (request) => {
    const hold = holdEnvironmentStudio(target)
    return hold.client.then((client) => client.request('extension.content', request)).finally(() => hold.release())
  }
}

type Held = { kind: 'surface'; client: Promise<StudioClient> } | { kind: 'frame'; machine: MachineSurface }

/** One door of another machine, drawn from that machine's server while it is open. */
function MachineDoorView({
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
  const surface = door.ui === 'surface'
  const sidebar = door.sidebar === true
  const [held, setHeld] = useState<Held | null>(null)
  useEffect(() => {
    if (surface) {
      const hold = holdEnvironmentStudio(target)
      setHeld({ kind: 'surface', client: hold.client })
      return () => hold.release()
    }
    const studio = holdMachineFrameStudio(target)
    setHeld({
      kind: 'frame',
      machine: { studio, title, ...(sidebar ? { navSurfaceId: surfaceId } : {}), openDoor },
    })
    return () => studio.release()
  }, [target, surface, sidebar, title, surfaceId, openDoor])
  if (!held) return null
  const drawn =
    held.kind === 'surface' ? (
      <div className="relative h-full min-h-0 w-full">
        <SurfaceDoorPane
          extensionKey={extension.id}
          doorId={door.id}
          extensionName={extension.extension.name}
          client={held.client}
          route={target.route}
          surfaceId={surfaceId}
        />
      </div>
    ) : (
      <ExtensionSurfaceMount extensionKey={extension.id} point="doors" id={door.id} machine={held.machine} />
    )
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
