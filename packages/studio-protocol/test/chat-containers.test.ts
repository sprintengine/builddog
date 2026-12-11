import assert from 'node:assert/strict'
import { test } from 'vitest'

import { parseStudioConversationCreate, parseStudioContainerPlace } from '../src/methods'
import { STUDIO_CAPABILITIES, STUDIO_CHAT_CONTAINERS_CAPABILITY } from '../src/handshake'

// `conversation.create`'s `container`: a chat that runs in a fresh container
// of its own, in a place on the machine asked.

test('a create may ask for a fresh container in a place, which is read and kept', () => {
  assert.ok((STUDIO_CAPABILITIES as readonly string[]).includes(STUDIO_CHAT_CONTAINERS_CAPABILITY))
  const local = parseStudioConversationCreate({
    workspaceId: 'ws-1',
    newChat: true,
    container: { place: { kind: 'local' } },
  })
  assert.deepEqual(local.ok ? local.create.container : null, { place: { kind: 'local' } })
  const ssh = parseStudioConversationCreate({
    noProject: true,
    container: { place: { kind: 'ssh', machine: 'build-box_1' } },
  })
  assert.deepEqual(ssh.ok ? ssh.create.container : null, { place: { kind: 'ssh', machine: 'build-box_1' } })
  const none = parseStudioConversationCreate({ workspaceId: 'ws-1' })
  assert.equal(none.ok && 'container' in none.create, false, 'no container asked, none kept')
})

test('a place that is not one, or a worktree asked beside a fresh container, is refused in words', () => {
  for (const place of [null, {}, { kind: 'cloud' }, { kind: 'ssh' }, { kind: 'ssh', machine: '../etc' }])
    assert.equal(parseStudioContainerPlace(place), null)
  const odd = parseStudioConversationCreate({ workspaceId: 'ws-1', container: { place: { kind: 'cloud' } } })
  assert.equal(odd.ok, false)
  const both = parseStudioConversationCreate({
    workspaceId: 'ws-1',
    newChat: true,
    worktree: true,
    container: { place: { kind: 'local' } },
  })
  assert.equal(both.ok, false)
  assert.match(both.ok ? '' : both.message, /takes no worktree/u)
})

test('a desktop’s list of its container chats is read entry by entry, and a bad one is dropped', async () => {
  const { containerChatsOf, STUDIO_ENVIRONMENT_ACCESS_METHODS } = await import('../src/environment-access')
  const id = '11111111-2222-3333-4444-555555555555'
  const read = containerChatsOf({
    chats: [
      {
        environmentId: id,
        place: 'build-box',
        stopped: true,
        workspace: { id: 'chat-1', name: 'Fix it', folderPath: '/home/node/work/app' },
        conversations: [
          { workspaceId: 'chat-1', agentId: 'a-1' },
          { workspaceId: 'another-chat', agentId: 'a-2' },
        ],
        readAt: 5,
      },
      { environmentId: id, conversations: [{ workspaceId: 'chat-1' }] },
      { environmentId: 'not an id', conversations: [{ workspaceId: 'chat-1' }] },
      { environmentId: '22222222-2222-3333-4444-555555555555', conversations: [] },
      null,
    ],
  })
  assert.equal(read.length, 1, 'a second entry of one id, a bad id and an empty entry are dropped')
  assert.equal(read[0]!.place, 'build-box')
  assert.equal(read[0]!.stopped, true)
  assert.deepEqual(
    read[0]!.conversations.map((thread) => thread.workspaceId),
    ['chat-1'],
    'only the rows of its own chat are kept',
  )
  assert.deepEqual(containerChatsOf(null), [])
  assert.equal(STUDIO_ENVIRONMENT_ACCESS_METHODS['containerChats.list'].scope, 'conversation:read')
})

test('a client hears the steps of its own container’s making by the command id of its create', async () => {
  const { STUDIO_TOPICS } = await import('../src/methods')
  const { STUDIO_CHAT_CONTAINER_SETUP_CAPABILITY } = await import('../src/handshake')
  assert.ok((STUDIO_CAPABILITIES as readonly string[]).includes(STUDIO_CHAT_CONTAINER_SETUP_CAPABILITY))
  const topic = STUDIO_TOPICS['conversation.containerSetup']
  assert.equal(topic.capability, STUDIO_CHAT_CONTAINER_SETUP_CAPABILITY)
  assert.equal(topic.scope, 'conversation:create')
  assert.equal(topic.push, true)
  assert.deepEqual(topic.params({ commandId: 'chat-1', extra: true }), { ok: true, params: { commandId: 'chat-1' } })
  assert.equal(topic.params({}).ok, false)
  assert.equal(topic.params({ commandId: '' }).ok, false)
})
