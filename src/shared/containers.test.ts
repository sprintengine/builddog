import assert from 'node:assert/strict'
import { test } from 'vitest'

import { isChatContainer, parseChatContainerRequest } from './containers'

// The server's request for a chat's own container, as main reads it.

const good = {
  place: { kind: 'local' },
  repository: 'https://github.com/acme/app.git',
  commandId: '0123456789abcdef0123456789abcdef',
  chat: { cli: 'claude-code', prompt: 'Fix the build', permissionPreset: 'manual', mode: 'plan' },
}

test('a request in the documented shape is read, and only its known members are passed on', () => {
  const parsed = parseChatContainerRequest({ ...good, chat: { ...good.chat, skills: ['x'], allowedTools: ['Write'] } })
  assert.ok(parsed.ok)
  assert.deepEqual(parsed.ok ? parsed.request : null, {
    place: { kind: 'local' },
    repository: 'https://github.com/acme/app.git',
    commandId: good.commandId,
    chat: { cli: 'claude-code', prompt: 'Fix the build', permissionPreset: 'manual', mode: 'plan' },
  })
  const noProject = parseChatContainerRequest({ ...good, repository: null })
  assert.equal(noProject.ok && noProject.request.repository, null)
})

test('a request that is not in the shape is refused, saying which part', () => {
  const cases: Array<[unknown, string]> = [
    [null, 'not an object'],
    [{ ...good, place: { kind: 'ssh', machine: 'a b' } }, 'no place'],
    [{ ...good, repository: '' }, 'no repository'],
    [{ ...good, repository: 7 }, 'no repository'],
    [{ ...good, commandId: 'has spaces in it' }, 'no command id'],
    [{ ...good, chat: null }, 'no chat'],
    [{ ...good, chat: { cli: 3 } }, 'cli'],
    [{ ...good, chat: { mode: 'default' } }, 'mode'],
    [{ ...good, chat: { prompt: 'x'.repeat(200_001) } }, 'prompt'],
  ]
  for (const [value, reason] of cases) {
    const parsed = parseChatContainerRequest(value)
    assert.equal(parsed.ok, false)
    assert.equal(parsed.ok ? '' : parsed.reason, reason)
  }
})

test('a container is a chat’s only when its record names a chat', () => {
  assert.equal(isChatContainer({ container: { chat: { workspaceId: null } } }), true)
  assert.equal(isChatContainer({ container: {} }), false)
  assert.equal(isChatContainer(null), false)
})
