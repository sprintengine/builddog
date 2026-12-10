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
