// @vitest-environment jsdom
import assert from 'node:assert/strict'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, test } from 'vitest'

import { followEnvironmentChats, followedEnvironmentChats } from '../../../studio/environmentChats'
import { fakePairedStudios, PAIRED_STUDIO_CAPABILITIES } from '../../../studio/environmentStudio.double'
import { StudioError } from '../../../../../../packages/client-runtime/src/public'
import { copy } from '../../../../../shared/copy'
import { useToastStore } from '../../../store/toastStore'
import { subscribeChatLinkOpenRequest } from './environmentChatOpenRequest'
import { ConfirmActionHost } from '../../actions/confirmAction'
import {
  askToMoveChat,
  chatTransferKey,
  chatTransferMachines,
  keepTransferredChat,
  moveChatToMachine,
  noteChatInFront,
  resumeTransfer,
  useChatTransferStore,
} from './chatTransfers'

// Two paired machines with a clone of one repository each, and a third with another.

const ID = '00000000-0000-4000-8000-000000000000'
const chat = { route: 'tailnet:c1', workspaceId: 'w1', agentId: 'a1' }
const repository = (name: string) => ({
  canonicalKey: `github.com/acme/${name}`,
  name,
  remoteName: 'origin',
  remoteUrl: `https://github.com/acme/${name}.git`,
})

async function until(done: () => boolean): Promise<void> {
  for (let tries = 0; !done(); tries++) {
    if (tries > 100) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

async function setup() {
  const api = {} as Window['api']
  Object.assign(window, { api })
  useToastStore.setState({ toasts: [] })
  const listed: Record<string, Array<{ id: string; repo: string }>> = {
    c1: [{ id: 'w1', repo: 'app' }],
    c2: [{ id: 'p2', repo: 'app' }],
    c3: [{ id: 'p3', repo: 'site' }],
  }
  const studio = fakePairedStudios(
    api,
    {
      'conversation.list': () => ({ conversations: [] }),
      'session.list': () => ({ ok: true, sessions: [] }),
      'workspaces.list': (_params, id) => ({
        workspaces: listed[id]!.map((entry) => ({
          id: entry.id,
          name: 'chat',
          mode: 'standard',
          folderPath: `/Users/dev/${entry.repo}`,
          repository: repository(entry.repo),
        })),
      }),
      'chatTransfer.begin': () => ({ transferId: ID, bytes: 4, cli: 'claude-code', name: 'laptop' }),
      'chatTransfer.read': () => ({ dataBase64: 'AAAAAA==' }),
      'chatTransfer.check': () => ({ arrived: null, name: 'mac-mini' }),
      'chatTransfer.receive': () => ({ received: 4 }),
      'chatTransfer.arrive': (_params, id) => {
        listed[id]!.push({ id: 'new', repo: 'app' })
        return { workspaceId: 'new', agentId: 'agent-new', branch: 'feat/x' }
      },
      'chatTransfer.finish': () => ({}),
      'chatTransfer.cancel': () => ({}),
    },
    { capabilities: [...PAIRED_STUDIO_CAPABILITIES, 'chat-transfer'], owner: true },
  )
  followEnvironmentChats([
    { route: 'tailnet:c1', name: 'laptop' },
    { route: 'tailnet:c2', name: 'mac-mini' },
    { route: 'tailnet:c3', name: 'build-box' },
  ])
  for (const source of followedEnvironmentChats()) source.subscribe(() => undefined)
  await until(
    () =>
      chatTransferMachines(chat)?.length === 2 &&
      chatTransferMachines(chat)![0]!.project !== null &&
      studio.calls.some((call) => call.connectionId === 'c3'),
  )
  return studio
}
const asked = (studio: Awaited<ReturnType<typeof setup>>) =>
  studio.calls.flatMap(({ connectionId, method }) =>
    method.startsWith('chatTransfer.') ? [`${connectionId} ${method.slice('chatTransfer.'.length)}`] : [],
  )
afterEach(() => followEnvironmentChats([]))

test('a machine without the repository says why it cannot be picked, and the chat opens there when it was in front', async () => {
  const studio = await setup()
  const [machine, other] = chatTransferMachines(chat)!
  assert.deepEqual(
    [other!.route, other!.project, other!.unavailable],
    ['tailnet:c3', null, 'Doesn’t have this repository'],
  )
  assert.deepEqual({ route: machine!.route, project: machine!.project }, { route: 'tailnet:c2', project: 'p2' })
  const opened: unknown[] = []
  const stop = subscribeChatLinkOpenRequest((link) => opened.push(link))
  const gone = noteChatInFront(chatTransferKey(chat), () => true)
  await moveChatToMachine(chat, 'Fix it', machine!)
  assert.deepEqual(asked(studio), ['c1 begin', 'c2 check', 'c1 read', 'c2 receive', 'c2 arrive', 'c1 finish'])
  const finish = studio.calls.find((call) => call.method === 'chatTransfer.finish')!
  assert.deepEqual(finish.params.to, {
    environmentId: 'env-c2',
    name: 'mac-mini',
    workspaceId: 'new',
    agentId: 'agent-new',
  })
  await until(() => opened.length === 1)
  assert.deepEqual(opened, [{ kind: 'chat', environmentId: 'env-c2', chatId: 'new', agentId: null }])
  assert.deepEqual(useChatTransferStore.getState().running, {})
  assert.equal(useToastStore.getState().toasts.length, 0)
  stop()
  gone()
})

test('files that did not come along are named, also when the chat opens at once', async () => {
  const studio = await setup()
  const [machine] = chatTransferMachines(chat)!
  studio.answers['chatTransfer.arrive'] = () => ({
    workspaceId: 'new',
    agentId: 'agent-new',
    branch: null,
    missingFiles: ['a.pdf', 'b.mov', 'c.zip', 'd.zip'],
  })
  const gone = noteChatInFront(chatTransferKey(chat), () => true)
  await moveChatToMachine(chat, 'Fix it', machine!)
  gone()
  const [toast] = useToastStore.getState().toasts
  assert.equal(toast?.tone, 'warn')
  assert.match(toast?.description ?? '', /did not come along: a\.pdf, b\.mov, c\.zip and 1 more\. .*25 MB each/u)
})

test('artifacts that did not come along are named, beside the files', async () => {
  const studio = await setup()
  const [machine] = chatTransferMachines(chat)!
  studio.answers['chatTransfer.arrive'] = () => ({
    workspaceId: 'new',
    agentId: 'agent-new',
    branch: null,
    missingArtifacts: ['Checkout'],
  })
  const gone = noteChatInFront(chatTransferKey(chat), () => true)
  await moveChatToMachine(chat, 'Fix it', machine!)
  gone()
  const [toast] = useToastStore.getState().toasts
  assert.equal(toast?.tone, 'warn')
  assert.match(toast?.description ?? '', /^This artifact did not come along: Checkout\. /u)
  const words = copy.panels.agentChat.chatTransfer
  assert.match(
    words.leftBehind({ missingFiles: ['a.pdf'], missingArtifacts: ['A', 'B', 'C', 'D'] }),
    /^This attached file did not come along: a\.pdf\. .* These artifacts did not come along: A, B, C and 1 more\. /u,
  )
  assert.match(words.leftBehind({ missingSurfaces: ['a', 'b'] }), /^2 cards that the agent showed in the chat did not/u)
  assert.match(
    words.leftBehind({ missingPullRequests: ['acme/app#1'] }),
    /^This pull request isn’t linked to the chat there: acme\/app#1\. /u,
  )
})

test('a refusal says why and gives the chat back, and a move that was cut short can go on or be ended', async () => {
  const studio = await setup()
  const [machine] = chatTransferMachines(chat)!
  studio.answers['chatTransfer.arrive'] = () => {
    throw new StudioError('conflict', 'The branch has other commits there.')
  }
  await moveChatToMachine(chat, 'Fix it', machine!)
  assert.equal(asked(studio).at(-1), 'c1 cancel')
  assert.equal(useToastStore.getState().toasts[0]?.description, 'The branch has other commits there.')

  // The failure offers the move again, and takes its own toast down as it does.
  const [refusal] = useToastStore.getState().toasts
  assert.equal(refusal!.actions?.[0]?.label, 'Try again')
  studio.calls.length = 0
  refusal!.actions![0]!.run()
  assert.ok(!useToastStore.getState().toasts.some((toast) => toast.id === refusal!.id))
  await until(() => asked(studio).at(-1) === 'c1 cancel')
  await until(() => Object.keys(useChatTransferStore.getState().running).length === 0)

  const transfer = {
    state: 'moving' as const,
    transferId: ID,
    to: { environmentId: 'env-c2', name: 'mac-mini' },
  }
  studio.calls.length = 0
  await keepTransferredChat(chat, 'Fix it', transfer)
  assert.deepEqual(asked(studio), ['c2 check', 'c1 cancel'])
  assert.ok(!useToastStore.getState().toasts.some((toast) => /stays here/u.test(toast.title)))

  // The other machine cannot be asked: the chat stays here, and the person is told that it may be there too.
  const nowhere = { ...transfer, to: { environmentId: 'env-gone', name: 'build-box' } }
  await keepTransferredChat(chat, 'Fix it', nowhere)
  const warned = useToastStore.getState().toasts.find((toast) => /stays here/u.test(toast.title))
  assert.equal(warned?.tone, 'warn')
  assert.match(warned?.description ?? '', /couldn’t reach build-box, so the chat may be going on there too/u)

  studio.calls.length = 0
  studio.answers['chatTransfer.arrive'] = () => ({ workspaceId: 'new', agentId: 'agent-new', branch: null })
  resumeTransfer(chat, 'Fix it', transfer)
  await until(() => asked(studio).at(-1) === 'c1 finish')
  await until(() => useToastStore.getState().toasts.some((toast) => toast.actions?.[0]?.id === 'open'))
})

test('a move is asked about first: what goes along, and nothing starts before the yes', async () => {
  const studio = await setup()
  const [machine] = chatTransferMachines(chat)!
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  await act(async () => root.render(createElement(ConfirmActionHost)))
  let answer!: Promise<boolean>
  await act(async () => {
    answer = askToMoveChat(chat, 'Fix it', { ...machine!, name: 'mac-mini' })
  })
  assert.match(document.body.textContent!, /Continue “Fix it” on mac-mini\?.*uncommitted changes go to mac-mini/su)
  assert.deepEqual(asked(studio), [])
  await act(async () => {
    ;[...document.querySelectorAll('button')].find((each) => each.textContent === 'Move to mac-mini')!.click()
    await answer
  })
  await until(() => asked(studio).at(-1) === 'c1 finish')
  await act(async () => root.unmount())
  host.remove()
})
