import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'vitest'

import type {
  AgentLaunchSettingsRecord,
  MachineMarkSetting,
  MachineMarkSettings,
} from '../../../packages/studio-protocol/src/agent-settings'
import { createMachineMarkSync, type MachineMarkSync, type MachineMarkSettingsStore } from './machine-mark-sync'

// The names, kinds and colours that the owner gave their machines, kept the
// same on all of the owner's desktops. Two desktops, `studio` and `laptop`,
// are paired with each other here and reach each other directly.

const OWNERS = ['machine:operate']

/** Launch settings that hold only the marks, and tell their listeners of each write as the real store does. */
function settingsWith(initial: MachineMarkSettings = {}) {
  let marks: MachineMarkSettings = { ...initial }
  let revision = 0
  const listeners = new Set<(record: AgentLaunchSettingsRecord) => void>()
  const store: MachineMarkSettingsStore & {
    marks(): MachineMarkSettings
    set(id: string, mark: MachineMarkSetting | null): void
  } = {
    get: () => ({ machineMarks: marks }) as never,
    update(patch) {
      const changes = (patch as { machineMarks?: Record<string, MachineMarkSetting | null> }).machineMarks ?? {}
      const next = { ...marks }
      for (const [id, mark] of Object.entries(changes)) {
        if (mark === null) delete next[id]
        else next[id] = mark
      }
      marks = next
      revision += 1
      for (const listener of listeners) listener({ revision, settings: { machineMarks: marks } } as never)
      return undefined
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    marks: () => marks,
    set(id, mark) {
      store.update({ machineMarks: { [id]: mark } }, 'ui')
    },
  }
  return store
}

type Desktop = { sync: MachineMarkSync; settings: ReturnType<typeof settingsWith>; reachable: boolean }

/** Two desktops that are paired with each other on the given scopes. */
function pair(options: {
  studio?: MachineMarkSettings
  laptop?: MachineMarkSettings
  scopes?: string[]
  clock?: { t: number }
}): { studio: Desktop; laptop: Desktop; settle: () => Promise<void> } {
  const clock = options.clock ?? { t: 10_000 }
  const desktops: Record<string, Desktop> = {}
  const pending: Promise<unknown>[] = []
  const make = (name: string, other: string, marks: MachineMarkSettings | undefined): Desktop => {
    const settings = settingsWith(marks)
    const sync = createMachineMarkSync({
      dataDir: () => mkdtempSync(join(tmpdir(), 'machine-marks-')),
      settings,
      selfName: async () => `${name}.example.ts.net.`,
      now: () => clock.t,
      peers: () => ({
        list: () => [{ id: other, scopes: options.scopes ?? OWNERS }],
        ask: async (_id, work) => {
          const peer = desktops[other]!
          if (!peer.reachable) throw new Error('away')
          const asked = work({
            supports: () => true,
            request: ((method: string, params: { entries?: never }) =>
              method === 'machineMarks.list'
                ? peer.sync.list().then((entries) => ({ entries }))
                : peer.sync.take(params.entries ?? []).then((taken) => ({ taken }))) as never,
          })
          pending.push(asked)
          return asked
        },
      }),
    })
    return { sync, settings, reachable: true }
  }
  desktops.studio = make('studio', 'laptop', options.studio)
  desktops.laptop = make('laptop', 'studio', options.laptop)
  const settle = async () => {
    for (let round = 0; round < 5; round += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      await Promise.allSettled(pending.splice(0))
    }
  }
  return { studio: desktops.studio, laptop: desktops.laptop, settle }
}

test('a desktop named on one desktop is named the same on the other at once', async () => {
  const { studio, laptop, settle } = pair({})
  studio.sync.start()
  laptop.sync.start()
  await settle()

  studio.settings.set('tailnet:laptop', { name: 'Travel', colour: 'teal' })
  await settle()
  assert.deepEqual(
    laptop.settings.marks().local,
    { name: 'Travel', colour: 'teal' },
    'the laptop keeps its own mark as local',
  )

  laptop.settings.set('local', { name: 'Road' })
  await settle()
  assert.deepEqual(
    studio.settings.marks()['tailnet:laptop'],
    { name: 'Road' },
    'and a change there comes back the same way',
  )
})

test('a change made while the other desktop was away arrives when it is reached again', async () => {
  const clock = { t: 10_000 }
  const { studio, laptop, settle } = pair({ clock })
  studio.sync.start()
  laptop.sync.start()
  await settle()

  laptop.reachable = false
  studio.settings.set('ssh:build-box', { name: 'Builder' })
  await settle()
  assert.equal(laptop.settings.marks()['ssh:build-box'], undefined)

  laptop.reachable = true
  clock.t += 1_000
  await laptop.sync.askPeers()
  assert.deepEqual(laptop.settings.marks()['ssh:build-box'], { name: 'Builder' })
})

test('the later change wins, and a mark returned to its defaults is returned on both', async () => {
  const clock = { t: 10_000 }
  const { studio, laptop, settle } = pair({ clock })
  studio.sync.start()
  laptop.sync.start()
  await settle()

  studio.settings.set('ssh:build-box', { name: 'Old' })
  await settle()
  clock.t += 1_000
  laptop.settings.set('ssh:build-box', { name: 'New' })
  await settle()
  const stale = await laptop.sync.take([{ id: 'ssh:build-box', mark: { name: 'Older' }, at: 10_500 }])
  assert.equal(stale, 0, 'an earlier change is not taken')
  assert.deepEqual(studio.settings.marks()['ssh:build-box'], { name: 'New' })

  clock.t += 1_000
  studio.settings.set('ssh:build-box', null)
  await settle()
  assert.equal(laptop.settings.marks()['ssh:build-box'], undefined)
})

test('names given before sync spread to a desktop that has none, and two different ones are each kept', async () => {
  const { studio, laptop, settle } = pair({
    studio: { 'ssh:build-box': { name: 'Builder' }, 'tailnet:phone-host': { name: 'Mine' } },
    laptop: { 'tailnet:phone-host': { name: 'Theirs' } },
  })
  studio.sync.start()
  laptop.sync.start()
  await settle()
  assert.deepEqual(laptop.settings.marks()['ssh:build-box'], { name: 'Builder' })
  assert.deepEqual(laptop.settings.marks()['tailnet:phone-host'], { name: 'Theirs' })
  assert.deepEqual(studio.settings.marks()['tailnet:phone-host'], { name: 'Mine' })
})

test('a WSL distribution is not shared, since its id names a different machine on each desktop', async () => {
  const { studio, laptop, settle } = pair({})
  studio.sync.start()
  laptop.sync.start()
  await settle()
  studio.settings.set('wsl:Ubuntu', { name: 'Linux' })
  await settle()
  assert.equal(laptop.settings.marks()['wsl:Ubuntu'], undefined)
})

test('a pairing that is not the owner’s own is not asked and not told', async () => {
  const { studio, laptop, settle } = pair({
    scopes: ['workspaces:read'],
    studio: { 'ssh:build-box': { name: 'Builder' } },
  })
  studio.sync.start()
  laptop.sync.start()
  await settle()
  studio.settings.set('tailnet:laptop', { name: 'Travel' })
  await settle()
  assert.deepEqual(laptop.settings.marks(), {})
})

test('a time far ahead of this clock is not taken, so one wrong clock cannot win every change after it', async () => {
  const { laptop } = pair({ clock: { t: 10_000 } })
  const taken = await laptop.sync.take([{ id: 'ssh:build-box', mark: { name: 'Future' }, at: 10_000 + 60 * 60_000 }])
  assert.equal(taken, 0)
})

test('this desktop knows itself by its name on the tailnet, not by its OS host name, and trades nothing as itself until it has one', async () => {
  const settings = settingsWith({ local: { name: 'Studio' } })
  let tailnetName: string | null = null
  const sync = createMachineMarkSync({
    dataDir: () => mkdtempSync(join(tmpdir(), 'machine-marks-')),
    settings,
    selfName: async () => tailnetName,
    now: () => 10_000,
  })
  assert.deepEqual(await sync.list(), [], 'no name yet: its own mark is not sent')
  assert.equal(await sync.take([{ id: 'tailnet:macbook-pro', mark: { name: 'Other' }, at: 9_000 }]), 1)
  assert.equal(settings.marks().local?.name, 'Studio', 'a machine of the same OS name is not taken for this one')
  tailnetName = 'macbook-pro-1.example.ts.net'
  assert.deepEqual(await sync.list(), [
    { id: 'tailnet:macbook-pro-1', mark: { name: 'Studio' }, at: 1 },
    { id: 'tailnet:macbook-pro', mark: { name: 'Other' }, at: 9_000 },
  ])
})
