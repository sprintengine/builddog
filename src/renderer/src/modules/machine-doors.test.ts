import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { CapabilityManifest, ExtensionContributionsResult } from '../../../shared/modules/manifest'
import type { EnvironmentEntry } from '../../../shared/environments'
import type { EnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import { loadExtensionContributions } from './extension-contributions'
import { doorMachinesOf, machineDoorModuleId, startMachineDoors } from './machine-doors'
import { createRendererHost } from './renderer-host'

// A desktop window shows the doors of its WSL distributions' and SSH
// machines' servers beside its own: each machine's extension is registered
// under an id that names the machine, so an extension of the same id on this
// desktop keeps its own door, and the machine's door leaves with the machine.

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

function harness(environments: EnvironmentEntry[]) {
  const kernel = createRendererHost()
  let list = environments
  let hear: (() => void) | null = null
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
    drawsFrames: () => true,
    readContent: () => async () => ({ kind: 'railIcon', src: 'data:image/svg+xml;base64,' }) as never,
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
    stop,
  }
}

test('follows the WSL distributions and SSH machines that are up, and no container or paired desktop', () => {
  const targets = doorMachinesOf([
    environment('This Mac', { kind: 'local' }),
    environment('Ubuntu', { kind: 'wsl', distro: 'Ubuntu' }),
    environment('build-box', { kind: 'ssh', machine: 'build-box' }, 'connecting'),
    environment('mac-mini', { kind: 'tailnet', connection: 'pair-1' }),
    environment('Debian', { kind: 'wsl', distro: 'Debian' }, 'offline'),
    environment('chat box', { kind: 'ssh', machine: 'box' }, 'up', { chatContainer: { stopped: false } }),
  ])
  assert.deepEqual(
    targets.map((target) => target.name),
    ['Ubuntu', 'build-box'],
  )
})

test("a WSL server's door stands on the rail beside a desktop door of the same extension", () => {
  const ubuntu = environment('Ubuntu', { kind: 'wsl', distro: 'Ubuntu' })
  const run = harness([ubuntu])
  loadExtensionContributions(run.kernel, { extensions: [tasksExtension()], failures: {} }, true)
  const route = 'wsl:Ubuntu'
  run.deliveries.get(route)!({ extensions: [tasksExtension()], failures: {} })

  const moduleId = machineDoorModuleId(route, 'local.my-tasks')
  assert.deepEqual(
    run.railDoors().map((surface) => [surface.id, surface.label]),
    [
      ['local.my-tasks:tasks', 'Tasks'],
      [`${moduleId}:tasks`, 'Tasks on Ubuntu'],
    ],
  )
  // It joins the window's enablement under its own id.
  assert.deepEqual(
    run.manifests().map((manifest) => manifest.id),
    [moduleId],
  )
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
