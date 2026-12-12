import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ContainerCreateRequest, ContainerCreateResult } from '../../../shared/containers'
import type { SavedSshEnvironment } from '../../../shared/ssh-environments'
import { ChatContainers } from './chat-containers'

// A chat's own container, made when the server asks the shell: the container
// is made with the project cloned in, the chat is started on the server
// inside it, and the container's record names the chat. A chat that did not
// start leaves no container behind.

const request = {
  place: { kind: 'local' as const },
  repository: 'https://github.com/acme/app.git',
  chat: { cli: 'claude-code', prompt: 'Fix the build' },
  commandId: '0123456789abcdef0123456789abcdef',
}

function setup(
  options: {
    made?: ContainerCreateResult
    create?: () => Promise<unknown>
    carry?: (id: string) => Promise<void>
    /** The steps that the container's making says. */
    say?: string[]
  } = {},
) {
  const steps: string[] = []
  const asked: ContainerCreateRequest[] = []
  const created: unknown[] = []
  const forgotten: string[] = []
  const patches: Array<[string, unknown]> = []
  const preparing: Array<[string, string | null]> = []
  const chats = new ChatContainers({
    containers: {
      create: async (given, told) => {
        asked.push(given)
        for (const words of options.say ?? []) told?.onStep?.(words)
        return options.made ?? { ok: true, id: 'abcdef0123456789', folder: '/home/node/work/app' }
      },
    },
    machines: {
      get: () => null as SavedSshEnvironment | null,
      updateContainer: (id, patch) => patches.push([id, patch]),
      ownerClient: async () => ({
        ok: true as const,
        label: 'Container on this Mac',
        client: {
          rpc: {
            'conversation.create': async (params: unknown) => {
              steps.push('chat started')
              created.push(params)
              if (options.create) return options.create()
              return {
                conversation: {
                  workspaceId: 'chat-1',
                  agentId: 'agent-1',
                  sessionId: 's-1',
                  name: 'Fix the build',
                  cli: 'claude-code',
                  providerId: 'claude',
                  modelId: 'opus',
                },
              }
            },
          },
        } as never,
      }),
      connection: () => ({ environmentId: 'env-container-1' }),
      forget: async (id) => {
        forgotten.push(id)
        return { ok: true }
      },
      setPreparing: (id, words) => preparing.push([id, words]),
    },
    hostLabel: () => 'this Mac',
    ...(options.carry ? { extensions: { carry: options.carry } } : {}),
  })
  return { chats, asked, created, forgotten, patches, preparing, steps }
}

test('a chat’s container is made for that chat, the chat starts in its clone, and the record names it', async () => {
  const { chats, asked, created, patches, forgotten } = setup()
  const answer = await chats.create(request)
  assert.ok(answer.ok)
  assert.deepEqual(asked, [
    {
      host: { kind: 'local' },
      label: 'Container on this Mac',
      clone: request.repository,
      forChat: true,
      agent: 'claude-code',
    },
  ])
  assert.deepEqual(created, [
    { commandId: request.commandId, folder: '/home/node/work/app', cli: 'claude-code', prompt: 'Fix the build' },
  ])
  assert.deepEqual(patches, [
    ['abcdef0123456789', { chat: { workspaceId: 'chat-1', environmentId: 'env-container-1' } }],
  ])
  assert.deepEqual(answer.ok ? answer.container : null, {
    machine: 'abcdef0123456789',
    environmentId: 'env-container-1',
  })
  assert.deepEqual(forgotten, [])
})

test('each step of the making is told as it starts, with the steps before it, and a chat that started lists them', async () => {
  const { chats } = setup({ say: ['Checking Docker on this Mac…', 'Starting the container on this Mac…'] })
  const told: string[][] = []
  const answer = await chats.create(request, (steps) => told.push(steps))
  assert.deepEqual(told, [
    ['Checking Docker on this Mac…'],
    ['Checking Docker on this Mac…', 'Starting the container on this Mac…'],
    ['Checking Docker on this Mac…', 'Starting the container on this Mac…', 'Starting the chat in the container…'],
  ])
  assert.deepEqual(answer.ok ? answer.setup : null, told.at(-1))
})

test('a container stays one being made until its chat is its owner, so it is never listed as owned by none meanwhile', async () => {
  const view = setup()
  assert.ok((await view.chats.create(request)).ok)
  // Marked as being made before the chat is started, and let go only once the record names the chat.
  assert.deepEqual(view.preparing, [
    ['abcdef0123456789', 'Starting the chat in the container…'],
    ['abcdef0123456789', null],
  ])
  assert.deepEqual(view.patches, [
    ['abcdef0123456789', { chat: { workspaceId: 'chat-1', environmentId: 'env-container-1' } }],
  ])
  // A chat that did not start lets it go too.
  const notStarted = setup({ create: () => Promise.reject(new Error('no such CLI')) })
  await notStarted.chats.create(request)
  assert.deepEqual(notStarted.preparing.at(-1), ['abcdef0123456789', null])
})

test("the desktop's extensions are carried into the container before its chat starts there", async () => {
  const view = setup({
    carry: async (id) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      view.steps.push(`carried into ${id}`)
    },
  })
  assert.ok((await view.chats.create(request)).ok)
  assert.deepEqual(view.steps, ['carried into abcdef0123456789', 'chat started'])
})

test('a chat under no project starts in a container with nothing cloned', async () => {
  const { chats, created } = setup({ made: { ok: true, id: 'abcdef0123456789', folder: null } })
  assert.ok((await chats.create({ ...request, repository: null })).ok)
  assert.equal((created[0] as { noProject?: boolean }).noProject, true)
})

test('a clone that failed, or a chat that did not start, removes the container again', async () => {
  const cloneFailed = setup({
    made: { ok: true, id: 'abcdef0123456789', folder: null, cloneFailed: 'git clone did not work: denied' },
  })
  const failed = await cloneFailed.chats.create(request)
  assert.equal(failed.ok, false)
  assert.match(failed.ok ? '' : failed.message, /denied/u)
  assert.deepEqual(cloneFailed.forgotten, ['abcdef0123456789'])

  // A host with no GitHub sign-in is said so, with where to sign in.
  const signedOut = setup({
    made: {
      ok: true,
      id: 'abcdef0123456789',
      folder: null,
      cloneFailed:
        "git clone did not work: fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    },
  })
  const needsSignIn = await signedOut.chats.create(request)
  assert.match(needsSignIn.ok ? '' : needsSignIn.message, /GitHub is not signed in for the containers on this Mac/u)
  assert.match(needsSignIn.ok ? '' : needsSignIn.message, /Containers, press Sign in to GitHub/u)

  const notStarted = setup({ create: () => Promise.reject(new Error('no such CLI')) })
  const refused = await notStarted.chats.create(request)
  assert.equal(refused.ok, false)
  assert.match(refused.ok ? '' : refused.message, /did not start in its container on this Mac: no such CLI/u)
  assert.deepEqual(notStarted.forgotten, ['abcdef0123456789'])
  assert.deepEqual(notStarted.patches, [], 'no chat is named by a container that is gone')
})

test('a container that was not made is said in its own words, and nothing is removed', async () => {
  const { chats, forgotten } = setup({ made: { ok: false, message: 'Docker was not found on this Mac.' } })
  const answer = await chats.create(request)
  assert.deepEqual(answer, {
    ok: false,
    code: 'conversation_start_failed',
    message: 'Docker was not found on this Mac.',
  })
  assert.deepEqual(forgotten, [])
})
