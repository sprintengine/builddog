// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import {
  STUDIO_AGENT_SETTINGS_CAPABILITY,
  STUDIO_HOME_MACHINE_CAPABILITY,
  STUDIO_RESIDENTS_CAPABILITY,
} from '../../../../../packages/studio-protocol/src/public'
import { resetEnvironmentsForTests } from '../../hooks/useEnvironments'
import { fakePairedStudios, type PairedStudiosDouble } from '../../studio/environmentStudio.double'
import { homeAt, OWN, PAIRED, snapshotOf } from '../residents/residents.double'
import { ConfirmActionHost } from '../actions/confirmAction'
import { ResidentsSettingsTab } from './ResidentsSettingsTab'

let root: Root
let host: HTMLDivElement
let studio: PairedStudiosDouble
let residents: object | undefined
const updates = () =>
  studio.calls
    .filter((call) => call.method === 'launchSettings.update')
    .map(({ connectionId, params }) => [connectionId, params.patch])

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.assign(window, { api: { platform: 'darwin' } })
  studio = fakePairedStudios(
    window.api,
    {
      'homeMachine.state': () => homeAt(null),
      'launchSettings.get': () => ({ settings: { residents } }),
      'launchSettings.update': () => ({}),
      'residents.list': () => snapshotOf(),
      'residents.computer.delete': () => ({}),
    },
    {
      capabilities: [STUDIO_RESIDENTS_CAPABILITY, STUDIO_AGENT_SETTINGS_CAPABILITY, STUDIO_HOME_MACHINE_CAPABILITY],
      owner: true,
      scopes: ['workspaces:read', 'workspaces:operate', 'files:read', 'settings:write'],
    },
  )
  resetEnvironmentsForTests()
  Object.assign(window.api, { environmentsList: async () => [OWN], onEnvironmentsChanged: () => () => undefined })
  residents = undefined
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
})

async function show() {
  await act(async () =>
    root.render(
      <>
        <ResidentsSettingsTab />
        <ConfirmActionHost />
      </>,
    ),
  )
  for (let turn = 0; turn < 4; turn += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
}
const toggle = () => host.querySelector<HTMLButtonElement>('[role="switch"]')!
const deletes = () =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].filter((each) => each.textContent === 'Delete computer')

test('they are off until turned on, and the rest shows only while they are on', async () => {
  await show()
  expect(toggle().getAttribute('aria-checked')).toBe('false')
  expect(host.textContent).not.toContain('Model')
  await act(async () => toggle().click())
  expect(updates()).toEqual([['local', { residents: { enabled: true } }]])
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  expect(host.textContent).toContain('Model')
})

test('without Docker the page says so before the switch, and looks again when the person comes back', async () => {
  let state = 'missing'
  Object.assign(window.api, {
    containerDockerStatus: async () => ({ state, words: '', imageReady: false, canStart: null }),
  })
  await show()
  expect(host.textContent).toContain('Docker isn’t installed')
  state = 'ready'
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect(host.textContent).not.toContain('Docker isn’t installed')
})

test('it says which step their computer is at while it is made', async () => {
  residents = { enabled: true, model: null }
  const making = snapshotOf({ computer: { state: 'making', steps: ['Building the image'], problem: null } })
  studio.answers['residents.list'] = () => making
  await show()
  await act(async () => studio.push?.('residents.changed', making))
  expect(host.textContent).toContain('Setting up their computer')
  expect(host.textContent).toContain('Building the image')
})

test('a policy that forbids them says so, and the switch cannot be turned', async () => {
  residents = { enabled: true, model: null }
  studio.answers['residents.list'] = () => snapshotOf({ availability: 'policy', residents: [] })
  await show()
  expect(toggle().disabled).toBe(true)
  expect(toggle().getAttribute('aria-checked')).toBe('false')
  expect(deletes()).toHaveLength(0)
})

test('working with other chats is a switch of its own, off at first, and not one that a policy or an older desktop has', async () => {
  residents = { enabled: true, model: null, workWithChats: null }
  const named = () => [...host.querySelectorAll<HTMLButtonElement>('[role="switch"]')][1]
  await show()
  expect(named()).toBeUndefined()
  studio.answers['residents.list'] = () => snapshotOf({ workWithChats: 'policy' })
  await act(async () => root.unmount())
  root = createRoot(host)
  await show()
  await act(async () => studio.push?.('residents.changed', snapshotOf({ workWithChats: 'policy' })))
  expect(named()!.disabled).toBe(true)
  await act(async () => studio.push?.('residents.changed', snapshotOf({ workWithChats: 'off' })))
  expect(named()!.getAttribute('aria-checked')).toBe('false')
  await act(async () => named()!.click())
  expect(updates()).toEqual([['local', { residents: { workWithChats: true } }]])
})

test('deleting their computer says what goes before it does', async () => {
  residents = { enabled: true, model: null }
  await show()
  await act(async () => deletes()[0]!.click())
  const asked = () => studio.calls.filter((call) => call.method === 'residents.computer.delete')
  expect(asked()).toHaveLength(0)
  expect(document.querySelector('[role="dialog"], [role="alertdialog"]')!.textContent).toContain(
    "This deletes every dog bot's chat, notes and files",
  )
  await act(async () => deletes().at(-1)!.click())
  expect(asked()).toHaveLength(1)
})

const switches = () =>
  [...host.querySelectorAll('[role="switch"]')].map((each) => [
    document.getElementById(each.getAttribute('aria-labelledby')!)?.textContent,
    each.getAttribute('aria-checked'),
  ])
const pairedWith = (entry = PAIRED) => Object.assign(window.api, { environmentsList: async () => [OWN, entry] })

test('the switch is the home machine’s, and this desktop has one only where it was ever used', async () => {
  pairedWith()
  studio.answers['homeMachine.state'] = () => homeAt(PAIRED)
  let own: object | undefined
  studio.answers['launchSettings.get'] = (_params, connection) => ({
    settings: { residents: connection === 'mini' ? { enabled: false, model: null } : own },
  })
  await show()
  expect(switches()).toEqual([['Dog bots on mac-mini', 'false']])
  await act(async () => toggle().click())
  expect(updates()).toEqual([['mini', { residents: { enabled: true } }]])

  await act(async () => root.unmount())
  root = createRoot(host)
  own = { enabled: true, model: null }
  await show()
  expect(switches()).toEqual([
    ['Dog bots on mac-mini', 'false'],
    ['Dog bots on this computer', 'true'],
  ])
  expect(host.textContent).toContain('New ones are made on mac-mini')
})

test('a home machine that is away has no switch to press', async () => {
  pairedWith({ ...PAIRED, connection: { state: 'offline', detail: null, lastReachedAt: null } })
  studio.answers['homeMachine.state'] = () => homeAt(PAIRED)
  await show()
  expect(switches()).toEqual([])
  expect(host.textContent).toContain("Can't reach mac-mini")
})
