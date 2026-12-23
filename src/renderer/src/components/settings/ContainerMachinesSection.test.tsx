// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import type { ContainerUnpushed } from '../../../../shared/containers'
import type { SshEnvironmentSummary } from '../../../../shared/ssh-environments'
import { ConfirmDialogProvider } from '../ui'
import { ContainerMachineDetail, type ContainerApi } from './ContainerMachinesSection'

let root: Root
let host: HTMLDivElement
const calls: Array<[string, unknown]> = []
const nothing = { branches: [], dirty: [], detached: [], stashes: [], chats: 0 }
let unpushed: ContainerUnpushed = { ok: true, ...nothing }
let forgetAnswers: Array<{ ok: true } | { ok: false; message: string; containers?: string[] }> = []

const api = {
  containerDockerStatus: async () => ({
    state: 'ready',
    words: '',
    imageReady: true,
    canStart: null,
    image: {
      tag: 'builddog-agent:fedcba987654',
      agents: [
        { cli: 'claude-code', name: 'Claude Code', version: '2.1.325' },
        { cli: 'cursor', name: 'Cursor', version: 'the newest when the image was built' },
      ],
      refused: [],
    },
  }),
  sshSignIn: async (id: string, cli: string) => (calls.push(['sign-in', [id, cli]]), { ok: true as const }),
  containerUnpushed: async (id: string) => (calls.push(['unpushed', id]), unpushed),
  sshEnvironmentForget: async (id: string, options?: Record<string, unknown>) => (
    calls.push(['forget', options && Object.keys(options).length ? [id, options] : id]),
    forgetAnswers.shift() ?? { ok: true as const }
  ),
  sshEnvironmentDiagnostics: async () => ({ ok: true as const, text: '' }),
} as unknown as ContainerApi

const sandbox: SshEnvironmentSummary = {
  id: '0123456789abcdef',
  label: 'sandbox',
  destination: 'builddog-0123456789abcdef',
  resolved: null,
  environmentId: null,
  settings: { keepRunning: true, paneTraffic: 'all', installDir: null, remoteDownload: false },
  addedAt: 0,
  container: {
    host: { kind: 'ssh', machine: 'aaaaaaaaaaaaaaaa' },
    name: 'builddog-0123456789abcdef',
    image: 'builddog-agent:0123456789ab',
    agents: ['claude-code'],
    createdAt: 0,
  },
  state: 'connected',
  stateText: 'Connected',
  working: false,
  action: null,
  server: null,
  notes: [],
}
const buildBox = {
  ...sandbox,
  id: 'aaaaaaaaaaaaaaaa',
  label: 'build-box',
  destination: 'build-box',
  container: undefined,
}

const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve())
}
const button = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find((each) => each.textContent === text)

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  calls.length = 0
  forgetAnswers = []
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

async function renderDetail() {
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <ContainerMachineDetail machine={sandbox} machines={[buildBox, sandbox]} api={api} />
      </ConfirmDialogProvider>,
    ),
  )
}

test('a container made by hand says where it runs and its Docker name, and offers nothing that makes or changes it', async () => {
  await renderDetail()
  await flush()
  expect(host.textContent).toContain('build-box')
  expect(host.textContent).toContain('builddog-0123456789abcdef')
  // Its image is older than the one a container gets now, and still nothing offers to make it again.
  expect(button('Rebuild')).toBeUndefined()
  expect(button('Clone')).toBeUndefined()
  expect(host.querySelector('input')).toBeNull()
  expect(button('Delete container')).toBeDefined()
})

test('Delete container first lists what exists only in it, and deletes only when told', async () => {
  unpushed = {
    ok: true,
    branches: [{ repo: '/home/node/work/app', branch: 'agent/fix', commits: 2 }],
    dirty: [{ worktree: '/home/node/work/.builddog-worktrees/app/one', files: 3 }],
    detached: [{ worktree: '/home/node/work/.builddog-worktrees/app/two', commits: 1 }],
    stashes: [{ repo: '/home/node/work/app', count: 1 }],
    chats: 1,
  }
  await renderDetail()
  await act(async () => button('Delete container')!.click())
  await flush()
  const items = [...document.querySelectorAll('[data-unpushed-work="true"] li')].map((each) => each.textContent)
  expect(document.body.textContent).toContain('Other containers on this machine share them.')
  expect(items).toEqual([
    'agent/fix in ~/work/app: 2 commits not on any remote',
    '~/work/.builddog-worktrees/app/one: 3 files changed and not committed',
    '~/work/.builddog-worktrees/app/two: 1 commit on a detached HEAD, not on any branch or remote',
    '~/work/app: 1 stash',
  ])
  expect(document.body.textContent).toContain('1 chat is in it and will be deleted too.')
  expect(calls).toEqual([['unpushed', '0123456789abcdef']])
  // The dialog's own Delete container confirms; the row's button is the first match.
  const confirmButtons = [...document.querySelectorAll<HTMLButtonElement>('button')].filter(
    (each) => each.textContent === 'Delete container',
  )
  await act(async () => confirmButtons[confirmButtons.length - 1]!.click())
  await flush()
  expect(calls).toEqual([
    ['unpushed', '0123456789abcdef'],
    ['forget', '0123456789abcdef'],
  ])
})

test('a container Studio could not look inside says so before it is deleted', async () => {
  unpushed = { ok: false, message: 'Docker is not running on build-box.' }
  await renderDetail()
  await act(async () => button('Delete container')!.click())
  await flush()
  expect(document.body.textContent).toContain(
    "Couldn't check this container for unsaved work: Docker is not running on build-box.",
  )
  await act(async () => button('Cancel')?.click())
  await flush()
  expect(calls.map(([call]) => call)).toEqual(['unpushed'])
})

test('nothing found is said as what was looked at, not as everything pushed', async () => {
  unpushed = { ok: true, ...nothing, chats: null }
  await renderDetail()
  await act(async () => button('Delete container')!.click())
  await flush()
  expect(document.body.textContent).toContain(
    'BuildDog found no unpushed commits, uncommitted changes or stashes in its repositories or their worktrees. It looked up to three folders deep in the home folder, and skipped hidden folders. Deleting the container deletes everything in it.',
  )
  expect(document.body.textContent).toContain('BuildDog couldn’t check whether any chats are in it.')
  expect(document.body.textContent).not.toContain('Every branch')
})

test('a container Docker cannot remove may have only its record forgotten', async () => {
  unpushed = { ok: true, ...nothing }
  forgetAnswers = [
    { ok: false, message: 'Docker is not running on build-box, so builddog-0123456789abcdef is still there.' },
  ]
  await renderDetail()
  await act(async () => button('Delete container')!.click())
  await flush()
  const confirmAll = () => [...document.querySelectorAll<HTMLButtonElement>('button')]
  await act(async () =>
    confirmAll()
      .filter((each) => each.textContent === 'Delete container')
      .pop()!
      .click(),
  )
  await flush()
  expect(document.body.textContent).toContain("Forget only sandbox's record?")
  await act(async () => button('Forget its record')!.click())
  await flush()
  expect(calls).toEqual([
    ['unpushed', '0123456789abcdef'],
    ['forget', '0123456789abcdef'],
    ['forget', ['0123456789abcdef', { recordOnly: true }]],
  ])
})

test("an SSH machine's containers are each deleted the same way before it is forgotten", async () => {
  unpushed = { ok: true, ...nothing, branches: [{ repo: '/home/node/work/app', branch: 'agent/fix', commits: 1 }] }
  forgetAnswers = [
    { ok: false, message: 'build-box has a container BuildDog made (sandbox).', containers: ['0123456789abcdef'] },
  ]
  const { useSshMachineMenu } = await import('./SshMachinesSection')
  let forget: (() => void) | null = null
  function Forget() {
    const menu = useSshMachineMenu(
      { ...api, sshEnvironmentDiagnostics: async () => ({ ok: true as const, text: '' }) } as never,
      [buildBox, sandbox],
    )
    forget = (
      menu.itemsFor({ ...buildBox, settings: sandbox.settings }).find((item) => item.id === 'forget') as {
        onSelect: () => void
      }
    ).onSelect
    return null
  }
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <Forget />
      </ConfirmDialogProvider>,
    ),
  )
  // Forget, from the machine's More menu, then Forget again in the question it asks.
  await act(async () => forget!())
  await flush()
  await act(async () =>
    [...document.querySelectorAll<HTMLButtonElement>('button')]
      .filter((each) => each.textContent === 'Forget')
      .pop()!
      .click(),
  )
  await flush()
  await act(async () => button('Delete them, then forget')!.click())
  await flush()
  // The container's own warning, with what exists only in it.
  expect(document.querySelector('[data-unpushed-work="true"]')?.textContent).toBe(
    'agent/fix in ~/work/app: 1 commit not on any remote',
  )
  await act(async () => button('Delete container')!.click())
  await flush()
  expect(calls).toEqual([
    ['forget', 'aaaaaaaaaaaaaaaa'],
    ['unpushed', '0123456789abcdef'],
    ['forget', '0123456789abcdef'],
    ['forget', 'aaaaaaaaaaaaaaaa'],
  ])
})

test('Delete says that only the sign-ins stay, for a container that shares nothing else', async () => {
  unpushed = { ok: true, branches: [], dirty: [], detached: [], stashes: [], chats: 0, loginFiles: true }
  await renderDetail()
  await act(async () => button('Delete container')!.click())
  await flush()
  expect(document.body.textContent).toContain(
    "The agents' history, sessions and settings in this container are deleted.",
  )
  expect(document.body.textContent).not.toContain('Other containers on this machine share them.')
})

test('each of its agents and GitHub has a sign-in', async () => {
  await renderDetail()
  await flush()
  await act(async () => button('Claude Code')!.click())
  await flush()
  expect(host.textContent).toContain('Signed in to Claude Code.')
  await act(async () => button('GitHub')!.click())
  await flush()
  expect(calls).toEqual([
    ['sign-in', ['0123456789abcdef', 'claude-code']],
    ['sign-in', ['0123456789abcdef', 'github']],
  ])
})
