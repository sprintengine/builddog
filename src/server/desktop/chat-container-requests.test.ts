import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ChatContainerRequest } from '../../shared/containers'
import { createChatContainerRequests } from './chat-container-requests'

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
      prompt: 'Fix it',
      skills: ['local-only'],
      permissionPreset: 'manual' as const,
      container: { place: { kind: 'local' as const } },
    },
    launchCommandId: 'client:phone-1:abc',
  }
  const created = await requests.create(input)
  assert.ok(created.ok)
  assert.deepEqual(created.ok ? created.conversation.container : null, answer.container)
  assert.equal(asked.length, 1)
  assert.equal(asked[0]!.repository, 'git@github.com:acme/app.git')
  assert.deepEqual(asked[0]!.chat, { cli: 'claude-code', prompt: 'Fix it', permissionPreset: 'manual' })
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
