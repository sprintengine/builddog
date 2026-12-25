// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { StudioError } from '../../../../../packages/client-runtime/src/public'
import {
  STUDIO_HOME_MACHINE_CAPABILITY,
  type HomeMachineState,
  type HomeMachineWaiting,
} from '../../../../../packages/studio-protocol/src/public'
import { useToastStore } from '../../store/toastStore'
import { fakePairedStudios, type PairedStudiosDouble } from '../../studio/environmentStudio.double'
import { OWN_DESKTOP } from '../../studio/homeMachine'
import { configureWindowStudio } from '../../studio/windowStudioClient'
import { ConfirmDialogProvider } from '../ui'
import { HomeMachineCard, KeepOwnSettings, PairedDesktopSettings, useHomeMachine } from './HomeMachineSection'

// Settings ▸ Machines, the home machine: every state of this window's own
// desktop and of a paired one, each served by a stand-in for its BuildDog.

const HERE = '11111111-1111-4111-8111-111111111111'
const MINI = '22222222-2222-4222-8222-222222222222'
const BOX = '33333333-3333-4333-8333-333333333333'
const PAIRED = { route: 'tailnet:tnc_box', name: 'build-box' }

function state(over: Partial<HomeMachineState> = {}): HomeMachineState {
  return {
    home: null,
    takesPart: true,
    upToDate: false,
    waiting: [],
    lastSyncedAt: null,
    candidates: [
      { environmentId: HERE, name: 'dev-macbook-air', here: true },
      { environmentId: MINI, name: 'mac-mini' },
      { environmentId: BOX, name: 'build-box' },
    ],
    ...over,
  } as HomeMachineState
}
const homeAt = (environmentId: string, name: string, here = false) =>
  ({ environmentId, name, here, chosenAt: 1 }) as HomeMachineState['home']
const waits = (over: Partial<HomeMachineWaiting>): HomeMachineWaiting => ({
  reason: 'away',
  count: 0,
  items: [],
  ...over,
})
const named = (...names: string[]) => names.map((name) => ({ id: `preference/${name}`, name }))

let root: Root
let host: HTMLDivElement
let studio: PairedStudiosDouble
let own: HomeMachineState
let box: HomeMachineState
let paired = 0

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { api: object }).api = { platform: 'darwin', environmentsTicket: vi.fn() }
  Element.prototype.scrollIntoView = () => undefined
  own = state()
  box = state()
  paired = 0
  useToastStore.setState({ toasts: [] })
  studio = fakePairedStudios(
    window.api,
    {
      'homeMachine.state': (_params, connection) => (connection === 'local' ? own : box),
      'homeMachine.choose': ({ environmentId }) => {
        const found = own.candidates.find((each) => each.environmentId === environmentId)!
        own = { ...own, home: homeAt(found.environmentId, found.name, found.here === true) }
        studio.push('homeMachine.changed', own)
        return own
      },
      'homeMachine.setTakesPart': ({ takesPart }) => {
        own = { ...own, takesPart: takesPart as boolean }
        studio.push('homeMachine.changed', own)
        return own
      },
    },
    { capabilities: [STUDIO_HOME_MACHINE_CAPABILITY], scopes: ['files:read', 'settings:write'], owner: true },
  )
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

function Card() {
  return <HomeMachineCard state={useHomeMachine(OWN_DESKTOP)?.state ?? null} onPair={() => (paired += 1)} />
}
async function show(element: React.ReactNode): Promise<string> {
  await act(async () => root.render(<ConfirmDialogProvider>{element}</ConfirmDialogProvider>))
  await settle()
  return host.textContent ?? ''
}
const button = (text: string) =>
  [...document.querySelectorAll('button')].find((each) => each.textContent === text) as HTMLButtonElement | undefined
const picker = () => host.querySelector<HTMLElement>('[role="combobox"]')
async function pick(name: string): Promise<void> {
  await act(async () => picker()!.click())
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((each) =>
    each.textContent?.includes(name),
  )
  await act(async () => option!.click())
  await settle()
}
const writes = () => studio.calls.filter((call) => /choose|setTakesPart/u.test(call.method))

test('with none chosen, it says what choosing one does, has no switch, and asks before the first choice', async () => {
  expect(await show(<Card />)).toContain('Your other computers copy its settings. Nothing syncs until you choose one.')
  expect(host.querySelector('[role="switch"]')).toBeNull()
  await pick('mac-mini')
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Make mac-mini your home machine?')
  expect(writes()).toEqual([])
  await act(async () => button('Make it the home machine')!.click())
  await settle()
  expect(writes()).toMatchObject([{ connectionId: 'local', params: { environmentId: MINI } }])
  expect(picker()?.textContent).toContain('mac-mini')
})

test('a desktop with no paired desktop, and one that serves no home machine, show nothing', async () => {
  own = state({ candidates: state().candidates.slice(0, 1) })
  expect(await show(<Card />)).toBe('')
  act(() => root.unmount())
  root = createRoot(host)
  studio.capabilities.clear()
  expect(await show(<Card />)).toBe('')
})

test('choosing another home machine asks first, and Cancel changes nothing', async () => {
  own = state({ home: homeAt(MINI, 'mac-mini'), upToDate: true })
  await show(<Card />)
  await pick('This computer')
  const dialog = document.querySelector('[role="dialog"]')
  expect(dialog?.textContent).toContain('Make this computer your home machine?')
  expect(dialog?.textContent).toContain(
    'Your other computers will copy this computer’s settings. Anything that gets replaced is kept as a backup.',
  )
  await act(async () => button('Cancel')!.click())
  await settle()
  expect(writes()).toEqual([])
  await pick('This computer')
  await act(async () => button('Make it the home machine')!.click())
  await settle()
  expect(writes()).toMatchObject([{ params: { environmentId: HERE } }])
})

test('the home machine has no switch to keep its own settings', async () => {
  own = state({ home: homeAt(HERE, 'dev-macbook-air', true), upToDate: true })
  const text = await show(<Card />)
  expect(picker()?.textContent).toContain('This computer')
  expect(text).toContain('Your other computers copy its settings.')
  expect(host.querySelector('[role="switch"]')).toBeNull()
})

test('another machine is home: up to date, not yet, and keeping its own settings', async () => {
  own = state({ home: homeAt(MINI, 'mac-mini'), upToDate: true })
  expect(await show(<Card />)).toContain('This computer is up to date')
  await act(async () => studio.push('homeMachine.changed', { ...own, upToDate: false }))
  expect(host.textContent).toContain('This computer isn’t up to date yet')
  await act(async () => host.querySelector<HTMLElement>('[role="switch"]')!.click())
  await settle()
  expect(writes()).toMatchObject([{ method: 'homeMachine.setTakesPart', params: { takesPart: false } }])
  expect(host.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('true')
  expect(host.textContent).not.toContain('up to date')
})

test.each<[string, Partial<HomeMachineWaiting>, string[]]>([
  [
    'away with changes',
    { reason: 'away', count: 5, items: named('Dictation', 'Branch prefix', 'claude/CLAUDE.md', 'x', 'y') },
    [
      'This computer can’t reach mac-mini',
      'Changes to Dictation, Branch prefix, claude/CLAUDE.md and 2 more are waiting.',
      'Turn on mac-mini and check that Tailscale is connected on both.',
    ],
  ],
  [
    'not allowed by the policy',
    { reason: 'away', count: 1, items: named('Dictation'), message: 'Acme has turned off remote control.' },
    ['Acme has turned off remote control.', 'Changes to Dictation are waiting.'],
  ],
  [
    'the home machine is too old',
    { reason: 'needs_update', count: 1, items: named('Dictation') },
    ['BuildDog on mac-mini is too old to share settings', 'Update it there. Changes to Dictation are waiting.'],
  ],
  [
    'too large here',
    { reason: 'too_large', count: 1, items: named('Claude Code setup') },
    [
      'Too large to copy from this computer',
      'Claude Code setup. Remove files that you don’t need from it on this computer.',
    ],
  ],
  [
    'too large on the home machine',
    { reason: 'too_large', count: 1, items: named('Codex setup'), onHome: true },
    ['Too large to copy from mac-mini', 'on mac-mini.'],
  ],
  [
    'could not write',
    { reason: 'cannot_write', count: 1, items: named('claude/CLAUDE.md'), message: 'The disk is full.' },
    ['Couldn’t save on this computer', 'claude/CLAUDE.md. The disk is full. Check that this computer has free space'],
  ],
])('what waits is said with what to do: %s', async (_name, over, said) => {
  own = state({ home: homeAt(MINI, 'mac-mini'), waiting: [waits(over)] })
  const text = await show(<Card />)
  for (const each of said) expect(text).toContain(each)
  expect(button('Pair')).toBeUndefined()
})

test('a home machine that this computer is not paired with is still named, and Pair goes where pairing is done', async () => {
  own = state({
    home: homeAt(MINI, 'mac-mini'),
    waiting: [waits({ reason: 'not_paired' })],
    candidates: state().candidates.filter((each) => each.environmentId !== MINI),
  })
  const text = await show(<Card />)
  expect(picker()?.textContent).toContain('mac-mini')
  expect(text).toContain('This computer can’t get settings from mac-mini')
  expect(text).toContain('Pair it with mac-mini as your own computer.')
  await act(async () => button('Pair')!.click())
  expect(paired).toBe(1)
})

test('a browser tab calls the desktop that serves it by its name, and says where to pair it', async () => {
  Object.assign(window.api, { clientCapabilities: [] })
  configureWindowStudio(window.api, { anotherMachine: true })
  own = state({ home: homeAt(MINI, 'mac-mini'), waiting: [waits({ reason: 'not_paired' })] })
  const text = await show(<Card />)
  expect(text).toContain('Open BuildDog on dev-macbook-air and pair it with mac-mini as your own computer.')
  expect(text).toContain('Keep dev-macbook-air’s own settings')
  expect(text).not.toMatch(/this computer/iu)
  expect(button('Pair')).toBeUndefined()
})

test('a refused choice is said in a toast, in the words of the desktop', async () => {
  studio.answers['homeMachine.choose'] = () => {
    throw new StudioError('not_found', 'Pair it first.')
  }
  await show(<Card />)
  await pick('mac-mini')
  await act(async () => button('Make it the home machine')!.click())
  await settle()
  expect(useToastStore.getState().toasts).toMatchObject([
    { tone: 'error', title: 'Your home machine didn’t change. Pair it first.' },
  ])
})

const row = () => <PairedDesktopSettings target={PAIRED} name="build-box" own={own} />

test('a paired desktop says on its row how it stands, from its own state', async () => {
  own = state({ home: homeAt(MINI, 'mac-mini'), upToDate: true })
  box = state({ home: homeAt(MINI, 'mac-mini'), upToDate: true })
  expect(await show(row())).toBe('Settings are up to date')
  const say = async (next: Partial<HomeMachineState>) => {
    await act(async () => studio.push('homeMachine.changed', { ...box, ...next }))
    return host.textContent
  }
  expect(await say({ upToDate: false })).toBe('Settings aren’t up to date yet')
  expect(await say({ takesPart: false, upToDate: false })).toBe('Keeps its own settings')
  expect(await say({ home: homeAt(BOX, 'build-box', true) })).toBe('')
  // This computer is home, and is called that on every row.
  expect(
    await say({ home: homeAt(HERE, 'dev-macbook-air'), waiting: [waits({ reason: 'not_paired' })], upToDate: false }),
  ).toBe(
    'build-box can’t get settings from this computerOpen BuildDog on build-box and pair it with this computer as your own computer.',
  )
})

test('a paired desktop that is too old says to update it, and one that is not the owner’s says nothing', async () => {
  own = state({ home: homeAt(HERE, 'dev-macbook-air', true) })
  studio.capabilities.clear()
  expect(await show(row())).toBe('Update BuildDog on build-box. Then it can share settings with your other computers.')
  act(() => root.unmount())
  root = createRoot(host)
  studio = fakePairedStudios(
    window.api,
    {},
    { capabilities: [STUDIO_HOME_MACHINE_CAPABILITY], scopes: ['files:read', 'settings:write'], owner: false },
  )
  expect(await show(row())).toBe('')
})

test('a paired desktop is read again when its connection is back', async () => {
  box = state({ home: homeAt(MINI, 'mac-mini'), upToDate: false })
  await show(row())
  box = { ...box, upToDate: true }
  await act(async () => studio.setState('tnc_box', 'reconnecting'))
  await act(async () => studio.setState('tnc_box', 'open'))
  await settle()
  expect(host.textContent).toBe('Settings are up to date')
})

test('a paired desktop keeps its own settings by its own switch, which the home machine does not have', async () => {
  box = state({ home: homeAt(MINI, 'mac-mini') })
  expect(await show(<KeepOwnSettings target={PAIRED} />)).toBe('Keep build-box’s own settings')
  await act(async () => host.querySelector<HTMLElement>('[role="switch"]')!.click())
  expect(writes()).toMatchObject([{ connectionId: 'tnc_box', params: { takesPart: false } }])
  await act(async () => studio.push('homeMachine.changed', { ...box, home: homeAt(BOX, 'build-box', true) }))
  expect(host.textContent).toBe('')
  await act(async () => studio.push('homeMachine.changed', { ...box, home: null }))
  expect(host.textContent).toBe('')
})

test('a policy that switches the home machine off is said in place of what can be changed', async () => {
  const notAllowed = 'Acme has turned off sharing settings.'
  own = state({ home: homeAt(MINI, 'mac-mini'), notAllowed })
  expect(await show(<Card />)).toContain(notAllowed)
  expect(picker()?.textContent).toContain('mac-mini')
  expect(picker()?.hasAttribute('disabled') || picker()?.getAttribute('aria-disabled') === 'true').toBe(true)
  expect(host.querySelector('[role="switch"]')).toBeNull()

  box = state({ notAllowed })
  expect(await show(row())).toBe(notAllowed)
  box = state({ home: homeAt(MINI, 'mac-mini'), notAllowed })
  expect(await show(<KeepOwnSettings key="managed" target={PAIRED} />)).toBe('')
})
