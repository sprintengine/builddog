// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import type { DockerStatus } from '../../../../shared/containers'
import type { SshEnvironmentSummary } from '../../../../shared/ssh-environments'
import { ConfirmDialogProvider } from '../ui'
import { ContainerPlacesSection, type ContainerPlacesApi } from './ContainerPlacesSection'

// Settings ▸ Machines ▸ Containers: each place says whether it can make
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
    return { ...status, state: 'ready', canStart: null, version: '29.2.1', context: 'colima' }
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
  destination: `sprintengine-${id}`,
  resolved: null,
  environmentId: null,
  settings: { keepRunning: true, paneTraffic: 'all', installDir: null, remoteDownload: false },
  addedAt: 0,
  container: {
    host: { kind: 'local' },
    name: `sprintengine-${id}`,
    image: 'sprintengine-studio-agent:0123456789ab',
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
      <ConfirmDialogProvider>
        <ContainerPlacesSection api={api} machines={machines} />
      </ConfirmDialogProvider>,
    ),
  )
  await flush()
}

test('a place with Colima stopped says so in one line and offers Start Colima, which asks again', async () => {
  status = { state: 'stopped', words: '', imageReady: false, canStart: 'colima', os: 'Darwin' }
  await render()
  expect(host.textContent).toContain('Colima is installed but stopped, so it cannot make containers yet.')
  await act(async () => buttons('Start Colima')[0]!.click())
  await flush()
  expect(calls).toEqual([['start', { kind: 'local' }]])
  expect(host.textContent).toContain('Docker 29.2.1 is running (Colima), so it can make containers.')
  expect(buttons('Start Colima')).toEqual([])
})

test('a PC with Docker Desktop stopped says so and offers Start Docker Desktop', async () => {
  status = { state: 'stopped', words: '', imageReady: false, canStart: 'docker-desktop' }
  await render()
  expect(host.textContent).toContain('Docker Desktop is installed but not running, so it cannot make containers yet.')
  expect(buttons('Start Colima')).toEqual([])
  await act(async () => buttons('Start Docker Desktop')[0]!.click())
  await flush()
  expect(calls).toEqual([['start', { kind: 'local' }]])
})

test('a Start that did not work says why on the place row', async () => {
  status = { state: 'stopped', words: '', imageReady: false, canStart: 'colima', os: 'Darwin' }
  const start = api.containerStartDocker
  api.containerStartDocker = async () =>
    ({
      ...status,
      words: 'Colima did not start: the VM could not boot. The log in Settings › Advanced has the rest.',
    }) as DockerStatus
  try {
    await render()
    await act(async () => buttons('Start Colima')[0]!.click())
    await flush()
    expect(host.textContent).toContain('Colima did not start: the VM could not boot.')
  } finally {
    api.containerStartDocker = start
  }
})

test('a Linux place with nothing installed is shown the command, and nothing is pressed for it', async () => {
  status = { state: 'missing', words: '', imageReady: false, canStart: null, os: 'Linux' }
  await render()
  expect(host.textContent).toContain(
    'Nothing that runs containers is installed. Install Docker with curl -fsSL https://get.docker.com | sh.',
  )
  expect(host.querySelectorAll('button').length).toBe(0)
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
  expect(document.body.textContent).toContain('BuildDog could not ask its server whether a chat is in it.')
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
    'Docker 29.2.1 is running (Colima), so it can make containers. Its repository cache holds 120 MB for 2 repositories.',
  )
  await act(async () => buttons('Clear cache')[0]!.click())
  await flush()
  expect(calls).toEqual([['clear', { kind: 'local' }]])
  // Asked again: empty now, so neither the size nor Clear cache is shown.
  expect(host.textContent).not.toContain('repository cache')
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
  expect(host.textContent).toContain('Its containers are signed in to GitHub.')
  expect(buttons('Sign in to GitHub')).toEqual([])
})

test('a place where Docker does not run offers no GitHub sign-in', async () => {
  status = { state: 'stopped', words: '', imageReady: false, canStart: 'colima', os: 'Darwin' }
  gitHub = false
  await render()
  expect(buttons('Sign in to GitHub')).toEqual([])
})
