import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { CapabilityManifest, ExtensionContributionsResult } from '../../../shared/modules/manifest'
import type { EnvironmentEntry } from '../../../shared/environments'
import type { EnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import { loadExtensionContributions } from './extension-contributions'
import { getDoorServers, getServersWithoutDoor } from './door-servers'
import { retireExtensionSurfaces } from './extension-surfaces'
import {
  doorMachinesOf,
  machineDoorModuleId,
  machineFrameModuleId,
  startMachineDoors,
  type MachineDoorsDeps,
} from './machine-doors'
import type { JoinedFrameDoorSpec } from './joined-frame-doors'
import { createRendererHost } from './renderer-host'
import type { MachineMarkSettings } from '../../../shared/machine-identity'

// A desktop window shows one door for each extension, merged from every server
// that it reaches and that has it: paired desktops, its WSL distributions and
// SSH machines, and a paired desktop's, which that desktop carries it to. An
// extension that this desktop has keeps its own door, and the other servers
// join it. One that only other servers have stands on the rail once. A frame
// door cannot be merged, so each machine's frame door is a door of its own.

function environment(
  name: string,
  route: EnvironmentRoute,
  state: EnvironmentEntry['connection']['state'] = 'up',
  over: Partial<EnvironmentEntry> = {},
): EnvironmentEntry {
  return {
    environmentId: null,
    displayName: name,
    routes: [route],
    machine: { kind: 'local' },
    descriptor: null,
    connection: { state, detail: null, lastReachedAt: null },
    compatibility: 'compatible',
    ...over,
  } as EnvironmentEntry
}

function tasksExtension(id = 'local.my-tasks', revision = 'r1'): ExtensionContributionsResult['extensions'][number] {
  return {
    id,
    revision,
    manifest: { id, displayName: 'My tasks', version: '1.0.0', defaultEnabled: true, source: 'third-party' },
    extension: {
      manifestVersion: 1,
      id: id.slice(id.indexOf('.') + 1),
      version: '1.0.0',
      engines: { studio: '>=0.13.0' },
      tier: 'worker',
      name: 'My tasks',
      permissions: [],
      contributes: {
        commands: [],
        menus: [],
        topBarItems: [],
        panels: [],
        doors: [{ id: 'tasks', title: 'Tasks', ui: 'surface', railIcon: 'rail.svg' }],
        settingsSections: [],
        mcpTools: [],
        hooks: [],
        events: [],
        syntaxes: [],
        themes: [],
        customEditors: [],
        keybindings: [],
        statusBarItems: [],
        settings: [],
        skills: [],
        mcpServers: [],
        speechProviders: [],
        providers: [],
      },
    },
  } as unknown as ExtensionContributionsResult['extensions'][number]
}

function harness(
  environments: EnvironmentEntry[],
  initialMarks: MachineMarkSettings | null = null,
  over: Partial<MachineDoorsDeps> = {},
) {
  const kernel = createRendererHost()
  let list = environments
  let hear: (() => void) | null = null
  let marks = initialMarks
  let hearMarks: (() => void) | null = null
  const deliveries = new Map<string, (contributions: ExtensionContributionsResult) => void>()
  const stopped: string[] = []
  let manifests: CapabilityManifest[] = []
  const stop = startMachineDoors({
    kernel,
    changed: (next) => {
      manifests = next
    },
    environments: {
      current: () => list,
      watch: (listener) => {
        hear = listener
        return () => {
          hear = null
        }
      },
    },
    follow: (target, deliver) => {
      deliveries.set(target.route, deliver)
      return () => {
        stopped.push(target.route)
        deliveries.delete(target.route)
      }
    },
    marks: {
      current: () => marks,
      watch: (listener) => {
        hearMarks = listener
        return () => {
          hearMarks = null
        }
      },
    },
    drawsFrames: () => true,
    readContent: () => async () => ({ kind: 'railIcon', src: 'data:image/svg+xml;base64,' }) as never,
    ...over,
  })
  return {
    kernel,
    deliveries,
    stopped,
    manifests: () => manifests,
    railDoors: () => kernel.getGlobalSurfaces().filter((surface) => surface.appRail),
    setEnvironments(next: EnvironmentEntry[]) {
      list = next
      hear?.()
    },
    setMarks(next: MachineMarkSettings | null) {
      marks = next
      hearMarks?.()
    },
    stop,
  }
}

test('follows the paired desktops, WSL distributions and SSH machines that are up, and no container', () => {
  const targets = doorMachinesOf([
    environment('This Mac', { kind: 'local' }),
    environment('Ubuntu', { kind: 'wsl', distro: 'Ubuntu' }),
    environment('build-box', { kind: 'ssh', machine: 'build-box' }, 'connecting'),
    environment('mac-mini', { kind: 'tailnet', connection: 'pair-1' }),
    environment('Debian', { kind: 'wsl', distro: 'Debian' }, 'offline'),
    environment('chat box', { kind: 'ssh', machine: 'box' }, 'up', { chatContainer: { stopped: false } }),
    // Someone else's desktop, which has not made this one the owner's own there, is not merged in.
    environment('build-box guest', { kind: 'tailnet', connection: 'pair-2' }, 'up', { guest: true }),
  ])
  assert.deepEqual(
    targets.map((target) => target.name),
    ['Ubuntu', 'build-box', 'mac-mini'],
  )
})

test("a paired desktop's WSL distribution and SSH machine are followed through it, and its containers are not", () => {
  const DISTRO = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e' as never
  const BOX = '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f' as never
  const SANDBOX = '3d4e5f6a-7b8c-4d9e-0f1a-2b3c4d5e6f7a' as never
  const CHAT = '4e5f6a7b-8c9d-4e0f-1a2b-3c4d5e6f7a8b' as never
  const targets = doorMachinesOf([
    environment('Ubuntu', { kind: 'relay', via: 'pair-1', environment: DISTRO }, 'up', { carriedMachine: 'wsl' }),
    environment('build-box', { kind: 'relay', via: 'pair-1', environment: BOX }, 'connecting', {
      carriedMachine: 'ssh',
    }),
    // A container made by hand there, and a chat's own container there: no kind of machine is said of either.
    environment('Sandbox', { kind: 'relay', via: 'pair-1', environment: SANDBOX }),
    environment('Container on mac-mini', { kind: 'relay', via: 'pair-1', environment: CHAT }, 'up', {
      chatContainer: { stopped: false },
    }),
    environment('Debian', { kind: 'relay', via: 'pair-1', environment: DISTRO }, 'offline', { carriedMachine: 'wsl' }),
  ])
  // Named for the machine, as the window names it, and reached by the route through the paired desktop.
  assert.deepEqual(targets, [
    { route: `relay:pair-1.${DISTRO}`, name: 'Ubuntu' },
    { route: `relay:pair-1.${BOX}`, name: 'build-box' },
  ])
})

test('an extension that only other servers have stands on the rail once, with every server behind it', () => {
  const DISTRO = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e' as never
  const relay = `relay:pair-1.${DISTRO}`
  const run = harness([
    environment('mac-mini', { kind: 'tailnet', connection: 'pair-1' }),
    environment('Ubuntu', { kind: 'relay', via: 'pair-1', environment: DISTRO }, 'up', { carriedMachine: 'wsl' }),
  ])
  run.deliveries.get('tailnet:pair-1')!({ extensions: [tasksExtension()], failures: {} })
  run.deliveries.get(relay)!({ extensions: [tasksExtension()], failures: {} })
  const moduleId = machineDoorModuleId('local.my-tasks')
  assert.deepEqual(
    run.railDoors().map((surface) => [surface.id, surface.label]),
    [[`${moduleId}:tasks`, 'Tasks']],
  )
  assert.deepEqual(
    run.manifests().map((manifest) => manifest.id),
    [moduleId],
  )
  assert.deepEqual(
    getDoorServers('local.my-tasks', 'tasks').map((server) => [server.route, server.name]),
    [
      ['tailnet:pair-1', 'mac-mini'],
      [relay, 'Ubuntu'],
    ],
  )
  run.stop()
  assert.deepEqual(getDoorServers('local.my-tasks', 'tasks'), [])
})

test("an extension that this desktop has keeps its own door, and a WSL server's copy joins it", () => {
  const ubuntu = environment('Ubuntu', { kind: 'wsl', distro: 'Ubuntu' })
  const run = harness([ubuntu])
  loadExtensionContributions(run.kernel, { extensions: [tasksExtension()], failures: {} }, true)
  run.deliveries.get('wsl:Ubuntu')!({ extensions: [tasksExtension()], failures: {} })
  assert.deepEqual(
    run.railDoors().map((surface) => [surface.id, surface.label]),
    [['local.my-tasks:tasks', 'Tasks']],
  )
  assert.deepEqual(run.manifests(), [])
  assert.deepEqual(
    getDoorServers('local.my-tasks', 'tasks').map((server) => server.route),
    ['wsl:Ubuntu'],
  )
  run.stop()
  retireExtensionSurfaces('local.my-tasks')
})

test("each machine's frame door is a door of its own, named for its machine", () => {
  const run = harness([
    environment('Ubuntu', { kind: 'wsl', distro: 'Ubuntu' }),
    environment('build-box', { kind: 'ssh', machine: 'build-box' }),
  ])
  const framed = () => {
    const extension = tasksExtension()
    ;(extension.extension.contributes.doors as Array<Record<string, unknown>>)[0] = {
      id: 'tasks',
      title: 'Tasks',
      entry: 'door.html',
      railIcon: 'rail.svg',
    }
    return extension
  }
  run.deliveries.get('wsl:Ubuntu')!({ extensions: [framed()], failures: {} })
  run.deliveries.get('ssh:build-box')!({ extensions: [framed()], failures: {} })
  assert.deepEqual(
    run
      .railDoors()
      .map((surface) => [surface.id, surface.label])
      .sort(),
    [
      [`${machineFrameModuleId('ssh:build-box', 'local.my-tasks')}:tasks`, 'Tasks on build-box'],
      [`${machineFrameModuleId('wsl:Ubuntu', 'local.my-tasks')}:tasks`, 'Tasks on Ubuntu'],
    ],
  )
  assert.deepEqual(getDoorServers('local.my-tasks', 'tasks'), [])
  run.stop()
})

/** A Canvas-like extension: one frame door whose worker sets its sidebar list. */
function canvasExtension(
  sidebarFromWorker = true,
  id = 'local.canvas',
): ExtensionContributionsResult['extensions'][number] {
  const extension = tasksExtension(id)
  ;(extension.extension.contributes.doors as Array<Record<string, unknown>>)[0] = {
    id: 'boards',
    title: 'Canvas',
    entry: 'ui.js',
    railIcon: 'rail.svg',
    sidebar: true,
    ...(sidebarFromWorker ? { sidebarFromWorker: true } : {}),
  }
  return extension
}

test('a frame door whose worker sets its list is one door, joined from every machine that has it', () => {
  const joined: JoinedFrameDoorSpec[][] = []
  const run = harness(
    [
      environment('mac-mini', { kind: 'tailnet', connection: 'pair-1' }),
      environment('build-box', { kind: 'ssh', machine: 'build-box' }),
    ],
    null,
    { joinFrames: (specs) => joined.push([...specs]) },
  )
  run.deliveries.get('tailnet:pair-1')!({ extensions: [canvasExtension()], failures: {} })
  run.deliveries.get('ssh:build-box')!({ extensions: [canvasExtension()], failures: {} })
  const moduleId = machineDoorModuleId('local.canvas')
  assert.deepEqual(
    run.railDoors().map((surface) => [surface.id, surface.label]),
    [[`${moduleId}:boards`, 'Canvas']],
  )
  assert.deepEqual(joined.at(-1), [
    { surfaceId: `${moduleId}:boards`, extensionId: 'local.canvas', doorId: 'boards', own: false },
  ])
  assert.deepEqual(
    getDoorServers('local.canvas', 'boards').map((server) => server.route),
    ['tailnet:pair-1', 'ssh:build-box'],
  )
  run.stop()
})

test("this desktop's own joined frame door keeps its door, and the other machines' lists join it", () => {
  const joined: JoinedFrameDoorSpec[][] = []
  const run = harness([environment('dev-macbook-air', { kind: 'tailnet', connection: 'pair-2' })], null, {
    joinFrames: (specs) => joined.push([...specs]),
  })
  loadExtensionContributions(run.kernel, { extensions: [canvasExtension()], failures: {} }, true)
  run.deliveries.get('tailnet:pair-2')!({ extensions: [canvasExtension()], failures: {} })
  assert.deepEqual(
    run.railDoors().map((surface) => [surface.id, surface.label]),
    [['local.canvas:boards', 'Canvas']],
  )
  assert.deepEqual(run.manifests(), [])
  assert.deepEqual(joined.at(-1), [
    { surfaceId: 'local.canvas:boards', extensionId: 'local.canvas', doorId: 'boards', own: true },
  ])
  assert.deepEqual(
    getDoorServers('local.canvas', 'boards').map((server) => server.route),
    ['tailnet:pair-2'],
  )
  run.stop()
  retireExtensionSurfaces('local.canvas')
})

test('a machine is said to be without a joined door once it answers so, and never while it is away or reconnecting', () => {
  const at = (state: EnvironmentEntry['connection']['state']) =>
    environment('dev-macbook-air', { kind: 'tailnet', connection: 'pair-3' }, state)
  const run = harness([at('up')], null, { joinFrames: () => undefined })
  loadExtensionContributions(run.kernel, { extensions: [canvasExtension(true, 'local.boards')], failures: {} }, true)
  const without = () => getServersWithoutDoor('local.boards', 'boards')
  const answer = (contributions: ExtensionContributionsResult) => run.deliveries.get('tailnet:pair-3')!(contributions)
  assert.deepEqual(without(), [], 'it has not answered yet')
  answer({ extensions: [canvasExtension(true, 'local.boards')], failures: {} })
  assert.deepEqual(without(), [])
  // It reconnects, goes away, and is reached again before it has answered.
  for (const state of ['connecting', 'offline', 'connecting', 'up'] as const) {
    run.setEnvironments([at(state)])
    assert.deepEqual(without(), [], state)
  }
  // Its copy could not be read: that is no removal.
  answer({ extensions: [], failures: { 'local.boards': 'ui.js could not be read.' } })
  assert.deepEqual(without(), [])
  answer({ extensions: [], failures: {} })
  assert.deepEqual(without(), ['tailnet:pair-3'])
  run.stop()
  retireExtensionSurfaces('local.boards')
})

test("where the window cannot draw another machine's frames, a joined door lists only its own server", () => {
  const joined: JoinedFrameDoorSpec[][] = []
  const run = harness([environment('dev-macbook-air', { kind: 'tailnet', connection: 'pair-2' })], null, {
    joinFrames: (specs) => joined.push([...specs]),
    drawsFrames: () => false,
  })
  loadExtensionContributions(run.kernel, { extensions: [canvasExtension(true, 'local.sketches')], failures: {} }, true)
  run.deliveries.get('tailnet:pair-2')!({ extensions: [canvasExtension(true, 'local.sketches')], failures: {} })
  assert.deepEqual(joined.at(-1), [
    { surfaceId: 'local.sketches:boards', extensionId: 'local.sketches', doorId: 'boards', own: true },
  ])
  assert.deepEqual(getDoorServers('local.sketches', 'boards'), [])
  run.stop()
  retireExtensionSurfaces('local.sketches')
})

test('a frame door that does not say sidebarFromWorker stays one door for each machine', () => {
  const joined: JoinedFrameDoorSpec[][] = []
  const run = harness([environment('mac-mini', { kind: 'tailnet', connection: 'pair-1' })], null, {
    joinFrames: (specs) => joined.push([...specs]),
  })
  run.deliveries.get('tailnet:pair-1')!({ extensions: [canvasExtension(false)], failures: {} })
  assert.deepEqual(
    run.railDoors().map((surface) => [surface.id, surface.label]),
    [[`${machineFrameModuleId('tailnet:pair-1', 'local.canvas')}:boards`, 'Canvas on mac-mini']],
  )
  assert.deepEqual(joined.at(-1), [])
  run.stop()
})

test('a door leaves with its extension, and every door leaves with its machine', () => {
  const ubuntu = environment('Ubuntu', { kind: 'wsl', distro: 'Ubuntu' })
  const run = harness([ubuntu])
  const route = 'wsl:Ubuntu'
  run.deliveries.get(route)!({ extensions: [tasksExtension()], failures: {} })
  assert.equal(run.railDoors().length, 1)

  // Read again with a new revision: registered again, not twice.
  run.deliveries.get(route)!({ extensions: [tasksExtension('local.my-tasks', 'r2')], failures: {} })
  assert.equal(run.railDoors().length, 1)

  // Uninstalled there.
  run.deliveries.get(route)!({ extensions: [], failures: {} })
  assert.equal(run.railDoors().length, 0)
  assert.deepEqual(run.manifests(), [])

  // Installed again, then the distribution goes offline.
  run.deliveries.get(route)!({ extensions: [tasksExtension()], failures: {} })
  assert.equal(run.railDoors().length, 1)
  run.setEnvironments([environment('Ubuntu', { kind: 'wsl', distro: 'Ubuntu' }, 'offline')])
  assert.equal(run.railDoors().length, 0)
  assert.deepEqual(run.stopped, [route])
  run.stop()
})

test("a frame door is left out where the window cannot draw another machine's frames", () => {
  const kernel = createRendererHost()
  let deliver: ((contributions: ExtensionContributionsResult) => void) | null = null
  startMachineDoors({
    kernel,
    changed: () => undefined,
    environments: { current: () => [environment('Ubuntu', { kind: 'wsl', distro: 'Ubuntu' })], watch: () => () => {} },
    follow: (_target, next) => {
      deliver = next
      return () => undefined
    },
    drawsFrames: () => false,
    readContent: () => async () => ({ kind: 'railIcon', src: '' }) as never,
  })
  const framed = tasksExtension()
  ;(framed.extension.contributes.doors as Array<Record<string, unknown>>)[0] = {
    id: 'tasks',
    title: 'Tasks',
    entry: 'door.html',
    railIcon: 'rail.svg',
  }
  deliver!({ extensions: [framed], failures: {} })
  assert.equal(kernel.getGlobalSurfaces().length, 0)
})

// A distribution or SSH machine that the owner named in Settings › Machines
// goes by that name on this rail, as it does everywhere else in the window and
// on the owner's other devices, which are sent the name with the place.
test('a machine that the owner named is named so on its door, and again when the name changes', () => {
  const ubuntu = environment('WSL: Ubuntu', { kind: 'wsl', distro: 'Ubuntu' }, 'up', {
    machine: { kind: 'wsl', hostId: 'wsl:Ubuntu' as never },
  })
  const box = environment('build-box', { kind: 'ssh', machine: 'box-1' }, 'up', {
    machine: { kind: 'ssh', host: 'build-box.example.com' },
  })
  assert.deepEqual(
    doorMachinesOf([ubuntu, box], {
      'wsl:Ubuntu': { name: 'Work Linux' },
      'ssh:build-box.example.com': { name: 'Builder' },
    }).map((target) => target.name),
    ['Work Linux', 'Builder'],
  )

  // The merged door names each server that it draws from in the rows that it
  // joins: by the chosen name, again after a rename, and by its own once that
  // is taken back.
  const run = harness([ubuntu], { 'wsl:Ubuntu': { name: 'Work Linux' } })
  run.deliveries.get('wsl:Ubuntu')!({ extensions: [tasksExtension()], failures: {} })
  const names = () => getDoorServers('local.my-tasks', 'tasks').map((server) => server.name)
  assert.deepEqual(names(), ['Work Linux'])
  run.setMarks({ 'wsl:Ubuntu': { name: 'Lab' } })
  run.deliveries.get('wsl:Ubuntu')!({ extensions: [tasksExtension()], failures: {} })
  assert.deepEqual(names(), ['Lab'])
  run.setMarks(null)
  run.deliveries.get('wsl:Ubuntu')!({ extensions: [tasksExtension()], failures: {} })
  assert.deepEqual(names(), ['WSL: Ubuntu'])
  run.stop()
})

test("a paired desktop's machine keeps the name that the desktop sent, whatever the desktop is called here", () => {
  const DISTRO = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e' as never
  const carried = environment('Work Linux', { kind: 'relay', via: 'pair-1', environment: DISTRO }, 'up', {
    carriedMachine: 'wsl',
    machine: { kind: 'paired', name: 'mac-mini', carried: true },
  })
  assert.deepEqual(
    doorMachinesOf([carried], { 'tailnet:mac-mini': { name: 'Studio' } }).map((target) => target.name),
    ['Work Linux'],
  )
})
