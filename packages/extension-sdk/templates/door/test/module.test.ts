// Your tests, in TypeScript: `npm test` runs test/*.test.ts with `node --test`,
// loading the source as Studio loads it (see AGENTS.md). Drive the source with
// the SDK's fakes, handing them `manifest` from ./manifest.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createFakeFrameHost } from '@builddog/extension-sdk/testing'

import { workspaceFacts, workspaceNav } from '../extension/src/workspaces'
import { manifest } from './manifest'

test('the door lists the open workspaces in the sidebar, and shows where the picked one lives', async () => {
  const frame = createFakeFrameHost({
    manifest,
    workspaces: [
      { id: 'ws-app', name: 'App', folderPath: '/Users/dev/projects/app', mode: 'standard' },
      { id: 'ws-docs', name: 'Docs', folderPath: '/Users/dev/projects/docs', mode: 'standard' },
    ],
  })
  const studio = frame.studio({ point: 'doors', id: 'workspaces' })
  const workspaces = await studio.host.call('workspace.list', {})
  await studio.nav?.set(workspaceNav(workspaces, null))
  assert.deepEqual(
    frame.nav.workspaces?.items.map((item) => item.label),
    ['App', 'Docs'],
  )
  const picked: string[] = []
  studio.on('nav.select', ({ id }) => picked.push(id))
  frame.selectNavRow('workspaces', 'ws-docs')
  assert.deepEqual(picked, ['ws-docs'])
  assert.equal(frame.nav.workspaces?.selected, 'ws-docs')
  assert.deepEqual(workspaceFacts(workspaces[1]!), [
    ['Folder', '/Users/dev/projects/docs'],
    ['Type', 'standard'],
  ])
  assert.deepEqual(frame.undeclared, [], 'everything it used is declared in extension/extension.json')
})

test('a workspace without a folder says so, in a section of its own', () => {
  const scratch = { id: 'ws-scratch', name: 'Scratch', folderPath: null, mode: 'standard' as const }
  assert.equal(workspaceFacts(scratch)[0]?.[1], 'None (a workspace without a folder)')
  assert.equal(workspaceNav([scratch], null).items[0]?.section, 'Without a folder')
})
