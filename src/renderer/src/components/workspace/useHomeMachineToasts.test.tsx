// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  STUDIO_HOME_MACHINE_CAPABILITY,
  type HomeMachineState,
} from '../../../../../packages/studio-protocol/src/public'
import type { EnvironmentEntry } from '../../../../shared/environments'
import { resetEnvironmentsForTests } from '../../hooks/useEnvironments'
import { useToastStore } from '../../store/toastStore'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { fakePairedStudios, type PairedStudiosDouble } from '../../studio/environmentStudio.double'
import { configureWindowStudio } from '../../studio/windowStudioClient'
import { showHomeMachineReplacedToast, useHomeMachineToasts } from './useHomeMachineToasts'

const HERE = '11111111-1111-4111-8111-111111111111'
const MINI = '22222222-2222-4222-8222-222222222222'
const FOLDER = '/Users/dev/.builddog/replaced/2026-12-23'
const replaced = { homeName: 'mac-mini', count: 3, items: [{ id: 'name/x', name: 'Name of x' }], backupFolder: FOLDER }

let root: Root
let studio: PairedStudiosDouble
let own: HomeMachineState
let revealed: string[]
let copied: string[]
const toasts = () => useToastStore.getState().toasts
const Host = ({ on }: { on: boolean }) => {
  useHomeMachineToasts(on)
  return null
}
const pairedBox = {
  environmentId: '33333333-3333-4333-8333-333333333333',
  displayName: 'build-box',
  routes: [{ kind: 'tailnet', connection: 'tnc_box' }],
  machine: { kind: 'paired', name: 'build-box' },
  descriptor: null,
  connection: { state: 'up', detail: null, lastReachedAt: null },
  compatibility: 'compatible',
} as unknown as EnvironmentEntry

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  revealed = []
  copied = []
  ;(window as unknown as { api: object }).api = {
    platform: 'darwin',
    environmentsTicket: vi.fn(),
    environmentsList: async () => [pairedBox],
    onEnvironmentsChanged: () => () => undefined,
    showItemInFolder: async (path: string) => void revealed.push(path),
    clipboardWriteText: async (text: string) => void copied.push(text),
  }
  resetEnvironmentsForTests()
  own = {
    home: null,
    takesPart: true,
    upToDate: false,
    waiting: [],
    lastSyncedAt: null,
    candidates: [
      { environmentId: HERE, name: 'dev-macbook-air', here: true },
      { environmentId: MINI, name: 'mac-mini' },
    ],
  } as unknown as HomeMachineState
  studio = fakePairedStudios(
    window.api,
    { 'homeMachine.state': () => own },
    { capabilities: [STUDIO_HOME_MACHINE_CAPABILITY], scopes: ['files:read', 'settings:write'], owner: true },
  )
  useToastStore.setState({ toasts: [] })
  useWorkspaceStore.setState((state) => ({ appSettings: { ...state.appSettings, homeMachineSuggested: false } }))
  root = createRoot(document.createElement('div'))
})
afterEach(() => act(() => root.unmount()))

const show = async (on = true) => {
  await act(async () => root.render(<Host on={on} />))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
}
const press = (id: string) =>
  act(async () =>
    toasts()[0]!
      .actions!.find((each) => each.id === id)!
      .run(),
  )

test('this desktop: the toast counts what was replaced and shows the backup folder', async () => {
  showHomeMachineReplacedToast(replaced, null)
  expect(toasts()).toMatchObject([
    { title: 'mac-mini’s copy replaced 3 settings', description: 'What was there is kept as a backup.' },
  ])
  expect(toasts()[0]!.actions![0]!.label).toBe('Reveal in Finder')
  await press('open')
  expect(revealed).toEqual([FOLDER])
  expect(toasts()).toEqual([])
})

test('one thing is named, and a sync that replaced nothing says nothing', () => {
  showHomeMachineReplacedToast({ ...replaced, count: 0 }, null)
  expect(toasts()).toEqual([])
  showHomeMachineReplacedToast({ ...replaced, count: 1, items: [{ id: 'x', name: 'claude/CLAUDE.md' }] }, 'build-box')
  expect(toasts()[0]!.title).toBe('mac-mini’s copy replaced claude/CLAUDE.md on build-box')
})

test('a paired desktop, and a browser tab, copy the path of the folder', async () => {
  showHomeMachineReplacedToast(replaced, 'build-box')
  expect(toasts()[0]!.title).toBe('mac-mini’s copy replaced 3 settings on build-box')
  await press('copy')
  expect(copied).toEqual([FOLDER])
  useToastStore.setState({ toasts: [] })
  configureWindowStudio(window.api, { anotherMachine: true })
  showHomeMachineReplacedToast(replaced, null)
  expect(toasts()[0]!.actions!.map((each) => each.id)).toEqual(['copy'])
})

test('the primary window follows its own desktop and each paired one', async () => {
  own = {
    ...own,
    home: { environmentId: MINI, name: 'mac-mini', chosenAt: 1, here: false } as HomeMachineState['home'],
  }
  await show()
  // The stand-in pushes to every desktop that is followed: this one and build-box.
  await act(async () => studio.push('homeMachine.replaced', replaced))
  expect(toasts().map((each) => each.title)).toEqual([
    'mac-mini’s copy replaced 3 settings',
    'mac-mini’s copy replaced 3 settings on build-box',
  ])
  await show(false)
  useToastStore.setState({ toasts: [] })
  await act(async () => studio.push('homeMachine.replaced', replaced))
  expect(toasts()).toEqual([])
})

test('no home machine is suggested once ever, leads to the setting, and goes when one is chosen', async () => {
  await show()
  expect(toasts()).toMatchObject([{ title: 'Choose a home machine', autoDismissMs: false }])
  expect(useWorkspaceStore.getState().appSettings.homeMachineSuggested).toBe(true)
  await act(async () =>
    studio.push('homeMachine.changed', {
      ...own,
      home: { environmentId: MINI, name: 'mac-mini', chosenAt: 1, here: false },
    }),
  )
  expect(toasts()).toEqual([])
  await act(async () => studio.push('homeMachine.changed', own))
  expect(toasts()).toEqual([])

  useWorkspaceStore.setState((state) => ({ appSettings: { ...state.appSettings, homeMachineSuggested: false } }))
  await act(async () => studio.push('homeMachine.changed', own))
  await press('choose')
  expect(useWorkspaceStore.getState().settingsOverlay.initialTab).toBe('machines')
  expect(toasts()).toEqual([])
})

test('nothing is suggested without a paired desktop, or in a browser tab', async () => {
  own = { ...own, candidates: own.candidates.slice(0, 1) }
  await show()
  expect(toasts()).toEqual([])
  await act(async () => root.unmount())
  root = createRoot(document.createElement('div'))
  own = { ...own, candidates: [...own.candidates, { environmentId: MINI, name: 'mac-mini' }] as never }
  configureWindowStudio(window.api, { anotherMachine: true })
  await show()
  expect(toasts()).toEqual([])
})

test('a home machine that the policy does not allow is not suggested', async () => {
  own = { ...own, notAllowed: 'Acme has turned off sharing settings.' }
  await show()
  expect(toasts()).toEqual([])
  expect(useWorkspaceStore.getState().appSettings.homeMachineSuggested).toBe(false)
})
