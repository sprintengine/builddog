// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { DockerStatus } from '../../../../shared/containers'
import type { SshEnvironmentSummary } from '../../../../shared/ssh-environments'
import { ConfirmActionHost } from '../actions/confirmAction'
import { useToastStore } from '../../store/toastStore'
import { ContainerPlacesSection, type ContainerPlacesApi } from './ContainerPlacesSection'

const managed = vi.hoisted(() => ({ policy: null as unknown }))
vi.mock('../../studio/managedPolicy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../studio/managedPolicy')>()),
  useManagedPolicy: () => (managed.policy ? { policy: managed.policy, organization: 'Acme', supportUrl: null } : null),
}))

// Settings › Machines ▸ Containers: each place says whether it can make
// containers and offers its one next step, and the chat containers that no
// chat owns are listed after the places, each with Delete.

let root: Root
let host: HTMLDivElement
const calls: Array<[string, unknown]> = []
let status: DockerStatus
let cache: { bytes: number; mirrors: number } | null = null
let gitHub: boolean | null = false

const api = {
  containerDockerStatus: async () => status,
  containerStartDocker: async (place: unknown) => {
    calls.push(['start', place])
    status = { ...status, state: 'ready', canStart: null, version: '29.2.1', context: 'colima' }
    return status
  },
  containerInstallDocker: async (place: unknown) => (calls.push(['install', place]), status),
  containerRepoCache: async () => cache,
  containerClearRepoCache: async (place: unknown) => {
    calls.push(['clear', place])
    cache = { bytes: 4096, mirrors: 0 }
    return { ok: true as const }
  },
  containerGitHubSignedIn: async () => gitHub,
  containerSignInGitHub: async (place: unknown) => (
    calls.push(['github', place]),
    (gitHub = true),
    { ok: true as const }
  ),
  openExternal: async (url: string) => (calls.push(['open', url]), { ok: true }),
  containerUnpushed: async (id: string) => (
    calls.push(['unpushed', id]),
    { ok: true, branches: [], dirty: [], detached: [], stashes: [], chats: null }
  ),
  sshEnvironmentForget: async (id: string) => (calls.push(['forget', id]), { ok: true as const }),
} as unknown as ContainerPlacesApi

const chatContainer = (id: string, workspaceId: string | null, working = false): SshEnvironmentSummary => ({
  id,
  label: 'Container on this Mac',
  destination: `builddog-${id}`,
  resolved: null,
  environmentId: null,
  settings: { keepRunning: true, paneTraffic: 'all', installDir: null, remoteDownload: false },
  addedAt: 0,
  container: {
    host: { kind: 'local' },
    name: `builddog-${id}`,
    image: 'builddog-agent:0123456789ab',
    createdAt: 0,
    chat: { workspaceId },
  },
  state: 'idle',
  stateText: 'Not connected',
  working,
  action: null,
  server: null,
  notes: [],
})

const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve())
}
const buttons = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].filter((each) => each.textContent === text)

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  calls.length = 0
  cache = null
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

async function render(machines: SshEnvironmentSummary[] = []) {
  await act(async () =>
    root.render(
      <>
        <ContainerPlacesSection api={api} machines={machines} />
        <ConfirmActionHost />
      </>,
    ),
  )
  await flush()
}

test('a place with Colima stopped says so in one line and offers Start Colima, which asks again', async () => {
  status = { state: 'stopped', words: '', imageReady: false, canStart: 'colima', os: 'Darwin' }
  await render()
  expect(host.textContent).toContain('Colima is installed but not running. Start it to make containers.')
  await act(async () => buttons('Start Colima')[0]!.click())
  await flush()
  expect(calls).toEqual([['start', { kind: 'local' }]])
  expect(host.textContent).toContain('Docker 29.2.1 is running (Colima), so it can make containers.')
  expect(buttons('Start Colima')).toEqual([])
})

test('a PC with Docker Desktop stopped says so and offers Start Docker Desktop', async () => {
  status = { state: 'stopped', words: '', imageReady: false, canStart: 'docker-desktop' }
  await render()
  expect(host.textContent).toContain('Docker Desktop is installed but not running. Start it to make containers.')
  expect(buttons('Start Colima')).toEqual([])
  await act(async () => buttons('Start Docker Desktop')[0]!.click())
  await flush()
  expect(calls).toEqual([['start', { kind: 'local' }]])
})

test('a Start that did not work says why, with a way to try again', async () => {
  status = { state: 'stopped', words: '', imageReady: false, canStart: 'colima', os: 'Darwin' }
  const start = api.containerStartDocker
  api.containerStartDocker = async () =>
    ({
      ...status,
      words: "Colima didn't start: the VM could not boot. See the log in Settings › Advanced for more.",
    }) as DockerStatus
  try {
    await render()
    await act(async () => buttons('Start Colima')[0]!.click())
    await flush()
    const said = useToastStore.getState().toasts.at(-1)
    expect(said?.title).toBe('Couldn’t start Docker')
    expect(said?.description).toContain("Colima didn't start: the VM could not boot.")
    expect(said?.actions?.[0]?.label).toBe('Try again')
  } finally {
    api.containerStartDocker = start
  }
})

test('a Linux place with nothing installed is shown the command, and nothing is pressed for it', async () => {
  status = { state: 'missing', words: '', imageReady: false, canStart: null, os: 'Linux' }
  await render()
  expect(host.textContent).toContain(
    'You need Docker to make containers, and it isn’t installed. Install Docker with curl -fsSL https://get.docker.com | sh.',
  )
  // Only to copy the command, and to look again once it has been run.
  expect(
    [...host.querySelectorAll('button')].map((each) => each.getAttribute('aria-label') ?? each.textContent),
  ).toEqual(['Copy the command', 'Check again'])
})

test('the chat containers that no chat owns are listed with Delete, which says what would be lost first', async () => {
  status = { state: 'ready', words: '', imageReady: true, canStart: null, version: '29.2.1' }
  await render([
    chatContainer('0123456789abcdef', null),
    chatContainer('fedcba9876543210', 'chat-1'),
    chatContainer('aaaaaaaaaaaaaaaa', null, true),
  ])
  const listed = [...host.querySelectorAll('[data-container-unowned]')].map((each) =>
    each.getAttribute('data-container-unowned'),
  )
  // Never one that a chat owns, nor one that is being made now.
  expect(listed).toEqual(['0123456789abcdef'])
  await act(async () => buttons('Delete')[0]!.click())
  await flush()
  expect(calls).toEqual([['unpushed', '0123456789abcdef']])
  expect(document.body.textContent).toContain('BuildDog couldn’t check whether any chats are in it.')
  await act(async () => buttons('Delete container').at(-1)!.click())
  await flush()
  expect(calls).toEqual([
    ['unpushed', '0123456789abcdef'],
    ['forget', '0123456789abcdef'],
  ])
})

test('where Docker answers, the line says what the repository cache holds, and Clear cache empties it', async () => {
  status = { state: 'ready', words: '', imageReady: true, canStart: null, version: '29.2.1', context: 'colima' }
  cache = { bytes: 120 * 1024 * 1024, mirrors: 2 }
  await render()
  expect(host.textContent).toContain(
    'Docker 29.2.1 is running (Colima), so it can make containers. Saved copies of 2 repositories take up 120 MB.',
  )
  await act(async () => buttons('Clear cache')[0]!.click())
  await flush()
  expect(calls).toEqual([['clear', { kind: 'local' }]])
  // Asked again: empty now, so neither the size nor Clear cache is shown.
  expect(host.textContent).not.toContain('Saved copies of')
  expect(buttons('Clear cache')).toEqual([])
})

test('a place where Docker runs offers Sign in to GitHub, and says so once it is signed in', async () => {
  status = { state: 'ready', words: '', imageReady: true, canStart: null, version: '29.2.1', context: 'colima' }
  gitHub = false
  await render()
  expect(host.textContent).not.toContain('signed in to GitHub')
  await act(async () => buttons('Sign in to GitHub')[0]!.click())
  await flush()
  expect(calls).toContainEqual(['github', { kind: 'local' }])
  expect(host.textContent).toContain('New containers there are signed in to GitHub.')
  expect(buttons('Sign in to GitHub')).toEqual([])
})

test('a place where Docker does not run offers no GitHub sign-in', async () => {
  status = { state: 'stopped', words: '', imageReady: false, canStart: 'colima', os: 'Darwin' }
  gitHub = false
  await render()
  expect(buttons('Sign in to GitHub')).toEqual([])
})

test('Docker started by hand is noticed when the person comes back to the window', async () => {
  status = { state: 'stopped', words: '', imageReady: false, canStart: null }
  await render()
  expect(host.textContent).toContain('is installed but not running.')
  status = { state: 'ready', words: '', imageReady: true, canStart: null, version: '29.2.1' }
  await act(async () => window.dispatchEvent(new Event('focus')))
  await flush()
  expect(host.textContent).toContain('Docker 29.2.1 is running')
})

test('an install is still shown as running after the page was left and opened again', async () => {
  status = { state: 'missing', words: '', imageReady: false, canStart: null, os: 'Darwin', homebrew: true }
  let finish: (next: DockerStatus) => void = () => undefined
  const install = api.containerInstallDocker
  api.containerInstallDocker = () => new Promise<DockerStatus>((resolve) => (finish = resolve))
  try {
    await render()
    await act(async () => buttons('Install Colima')[0]!.click())
    act(() => root.unmount())
    root = createRoot(host)
    await render()
    expect(host.textContent).toContain('Installing Colima and Docker with Homebrew.')
    expect(buttons('Installing…')[0]!.disabled).toBe(true)
    status = { state: 'ready', words: '', imageReady: true, canStart: null, version: '29.2.1' }
    await act(async () => finish(status))
    await flush()
    expect(host.textContent).toContain('Docker 29.2.1 is running')
  } finally {
    api.containerInstallDocker = install
  }
})

test('where the policy lets BuildDog install nothing, the place says so and offers no Install Colima', async () => {
  status = { state: 'missing', words: '', imageReady: false, canStart: null, os: 'Darwin', homebrew: true }
  await render()
  expect(buttons('Install Colima').length).toBe(1)
  act(() => root.unmount())
  root = createRoot(host)
  managed.policy = { version: 1, organization: 'Acme', limits: { installs: { enabled: false } } }
  try {
    await render()
    expect(buttons('Install Colima').length).toBe(0)
    expect(host.textContent).toContain('Acme doesn’t let BuildDog install or update programs on this machine.')
  } finally {
    managed.policy = null
  }
})
