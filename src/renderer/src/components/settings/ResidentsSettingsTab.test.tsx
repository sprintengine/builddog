// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { STUDIO_RESIDENTS_CAPABILITY } from '../../../../../packages/studio-protocol/src/public'
import { resetEnvironmentsForTests } from '../../hooks/useEnvironments'
import { agentSettingsDouble } from '../../studio/agentSettings.double'
import { fakePairedStudios, type PairedStudiosDouble } from '../../studio/environmentStudio.double'
import { OWN, snapshotOf } from '../residents/residents.double'
import { ConfirmDialogProvider } from '../ui'
import { ResidentsSettingsTab } from './ResidentsSettingsTab'

vi.mock('../../studio/agentSettings', () => import('../../studio/agentSettings.double'))

let root: Root
let host: HTMLDivElement
let studio: PairedStudiosDouble
let residents: object | undefined
const update = vi.fn(async (_patch: object) => ({}) as never)

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.assign(window, { api: { platform: 'darwin' } })
  studio = fakePairedStudios(
    window.api,
    { 'residents.list': () => snapshotOf(), 'residents.computer.delete': () => ({}) },
    { capabilities: [STUDIO_RESIDENTS_CAPABILITY], owner: true },
  )
  resetEnvironmentsForTests()
  Object.assign(window.api, { environmentsList: async () => [OWN], onEnvironmentsChanged: () => () => undefined })
  residents = undefined
  update.mockClear()
  agentSettingsDouble.launchSettingsGet = async () => ({ settings: { residents } }) as never
  agentSettingsDouble.launchSettingsUpdate = update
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
      <ConfirmDialogProvider>
        <ResidentsSettingsTab />
      </ConfirmDialogProvider>,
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
  expect(update).toHaveBeenCalledWith({ residents: { enabled: true } })
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  expect(host.textContent).toContain('Model')
})

test('a policy that forbids them says so, and the switch cannot be turned', async () => {
  residents = { enabled: true, model: null }
  studio.answers['residents.list'] = () => snapshotOf({ availability: 'policy', residents: [] })
  await show()
  expect(toggle().disabled).toBe(true)
  expect(toggle().getAttribute('aria-checked')).toBe('false')
  expect(deletes()).toHaveLength(0)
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
