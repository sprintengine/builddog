import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'vitest'

import type {
  AgentLaunchSettingsRecord,
  LayoutTemplateSetting,
  LayoutTemplateSettings,
} from '../../../packages/studio-protocol/src/agent-settings'
import {
  applyAgentLaunchSettingsPatch,
  emptyAgentLaunchSettings,
  nextAgentLaunchSettingsRecord,
  normalizeAgentLaunchSettingsPatch,
  parseAgentLaunchSettingsRecord,
  serializeAgentLaunchSettingsRecord,
} from '../../shared/launch-settings'
import { createLayoutTemplateSync, type LayoutTemplateSync } from './layout-template-sync'
import type { SyncedRecordsSettingsStore } from './synced-records'

// The layouts that the owner saved as templates, kept the same on all of the
// owner's desktops. Two desktops, `studio` and `laptop`, are paired with each
// other here and reach each other directly.

const OWNERS = ['machine:operate']
const layout = (tools: ('files' | 'terminal')[] = []) => ({
  type: 'row' as const,
  children: [
    { type: 'tabset' as const, chats: true as const, tools: [] },
    ...(tools.length > 0 ? [{ type: 'tabset' as const, dock: 'bottom' as const, tools }] : []),
  ],
})

/** Launch settings that hold only the templates, and tell their listeners of each write as the real store does. */
function settingsWith(initial: LayoutTemplateSettings = {}) {
  let templates: LayoutTemplateSettings = { ...initial }
  let revision = 0
  const listeners = new Set<(record: AgentLaunchSettingsRecord) => void>()
  const store: SyncedRecordsSettingsStore & {
    templates(): LayoutTemplateSettings
    set(id: string, template: LayoutTemplateSetting | null): void
  } = {
    get: () => ({ machineMarks: {}, layoutTemplates: templates }) as never,
    update(patch) {
      const changes =
        (patch as { layoutTemplates?: Record<string, LayoutTemplateSetting | null> }).layoutTemplates ?? {}
      const next = { ...templates }
      for (const [id, template] of Object.entries(changes)) {
        if (template === null) delete next[id]
        else next[id] = template
      }
      templates = next
      revision += 1
      for (const listener of listeners)
        listener({ revision, settings: { machineMarks: {}, layoutTemplates: templates } } as never)
      return undefined
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    templates: () => templates,
    set(id, template) {
      store.update({ layoutTemplates: { [id]: template } }, 'ui')
    },
  }
  return store
}

type Desktop = { sync: LayoutTemplateSync; settings: ReturnType<typeof settingsWith>; reachable: boolean }

/** Two desktops that are paired with each other as the owner's own. */
function pair(options: { studio?: LayoutTemplateSettings; laptop?: LayoutTemplateSettings; clock?: { t: number } }) {
  const clock = options.clock ?? { t: 10_000 }
  const desktops: Record<string, Desktop> = {}
  const pending: Promise<unknown>[] = []
  const make = (other: string, templates: LayoutTemplateSettings | undefined): Desktop => {
    const settings = settingsWith(templates)
    const sync = createLayoutTemplateSync({
      dataDir: () => mkdtempSync(join(tmpdir(), 'layout-templates-')),
      settings,
      now: () => clock.t,
      peers: () => ({
        list: () => [{ id: other, scopes: OWNERS }],
        ask: async (_id, work) => {
          const peer = desktops[other]!
          if (!peer.reachable) throw new Error('away')
          const asked = work({
            supports: () => true,
            request: ((method: string, params: { entries?: never }) =>
              method === 'layoutTemplates.list'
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
  desktops.studio = make('laptop', options.studio)
  desktops.laptop = make('studio', options.laptop)
  const settle = async () => {
    for (let round = 0; round < 5; round += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      await Promise.allSettled(pending.splice(0))
    }
  }
  const start = async () => {
    desktops.studio!.sync.start()
    desktops.laptop!.sync.start()
    await settle()
  }
  return { studio: desktops.studio, laptop: desktops.laptop, settle, start, clock }
}

test('two desktops that change different templates, even while apart, each end with both changes', async () => {
  const { studio, laptop, settle, start, clock } = pair({})
  await start()
  laptop.reachable = false
  studio.reachable = false
  studio.settings.set('tpl-review', { name: 'Review', layout: layout(['files']) })
  clock.t += 1_000
  laptop.settings.set('tpl-build', { name: 'Build', layout: layout(['terminal']) })
  await settle()
  assert.deepEqual(Object.keys(studio.settings.templates()), ['tpl-review'], 'apart, neither hears the other')

  laptop.reachable = true
  studio.reachable = true
  clock.t += 1_000
  await studio.sync.askPeers()
  await laptop.sync.askPeers()
  for (const desktop of [studio, laptop])
    assert.deepEqual(desktop.settings.templates(), {
      'tpl-review': { name: 'Review', layout: layout(['files']) },
      'tpl-build': { name: 'Build', layout: layout(['terminal']) },
    })
})

test('when two desktops change the same template, the later change wins on both', async () => {
  const { studio, laptop, settle, start, clock } = pair({})
  await start()
  studio.settings.set('tpl-1', { name: 'Mine', layout: layout() })
  await settle()
  assert.equal(laptop.settings.templates()['tpl-1']?.name, 'Mine', 'a change reaches the other desktop at once')

  laptop.reachable = false
  studio.reachable = false
  clock.t += 1_000
  studio.settings.set('tpl-1', { name: 'Earlier', layout: layout() })
  clock.t += 1_000
  laptop.settings.set('tpl-1', { name: 'Later', layout: layout(['terminal']) })
  await settle()

  laptop.reachable = true
  studio.reachable = true
  // Whichever desktop asks first, both end with the later change.
  await laptop.sync.askPeers()
  await studio.sync.askPeers()
  for (const desktop of [studio, laptop])
    assert.deepEqual(desktop.settings.templates()['tpl-1'], { name: 'Later', layout: layout(['terminal']) })
})

test('a delete sticks when an older change to the same template arrives after it', async () => {
  const { studio, laptop, settle, start, clock } = pair({})
  await start()
  studio.settings.set('tpl-1', { name: 'Mine', layout: layout() })
  await settle()

  // The laptop renames it while it is away; the studio deletes it after that.
  laptop.reachable = false
  studio.reachable = false
  clock.t += 1_000
  laptop.settings.set('tpl-1', { name: 'Renamed', layout: layout() })
  clock.t += 1_000
  studio.settings.set('tpl-1', null)
  await settle()

  laptop.reachable = true
  studio.reachable = true
  // The studio hears of the older rename after its delete, and keeps the delete.
  await studio.sync.askPeers()
  assert.equal(studio.settings.templates()['tpl-1'], undefined)
  await laptop.sync.askPeers()
  assert.equal(laptop.settings.templates()['tpl-1'], undefined, 'and the laptop takes the delete')
  assert.deepEqual(
    await studio.sync.list(),
    [{ id: 'tpl-1', template: null, at: 12_000 }],
    'the delete is kept as a change',
  )
})

test('templates saved before sync spread to a desktop that has none, and one that this build cannot read is not taken', async () => {
  const { studio, laptop, start } = pair({ studio: { 'tpl-old': { name: 'Old', layout: layout() } } })
  await start()
  assert.deepEqual(laptop.settings.templates(), { 'tpl-old': { name: 'Old', layout: layout() } })
  assert.equal(
    await laptop.sync.take([{ id: 'tpl-new', template: { name: 'Odd', layout: {} as never }, at: 9_000 }]),
    0,
  )
  assert.equal(await studio.sync.take([{ id: 'not an id!', template: null, at: 9_000 }]), 0)
})

/** Launch settings kept as the real store keeps them: each write saved as a record, and read back from it. */
function savedSettings() {
  let record = nextAgentLaunchSettingsRecord({
    current: null,
    settings: emptyAgentLaunchSettings(),
    actor: 'system',
    now: 1,
  })
  let file = serializeAgentLaunchSettingsRecord(record)
  const listeners = new Set<(record: AgentLaunchSettingsRecord) => void>()
  const store: SyncedRecordsSettingsStore & { restart(): void } = {
    get: () => record.settings,
    update(patch, actor) {
      const settings = applyAgentLaunchSettingsPatch(record.settings, normalizeAgentLaunchSettingsPatch(patch))
      record = nextAgentLaunchSettingsRecord({ current: record, settings, actor, now: 2 })
      file = serializeAgentLaunchSettingsRecord(record)
      for (const listener of listeners) listener(record)
      return undefined
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    restart() {
      record = parseAgentLaunchSettingsRecord(JSON.parse(file))!
    },
  }
  return store
}

test('sixty templates survive a save, a restart and a sync, with none of them lost or sent as deleted', async () => {
  const sixty = Object.fromEntries(
    Array.from({ length: 60 }, (_, index) => [`tpl-${index}`, { name: `Layout ${index}`, layout: layout() }]),
  )
  const dataDir = mkdtempSync(join(tmpdir(), 'layout-templates-'))
  const studioSettings = savedSettings()
  const studio = createLayoutTemplateSync({ dataDir: () => dataDir, settings: studioSettings, now: () => 10_000 })
  studio.start()
  studioSettings.update({ layoutTemplates: sixty }, 'ui')
  studio.stop()

  studioSettings.restart()
  assert.equal(Object.keys(studioSettings.get().layoutTemplates ?? {}).length, 60, 'all sixty are read back')
  const restarted = createLayoutTemplateSync({ dataDir: () => dataDir, settings: studioSettings, now: () => 10_000 })
  const listed = await restarted.list()
  assert.equal(listed.length, 60)
  assert.equal(listed.filter((entry) => entry.template === null).length, 0, 'none is sent as deleted')

  const laptopSettings = savedSettings()
  const laptop = createLayoutTemplateSync({
    dataDir: () => mkdtempSync(join(tmpdir(), 'layout-templates-')),
    settings: laptopSettings,
    now: () => 10_000,
  })
  assert.equal(await laptop.take(listed), 60)
  laptopSettings.restart()
  assert.deepEqual(laptopSettings.get().layoutTemplates, sixty)
})
