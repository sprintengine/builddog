import { afterEach, expect, test, vi } from 'vitest'

import type { EnvironmentChatCreated, EnvironmentChatLaunch } from '../../studio/environmentDiscovery'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
import type { ShowToastInput } from '../../store/toastStore'
import type { RemoteNewChatLaunch } from '../workspace/agentComposer/NewAgentPanel'
import type { NewChatDraft } from '../workspace/agentComposer/newChatDraft'
import type { RemoteSessionOpenSpec } from '../workspace/otherMachines/remoteSessionsModel'
import { windowProjectOf } from './projects.double'
import { keepProjectDraft, projectDraft, resetProjectStartsForTests, startProjectChat } from './projectFirstMessage'

// The first message of a project. The answer of the machine that keeps it is simulated.

const DRAFT = { prompt: 'Add a dark mode' } as NewChatDraft
const LAUNCH = {
  prompt: 'Add a dark mode',
  cli: 'opencode',
  permissionPreset: 'auto',
  files: ['/Users/dev/notes.md'],
} as RemoteNewChatLaunch
const MADE: EnvironmentChatCreated = {
  ok: true,
  environmentId: '3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a',
  workspaceId: 'chat-1',
  agentId: 'agent-1',
  title: 'Storefront',
  providerId: 'opencode',
  modelId: 'default',
}

afterEach(resetProjectStartsForTests)

function starting(project = windowProjectOf()) {
  const asked: Array<{ target: EnvironmentTarget; launch: EnvironmentChatLaunch }> = []
  const opened: RemoteSessionOpenSpec[] = []
  const toasts: ShowToastInput[] = []
  const giveBack = vi.fn()
  let answer: (created: EnvironmentChatCreated) => void = () => undefined
  let shown = true
  keepProjectDraft(project, DRAFT)
  const send = () =>
    startProjectChat(project, LAUNCH, {
      create: (target, launch) => {
        asked.push({ target, launch })
        return new Promise((resolve) => (answer = resolve))
      },
      stillShown: () => shown,
      openChat: async (chat) => opened.push(chat) > 0,
      giveBack,
      toast: (toast) => void toasts.push(toast),
    })
  return {
    asked,
    opened,
    toasts,
    giveBack,
    send,
    leave: () => (shown = false),
    answer: (it: typeof MADE) => answer(it),
  }
}

test('the first message asks the project’s own server for its chat, whichever machine that is, and opens it', async () => {
  for (const route of ['local', 'tailnet:c1', 'ssh:box-1']) {
    const project = windowProjectOf({ id: `p-${route}`, route, machineName: 'mac-mini' })
    const it = starting(project)
    const sent = it.send()
    // A second Enter while it starts asks for nothing more.
    await it.send()
    it.answer(MADE)
    await sent
    expect(it.asked).toHaveLength(1)
    expect(it.asked[0]!.target.route).toBe(route)
    expect(it.asked[0]!.launch).toMatchObject({
      projectId: project.id,
      prompt: 'Add a dark mode',
      cli: 'opencode',
      files: ['/Users/dev/notes.md'],
    })
    // The server knows the project's folder. The window names none.
    expect(it.asked[0]!.launch).not.toHaveProperty('folder')
    expect(it.opened).toMatchObject([{ route, chatId: 'chat-1', agent: { agentId: 'agent-1' } }])
    expect(projectDraft(project)).toBeNull()
  }
})

test('a refusal says why and keeps what was typed', async () => {
  const project = windowProjectOf()
  const it = starting(project)
  const sent = it.send()
  it.answer({ ok: false, code: 'folder_missing', message: 'There is no such folder.' })
  await sent
  expect(it.toasts).toMatchObject([{ tone: 'error', description: 'There is no such folder.' }])
  expect(it.opened).toEqual([])
  expect(projectDraft(project)).toBe(DRAFT)
})

test('a person who moved on while it started is left where they are', async () => {
  const it = starting()
  const sent = it.send()
  it.leave()
  it.answer(MADE)
  await sent
  expect(it.opened).toEqual([])
  expect(it.toasts).toEqual([])
})

test('a chat made without its first message opens with that message handed back to its box', async () => {
  const it = starting()
  const sent = it.send()
  it.answer({ ...MADE, firstMessageFailed: 'That file is too large.' })
  await sent
  expect(it.giveBack).toHaveBeenCalledWith(
    expect.stringContaining('chat-1'),
    'agent-1',
    expect.objectContaining({ text: 'Add a dark mode', files: ['/Users/dev/notes.md'] }),
  )
  expect(it.toasts).toMatchObject([{ tone: 'error', description: 'That file is too large.' }])
  expect(it.opened).toHaveLength(1)
})
