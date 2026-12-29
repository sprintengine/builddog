import assert from 'node:assert/strict'
import { test } from 'vitest'

import { parseChatContainerRequest, type ChatContainerRequest } from '../../shared/containers'
import { containerCloneAddress, createChatContainerRequests } from './chat-container-requests'

// The desktop's server hands a chat that asked for a fresh container to its
// shell: the project's remote, never a path here, and how the chat starts.

const answer = {
  ok: true as const,
  conversation: {
    workspaceId: 'chat-1',
    agentId: 'agent-1',
    sessionId: 's-1',
    name: 'Fix it',
    cli: 'claude-code',
    providerId: 'claude',
    modelId: 'opus',
  },
  container: { machine: 'abcdef0123456789', environmentId: 'env-container-1' },
}

const openLayout = {
  type: 'row' as const,
  children: [
    { type: 'tabset' as const, weight: 20, dock: 'left' as const, tools: ['files' as const] },
    { type: 'tabset' as const, weight: 80, chats: true as const, tools: [] },
  ],
}

test('the shell is asked with the folder’s remote and the chat’s members, under the create’s own id', async () => {
  const asked: ChatContainerRequest[] = []
  const requests = createChatContainerRequests({
    ask: async (request) => {
      asked.push(request)
      return answer
    },
    remoteOf: async (folder) => (folder === '/Users/dev/app' ? 'git@github.com:acme/app.git' : null),
  })
  const input = {
    place: { kind: 'local' as const },
    folder: '/Users/dev/app',
    request: {
      workspaceId: 'ws-1',
      newChat: true,
      cli: 'claude-code',
      fast: true,
      prompt: 'Fix it',
      skills: ['local-only'],
      permissionPreset: 'manual' as const,
      container: { place: { kind: 'local' as const } },
      openLayout,
    },
    launchCommandId: 'client:phone-1:abc',
  }
  const created = await requests.create(input)
  assert.ok(created.ok)
  assert.deepEqual(created.ok ? created.conversation.container : null, answer.container)
  assert.equal(asked.length, 1)
  // The container has no SSH key: a GitHub SSH remote is cloned over HTTPS, with the host's GitHub sign-in.
  assert.equal(asked[0]!.repository, 'https://github.com/acme/app.git')
  assert.deepEqual(asked[0]!.chat, {
    cli: 'claude-code',
    fast: true,
    prompt: 'Fix it',
    permissionPreset: 'manual',
    openLayout,
  })
  // The shell reads the layout the chat opens with as the server sent it.
  const parsed = parseChatContainerRequest(asked[0])
  assert.deepEqual(parsed.ok ? parsed.request.chat.openLayout : null, openLayout)
  assert.equal(parsed.ok && parsed.request.chat.fast, true, 'the chat there runs at the speed that was picked')
  assert.match(asked[0]!.commandId, /^[0-9a-f]{32}$/u)
  await requests.create(input)
  assert.equal(asked[1]!.commandId, asked[0]!.commandId, 'a retry is the same chat there')
})

test('a project with no remote is refused before anything is made', async () => {
  let asked = 0
  const requests = createChatContainerRequests({
    ask: async () => {
      asked += 1
      return answer
    },
    remoteOf: async () => null,
  })
  const refused = await requests.create({
    place: { kind: 'local' },
    folder: '/Users/dev/scratch',
    request: { workspaceId: 'ws-1' },
    launchCommandId: 'owner:1',
  })
  assert.equal(refused.ok, false)
  assert.match(refused.ok ? '' : refused.message, /no origin remote/u)
  assert.equal(asked, 0)
})

test('a GitHub SSH address is cloned over HTTPS in the container, and any other address as it is', () => {
  assert.equal(containerCloneAddress('git@github.com:acme/app.git'), 'https://github.com/acme/app.git')
  assert.equal(containerCloneAddress('git@github.com:acme/app'), 'https://github.com/acme/app.git')
  assert.equal(containerCloneAddress('ssh://git@github.com/acme/app.git'), 'https://github.com/acme/app.git')
  assert.equal(containerCloneAddress('ssh://git@ssh.github.com:443/acme/app.git'), 'https://github.com/acme/app.git')
  assert.equal(containerCloneAddress('https://github.com/acme/app.git'), 'https://github.com/acme/app.git')
  assert.equal(containerCloneAddress('git@git.example.com:acme/app.git'), 'git@git.example.com:acme/app.git')
})

test('the steps that the shell says of a making reach only the client of that create, and stop with it', async () => {
  let said: (payload: unknown) => void = () => undefined
  let finish: () => void = () => undefined
  const requests = createChatContainerRequests({
    ask: async (request) => {
      said({ commandId: request.commandId, steps: ['Checking Docker on this Mac…'] })
      said({ commandId: request.commandId, steps: ['Checking Docker on this Mac…', 'Cloning acme/app…'] })
      await new Promise<void>((resolve) => (finish = resolve))
      return { ...answer, setup: ['Checking Docker on this Mac…', 'Cloning acme/app…'] }
    },
  })
  said = (payload) => requests.setupSaid(payload)
  const heard: string[][] = []
  const others: string[][] = []
  // Heard before the create is sent, as a client subscribes before it sends it.
  const stop = requests.watchSetup('owner:chat-1', (setup) => heard.push(setup.steps))
  requests.watchSetup('owner:chat-2', (setup) => others.push(setup.steps))
  const made = requests.create({
    place: { kind: 'local' },
    folder: null,
    request: { noProject: true, container: { place: { kind: 'local' } } } as never,
    launchCommandId: 'owner:chat-1',
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  // One that subscribes late is given what is taken already.
  const late: string[][] = []
  requests.watchSetup('owner:chat-1', (setup) => late.push(setup.steps))
  finish()
  const outcome = await made
  assert.deepEqual(heard, [['Checking Docker on this Mac…'], ['Checking Docker on this Mac…', 'Cloning acme/app…']])
  assert.deepEqual(late, [['Checking Docker on this Mac…', 'Cloning acme/app…']])
  assert.deepEqual(others, [])
  assert.deepEqual(outcome.ok ? outcome.setup : null, ['Checking Docker on this Mac…', 'Cloning acme/app…'])
  // Said of a create that is not under way, it is dropped.
  requests.setupSaid({ commandId: 'abc', steps: ['x'] })
  stop()
})

test('a chat that its caller lists before it is made takes the id that it is listed by', async () => {
  let asked: ReturnType<typeof parseChatContainerRequest> | null = null
  const requests = createChatContainerRequests({
    ask: async (request) => ((asked = parseChatContainerRequest(request)), answer),
  })
  await requests.create({
    place: { kind: 'local' },
    folder: null,
    request: { noProject: true, agentId: 'agent-a', name: 'Fix tax' } as never,
    launchCommandId: 'launch-1',
  })
  const parsed = asked as ReturnType<typeof parseChatContainerRequest> | null
  assert.deepEqual(parsed?.ok && [parsed.request.chat.agentId, parsed.request.chat.name], ['agent-a', 'Fix tax'])
})
