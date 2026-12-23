/**
 * The window's half of the settings that the Studio holds: titles, the writing
 * style and Settled chats. The Studio's value counts, so a window that opens
 * with an old copy of its own must take the Studio's and never send its own.
 */
import assert from 'node:assert/strict'
import { beforeEach, test, vi } from 'vitest'

import type { HeldPersonSettings } from '../../../../packages/studio-protocol/src/public'
import { normalizeTextGenerationSettings } from '../../../shared/text-generation/contract'
import { normalizeSettledChatsSettings } from '../../../shared/workspace-settlement'
import { useWorkspaceStore } from '../store/workspaceStore'

vi.mock('../studio/agentSettings', () => import('../studio/agentSettings.double'))
vi.mock('../studio/workspaceSync', () => import('../studio/workspaceSync.double'))
const { agentSettingsDouble } = await import('../studio/agentSettings.double')
const { workspaceSyncDouble } = await import('../studio/workspaceSync.double')
const { initTextGenerationSettingsSync } = await import('./textGenerationSettingsSync')
const { initSettledChatsSettingsSync } = await import('./settledChatsSettingsSync')
;(globalThis as { window?: unknown }).window = { api: {} }

const TITLES = normalizeTextGenerationSettings(undefined)
const SETTLED = normalizeSettledChatsSettings(undefined)

/** A Studio, as each window here reaches it. */
let studio: HeldPersonSettings
let sent: unknown[]
let tell: Array<(held: HeldPersonSettings) => void>
/** Set to hold every send until the test lets it land. */
let gate: Promise<void> | null

beforeEach(() => {
  studio = { textGeneration: null, settledChats: null }
  sent = []
  tell = []
  gate = null
  const change = async (next: Partial<HeldPersonSettings>) => {
    sent.push(Object.values(next)[0])
    await gate
    hold(next)
  }
  agentSettingsDouble.heldSettings = async () => studio
  agentSettingsDouble.onHeldSettingsChanged = (listener) => {
    tell.push(listener)
    return () => void (tell = tell.filter((each) => each !== listener))
  }
  agentSettingsDouble.setTextGenerationSettings = (textGeneration) => change({ textGeneration })
  workspaceSyncDouble.setSettledChatsSettings = (settledChats) => change({ settledChats })
  windowHas(TITLES, SETTLED)
})

/** The Studio's value changes, whoever changed it, and every window that is open hears of it. */
function hold(next: Partial<HeldPersonSettings>): void {
  studio = { ...studio, ...next }
  for (const listener of tell) listener(studio)
}

function windowHas(titles: typeof TITLES, settled: typeof SETTLED): void {
  useWorkspaceStore.setState((state) => {
    state.appSettings.textGeneration = titles
    Object.assign(state.appSettings, settled)
  })
}

const titlesHere = () => useWorkspaceStore.getState().appSettings.textGeneration
const settledHere = () => normalizeSettledChatsSettings(useWorkspaceStore.getState().appSettings)
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

test('a window with an old stored copy takes what the Studio holds, and never sends its own', async () => {
  const held = { ...TITLES, enabled: false }
  studio = { textGeneration: held, settledChats: { ...SETTLED, autoSettleAfterDays: 9 } }
  windowHas({ ...TITLES, engine: { cli: 'codex', model: 'old' } }, { ...SETTLED, autoSettleAfterDays: 30 })
  const stops = [initTextGenerationSettingsSync(), initSettledChatsSettingsSync()]
  await tick()
  assert.deepEqual(titlesHere(), held)
  assert.equal(settledHere().autoSettleAfterDays, 9)
  assert.deepEqual(sent, [])
  for (const stop of stops) stop()
})

test('a Studio that was never given a value is handed the window’s, once', async () => {
  const own = { ...TITLES, enabled: false }
  windowHas(own, SETTLED)
  initTextGenerationSettingsSync()()
  await tick()
  assert.deepEqual(sent, [], 'a window that closed at once sends nothing')

  const stop = initTextGenerationSettingsSync()
  await tick()
  assert.deepEqual(sent, [own])
  stop()
  // The next window has another copy, and the Studio has a value now.
  windowHas({ ...TITLES, enabled: true }, SETTLED)
  const next = initTextGenerationSettingsSync()
  await tick()
  assert.deepEqual(sent, [own])
  assert.deepEqual(titlesHere(), own)
  next()
})

test('what the person changes is sent, and what the home machine changed is taken and not sent back', async () => {
  studio = { textGeneration: TITLES, settledChats: SETTLED }
  const stops = [initTextGenerationSettingsSync(), initSettledChatsSettingsSync()]
  await tick()
  useWorkspaceStore.getState().setTextGenerationEnabled(false)
  assert.deepEqual(sent, [{ ...TITLES, enabled: false }])
  useWorkspaceStore.getState().setSidebarCollapsed(true)
  await tick()
  assert.equal(sent.length, 1, 'a change to another setting sends nothing')

  hold({ textGeneration: TITLES, settledChats: { ...SETTLED, settleOnPullRequestMerge: false } })
  await tick()
  assert.deepEqual(titlesHere(), TITLES)
  assert.equal(settledHere().settleOnPullRequestMerge, false)
  assert.equal(sent.length, 1)
  for (const stop of stops) stop()
})

test('a second change that the person makes is not undone by the Studio’s word on the first', async () => {
  studio = { textGeneration: TITLES, settledChats: SETTLED }
  const stop = initTextGenerationSettingsSync()
  await tick()
  let land: () => void = () => undefined
  gate = new Promise((resolve) => (land = resolve))
  useWorkspaceStore.getState().setTextGenerationEnabled(false)
  useWorkspaceStore.getState().setTextGenerationEngine({ cli: 'codex', model: 'new' })
  land()
  await tick()
  const both = { ...TITLES, enabled: false, engine: { cli: 'codex', model: 'new' } }
  assert.deepEqual(titlesHere(), both)
  assert.deepEqual(studio.textGeneration, both)
  stop()
})
