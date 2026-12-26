// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { DEFAULT_SSH_ENVIRONMENT_SETTINGS, type SshEnvironmentSummary } from '../../../../shared/ssh-environments'
import { useToastStore } from '../../store/toastStore'
import { ConfirmActionHost } from '../actions/confirmAction'
import {
  AddSshMachineDialog,
  SshMachineDetail,
  sshDestination,
  sshMachineMenuItems,
  useSshMachineMenu,
} from './SshMachinesSection'

let root: Root
let host: HTMLDivElement
const calls: Array<[string, unknown]> = []
let machines: SshEnvironmentSummary[] = []
let addAnswer: { ok: true; id: string } | { ok: false; message: string } = { ok: true, id: 'e2' }

const machine = (patch: Partial<SshEnvironmentSummary>): SshEnvironmentSummary => ({
  id: 'e1',
  label: 'build-box',
  destination: 'build-box',
  resolved: { hostname: '192.0.2.10', user: 'dev', port: 22, proxyJump: null },
  environmentId: null,
  settings: { ...DEFAULT_SSH_ENVIRONMENT_SETTINGS },
  addedAt: 0,
  state: 'idle',
  stateText: 'Not connected',
  working: false,
  action: 'connect',
  server: null,
  notes: [],
  ...patch,
})

const api = {
  sshEnvironmentsList: async () => machines,
  sshEnvironmentResolve: async (destination: string) => {
    calls.push(['resolve', destination])
    return {
      ok: true as const,
      destination,
      resolved: { hostname: '192.0.2.10', user: 'dev', port: 2222, proxyJump: 'bastion', notes: [] },
    }
  },
  sshEnvironmentSuggestions: async () => ['build-box', 'mac-mini'],
  sshEnvironmentAdd: async (input: {
    destination: string
  }): Promise<{ ok: true; id: string } | { ok: false; message: string }> => (calls.push(['add', input]), addAnswer),
  sshEnvironmentUpdate: async (id: string, patch: unknown) => (
    calls.push(['update', { id, patch }]),
    { ok: true as const }
  ),
  sshEnvironmentConnect: async (id: string) => (calls.push(['connect', id]), { ok: true as const }),
  sshEnvironmentDisconnect: async (id: string) => (calls.push(['disconnect', id]), { ok: true as const }),
  sshEnvironmentStopServer: async () => ({ ok: true as const }),
  sshEnvironmentUpgradeServer: async (id: string) => (calls.push(['upgrade', id]), { ok: true as const }),
  sshEnvironmentForget: async () => ({ ok: true as const }),
  sshEnvironmentDiagnostics: async () => ({ ok: true as const, text: 'Machine: build-box' }),
  onSshEnvironmentsChanged: () => () => undefined,
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve())
}
const button = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === name,
  ) as HTMLButtonElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  calls.length = 0
  addAnswer = { ok: true, id: 'e2' }
  useToastStore.setState({ toasts: [] })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const render = async (node: React.ReactNode) => {
  act(() =>
    root.render(
      <>
        {node}
        <ConfirmActionHost />
      </>,
    ),
  )
  await flush()
}

test('an SSH machine’s own menu items: Disconnect while connected, Update for a server it may replace, else none', async () => {
  await render(null)
  const run = async ({ act }: { act: () => Promise<unknown> }) => (await act(), true)
  const items = (overrides: Parameters<typeof machine>[0]) =>
    sshMachineMenuItems(machine(overrides), api as never, { run } as never)
  const connected = items({ id: 'e1', state: 'connected', stateText: 'Connected', action: null })
  const blocked = items({ id: 'e2', label: 'mac-mini', state: 'version-blocked', action: 'upgrade' })
  // Connect is the machine list's own action, the same for every machine.
  expect(items({ id: 'e3', label: 'old-box' })).toEqual([])
  expect(connected.map((item) => ('label' in item ? item.label : null))).toEqual(['Disconnect'])
  expect(blocked.map((item) => ('label' in item ? item.label : null))).toEqual(['Update the BuildDog server'])
  ;(connected[0] as { onSelect: () => void }).onSelect()
  expect(calls).toContainEqual(['disconnect', 'e1'])
  ;(blocked[0] as { onSelect: () => void }).onSelect()
  await flush()
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Update the BuildDog server on mac-mini?')
  expect(calls.some(([name]) => name === 'upgrade')).toBe(false)
  await act(async () => button('Update it').click())
  await flush()
  expect(calls).toContainEqual(['upgrade', 'e2'])
})

const field = (name: string) =>
  [...document.querySelectorAll('label')].find((label) => label.textContent?.startsWith(name))!
    .control as HTMLInputElement
const type = async (input: HTMLInputElement, value: string) => {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setValue.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await flush()
}
const submit = async () => {
  await act(async () => document.querySelector('form')!.requestSubmit())
  await flush()
}

test('the destination carries the user name and the port only when they were typed', () => {
  expect(sshDestination(' build-box ', '', '')).toBe('build-box')
  expect(sshDestination('build-box.example.com', 'dev', '2222')).toBe('dev@build-box.example.com:2222')
  // Typed in the fields, they win over what the host was typed with.
  expect(sshDestination('root@build-box:22', 'dev', '2200')).toBe('dev@build-box:2200')
  expect(sshDestination('root@build-box:22', '', '')).toBe('root@build-box:22')
})

test('adding: the hosts of the SSH config are listed under the field with where each goes, and one press adds and connects', async () => {
  let closed = 0
  await render(<AddSshMachineDialog api={api as never} open onClose={() => (closed += 1)} />)
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Add an SSH machine')
  // No list and no Check step until something is typed.
  expect(document.querySelector('[role="listbox"]')).toBeNull()
  expect(button('Check')).toBeUndefined()
  await type(field('SSH host or alias'), 'b')
  const list = document.querySelector('[role="listbox"]')!
  expect([...list.querySelectorAll('[role="option"]')].map((each) => each.textContent)).toEqual([
    'build-boxdev@192.0.2.10:2222 via bastion',
  ])
  // Its address was asked of `ssh -G` as it was shown.
  expect(calls).toContainEqual(['resolve', 'build-box'])
  await act(async () => (list.querySelector('[role="option"]') as HTMLButtonElement).click())
  await flush()
  expect(field('SSH host or alias').value).toBe('build-box')
  expect(document.querySelector('[role="listbox"]')).toBeNull()
  await submit()
  expect(calls).toContainEqual(['add', { destination: 'build-box' }])
  expect(calls).toContainEqual(['connect', 'e2'])
  expect(closed).toBe(1)
  expect(useToastStore.getState().toasts.at(-1)?.title).toBe('build-box is connected')
})

test('a host still listed after the next letter shows where it goes, though its answer came late', async () => {
  const answers: Array<() => void> = []
  const late = {
    ...api,
    sshEnvironmentSuggestions: async () => ['build-box', 'db-box'],
    sshEnvironmentResolve: async (host: string) => {
      await new Promise<void>((resolve) => answers.push(resolve))
      return api.sshEnvironmentResolve(host)
    },
  }
  await render(<AddSshMachineDialog api={late as never} open onClose={() => undefined} />)
  await type(field('SSH host or alias'), 'b')
  await type(field('SSH host or alias'), 'bu')
  answers.forEach((answer) => answer())
  await flush()
  expect(document.querySelector('[role="option"]')?.textContent).toBe('build-boxdev@192.0.2.10:2222 via bastion')
})

test('adding a host with a user name and a port, and the arrow keys pick from the list', async () => {
  await render(<AddSshMachineDialog api={api as never} open onClose={() => undefined} />)
  const host = field('SSH host or alias')
  await type(host, 'm')
  await act(async () => host.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
  expect(host.getAttribute('aria-activedescendant')).toBeTruthy()
  await act(async () => host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  await flush()
  expect(host.value).toBe('mac-mini')
  await type(field('Username'), 'dev')
  await type(field('Port'), '2200')
  await submit()
  expect(calls).toContainEqual(['add', { destination: 'dev@mac-mini:2200' }])
})

test('a host that cannot be added says why in the dialog, which stays open', async () => {
  let closed = 0
  addAnswer = { ok: false, message: "nowhere.example.com's address couldn’t be found." }
  await render(<AddSshMachineDialog api={api as never} open onClose={() => (closed += 1)} />)
  await type(field('SSH host or alias'), 'nowhere.example.com')
  await submit()
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "nowhere.example.com's address couldn’t be found.",
  )
  expect(closed).toBe(0)
  expect(calls.some(([name]) => name === 'connect')).toBe(false)
  // A port that is not a number is caught before anything is asked.
  calls.length = 0
  await type(field('Port'), 'twenty')
  await submit()
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('The port must be a number, such as 22.')
  expect(calls).toEqual([])
})

test('a machine that does not connect says why in the dialog, and trying again adds no second one', async () => {
  let closed = 0
  const answers = [{ ok: false as const, message: 'connect ETIMEDOUT 192.0.2.10:22' }, { ok: true as const }]
  const failing = {
    ...api,
    sshEnvironmentConnect: async (id: string) => (calls.push(['connect', id]), answers.shift()!),
  }
  await render(<AddSshMachineDialog api={failing as never} open onClose={() => (closed += 1)} />)
  await type(field('SSH host or alias'), 'nas')
  await submit()
  expect(closed).toBe(0)
  const alert = document.querySelector('[role="alert"]')?.textContent
  expect(alert).toContain('Couldn’t connect to nas')
  expect(alert).toContain('It took too long to answer.')
  await act(async () => button('Try again').click())
  await flush()
  expect(closed).toBe(1)
  expect(calls.filter(([name]) => name === 'add')).toHaveLength(1)
  expect(calls.filter(([name]) => name === 'connect')).toHaveLength(2)
})

let menuItems: Array<{ id: string; label?: string; onSelect?: () => void }> = []
function MenuHarness({ machine: shown }: { machine: SshEnvironmentSummary }) {
  const menu = useSshMachineMenu(api as never, [shown])
  menuItems = menu.itemsFor(shown) as never
  return <>{menu.dialogs}</>
}

test('Diagnostics, Stop the server and Forget are in the machine’s More menu, and a container’s menu has none of them', async () => {
  const words = (shown: SshEnvironmentSummary) => {
    act(() =>
      root.render(
        <>
          <MenuHarness machine={shown} />
          <ConfirmActionHost />
        </>,
      ),
    )
    return menuItems.map((item) => item.label ?? '—')
  }
  expect(words(machine({}))).toEqual(['Diagnostics', '—', 'Forget'])
  expect(
    words(
      machine({ state: 'connected', action: null, server: { version: '1.0.0', origin: 'bootstrap', startedBy: null } }),
    ),
  ).toEqual(['Disconnect', 'Diagnostics', 'Stop the server', '—', 'Forget'])
  expect(
    words(
      machine({
        container: { host: { kind: 'local' }, image: 'node', name: 'sandbox', createdAt: 0 } as never,
      }),
    ),
  ).toEqual([])
})

test('Diagnostics opens in a dialog of its own', async () => {
  await render(<MenuHarness machine={machine({})} />)
  await act(async () => menuItems.find((item) => item.id === 'diagnostics')!.onSelect!())
  await flush()
  const dialog = document.querySelector('[role="dialog"]')!
  expect(dialog.textContent).toContain('Diagnostics for build-box')
  expect(dialog.textContent).toContain('Machine: build-box')
})

test('the detail: Keep the server running in view, the rest under Advanced, and GitHub CLI as a row of its own', async () => {
  await render(
    <SshMachineDetail
      machine={machine({ gh: { installed: true, version: '2.62.0', signedIn: false, os: 'Linux' } })}
      api={api as never}
    />,
  )
  const text = host.textContent ?? ''
  expect(text).toContain('Keep the server running')
  expect(text).toContain('Not signed in. Run gh auth login in a terminal there.')
  expect(text).not.toContain('Reached as')
  const advanced = document.querySelector<HTMLButtonElement>('button[aria-expanded][aria-label$="Advanced"]')!
  expect(advanced.getAttribute('aria-expanded')).toBe('false')
  const region = document.getElementById(advanced.getAttribute('aria-controls')!)!
  expect(region.hidden).toBe(true)
  expect(region.textContent).toContain('Install directory')
  await act(async () => advanced.click())
  expect(region.hidden).toBe(false)
  // A setting written says what went wrong, when it did.
  api.sshEnvironmentUpdate = async () =>
    ({ ok: false as const, message: 'The install directory must be a path.' }) as never
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="switch"]')][0]!.click())
  await flush()
  expect(useToastStore.getState().toasts.at(-1)?.description).toContain('The install directory must be a path.')
})
