import assert from 'node:assert/strict'
import { test } from 'vitest'

import { STUDIO_CAPABILITIES, STUDIO_PROJECTS_CAPABILITY } from '../src/handshake'
import {
  STUDIO_METHODS,
  authorizeStudioTopic,
  parseStudioConversationCreate,
  parseStudioMethodParams,
  parseStudioTopicParams,
} from '../src/methods'
import { STUDIO_PROJECT_NAME_MAX_CHARS, STUDIO_PROJECT_REPOSITORIES_MAX } from '../src/projects'

const choices = { name: 'Billing', glyph: 'chart', hue: 210, repositories: ['/Users/dev/acme'] }

test('projects are read as workspaces are, behind their own capability, and changed under a command id', () => {
  assert.ok((STUDIO_CAPABILITIES as readonly string[]).includes(STUDIO_PROJECTS_CAPABILITY))
  const { 'projects.list': list, 'projects.create': create } = STUDIO_METHODS
  assert.deepEqual([list.scope, list.mutation, list.capability], ['workspaces:read', false, 'projects'])
  assert.deepEqual([create.scope, create.mutation, create.capability], ['workspaces:operate', true, 'projects'])
  assert.equal(authorizeStudioTopic({ owner: false, scopes: ['workspaces:read'] }, 'projects.changed').ok, true)
  assert.equal(authorizeStudioTopic({ owner: false, scopes: ['conversation:read'] }, 'projects.changed').ok, false)
  assert.deepEqual(parseStudioTopicParams('projects.changed', { extra: 1 }), { ok: true, params: {} })
  assert.equal(parseStudioMethodParams('projects.create', choices).ok, false)
})

test('a new project names itself, its look and its folders, each checked, and nothing else', () => {
  assert.deepEqual(
    parseStudioMethodParams('projects.create', {
      ...choices,
      name: ' Billing ',
      repositories: ['/Users/dev/acme', ' /Users/dev/acme ', '/Users/dev/acme/'],
      slug: '../../etc',
      chatId: 'ws-9',
      commandId: 'c-1',
    }),
    { ok: true, params: { ...choices, commandId: 'c-1' } },
  )
  const { hue: _hue, ...withoutHue } = choices
  for (const bad of [
    withoutHue,
    { ...choices, name: '  ' },
    { ...choices, name: 'x'.repeat(STUDIO_PROJECT_NAME_MAX_CHARS + 1) },
    { ...choices, glyph: '../chart' },
    { ...choices, hue: 360 },
    { ...choices, hue: 1.5 },
    { ...choices, repositories: '/Users/dev/acme' },
    { ...choices, repositories: [''] },
    { ...choices, repositories: ['/Users/dev/\0acme'] },
    { ...choices, repositories: Array(STUDIO_PROJECT_REPOSITORIES_MAX + 1).fill('/Users/dev/acme') },
  ])
    assert.equal(parseStudioMethodParams('projects.create', { ...bad, commandId: 'c-1' }).ok, false)
})

test('a change carries only what it changes', () => {
  assert.deepEqual(parseStudioMethodParams('projects.update', { id: 'p-1', name: 'Bills', commandId: 'c-2' }), {
    ok: true,
    params: { id: 'p-1', name: 'Bills', commandId: 'c-2' },
  })
  assert.deepEqual(
    parseStudioMethodParams('projects.update', { id: 'p-1', repositories: [], sortOrder: 2.5, commandId: 'c-3' }),
    { ok: true, params: { id: 'p-1', repositories: [], sortOrder: 2.5, commandId: 'c-3' } },
  )
  for (const bad of [{ name: 'Bills' }, { id: 'p-1', hue: -1 }, { id: 'p-1', sortOrder: Number.NaN }])
    assert.equal(parseStudioMethodParams('projects.update', { ...bad, commandId: 'c-4' }).ok, false)
})

test('a picture goes with a project as small base64, is taken away with null, and is read by its name', () => {
  const picture = { dataBase64: 'iVBORw0KGgo=' }
  const made = parseStudioMethodParams('projects.create', { ...choices, picture, commandId: 'c-1' })
  assert.deepEqual(made, { ok: true, params: { ...choices, picture, commandId: 'c-1' } })
  for (const given of [picture, null])
    assert.deepEqual(parseStudioMethodParams('projects.update', { id: 'p-1', picture: given, commandId: 'c-1' }), {
      ok: true,
      params: { id: 'p-1', picture: given, commandId: 'c-1' },
    })
  for (const bad of ['x', {}, { dataBase64: '' }, { dataBase64: '<svg/>' }, { dataBase64: 'A'.repeat(700_000) }])
    assert.equal(parseStudioMethodParams('projects.update', { id: 'p-1', picture: bad, commandId: 'c-1' }).ok, false)
  assert.equal(parseStudioMethodParams('projects.create', { ...choices, picture: null, commandId: 'c-1' }).ok, false)
  const { scope, mutation } = STUDIO_METHODS['projects.picture']
  assert.deepEqual([scope, mutation], ['workspaces:read', false])
  assert.equal(parseStudioMethodParams('projects.picture', { id: 'p-1', picture: 'abc' }).ok, true)
  assert.equal(parseStudioMethodParams('projects.picture', { id: 'p-1' }).ok, false)
})

test("a project's routine is paused or deleted by its id and its project's, by whoever may speak in the chat", () => {
  const { 'projects.routine.pause': pause, 'projects.routine.delete': remove } = STUDIO_METHODS
  for (const method of [pause, remove])
    assert.deepEqual([method.scope, method.mutation, method.capability], ['conversation:operate', true, 'projects'])
  const named = { id: 'p-1', routineId: 'r-1', commandId: 'c-1' }
  assert.deepEqual(parseStudioMethodParams('projects.routine.pause', { ...named, paused: false, extra: 1 }), {
    ok: true,
    params: { ...named, paused: false },
  })
  assert.deepEqual(parseStudioMethodParams('projects.routine.delete', named), { ok: true, params: named })
  for (const bad of [named, { ...named, paused: 'yes' }, { ...named, routineId: '', paused: true }])
    assert.equal(parseStudioMethodParams('projects.routine.pause', bad).ok, false)
})

test("a project's chat is asked for by the project alone, which picks its folder", () => {
  const asked = { providerId: 'opencode', message: { text: 'Hi' } }
  const parsed = parseStudioConversationCreate({ ...asked, projectId: 'p-1' })
  assert.ok(parsed.ok)
  assert.equal(parsed.create.projectId, 'p-1')
  assert.equal(parsed.create.workspaceId, undefined)
  for (const other of [
    { workspaceId: 'ws-1' },
    { folder: '/Users/dev/acme' },
    { noProject: true },
    { newChat: true, worktree: true },
    { container: { place: { kind: 'local' } } },
    { projectId: '' },
  ])
    assert.equal(parseStudioConversationCreate({ ...asked, projectId: 'p-1', ...other }).ok, false)
})
