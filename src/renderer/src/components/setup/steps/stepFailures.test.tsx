// @vitest-environment jsdom
//
// What first-run setup's steps say when something under them fails: the reason,
// in the step, with a way to try again. None of them may wait for ever or fall
// silent.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { copy } from '../../../../../shared/copy'
import { useFirstRunSetup } from '../firstRunSetup'
import { SetupFrameContext, type SetupContinueHandler, type SetupStep } from '../setupStep'

const tailnet = vi.hoisted(() => ({
  tailnetGetStatus: vi.fn(),
  tailnetListPeers: vi.fn(),
  tailnetOfferPairing: vi.fn(),
  tailnetSetEnabled: vi.fn(),
  onTailnetEvent: () => () => undefined,
  onMeshEvent: () => () => undefined,
}))
vi.mock('../../../studio/tailnet', () => ({ tailnetApi: tailnet }))
vi.mock('../../workspace/topbar/useTailnetPresence', () => ({
  useTailnetPresence: () => ({ mesh: [], meshRequests: [], meshReachability: new Map() }),
}))

const stores = vi.hoisted(() => ({ scanImportableConversations: vi.fn(), importConversations: vi.fn() }))
vi.mock('../../../studio/chatStores', async (original) => ({
  ...(await original<typeof import('../../../studio/chatStores')>()),
  windowChatStores: () => stores,
}))

const git = vi.hoisted(() => ({
  probeVersionControlProviders: vi.fn(),
  onRepositoryCloneProgress: () => () => undefined,
  cloneRepository: vi.fn(),
}))
vi.mock('../../../studio/git', () => ({ gitApi: git }))
const forge = vi.hoisted(() => ({
  cancelForgeSignIn: vi.fn(async () => undefined),
  installForgeTool: vi.fn(),
  listForgeRepositories: vi.fn(),
  startForgeSignIn: vi.fn(),
  waitForForgeSignIn: vi.fn(),
}))
vi.mock('../../../studio/forgeSetup', () => forge)

const managed = vi.hoisted(() => ({ policy: null as unknown }))
vi.mock('../../../studio/managedPolicy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../studio/managedPolicy')>()),
  useManagedPolicy: () => (managed.policy ? { policy: managed.policy, organization: 'Acme', supportUrl: null } : null),
}))

let root: Root
let host: HTMLDivElement
let held: Map<string, unknown>
let onContinue: SetupContinueHandler | null
let draw: () => void

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.resetAllMocks()
  managed.policy = null
  // Each test is a setup of its own, so none reads the scan of another.
  useFirstRunSetup.setState((state) => ({ handBacks: state.handBacks + 1 }))
  held = new Map()
  onContinue = null
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function show(step: SetupStep) {
  const Body = step.Body!
  draw = () =>
    root.render(
      <SetupFrameContext.Provider
        value={{
          openSubStep: () => undefined,
          subStepDone: () => false,
          setContinueHandler: (handler) => void (onContinue = handler),
          setSkipHandler: () => undefined,
          readState: (key) => ({ found: held.has(key), value: held.get(key) }),
          writeState: (key, value) => {
            held.set(key, value)
            draw()
          },
        }}
      >
        <Body />
      </SetupFrameContext.Provider>,
    )
  await act(async () => draw())
}

const button = (name: string) =>
  [...host.querySelectorAll('button')].find((each) => (each.getAttribute('aria-label') ?? each.textContent) === name)!
const problem = () => host.querySelector('[role="alert"]')?.textContent ?? ''

const OFFLINE_STATUS = {
  enabled: false,
  running: false,
  endpoint: null,
  tailnetAddress: null,
  devices: [],
  pairing: null,
}

test('machines: a reason written for a programmer is put in plain words', async () => {
  tailnet.tailnetGetStatus.mockResolvedValue({ ...OFFLINE_STATUS, tailnetAddress: '100.64.0.1' })
  tailnet.tailnetListPeers.mockRejectedValue(new Error('spawn tailscale ENOENT'))
  await show((await import('./machines')).step)
  expect(host.textContent).toContain('BuildDog can’t find tailscale.')
  expect(host.textContent).not.toContain('ENOENT')
})

test.each([
  ['machines', 'Acme has turned off remote control on this machine, so it can’t connect to your other machines'],
  ['phone', 'Acme has turned off remote control on this machine, so you can’t reach, share or pair it'],
] as const)('%s: a policy that forbids remote control says so, and offers nothing to turn on', async (name, words) => {
  managed.policy = { limits: { remoteControl: { enabled: false } } }
  tailnet.tailnetGetStatus.mockResolvedValue({ ...OFFLINE_STATUS, tailnetAddress: '100.64.0.1' })
  tailnet.tailnetListPeers.mockResolvedValue({
    tailscaleAvailable: true,
    unavailableReason: null,
    probedPort: 8471,
    peers: [],
  })
  await show((name === 'machines' ? await import('./machines') : await import('./phone')).step)
  expect(host.textContent).toContain(words)
  expect(host.querySelector('button')).toBe(null)
})

const session = (updatedAt: number) => ({
  source: 'claude-code',
  sessionId: 'one',
  title: 'Fix the parser',
  updatedAt,
  imported: false,
})
const folderOf = (sessions: unknown[]) => ({
  ok: true,
  folders: [{ folderPath: '/Users/dev/parser', name: 'parser', lastActiveAt: Date.now(), sessions }],
})

test('chats: the step is passed over when there is nothing to bring along', async () => {
  const { step } = await import('./chats')
  stores.scanImportableConversations.mockResolvedValue(folderOf([{ ...session(Date.now()), imported: true }]))
  expect(await step.shows!()).toBe(false)
  useFirstRunSetup.setState((state) => ({ handBacks: state.handBacks + 1 }))
  stores.scanImportableConversations.mockResolvedValue(folderOf([session(Date.now())]))
  expect(await step.shows!()).toBe(true)
})

test('chats: Continue while the scan is reading waits for it, then brings in the usual chats', async () => {
  let answer = (_: unknown) => {}
  stores.scanImportableConversations.mockReturnValue(new Promise((resolve) => (answer = resolve)))
  stores.importConversations.mockResolvedValue({ ok: true, imported: [{}], failed: [] })
  await show((await import('./chats')).step)
  let ended: unknown = 'waiting'
  await act(async () => void Promise.resolve(onContinue!()).then((result) => (ended = result)))
  expect(ended).toBe('waiting')
  await act(async () => answer(folderOf([session(Date.now())])))
  expect(stores.importConversations).toHaveBeenCalledWith({ sessions: [{ source: 'claude-code', sessionId: 'one' }] })
  expect(ended).toBeUndefined()
})

test('projects: a scan of the agents’ folders that failed says why and can be run again', async () => {
  stores.scanImportableConversations.mockResolvedValue({ ok: false, message: 'Permission denied.' })
  await show((await import('./projects')).step)
  expect(problem()).toContain('Permission denied.')
  stores.scanImportableConversations.mockResolvedValue({ ok: true, folders: [] })
  await act(async () => button('Try again').click())
  expect(problem()).toBe('')
})

test('phone: a code that could not be made says why, and Try again makes one', async () => {
  const on = { ...OFFLINE_STATUS, enabled: true, running: true, endpoint: 'x', tailnetAddress: '100.64.0.1' }
  tailnet.tailnetGetStatus.mockResolvedValue(on)
  tailnet.tailnetOfferPairing.mockRejectedValue(new Error('The gateway is busy.'))
  await show((await import('./phone')).step)
  expect(problem()).toContain('The gateway is busy.')
  tailnet.tailnetOfferPairing.mockResolvedValue({ pairingUrl: 'https://example.com/pair', expiresAt: 5 })
  tailnet.tailnetGetStatus.mockResolvedValue({ ...on, pairing: { expiresAt: 5 } })
  await act(async () => button('Try again').click())
  expect(host.textContent).toContain('Copy the link instead')
})

test('phone: remote access that is on and could not start says why', async () => {
  tailnet.tailnetGetStatus.mockResolvedValue({
    ...OFFLINE_STATUS,
    enabled: true,
    tailnetAddress: '100.64.0.1',
    lastError: 'Port 4790 is used by another program.',
  })
  await show((await import('./phone')).step)
  expect(host.textContent).toContain('Port 4790 is used by another program.')
})

test('phone: with no Tailscale it offers it, and carries on once it runs', async () => {
  vi.useFakeTimers()
  try {
    tailnet.tailnetGetStatus.mockResolvedValue(OFFLINE_STATUS)
    await show((await import('./phone')).step)
    expect(button('Get Tailscale')).toBeTruthy()
    tailnet.tailnetGetStatus.mockResolvedValue({ ...OFFLINE_STATUS, tailnetAddress: '100.64.0.1' })
    await act(async () => vi.advanceTimersByTimeAsync(5000))
    expect(button('Turn it on')).toBeTruthy()
  } finally {
    vi.useRealTimers()
  }
})

test('machines: a look that failed says so in place of looking for ever', async () => {
  tailnet.tailnetGetStatus.mockResolvedValue({ ...OFFLINE_STATUS, tailnetAddress: '100.64.0.1' })
  tailnet.tailnetListPeers.mockRejectedValue(new Error('Tailscale did not answer.'))
  await show((await import('./machines')).step)
  expect(host.textContent).toContain('Couldn’t look for your computers')
  expect(host.textContent).toContain('Tailscale did not answer.')
  tailnet.tailnetListPeers.mockResolvedValue({ peers: [], unavailableReason: null })
  await act(async () => button('Try again').click())
  expect(button('Turn on')).toBeTruthy()
})

test('machines: Install and Pair are told apart only where a computer offers them', async () => {
  tailnet.tailnetGetStatus.mockResolvedValue({ ...OFFLINE_STATUS, tailnetAddress: '100.64.0.1' })
  tailnet.tailnetListPeers.mockResolvedValue({ peers: [], unavailableReason: null })
  const before = window.api
  const suggested: string[] = []
  Object.assign(window, {
    api: {
      ...before,
      containersEnabled: true,
      sshEnvironmentSuggestions: async () => suggested,
      sshEnvironmentsList: async () => [],
      onSshEnvironmentEvent: () => () => undefined,
    },
  })
  try {
    const { step } = await import('./machines')
    await show(step)
    expect(host.textContent).toContain(copy.setup.machines.addNote)
    expect(host.textContent).not.toContain(copy.setup.machines.note)
    suggested.push('build-box')
    await act(async () => root.render(null))
    await show(step)
    expect(host.textContent).toContain('build-box')
    expect(host.textContent).toContain(copy.setup.machines.note)
  } finally {
    Object.assign(window, { api: before })
  }
})

test('behave: every question is one row of answers, and only the picked one is explained', async () => {
  await show((await import('./behave')).step)
  const meanings = () => [...host.querySelectorAll('.setup-pick-meaning')].map((each) => each.textContent)
  const before = meanings()
  expect(before).toHaveLength(2)
  const other = [...host.querySelectorAll<HTMLElement>('[role="radio"]')].find(
    (each) => each.getAttribute('aria-checked') === 'false',
  )!
  await act(async () => other.click())
  expect(meanings()).not.toEqual(before)
  expect(meanings()).toContain(other.getAttribute('aria-description'))
})

test('clone: a sign-in can be cancelled by a person who closed the page', async () => {
  git.probeVersionControlProviders.mockResolvedValue([{ id: 'gh', resolved: true, version: '2.60.0' }])
  forge.startForgeSignIn.mockResolvedValue({ ok: true, id: 'one', url: 'https://example.com', code: 'AB-12' })
  let end = (_: { ok: false; message: string }) => {}
  forge.waitForForgeSignIn.mockReturnValue(new Promise((resolve) => (end = resolve)))
  await show((await import('./clone')).step)
  await act(async () => button('Sign in').click())
  expect(host.textContent).toContain('AB-12')
  await act(async () => button('Cancel').click())
  expect(forge.cancelForgeSignIn).toHaveBeenCalledWith('one')
  await act(async () => end({ ok: false, message: 'Stopped.' }))
  expect(host.textContent).not.toContain('Stopped.')
  expect(button('Sign in')).toBeTruthy()
  expect(onContinue).not.toBeNull()
})

test('clone: a repository that did not clone keeps the step, says why, and can be tried again', async () => {
  git.probeVersionControlProviders.mockResolvedValue([
    { id: 'gh', resolved: true, version: '2.60.0', auth: { login: 'dev' } },
  ])
  const repository = {
    fullName: 'acme/parser',
    name: 'parser',
    cloneUrl: 'https://example.com/acme/parser.git',
    updatedAt: '2026-01-01T00:00:00Z',
  }
  forge.listForgeRepositories.mockResolvedValue({
    ok: true,
    repositories: [repository],
    more: false,
    cloneFolder: '/Users/dev/code',
  })
  git.cloneRepository.mockResolvedValue({ ok: false, message: 'The disk is full.' })
  await show((await import('./clone')).step)
  await act(async () => host.querySelector<HTMLElement>('[role="checkbox"]')!.click())
  let answer: unknown
  await act(async () => void (answer = await onContinue!()))
  expect(answer).toBe(false)
  expect(host.textContent).toContain('The disk is full.')
  expect(problem()).toContain('One repository wasn’t cloned.')
})
