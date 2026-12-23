import assert from 'node:assert/strict'
import { test } from 'vitest'

import { PANEL_OPEN_ARGS_MAX_BYTES, PANEL_OPEN_ARGS_MAX_DEPTH } from '../../extension-sdk/src/panels'
import { SURFACE_ENVELOPE_MAX_MESSAGES } from '../../surface-reader/src/index'
import { STUDIO_SURFACE_PANELS_CAPABILITY } from '../src/handshake'
import { STUDIO_METHODS, STUDIO_TOPICS, authorizeStudioTopic, parseStudioMethodParams } from '../src/methods'
import { parseStudioTopicParams } from '../src/methods'
import {
  STUDIO_SURFACES_METHODS,
  STUDIO_SURFACES_TOPICS,
  STUDIO_SURFACE_LIMITS,
  parseStudioSurfaceDown,
} from '../src/surfaces'

const up = { surface: 'tasks', edit: 1, revision: 0, message: { version: 'v1.0', action: { name: 'task.add' } } }

test('the surface panels are read with extensions:read, behind their own capability, and an action is a mutation', () => {
  // A SecretField's value has a scope and a capability of its own (agent-secrets.test.ts).
  const { 'surfaces.saveSecret': _saveSecret, ...panel } = STUDIO_SURFACES_METHODS
  for (const [method, spec] of Object.entries(panel)) {
    assert.equal(spec.capability, STUDIO_SURFACE_PANELS_CAPABILITY, method)
    assert.equal(spec.scope, 'extensions:read', method)
    // An action may change the extension's data; a reopen starts one viewer's own view again.
    assert.equal(spec.mutation, method === 'surfaces.act', method)
    assert.equal(spec.owner, undefined, method)
    assert.equal(STUDIO_METHODS[method as keyof typeof STUDIO_METHODS], spec, `${method} is in the merged table`)
  }
  const topic = STUDIO_SURFACES_TOPICS['surfaces.panel']
  assert.equal(STUDIO_TOPICS['surfaces.panel'], topic)
  assert.equal(topic.capability, STUDIO_SURFACE_PANELS_CAPABILITY)
  assert.equal(topic.push, true)
  assert.equal(authorizeStudioTopic({ owner: false, scopes: ['extensions:read'] }, 'surfaces.panel').ok, true)
  assert.equal(authorizeStudioTopic({ owner: false, scopes: ['workspaces:read'] }, 'surfaces.panel').ok, false)
})

test('the limits are the ones that the SDK and the reader hold', () => {
  assert.equal(STUDIO_SURFACE_LIMITS.argsBytes, PANEL_OPEN_ARGS_MAX_BYTES)
  assert.equal(STUDIO_SURFACE_LIMITS.argsDepth, PANEL_OPEN_ARGS_MAX_DEPTH)
  assert.equal(STUDIO_SURFACE_LIMITS.messagesPerEnvelope, SURFACE_ENVELOPE_MAX_MESSAGES)
})

test('a subscription names its extension, panel and workspace, and drops what it does not define', () => {
  const parsed = parseStudioTopicParams('surfaces.panel', {
    extensionId: 'acme.tasks',
    panelId: 'tasks',
    workspaceId: null,
    args: { task: 't1' },
    owner: true,
  })
  assert.deepEqual(parsed, {
    ok: true,
    params: { extensionId: 'acme.tasks', panelId: 'tasks', workspaceId: null, args: { task: 't1' } },
  })
  // The agent whose chat the panel was opened beside is passed on, and one that is no id is refused.
  const beside = { extensionId: 'acme.tasks', panelId: 'tasks', workspaceId: 'w', agentId: 'agent-1' }
  assert.deepEqual(parseStudioTopicParams('surfaces.panel', beside), { ok: true, params: beside })
  assert.equal(parseStudioTopicParams('surfaces.panel', { ...beside, agentId: 7 }).ok, false)
  assert.equal(parseStudioTopicParams('surfaces.panel', {}).ok, false)
  assert.equal(parseStudioTopicParams('surfaces.panel', { extensionId: 'a', panelId: 'b' }).ok, false)
  const wide = parseStudioTopicParams('surfaces.panel', {
    extensionId: 'a',
    panelId: 'b',
    workspaceId: 'w',
    args: { text: 'x'.repeat(PANEL_OPEN_ARGS_MAX_BYTES) },
  })
  assert.equal(wide.ok ? null : wide.code, 'too_large')
  let deep: unknown = 1
  for (let level = 0; level < 40; level += 1) deep = [deep]
  const nested = parseStudioTopicParams('surfaces.panel', {
    extensionId: 'a',
    panelId: 'b',
    workspaceId: 'w',
    args: deep,
  })
  assert.equal(nested.ok ? null : nested.code, 'too_large')
})

test('an action is measured before its shape is read, and keeps only its own members', () => {
  assert.deepEqual(
    parseStudioMethodParams('surfaces.act', {
      viewer: 'v1',
      up: { ...up, extra: 1 },
      invoker: 'owner',
      commandId: 'act-1',
    }),
    {
      ok: true,
      params: { viewer: 'v1', up, commandId: 'act-1' },
    },
  )
  // An action is a mutation, once per command id.
  assert.equal(parseStudioMethodParams('surfaces.act', { viewer: 'v1', up }).ok, false)
  const big = {
    ...up,
    message: { action: { name: 'task.add', context: { text: 'x'.repeat(STUDIO_SURFACE_LIMITS.upBytes) } } },
  }
  const refused = parseStudioMethodParams('surfaces.act', { viewer: 'v1', up: big, commandId: 'act-2' })
  assert.equal(refused.ok ? null : refused.code, 'too_large')
  for (const wrong of [
    { ...up, edit: 0 },
    { ...up, revision: -1 },
    { ...up, message: [] },
    { ...up, surface: '' },
  ])
    assert.equal(parseStudioMethodParams('surfaces.act', { viewer: 'v1', up: wrong, commandId: 'act-3' }).ok, false)
  assert.equal(parseStudioMethodParams('surfaces.act', { up, commandId: 'act-4' }).ok, false)
})

test('a reopen names its viewer and carries args within the open limits', () => {
  assert.deepEqual(parseStudioMethodParams('surfaces.reopen', { viewer: 'v1', args: { id: 2 } }), {
    ok: true,
    params: { viewer: 'v1', args: { id: 2 } },
  })
  assert.deepEqual(parseStudioMethodParams('surfaces.reopen', { viewer: 'v1' }), { ok: true, params: { viewer: 'v1' } })
})

test('an envelope down is read for its shape, and refused when it is not one', () => {
  assert.deepEqual(parseStudioSurfaceDown({ surface: 's', revision: 2, appliedEdit: 1, refused: 'No.', more: 1 }), {
    surface: 's',
    revision: 2,
    appliedEdit: 1,
    refused: 'No.',
  })
  assert.equal(parseStudioSurfaceDown({ surface: 's', revision: 1.5, appliedEdit: 0 }), null)
  assert.equal(parseStudioSurfaceDown({ surface: 's', revision: 1, appliedEdit: 0, messages: [1] }), null)
  assert.equal(
    parseStudioSurfaceDown({
      surface: 's',
      revision: 1,
      appliedEdit: 0,
      messages: Array.from({ length: 257 }, () => ({})),
    }),
    null,
  )
  assert.equal(parseStudioSurfaceDown({ surface: 's', revision: 1, appliedEdit: 0, refused: 'x'.repeat(2000) }), null)
})
