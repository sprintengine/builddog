// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { ConfirmDialogProvider } from '../components/ui/ConfirmDialog'
import type { ContainerUnpushed } from '../../../shared/containers'
import { useToastStore } from '../store/toastStore'
import { resetEnvironmentsForTests, watchEnvironments } from './useEnvironments'
import { useDeleteSettledChats, type SettledChatToDelete } from './useDeleteSettledChats'

// A chat in a container of its own is deleted with its container: before the
// person confirms, what exists only in that container is said, and only once
// they choose to go on are the container and its home removed.

const calls: Array<[string, unknown]> = []
let host: HTMLElement | null = null

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  calls.length = 0
  useToastStore.setState({ toasts: [] })
  resetEnvironmentsForTests()
})
afterEach(() => {
  host?.remove()
  host = null
  resetEnvironmentsForTests()
})

const CHAT: SettledChatToDelete = {
  key: 'env-container:w-1',
  chatId: 'w-1',
  title: 'Fix the build',
  environment: {
    route: 'ssh:abcdef0123456789',
    machineName: 'Container on this Mac',
    chatId: 'w-1',
    environmentId: null,
    agent: null,
    title: 'Fix the build',
    workspaceName: 'Fix the build',
    workspaceRoot: null,
    repository: null,
  },
}

function api(work: ContainerUnpushed) {
  ;(window as unknown as { api: unknown }).api = {
    environmentsList: async () => [
      {
        environmentId: null,
        displayName: 'Container on this Mac',
        routes: [{ kind: 'ssh', machine: 'abcdef0123456789' }],
        machine: { kind: 'ssh', host: 'builddog-abcdef0123456789' },
        descriptor: null,
        connection: { state: 'unknown', detail: null, lastReachedAt: null },
        compatibility: 'unknown',
        chatContainer: { stopped: true },
      },
    ],
    onEnvironmentsChanged: () => () => undefined,
    containerUnpushed: async (id: string) => {
      calls.push(['look in', id])
      return work
    },
    sshEnvironmentForget: async (id: string) => {
      calls.push(['remove', id])
      return { ok: true }
    },
  }
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

async function mount() {
  let deleteChats: ((chats: readonly SettledChatToDelete[]) => Promise<string[]>) | null = null
  function Probe() {
    deleteChats = useDeleteSettledChats().deleteChats
    return null
  }
  host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <Probe />
      </ConfirmDialogProvider>,
    ),
  )
  return { run: (chats: readonly SettledChatToDelete[]) => deleteChats!(chats), root }
}

const button = (label: string) =>
  [...document.body.querySelectorAll('button')].find((each) => (each.textContent ?? '').startsWith(label))

test('the work that exists only in the chat’s container is said, and the container goes once the person chooses to', async () => {
  api({
    ok: true,
    branches: [{ repo: '/home/node/work/app', branch: 'fix-build', commits: 2 }],
    dirty: [{ worktree: '/home/node/work/app', files: 3 }],
    detached: [],
    stashes: [],
    chats: 0,
  })
  const unwatch = watchEnvironments(() => undefined)
  await settle()
  const { run, root } = await mount()
  let done: Promise<string[]> | null = null
  await act(async () => {
    done = run([CHAT])
  })
  await settle()
  const dialog = document.body.querySelector('[role="dialog"], [role="alertdialog"]')
  expect(dialog?.textContent).toContain(
    'This chat has its own container. That is deleted too, with its home folder and everything in them.',
  )
  expect(dialog?.textContent).toContain('fix-build')
  expect(dialog?.textContent).toContain('~/work/app')
  expect(dialog?.textContent).not.toContain('It runs on Container on this Mac')
  expect(calls).toEqual([['look in', 'abcdef0123456789']])
  await act(async () => button('Delete')!.click())
  expect(await done!).toEqual(['env-container:w-1'])
  expect(calls).toEqual([
    ['look in', 'abcdef0123456789'],
    ['remove', 'abcdef0123456789'],
  ])
  unwatch()
  await act(async () => root.unmount())
})

test('a person who chooses to keep the work keeps the chat and its container', async () => {
  api({ ok: false, message: 'Docker is not running on this Mac.' })
  const unwatch = watchEnvironments(() => undefined)
  await settle()
  const { run, root } = await mount()
  let done: Promise<string[]> | null = null
  await act(async () => {
    done = run([CHAT])
  })
  await settle()
  const dialog = document.body.querySelector('[role="dialog"], [role="alertdialog"]')
  expect(dialog?.textContent).toContain('Docker is not running on this Mac.')
  await act(async () => button('Cancel')!.click())
  expect(await done!).toEqual([])
  expect(calls).toEqual([['look in', 'abcdef0123456789']])
  unwatch()
  await act(async () => root.unmount())
})
