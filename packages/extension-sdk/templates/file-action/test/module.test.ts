// Your tests, in TypeScript: `npm test` runs test/*.test.ts with `node --test`,
// loading the source as Studio loads it (see AGENTS.md). Drive the worker with
// the SDK's fake main host, handing it `manifest` from ./manifest, and run the
// command the way Studio does: its method, with what the menu was picked on.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createFakeMainHost } from '@builddog/extension-sdk/testing'

import { activate, remembered } from '../extension/src/main'
import { manifest } from './manifest'

test('the picked files are kept in a list', async () => {
  const main = createFakeMainHost({ manifest })
  activate(main.host)
  const answer = await main.methods.operate('remember-files', {
    where: 'file',
    workspaceId: 'ws-app',
    filePaths: ['src/login.ts', 'README.md'],
  })
  assert.deepEqual(answer, { ok: true, result: { count: 2 } })
  assert.deepEqual(main.services.storage.peek('files.ws-app'), ['src/login.ts', 'README.md'])
  assert.deepEqual(main.undeclared, [], 'everything it used is declared in extension/extension.json')
})

test('a file picked twice is kept once', () => {
  assert.deepEqual(remembered(['docs/setup.md'], ['docs/setup.md', 'src/a.ts']), ['docs/setup.md', 'src/a.ts'])
})

test('run without a file, it says what to do', async () => {
  const main = createFakeMainHost({ manifest })
  activate(main.host)
  assert.deepEqual(await main.methods.operate('remember-files', { where: 'palette', workspaceId: 'ws-app' }), {
    ok: false,
    code: 'invalid_params',
    message: 'Pick at least one file.',
  })
})
