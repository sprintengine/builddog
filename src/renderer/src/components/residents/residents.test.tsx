// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  STUDIO_RESIDENT_COMPUTER_CAPABILITY,
  STUDIO_RESIDENTS_CAPABILITY,
} from '../../../../../packages/studio-protocol/src/public'
import type { EnvironmentEntry } from '../../../../shared/environments'
import { resetEnvironmentsForTests } from '../../hooks/useEnvironments'
import { followedEnvironmentTargets } from '../../studio/environmentChats'
import { readyEnvironmentForSend } from '../../studio/chatContainers'
import { useEnvironmentReach } from '../../hooks/useEnvironmentReach'
import { useFollowWindowEnvironments } from '../../hooks/useFollowWindowEnvironments'
import { fakePairedStudios, type PairedStudiosDouble } from '../../studio/environmentStudio.double'
import { useToastStore } from '../../store/toastStore'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { ConfirmDialogProvider } from '../ui'
import { isResidentsEnvironment } from '../../studio/residents'
import { ResidentChatContext, useResidentChat } from './residentChat'
import { ResidentFigure } from './ResidentFigure'
import { DogThreadRow } from '../panels/agentChat/dogThreadRow'
import { CONTAINER, LOOK, OWN, PAIRED, residentOf, snapshotOf, viewOf } from './residents.double'
import ResidentsPage from './ResidentsPage'
import { ResidentsRailButton } from './ResidentsRailButton'
import { goToResidentOfLink, goToResidentsPlace } from './residentsPlace'

// The pages of the long-lived agents, over doubles of the protocol: this
// desktop, the server in the agents' container, and a paired desktop. The chat
// view itself has tests of its own, so here it only says which chat it was
// given and draws what the page puts at its foot.

const lessMotion = vi.hoisted(() => ({ asked: false }))
vi.mock('../panels/agentChat/reducedMotion', () => ({ prefersReducedMotion: () => lessMotion.asked }))
vi.mock('../panels/AgentChatView', () => ({
  default: function Chat({
    chat,
    agentId,
  }: {
    chat: { environment: { route: string } | null; chatId: string }
    agentId: string
  }) {
    const resident = useResidentChat()
    return (
      <div
        data-chat={`${chat.environment?.route ?? 'local'}/${chat.chatId}/${agentId}`}
        data-face={resident?.face?.name}
      >
        {resident?.foot}
      </div>
    )
  },
}))
vi.mock('../../studio/dogChat', () => ({
  windowOpensDog: async () => true,
  openDogChat: async () => 'w-dog',
  tellStudioDogIs: () => undefined,
  askDogChat: async () => ({ workspaceId: 'w-dog', agentId: 'a-dog' }),
}))

let root: Root
let host: HTMLDivElement
let studio: PairedStudiosDouble

function serve(environments: EnvironmentEntry[] = [OWN, CONTAINER]): void {
  resetEnvironmentsForTests()
  const api = window.api as unknown as Record<string, unknown>
  api.environmentsList = async () => environments
  api.onEnvironmentsChanged = () => () => undefined
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  ;(window as unknown as { api: object }).api = { platform: 'darwin' }
  HTMLElement.prototype.setPointerCapture ??= () => undefined
  studio = fakePairedStudios(
    window.api,
    {
      'residents.list': () => snapshotOf(),
      'residents.open': () => ({ resident: residentOf() }),
      'residents.seen': () => ({}),
      'residents.delete': () => ({}),
      'residents.create': ({ name, look, painting }) => ({
        resident: residentOf({ id: 'r-new', name: name as string, look: look as never, painting: painting as string }),
      }),
      'residents.update': ({ name }) => ({ resident: residentOf({ name: name as string }) }),
      'residents.routine.save': () => ({ routine: {} }),
      'residents.routine.pause': () => ({ routine: {} }),
      'residents.routine.run': () => ({}),
      'computer.take': () => viewOf({ control: 'you' }),
      'computer.handBack': () => viewOf(),
      'computer.input': () => ({}),
      'computer.frameSeen': () => ({}),
    },
    { capabilities: [STUDIO_RESIDENTS_CAPABILITY, STUDIO_RESIDENT_COMPUTER_CAPABILITY], owner: true },
  )
  serve()
  goToResidentsPlace(null)
  useWorkspaceStore.setState((state) => {
    state.appSettings.appearance.dog = false
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  document.body.replaceChildren()
})

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
async function show(node: React.ReactNode = <ResidentsPage onPick={() => undefined} />) {
  await act(async () => root.render(<ConfirmDialogProvider>{node}</ConfirmDialogProvider>))
  for (let turn = 0; turn < 4; turn += 1) await settle()
}
const named = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('button, input, textarea, [role="radio"], [role="menuitem"]')].filter(
    (each) => each.getAttribute('aria-label') === name || each.textContent === name,
  )
async function press(name: string) {
  const element = named(name).at(-1)
  expect(element, `a control called ${name}`).toBeDefined()
  await act(async () => element!.click())
  await settle()
}
async function type(name: string, value: string) {
  const field = named(name)[0] as HTMLInputElement | HTMLTextAreaElement
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const push = (topic: string, payload: unknown) => act(async () => studio.push(topic, payload))
const asked = (method: string) => studio.calls.filter((call) => call.method === method)
const rowNamed = (name: string) =>
  [...host.querySelectorAll('button')].find((each) =>
    [...each.querySelectorAll('span')].some((span) => span.textContent === name),
  )
const railLabels = () => [...host.querySelectorAll('button')].map((each) => each.getAttribute('aria-label'))
const rail = <ResidentsRailButton active={false} onOpen={() => undefined} onSelectDog={() => undefined} />
const dogOn = () =>
  useWorkspaceStore.setState((state) => {
    state.appSettings.appearance.dog = true
  })

test('the rail has the Agents glyph while they are on, only Dog’s own button without them, and nothing with neither', async () => {
  dogOn()
  await show(rail)
  expect(railLabels()).toEqual(['Agents'])
  await push('residents.changed', snapshotOf({ availability: 'off', residents: [] }))
  await settle()
  expect(railLabels()).toEqual(['Open Dog chat'])
  await act(async () =>
    useWorkspaceStore.setState((state) => {
      state.appSettings.appearance.dog = false
    }),
  )
  expect(railLabels()).toEqual([])
})

test('a paired desktop takes Dog’s place on the rail only once it has an agent', async () => {
  dogOn()
  serve([OWN, PAIRED])
  studio.answers['residents.list'] = (_params, connection) =>
    snapshotOf({ availability: connection === 'local' ? 'off' : 'on', residents: [] })
  await show(rail)
  expect(railLabels()).toEqual(['Open Dog chat'])
  // This desktop's own switch is enough, since the page is where the first one is made.
  studio.answers['residents.list'] = () => snapshotOf({ residents: [] })
  await push('residents.changed', snapshotOf({ residents: [] }))
  expect(railLabels()).toEqual(['Agents'])
})

test('a notice about an agent’s chat goes to that agent, and any other chat’s does not', async () => {
  studio.answers['residents.list'] = () =>
    snapshotOf({
      residents: [
        residentOf(),
        residentOf({
          id: 'r-2',
          name: 'Pepper',
          painting: 'night',
          chat: { environmentId: 'env-agents', workspaceId: 'w-2', agentId: 'a-2' },
        }),
      ],
    })
  await show()
  const follow = async (environmentId: string, chatId: string) => {
    let went = false
    await act(async () => {
      went = goToResidentOfLink({ environmentId, chatId })
    })
    await settle()
    return went
  }
  const painting = () => host.querySelector('[data-resident-ground]')!.getAttribute('data-resident-ground')
  expect(await follow('env-elsewhere', 'w-2')).toBe(false)
  expect(painting()).toBe('field')
  expect(await follow('env-agents', 'w-2')).toBe(true)
  expect(painting()).toBe('night')
})

test('a policy against agents on this desktop hides a paired desktop’s too', async () => {
  serve([OWN, PAIRED])
  studio.answers['residents.list'] = (_params, connection) =>
    snapshotOf({ availability: connection === 'local' ? 'policy' : 'on' })
  await show(rail)
  expect(railLabels()).toEqual([])
})

test('the list has Dog first, says who needs the person in words, and names a paired desktop over its agents', async () => {
  dogOn()
  serve([OWN, CONTAINER, PAIRED])
  studio.answers['residents.list'] = (_params, connection) =>
    connection === 'mini'
      ? snapshotOf({ residents: [residentOf({ id: 'r-9', name: 'Moss', state: 'asleep' })] })
      : snapshotOf({ residents: [residentOf({ state: 'needs-you', needs: 'Sign in to the shop' })] })
  await show()
  const text = host.querySelector('aside')!.textContent!
  expect(text.indexOf('Dog')).toBeLessThan(text.indexOf('Biscuit'))
  expect(text).toContain('Needs you: Sign in to the shop')
  expect(host.querySelector('section[aria-label="mac-mini"]')!.textContent).toContain('Moss')
  expect(rowNamed('Moss')!.querySelector('[data-resident-clip]')!.getAttribute('data-resident-clip')).toBe('sleep')
})

test('deleting one asks first, in words that say what goes, and is asked of its own desktop', async () => {
  await show()
  const menu = () =>
    act(async () => {
      rowNamed('Biscuit')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }))
    })
  await menu()
  await press('Delete')
  expect(document.body.textContent).toContain('This deletes the whole chat with Biscuit, its notes and files')
  expect(asked('residents.delete')).toEqual([])
  await press('Cancel')
  expect(asked('residents.delete')).toEqual([])
  await menu()
  await press('Delete')
  await press('Delete')
  expect(asked('residents.delete')).toMatchObject([{ connectionId: 'local', params: { id: 'r-1' } }])
})

test('one is made with its face, painting and what it looks after, and needs a name', async () => {
  await show()
  await press('New agent')
  expect((named('Create')[0] as HTMLButtonElement).disabled).toBe(true)
  await type('Name', '  Plum ')
  await press('Ears')
  await press('Tall')
  await press('Painting')
  await press('Night')
  await type('What should it look after?', 'My reading list')
  await press('Create')
  expect(asked('residents.create')[0]!.params).toMatchObject({
    name: 'Plum',
    look: { colour: 'orange', ears: 'tall' },
    painting: 'night',
    job: 'My reading list',
  })
})

test('a refusal to make one is said where it was made, and what was typed stays', async () => {
  studio.answers['residents.create'] = () => Promise.reject(new Error('Docker is not running.'))
  await show()
  await press('New agent')
  await type('Name', 'Plum')
  await press('Create')
  expect(host.textContent).toContain('Docker is not running.')
  expect((named('Name')[0] as HTMLInputElement).value).toBe('Plum')
})

test('opening one wakes its computer, says the steps, and offers another try when it fails', async () => {
  let refuse: (error: Error) => void = () => undefined
  studio.answers['residents.list'] = () =>
    snapshotOf({
      residents: [residentOf({ chat: null })],
      computer: { state: 'making', steps: ['Building the image', 'Making the computer'], problem: null },
    })
  studio.answers['residents.open'] = () => new Promise((_resolve, reject) => (refuse = reject))
  await show()
  expect(host.textContent).toContain("Getting Biscuit's computer ready")
  expect([...host.querySelectorAll('li')].map((each) => each.textContent)).toEqual([
    'Building the image',
    'Making the computer',
  ])
  await act(async () => refuse(new Error('Docker is not running.')))
  expect(host.textContent).toContain('Docker is not running.')
  expect(host.querySelector('[data-chat]')).toBeNull()
  studio.answers['residents.open'] = () => ({ resident: residentOf() })
  await press('Try again')
  expect(host.querySelector('[data-chat]')!.getAttribute('data-chat')).toBe('ssh:agents/w-1/a-1')
})

test('the chat stands on the agent’s painting, and stays when its computer goes to sleep', async () => {
  await show()
  expect(host.querySelector('[data-resident-ground]')!.getAttribute('data-resident-ground')).toBe('field')
  expect(host.querySelector('[data-chat]')!.getAttribute('data-face')).toBe('Biscuit')
  await push('residents.changed', snapshotOf({ computer: { state: 'stopped', steps: [], problem: null } }))
  expect(host.querySelector('[data-chat]')).not.toBeNull()
})

test('a paired desktop’s agent opens through that desktop, whose list leaves its computer out', async () => {
  const relay = 'relay:mini.env-agents'
  const changed: Array<() => void> = []
  serve([OWN, PAIRED])
  Object.assign(window.api, {
    onEnvironmentsChanged: (listener: () => void) => {
      changed.push(listener)
      return () => undefined
    },
  })
  let sleeping = false
  studio.answers['residents.list'] = (_params, connection) =>
    connection === 'mini'
      ? snapshotOf(sleeping ? { computer: { state: 'stopped', steps: [], problem: null } } : {})
      : snapshotOf({ residents: [] })
  goToResidentsPlace({ kind: 'resident', route: 'tailnet:mini', id: 'r-1' })
  const reach: { current: ReturnType<typeof useEnvironmentReach> } = { current: null }
  function Around() {
    useFollowWindowEnvironments()
    reach.current = useEnvironmentReach(relay, null)
    return <ResidentsPage onPick={() => undefined} />
  }
  await show(<Around />)
  expect(asked('residents.open')).toMatchObject([{ connectionId: 'mini' }])
  expect(host.querySelector('[data-chat]')!.getAttribute('data-chat')).toBe(`${relay}/w-1/a-1`)
  // The chat's rows are followed there, and the chat never says that the machine was forgotten.
  expect(followedEnvironmentTargets()).toContainEqual({ route: relay, name: 'mac-mini' })
  expect(reach.current).toMatchObject({ kind: 'up', name: 'mac-mini' })

  // The list is read again, still without it, and the connection stays.
  await act(async () => changed.forEach((tell) => tell()))
  await settle()
  await push('computer.changed', viewOf())
  await press("Watch Biscuit's browser")
  await push('computer.frames', frame(3))
  await act(async () => host.querySelector('img')!.dispatchEvent(new Event('load')))
  await press('Take control')
  expect(asked('computer.frameSeen')).toMatchObject([{ connectionId: relay }])
  expect(asked('computer.take')).toMatchObject([{ connectionId: relay }])

  // A message to the sleeping computer wakes it on the desktop that keeps it.
  sleeping = true
  await push('residents.changed', snapshotOf({ computer: { state: 'stopped', steps: [], problem: null } }))
  await act(async () => readyEnvironmentForSend(relay))
  expect(asked('residents.open').at(-1)).toMatchObject({ params: { id: 'r-1' } })
  expect(asked('residents.open')).toHaveLength(2)
})

test('unread is cleared once the chat is seen', async () => {
  studio.answers['residents.list'] = () => snapshotOf({ residents: [residentOf({ unread: true })] })
  await show()
  expect(asked('residents.seen')).toMatchObject([{ params: { id: 'r-1' } }])
})

test('an agent that needs the person shows its reason in the chat, and Take control opens the browser', async () => {
  await show()
  await push('computer.changed', viewOf({ help: { reason: 'Please sign in to the shop.', since: 1 } }))
  expect(host.querySelector('[data-chat]')!.textContent).toContain('Please sign in to the shop.')
  await press('Take control')
  expect(asked('computer.take')).toMatchObject([{ connectionId: 'ssh:agents', params: { resident: 'r-1' } }])
  expect(host.querySelector('[data-chat]')).toBeNull()
  expect(host.querySelector('.resident-frame')!.hasAttribute('data-mine')).toBe(true)
})

const frame = (seq: number) => ({ seq, jpeg: 'AAAA', width: 1280, height: 800 })
async function watch() {
  await show()
  await push('computer.changed', viewOf())
  await press("Watch Biscuit's browser")
}

test('each picture is said to be seen only once it is drawn', async () => {
  await watch()
  await push('computer.frames', frame(7))
  expect(asked('computer.frameSeen')).toEqual([])
  await act(async () => host.querySelector('img')!.dispatchEvent(new Event('load')))
  expect(asked('computer.frameSeen')).toMatchObject([{ params: { resident: 'r-1', seq: 7 } }])
  await act(async () => host.querySelector('img')!.dispatchEvent(new Event('load')))
  expect(asked('computer.frameSeen')).toHaveLength(1)
})

test('the browser says that the agent is browsing only while it works', async () => {
  await watch()
  const status = () => host.querySelector('.resident-plate [role="status"]')!.textContent
  expect(status()).toBe('')
  await push('residents.changed', snapshotOf({ residents: [residentOf({ state: 'working' })] }))
  expect(status()).toBe('Biscuit is browsing')
})

test('the mouse, keys and a paste reach the page only while the person has control, and leaving hands back', async () => {
  await watch()
  await push('computer.frames', frame(1))
  expect(named('Type on the page')).toEqual([])
  await press('Take control')
  const hands = named('Type on the page')[0]!
  hands.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 400 }) as DOMRect
  const events = () => asked('computer.input').flatMap((call) => call.params.events as object[])
  await act(async () => {
    hands.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 320, clientY: 200, detail: 2 }))
    hands.dispatchEvent(
      new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 0, clientY: 0, deltaY: 30 }),
    )
    hands.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Tab', code: 'Tab' }))
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.assign(paste, { clipboardData: { getData: () => 'secret' } })
    hands.dispatchEvent(paste)
  })
  await settle()
  expect(events()).toEqual([
    { kind: 'pointer', type: 'down', x: 640, y: 400, button: 'left', clicks: 2 },
    { kind: 'wheel', x: 0, y: 0, dx: 0, dy: 30 },
    { kind: 'key', type: 'down', key: 'Tab', code: 'Tab' },
    { kind: 'text', text: 'secret' },
  ])
  await press('Back to the chat')
  expect(asked('computer.handBack')).toHaveLength(1)
})

test('a character made with Option reaches the page as text', async () => {
  await watch()
  await press('Take control')
  const hands = named('Type on the page')[0] as HTMLTextAreaElement
  const down = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: '#', code: 'Digit3', altKey: true })
  await act(async () => hands.dispatchEvent(down))
  expect(down.defaultPrevented).toBe(false)
  await type('Type on the page', '#')
  await settle()
  expect(asked('computer.input').flatMap((call) => call.params.events)).toEqual([{ kind: 'text', text: '#' }])
  expect(hands.value).toBe('')
})

test('going to no page keeps the address and Hand back while the person has control', async () => {
  await watch()
  await press('Take control')
  await push('computer.changed', viewOf({ control: 'you', open: false, url: null, title: null }))
  expect(named('Hand back')).toHaveLength(1)
  expect(named('Address')).toHaveLength(1)
  await press('Hand back')
  await push('computer.changed', viewOf({ open: false, url: null, title: null }))
  expect(named('Address')).toHaveLength(0)
  expect(host.querySelector('.resident-frame')).toBeNull()
})

test('pictures stop while the window is hidden', async () => {
  await watch()
  await push('computer.frames', frame(1))
  const src = () => host.querySelector('img')!.getAttribute('src')
  const before = src()
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
  await act(async () => document.dispatchEvent(new Event('visibilitychange')))
  await push('computer.frames', { ...frame(2), jpeg: 'BBBB' })
  expect(src()).toBe(before)
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  await act(async () => document.dispatchEvent(new Event('visibilitychange')))
})

test('a routine is added on a schedule, paused and run', async () => {
  const routine = {
    id: 'rt-1',
    residentId: 'r-1',
    title: 'Download new invoices',
    prompt: 'Get them.',
    schedule: { cron: '0 8 * * 1', timezone: 'UTC' },
    pausedAt: null,
    nextAt: null,
    lastRun: null,
  }
  studio.answers['residents.list'] = () =>
    snapshotOf({ routines: [routine, { ...routine, id: 'x', residentId: 'r-2' }] })
  await show()
  await press('Routines')
  expect(document.body.textContent!.split('Download new invoices')).toHaveLength(2)
  await press('Actions for Download new invoices')
  await press('Pause')
  expect(asked('residents.routine.pause')).toMatchObject([{ params: { id: 'rt-1', paused: true } }])
  await press('Actions for Download new invoices')
  await press('Run now')
  expect(asked('residents.routine.run')).toMatchObject([{ params: { id: 'rt-1' } }])
  // Starting is all that the answer says. How it went is the routine's last run.
  expect(useToastStore.getState().toasts.map((toast) => toast.title)).toEqual(['Starting Download new invoices'])
  await push(
    'residents.changed',
    snapshotOf({ routines: [{ ...routine, lastRun: { at: 1, ok: false, message: 'Docker is not running.' } }] }),
  )
  expect(document.body.textContent).toContain("The last run didn't work: Docker is not running.")
  await press('Add a routine')
  expect(named('Once')).toEqual([])
  await type('Title', 'Check the sites')
  await type('What to do', 'See that all four are up.')
  await press('Save')
  expect(asked('residents.routine.save')[0]!.params).toMatchObject({
    residentId: 'r-1',
    title: 'Check the sites',
    prompt: 'See that all four are up.',
    schedule: { cron: '0 8 * * *' },
  })
})

test('a routine’s message is a line with its name, not the person’s bubble', async () => {
  const text = '[Routine: Check the sites]\n\nSee that all four are up.'
  const row = { kind: 'user', id: 'u', entry: { kind: 'user', id: 'u', text } } as never
  await show(
    <ResidentChatContext.Provider value={{ face: null, foot: null }}>
      <DogThreadRow row={row} chrome={{} as never} />
    </ResidentChatContext.Provider>,
  )
  const line = host.querySelector('[data-routine-message]')!
  expect(line.textContent).toContain('Check the sites')
  expect(line.textContent).not.toContain('See that all four are up.')
})

test('the chats of the agents’ computer stay theirs after the agents are turned off', async () => {
  await show(rail)
  expect(isResidentsEnvironment('env-agents')).toBe(true)
  expect(isResidentsEnvironment('env-mini')).toBe(false)
  await push('residents.changed', snapshotOf({ availability: 'off', residents: [] }))
  expect(isResidentsEnvironment('env-agents')).toBe(true)
})

test('a face plays its clip, and holds still for a person who asks for less motion', async () => {
  const animate = vi.fn(() => ({ cancel: () => undefined }))
  Object.assign(HTMLElement.prototype, { animate })
  await show(<ResidentFigure look={LOOK} clip="working" size={36} />)
  expect(animate).toHaveBeenCalled()
  animate.mockClear()
  lessMotion.asked = true
  await show(<ResidentFigure key="still" look={LOOK} clip="working" size={36} />)
  expect(animate).not.toHaveBeenCalled()
  expect(host.querySelectorAll('svg path').length).toBeGreaterThan(3)
  Reflect.deleteProperty(HTMLElement.prototype, 'animate')
  lessMotion.asked = false
})
