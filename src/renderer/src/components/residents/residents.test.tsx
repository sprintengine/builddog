// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  STUDIO_HOME_MACHINE_CAPABILITY,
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
import { useAppUpdateStore } from '../../store/appUpdateStore'
import { useToastStore } from '../../store/toastStore'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { ConfirmDialogProvider } from '../ui'
import { configureWindowStudio } from '../../studio/windowStudioClient'
import { isResidentsEnvironment, residentHomeOf } from '../../studio/residents'
import { ResidentChatContext, useResidentChat } from './residentChat'
import { ResidentFigure } from './ResidentFigure'
import { ResidentThreadRow } from '../panels/agentChat/residentThreadRow'
import { CONTAINER, homeAt, LOOK, OWN, PAIRED, residentOf, snapshotOf, viewOf } from './residents.double'
import { noNewOneWords } from './ResidentsList'
import ResidentsPage from './ResidentsPage'
import { ResidentsRailButton } from './ResidentsRailButton'
import { usePaintingOnScreen } from './paintingOnScreen'
import { goToResidentOfLink, goToResidentsPlace } from './residentsPlace'

// The pages of the long-lived agents, over doubles of the protocol: this
// desktop, the server in the agents' container, and a paired desktop. The chat
// view itself has tests of its own, so here it only says which chat it was
// given and draws what the page puts at its foot.

const managed = vi.hoisted(() => ({ policy: null as unknown }))
vi.mock('../../studio/managedPolicy', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../studio/managedPolicy')>()
  return {
    ...real,
    useManagedPolicy: (api?: object) => {
      const own = real.useManagedPolicy(api)
      return managed.policy ? { policy: managed.policy, organization: 'Acme', supportUrl: null } : own
    },
  }
})

const lessMotion = vi.hoisted(() => ({ asked: false }))
vi.mock('../panels/agentChat/reducedMotion', () => ({ prefersReducedMotion: () => lessMotion.asked }))
// The policy of the desktop that keeps the dog bots, where a test gives it one.
const desktopPolicy = vi.hoisted(() => ({ managed: null as unknown }))
vi.mock('../../studio/machineManagedPolicy', () => ({ useMachineManagedPolicy: () => desktopPolicy.managed }))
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
        data-face={resident?.face.name}
      >
        {resident?.foot}
      </div>
    )
  },
}))

let root: Root
let host: HTMLDivElement
let studio: PairedStudiosDouble
const environmentListeners = new Set<() => void>()

function serve(environments: EnvironmentEntry[] = [OWN, CONTAINER]): void {
  resetEnvironmentsForTests()
  environmentListeners.clear()
  const api = window.api as unknown as Record<string, unknown>
  api.environmentsList = async () => environments
  api.onEnvironmentsChanged = (listener: () => void) => {
    environmentListeners.add(listener)
    return () => void environmentListeners.delete(listener)
  }
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  ;(window as unknown as { api: object }).api = { platform: 'darwin' }
  HTMLElement.prototype.setPointerCapture ??= () => undefined
  studio = fakePairedStudios(
    window.api,
    {
      'homeMachine.state': () => homeAt(null),
      'residents.list': () => snapshotOf(),
      'residents.open': () => ({ resident: residentOf() }),
      'residents.computer.check': () => ({ problem: null }),
      'residents.seen': () => ({}),
      'residents.delete': () => ({}),
      'residents.create': ({ name, look, painting }) => ({
        resident: residentOf({ id: 'r-new', name: name as string, look: look as never, painting: painting as string }),
      }),
      'residents.update': ({ name }) => ({ resident: residentOf({ name: name as string }) }),
      'residents.routine.save': () => ({ routine: {} }),
      'residents.routine.pause': () => ({ routine: {} }),
      'residents.routine.run': () => ({}),
      'residents.key.save': () => ({}),
      'residents.key.forget': () => ({}),
      'residents.chat.allow': () => ({}),
      'residents.chat.forbid': () => ({}),
      'computer.take': () => viewOf({ control: 'you' }),
      'computer.handBack': () => viewOf(),
      'computer.input': () => ({}),
      'computer.frameSeen': () => ({}),
    },
    {
      capabilities: [STUDIO_RESIDENTS_CAPABILITY, STUDIO_RESIDENT_COMPUTER_CAPABILITY, STUDIO_HOME_MACHINE_CAPABILITY],
      owner: true,
      scopes: ['workspaces:read', 'workspaces:operate', 'files:read', 'settings:write'],
    },
  )
  serve()
  goToResidentsPlace(null)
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
    (each) =>
      each.getAttribute('aria-label') === name ||
      each.textContent === name ||
      (each as HTMLInputElement).labels?.[0]?.textContent === name,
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
/** The machines read differently now, as when a connection drops. */
async function relist(environments: EnvironmentEntry[]) {
  Object.assign(window.api, { environmentsList: async () => environments })
  await act(async () => environmentListeners.forEach((listener) => listener()))
  await settle()
}
const push = (topic: string, payload: unknown) => act(async () => studio.push(topic, payload))
const asked = (method: string) => studio.calls.filter((call) => call.method === method)
const rowNamed = (name: string) =>
  [...host.querySelectorAll('button')].find((each) =>
    [...each.querySelectorAll('span')].some((span) => span.textContent === name),
  )
const railLabels = () => [...host.querySelectorAll('button')].map((each) => each.getAttribute('aria-label'))
const rail = <ResidentsRailButton active={false} onOpen={() => undefined} />

test('the rail has their button while they are on, and nothing without them', async () => {
  await show(rail)
  expect(railLabels()).toEqual(['Dog bots'])
  await push('residents.changed', snapshotOf({ availability: 'off', residents: [] }))
  await settle()
  expect(railLabels()).toEqual([])
})

test('a paired desktop puts the button on the rail only once it has an agent', async () => {
  serve([OWN, PAIRED])
  studio.answers['residents.list'] = (_params, connection) =>
    snapshotOf({ availability: connection === 'local' ? 'off' : 'on', residents: [] })
  await show(rail)
  expect(railLabels()).toEqual([])
  // This desktop's own switch is enough, since the page is where the first one is made.
  studio.answers['residents.list'] = () => snapshotOf({ residents: [] })
  await push('residents.changed', snapshotOf({ residents: [] }))
  expect(railLabels()).toEqual(['Dog bots'])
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

test('it is one list, which says who needs the person in words, and names the computer of one that lives elsewhere', async () => {
  serve([OWN, CONTAINER, PAIRED])
  studio.answers['residents.list'] = (_params, connection) =>
    connection === 'mini'
      ? snapshotOf({ residents: [residentOf({ id: 'r-9', name: 'Moss', state: 'asleep' })] })
      : snapshotOf({ residents: [residentOf({ state: 'needs-you', needs: 'Sign in to the shop' })] })
  await show()
  const text = host.querySelector('aside')!.textContent!
  expect(text).toContain('Needs you: Sign in to the shop')
  expect(rowNamed('Moss')!.textContent).toContain('mac-mini')
  expect(rowNamed('Biscuit')!.textContent).not.toContain('This computer')
  expect(rowNamed('Moss')!.querySelector('[data-resident-clip]')!.getAttribute('data-resident-clip')).toBe('sleep')
})

test('with a home machine, a new one is made there and nowhere else, and it leads the list', async () => {
  serve([OWN, CONTAINER, PAIRED])
  studio.answers['homeMachine.state'] = () => homeAt(PAIRED)
  studio.answers['residents.list'] = (_params, connection) =>
    connection === 'mini'
      ? snapshotOf({ residents: [residentOf({ id: 'r-9', name: 'Moss' })] })
      : snapshotOf({ residents: [residentOf()] })
  await show()
  const text = host.querySelector('aside')!.textContent!
  expect(text.indexOf('Moss')).toBeLessThan(text.indexOf('Biscuit'))
  expect(rowNamed('Biscuit')!.textContent).toContain('This computer')
  expect(rowNamed('Moss')!.textContent).not.toContain('mac-mini')
  expect(named('New dog bot')).toHaveLength(1)
  await press('New dog bot')
  await type('Name', 'Plum')
  await press('Create')
  expect(asked('residents.create')).toMatchObject([{ connectionId: 'mini', params: { name: 'Plum' } }])
})

test('a browser tab calls the desktop that serves it by its name', async () => {
  serve([OWN, PAIRED])
  configureWindowStudio(window.api, { anotherMachine: true })
  studio.answers['homeMachine.state'] = () => ({
    ...homeAt(PAIRED),
    candidates: [{ environmentId: 'env-local', name: 'build-box', here: true }],
  })
  await show()
  expect(host.querySelector('aside')!.textContent).toContain('Biscuitbuild-box')
})

test('the home machine’s switch puts the button on every desktop’s rail', async () => {
  serve([OWN, PAIRED])
  studio.answers['homeMachine.state'] = () => homeAt(PAIRED)
  studio.answers['residents.list'] = (_params, connection) =>
    snapshotOf({ availability: connection === 'mini' ? 'on' : 'off', residents: [] })
  await show(rail)
  expect(railLabels()).toEqual(['Dog bots'])
})

test('a home machine that is away is said so, with nothing to make one with, and the others keep working', async () => {
  serve([OWN, CONTAINER, { ...PAIRED, connection: { state: 'offline', detail: null, lastReachedAt: null } }])
  studio.answers['homeMachine.state'] = () => homeAt(PAIRED)
  studio.answers['residents.list'] = (_params, connection) => {
    if (connection === 'mini') throw new Error('It does not answer.')
    return snapshotOf()
  }
  await show()
  expect(named('New dog bot')).toEqual([])
  expect(host.querySelector('aside')!.textContent).toContain("Can't reach mac-mini. New dog bots are made there.")
  expect(host.querySelector('[data-chat]')!.getAttribute('data-chat')).toBe('ssh:agents/w-1/a-1')
})

test('a home machine where they are off leads to Settings', async () => {
  serve([OWN, PAIRED])
  studio.answers['homeMachine.state'] = () => homeAt(PAIRED)
  studio.answers['residents.list'] = (_params, connection) =>
    snapshotOf({ availability: connection === 'mini' ? 'off' : 'on', residents: [] })
  await show()
  expect(host.textContent).toContain('Dog bots are turned off on mac-mini')
  expect(named('Open Settings')).toHaveLength(1)
})

test('what was typed stays when the connection to the home machine drops while one is made', async () => {
  serve([OWN, PAIRED])
  studio.answers['homeMachine.state'] = () => homeAt(PAIRED)
  await show()
  await press('New dog bot')
  await type('Name', 'Plum')
  await relist([OWN, { ...PAIRED, connection: { state: 'offline', detail: null, lastReachedAt: null } }])
  expect(host.querySelector('aside')!.textContent).toContain("Can't reach mac-mini")
  expect((named('Name')[0] as HTMLInputElement).value).toBe('Plum')
})

test('another home machine that is chosen while one is made is where it is made', async () => {
  serve([OWN, PAIRED])
  studio.answers['homeMachine.state'] = () => homeAt(PAIRED)
  await show()
  await press('New dog bot')
  await type('Name', 'Plum')
  await push('homeMachine.changed', homeAt(OWN))
  await press('Create')
  const made = asked('residents.create')
  expect(made).toMatchObject([{ params: { name: 'Plum' } }])
  expect(made[0]!.connectionId).not.toBe('mini')
})

test('a maker does not stay open for a desktop that is no longer the home machine', async () => {
  serve([OWN, PAIRED])
  studio.answers['homeMachine.state'] = () => homeAt(PAIRED)
  await show()
  await press('New dog bot')
  await push(
    'homeMachine.changed',
    homeAt({ ...PAIRED, environmentId: 'env-unknown' as never, displayName: 'build-box' }),
  )
  expect(named('Create')).toEqual([])
  expect(host.textContent).toContain("Can't reach build-box")
})

test('where a new one is made, and why not', () => {
  const desktop = (patch: object, snapshot = snapshotOf()) => ({
    target: { route: 'local', name: 'BuildDog' },
    name: null,
    snapshot,
    ...patch,
  })
  const own = desktop({})
  const mini = (availability: 'on' | 'off' | 'policy') =>
    desktop({ target: { route: 'tailnet:mini', name: 'mac-mini' }, name: 'mac-mini' }, snapshotOf({ availability }))
  const { home } = homeAt(PAIRED)
  const at = (all: Parameters<typeof residentHomeOf>[1], entry: EnvironmentEntry = PAIRED) => {
    const { name, state } = residentHomeOf(home, all, [OWN, entry])
    return [name, state]
  }
  expect(residentHomeOf(undefined, [own], [OWN]).state).toBe('asking')
  expect(residentHomeOf(null, [own], [OWN])).toMatchObject({ name: null, state: 'ready' })
  expect(residentHomeOf(homeAt(OWN).home, [own], [OWN])).toMatchObject({ name: null, state: 'ready' })
  expect(at([own, mini('on')])).toEqual(['mac-mini', 'ready'])
  expect(at([own, mini('off')])).toEqual(['mac-mini', 'off'])
  expect(at([own, mini('policy')])).toEqual(['mac-mini', 'policy'])
  expect(at([desktop({}, snapshotOf({ availability: 'policy' })), mini('on')])).toEqual([null, 'policy'])
  // One that this desktop has no pairing with is out of reach.
  expect(residentHomeOf(home, [own], [OWN])).toMatchObject({ name: 'mac-mini', state: 'away' })
  const forbidden = {
    ...PAIRED,
    connection: {
      state: 'offline',
      detail: 'Acme has turned off remote control.',
      lastReachedAt: null,
      notAllowed: true,
    },
  } as EnvironmentEntry
  expect(noNewOneWords(residentHomeOf(home, [own], [OWN, forbidden]))).toBe('Acme has turned off remote control.')
  expect(at([own])).toEqual(['mac-mini', 'asking'])
  expect(at([own], { ...PAIRED, descriptor: { capabilities: [] } as never })).toEqual(['mac-mini', 'old'])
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

test('one is made with its face, painting and what it looks after', async () => {
  await show()
  await press('New dog bot')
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

test('a desktop that cannot run one says so before the maker, and what to do about it', async () => {
  studio.answers['residents.list'] = () => snapshotOf({ residents: [] })
  studio.answers['residents.computer.check'] = () => ({ problem: { words: 'Docker is not running.', canFix: true } })
  await show()
  expect(host.textContent).toContain('Docker is not running.')
  expect(named('Create')).toHaveLength(0)
  expect(named('Set up Docker')).toHaveLength(1)
  studio.answers['residents.computer.check'] = () => ({ problem: null })
  await press('Check again')
  expect(named('Create')).toHaveLength(1)
})

test('a build that can never run one looks for a newer one, before the maker and on a page that did not open', async () => {
  studio.answers['residents.computer.check'] = () => ({ problem: { words: 'This version can’t.', canFix: false } })
  studio.answers['residents.list'] = () => snapshotOf({ residents: [] })
  const updateCheck = vi.fn(async () => ({ ok: true, state: { status: 'not_available', packaged: true }, message: '' }))
  Object.assign(window.api, { updateCheck })
  await show()
  expect(host.textContent).toContain('This version can’t.')
  expect(named('Check again')).toHaveLength(0)
  await press('Check for updates')
  expect(updateCheck).toHaveBeenCalledTimes(1)
  expect(host.textContent).toContain('You already have the newest version.')

  // A newer one is fetched in Settings, where its download shows.
  updateCheck.mockResolvedValue({
    ok: true,
    state: { status: 'available', packaged: true, updateVersion: '0.7.0' } as never,
    message: '',
  })
  await press('Check for updates')
  expect(host.textContent).toContain('BuildDog 0.7.0 is ready for you.')
  expect(named('Check for updates')).toHaveLength(0)
  await press('Get the update')
  expect(useWorkspaceStore.getState().settingsOverlay).toMatchObject({ initialTab: 'general' })

  studio.answers['residents.open'] = () => Promise.reject(new Error('It could not be made.'))
  await push('residents.changed', snapshotOf({ residents: [residentOf({ chat: null })] }))
  await settle()
  // One reason, not two, and no other try, which would end the same way.
  expect(host.textContent).toMatch(/Couldn['’]t open BiscuitThis version can’t\./)
  expect(named('Try again')).toHaveLength(0)
  expect(named('Get the update')).toHaveLength(1)
  useAppUpdateStore.setState({ state: null })
})

test('a look for a newer version that is refused says why', async () => {
  studio.answers['residents.computer.check'] = () => ({ problem: { words: 'This version can’t.', canFix: false } })
  studio.answers['residents.list'] = () => snapshotOf({ residents: [] })
  Object.assign(window.api, {
    updateCheck: async () => ({
      ok: false,
      state: { status: 'error', packaged: true },
      message: 'Your organization turned updates off.',
    }),
  })
  await show()
  await press('Check for updates')
  expect(host.textContent).toContain('Your organization turned updates off.')
  expect(host.textContent).not.toContain('You already have the newest version.')
  useAppUpdateStore.setState({ state: null })
})

test('a policy that turns updates off says who did, in place of a look for a newer version', async () => {
  managed.policy = { limits: { updates: { enabled: false } } }
  try {
    studio.answers['residents.computer.check'] = () => ({ problem: { words: 'This version can’t.', canFix: false } })
    studio.answers['residents.list'] = () => snapshotOf({ residents: [] })
    await show()
    expect(host.textContent).toContain('This version can’t.')
    expect(host.textContent).toContain('Acme manages BuildDog on this computer and has turned updates off.')
    expect(named('Check for updates')).toHaveLength(0)
  } finally {
    managed.policy = null
  }
})

test('the window buttons get a ground only while a painting is on screen', async () => {
  const seen: boolean[] = []
  function Buttons() {
    seen.push(usePaintingOnScreen())
    return null
  }
  studio.answers['residents.computer.check'] = () => ({ problem: { words: 'This version can’t.', canFix: false } })
  studio.answers['residents.list'] = () => snapshotOf({ residents: [] })
  const page = (
    <>
      <Buttons />
      <ResidentsPage onPick={() => undefined} />
    </>
  )
  await show(page)
  expect(seen.at(-1)).toBe(false)
  await push('residents.changed', snapshotOf({ residents: [residentOf()] }))
  await settle()
  expect(seen.at(-1)).toBe(true)
})

test('Create with no name says that it needs one and goes to the field', async () => {
  await show()
  await press('New dog bot')
  await press('Create')
  expect(host.textContent).toContain('Give your dog bot a name.')
  expect(document.activeElement).toBe(named('Name')[0])
  expect(asked('residents.create')).toHaveLength(0)
})

test('a refusal to make one is said where it was made, and what was typed stays', async () => {
  studio.answers['residents.create'] = () => Promise.reject(new Error('Docker is not running.'))
  await show()
  await press('New dog bot')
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

test.each([
  ["this desktop's own bot", CONTAINER],
  ["a paired desktop's bot", PAIRED],
])(
  'deleting the computer elsewhere ends the open chat with a way to start again, and makes none by itself: %s',
  async (_whose, other) => {
    serve([OWN, other])
    const theirs = other === PAIRED
    studio.answers['residents.list'] = (_params, connection) =>
      snapshotOf(!theirs || connection === 'mini' ? {} : { residents: [] })
    // What is pushed below reaches both desktops, so the page is kept on this one.
    if (theirs) goToResidentsPlace({ kind: 'resident', route: 'tailnet:mini', id: 'r-1' })
    await show()
    expect(host.querySelector('[data-chat]')).not.toBeNull()
    expect(asked('residents.open')).toHaveLength(1)

    await push(
      'residents.changed',
      snapshotOf({ residents: [residentOf({ chat: null })], computer: { state: 'none', steps: [], problem: null } }),
    )
    await settle()
    expect(host.querySelector('[data-chat]')).toBeNull()
    expect(host.querySelector('[role="status"]')).toBeNull()
    expect(host.textContent).toContain("The dog bots' computer was deleted")
    expect(asked('residents.open')).toHaveLength(1)

    await press('Start again')
    expect(asked('residents.open')).toHaveLength(2)
    await push('residents.changed', snapshotOf())
    await settle()
    expect(host.querySelector('[data-chat]')).not.toBeNull()
  },
)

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

test('the picture under the chat follows again once the agent opens another page', async () => {
  // The browser's own: it reports an element that it starts to watch, and one that leaves the page.
  const watched = new Map<Element, (seen: boolean) => void>()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private tell: (entries: Array<{ isIntersecting: boolean }>) => void) {}
      observe(element: Element) {
        watched.set(element, (isIntersecting) => this.tell([{ isIntersecting }]))
        this.tell([{ isIntersecting: true }])
      }
      disconnect() {}
    },
  )
  try {
    await show()
    await push('computer.changed', viewOf())
    const [[box, report]] = [...watched]
    expect(box.querySelector('img')).not.toBeNull()
    await push('computer.changed', viewOf({ open: false, url: null, title: null }))
    await act(async () => report(false))
    await push('computer.changed', viewOf())
    await push('computer.frames', frame(1))
    expect(host.querySelector('img')!.getAttribute('src')).toContain('AAAA')
  } finally {
    vi.unstubAllGlobals()
  }
})

test('its row menu leads to its routines, and they open once', async () => {
  await show()
  await act(async () => {
    rowNamed('Biscuit')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }))
  })
  await press('Routines')
  const open = () => document.querySelector('[role="dialog"][aria-label="Routines"]')
  expect(open()).not.toBeNull()
  await press('Routines')
  expect(open()).toBeNull()
})

test('where the policy lets nothing run at a set time, a dog bot’s routines stay and none is added or run', async () => {
  desktopPolicy.managed = {
    policy: { version: 1, organization: 'Acme', limits: { schedules: { enabled: false } } },
    organization: 'Acme',
    supportUrl: null,
  }
  studio.answers['residents.list'] = () =>
    snapshotOf({
      routines: [
        {
          id: 'rt-1',
          residentId: 'r-1',
          title: 'Download new invoices',
          prompt: 'Get them.',
          schedule: { cron: '0 8 * * 1', timezone: 'UTC' },
          pausedAt: null,
          nextAt: null,
          lastRun: null,
        },
      ],
    })
  await show()
  await press('Routines')
  expect(document.body.textContent).toContain('On this machine, Acme doesn’t let agents start work at a set time.')
  expect([...document.querySelectorAll('button')].map((each) => each.textContent)).not.toContain('Add a routine')
  await press('Actions for Download new invoices')
  expect([...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual([
    'Pause',
    'Delete',
  ])
  desktopPolicy.managed = null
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

const KEY = { name: 'shop', title: 'Shop key', reason: 'To read your orders.', sites: ['https://api.example.com'] }

test('a key that an agent waits for is typed under its chat, and goes to its desktop alone', async () => {
  const waiting = residentOf({ keys: [{ ...KEY, state: 'waiting' }], state: 'needs-you', needs: 'Shop key' })
  studio.answers['residents.list'] = () => snapshotOf({ residents: [waiting] })
  await show()
  expect(host.textContent).toContain('To read your orders.')
  expect(host.textContent).toContain('until you remove it or delete Biscuit')
  expect(host.textContent).toContain('api.example.com')
  await type('Shop key', 'sk-live-0123456789')
  await press('Save')
  expect(asked('residents.key.save')).toMatchObject([
    { params: { id: 'r-1', name: 'shop', value: 'sk-live-0123456789' } },
  ])
  await push('residents.changed', snapshotOf({ residents: [residentOf({ keys: [{ ...KEY, state: 'saved' }] })] }))
  expect(named('Shop key')).toEqual([])
  expect(host.textContent).not.toContain('To read your orders.')
})

test('the keys that an agent holds are on its edit page, each with a way to take it back', async () => {
  studio.answers['residents.list'] = () =>
    snapshotOf({ residents: [residentOf({ keys: [{ ...KEY, state: 'saved' }] })] })
  await show()
  await press('Change Biscuit')
  expect(host.textContent).toContain('Shop key')
  await press('Remove Shop key')
  expect(asked('residents.key.forget')).toMatchObject([{ params: { id: 'r-1', name: 'shop' } }])
})

const CHAT = { chat: '22222222-2222-3333-4444-555555555555:w-9', title: 'Deploys', machine: 'mac-mini' }

test('a yes to write to a chat with full access is asked for under the chat, and taken back on the edit page', async () => {
  const waiting = residentOf({ chats: [{ ...CHAT, state: 'waiting' }], state: 'needs-you' })
  studio.answers['residents.list'] = () => snapshotOf({ residents: [waiting] })
  await show()
  expect(host.textContent).toContain('Let Biscuit write to “Deploys” on mac-mini?')
  expect(host.textContent).toContain('That chat has full access')
  await press('Allow')
  expect(asked('residents.chat.allow')).toMatchObject([{ params: { id: 'r-1', chat: CHAT.chat } }])
  await push('residents.changed', snapshotOf({ residents: [residentOf({ chats: [{ ...CHAT, state: 'allowed' }] })] }))
  expect(host.textContent).not.toContain('Let Biscuit write')
  await press('Change Biscuit')
  expect(host.textContent).toContain('On mac-mini, with full access')
  await press('Remove Deploys')
  expect(asked('residents.chat.forbid')).toMatchObject([{ params: { id: 'r-1', chat: CHAT.chat } }])
})

test('the card for a chat on its agent’s own settings says that, and not that it has full access', async () => {
  const waiting = residentOf({ chats: [{ ...CHAT, ownSettings: true, state: 'waiting' }], state: 'needs-you' })
  studio.answers['residents.list'] = () => snapshotOf({ residents: [waiting] })
  await show()
  expect(host.textContent).toContain("That chat runs on its agent's own settings")
  expect(host.textContent).not.toContain('That chat has full access')
})

test('a routine’s message is a line with its name, not the person’s bubble', async () => {
  const text = '[Routine: Check the sites]\n\nSee that all four are up.'
  const row = { kind: 'user', id: 'u', entry: { kind: 'user', id: 'u', text } } as never
  await show(
    <ResidentChatContext.Provider value={{ face: { name: 'Biscuit', look: LOOK }, foot: null, keepsKeys: false }}>
      <ResidentThreadRow row={row} chrome={{} as never} />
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
