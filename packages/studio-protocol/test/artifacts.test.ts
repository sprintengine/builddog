import assert from 'node:assert/strict'
import { test } from 'vitest'

import { artifactLinkFor, parseArtifactLink, parseStudioLink } from '../src/chat-link'
import { STUDIO_ARTIFACTS_CAPABILITY, STUDIO_CAPABILITIES } from '../src/handshake'
import { STUDIO_METHODS, authorizeStudioTopic, parseStudioMethodParams, parseStudioTopicParams } from '../src/methods'

const key = { workspaceRoot: '/Users/dev/acme', workspaceId: 'ws-1', agentId: 'agent-1' }

test('artifacts are read as the chat is, behind their own capability, and nothing writes one', () => {
  assert.ok((STUDIO_CAPABILITIES as readonly string[]).includes(STUDIO_ARTIFACTS_CAPABILITY))
  const read = STUDIO_METHODS['artifacts.read']
  assert.deepEqual([read.scope, read.mutation, read.capability], ['conversation:read', false, 'artifacts'])
  assert.equal(authorizeStudioTopic({ owner: false, scopes: ['conversation:read'] }, 'artifacts.list').ok, true)
  assert.equal(authorizeStudioTopic({ owner: false, scopes: ['extensions:read'] }, 'artifacts.list').ok, false)
  assert.deepEqual(parseStudioTopicParams('artifacts.list', { key, extra: 1 }), { ok: true, params: { key } })
  assert.deepEqual(parseStudioMethodParams('artifacts.read', { key, artifactId: 'a', version: 2, x: 1 }), {
    ok: true,
    params: { key, artifactId: 'a', version: 2 },
  })
  for (const bad of [{ artifactId: '../a' }, { artifactId: 'a', version: 0 }, { artifactId: 'a', version: '1' }])
    assert.equal(parseStudioMethodParams('artifacts.read', { key, ...bad }).ok, false)
})

test('a link names one artifact, and is not one that the OS may hand over', () => {
  const at = { environmentId: 'env-1', chatId: 'ws-1', agentId: 'agent-1', artifactId: 'checkout', under: [] }
  const link = artifactLinkFor(at)!
  assert.equal(link, 'builddog://artifact/env-1/ws-1/agent-1/checkout')
  assert.deepEqual(parseArtifactLink(link), at)
  assert.equal(parseStudioLink(link), null)
  // A sub-agent's names the agents over it, so that a client can open it from its chat.
  const under = { ...at, under: ['lead', 'helper'] }
  assert.equal(artifactLinkFor(under), `${link}?under=lead,helper`)
  assert.deepEqual(parseArtifactLink(artifactLinkFor(under)), under)
  assert.deepEqual(parseArtifactLink(`${link}?under=a/b`), at)
  assert.equal(artifactLinkFor({ ...at, artifactId: 'a/b' }), null)
  for (const bad of [`${link}/more`, 'builddog://artifact/a/b/c', 'builddog://chat/a/b', 'https://artifact/a/b/c/d', 7])
    assert.equal(parseArtifactLink(bad), null)
})
