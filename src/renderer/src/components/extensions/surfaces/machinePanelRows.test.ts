// The "+" menu of a pane whose chat is on another machine offers that
// machine's surface panels, and no panel that only a frame on that machine
// could draw. A panel of an extension that only that machine has installed is
// offered too: this window's own switches say nothing about it.

import assert from 'node:assert/strict'
import { test, vi } from 'vitest'

import { StudioError, type StudioClient } from '../../../../../../packages/client-runtime/src/public'
import type { ExtensionContributionsResult } from '../../../../../../packages/studio-protocol/src/extensions-types'
import { composePaneKinds } from '../../workspace/pane/paneKinds'
import { configureEnvironmentStudio, holdEnvironmentStudio } from '../../../studio/environmentStudio'
import { followMachineContributions, surfacePanelRowsOf } from './machinePanelRows'

test('a machine’s surface panels are offered under its install keys, and its frame panels are not', () => {
  const result = {
    extensions: [
      {
        id: 'local.tasks',
        extension: {
          contributes: {
            panels: [
              { id: 'tasks', title: 'Tasks', icon: 'check', ui: 'surface' },
              { id: 'notes', title: 'Notes', entry: 'ui/notes.html' },
            ],
          },
        },
      },
      { id: 'local.quiet', extension: { contributes: {} } },
    ],
    failures: {},
  } as unknown as ExtensionContributionsResult
  const rows = surfacePanelRowsOf(result)
  assert.deepEqual(
    rows.map(({ key, panel, title }) => ({ key, panel, title })),
    [{ key: 'local.tasks', panel: 'tasks', title: 'Tasks' }],
  )
  assert.equal(typeof rows[0]!.Glyph, 'function')
})

test('a panel of an extension installed only on the chat’s machine is offered, and this window’s own are held to its switches', () => {
  const result = {
    extensions: [
      { id: 'remote.only', extension: { contributes: { panels: [{ id: 'board', title: 'Board', ui: 'surface' }] } } },
    ],
    failures: {},
  } as unknown as ExtensionContributionsResult
  // This window runs no extension at all.
  const nothingRunsHere = (moduleId: string) => !moduleId.includes('.')
  const offered = composePaneKinds([], nothingRunsHere, surfacePanelRowsOf(result)).at(-1)
  assert.deepEqual(offered?.extensionPanel, { key: 'remote.only', panel: 'board' })
  const Glyph = (): null => null
  const own = composePaneKinds([], nothingRunsHere, [{ key: 'local.tasks', panel: 'tasks', title: 'Tasks', Glyph }])
  assert.equal(
    own.some((kind) => kind.extensionPanel),
    false,
  )
})

test('a window that stages frames offers the machine’s panels that draw their own page too', () => {
  const result = {
    extensions: [
      {
        id: 'local.tasks',
        extension: {
          contributes: {
            panels: [
              { id: 'tasks', title: 'Tasks', ui: 'surface' },
              { id: 'notes', title: 'Notes', entry: 'ui/notes.html' },
            ],
          },
        },
      },
    ],
    failures: {},
  } as unknown as ExtensionContributionsResult
  assert.deepEqual(
    surfacePanelRowsOf(result, true).map((row) => row.panel),
    ['tasks', 'notes'],
  )
})

test('a machine whose first connection fails is still followed once it answers', async () => {
  vi.useFakeTimers()
  try {
    const tasks = { id: 'local.tasks', extension: { contributes: {} } }
    const answers: Record<string, unknown> = {
      'extension.contributions': { extensions: [tasks], failures: {} },
      'extension.list': { modules: [{ id: 'local.tasks', enabled: true }] },
    }
    const client = {
      supports: () => true,
      closed: new Promise<void>(() => undefined),
      close: () => undefined,
      request: async (method: string) => answers[method],
      subscribe: () => () => undefined,
    } as unknown as StudioClient
    // The first start after an update: the server is still being installed when the first ask gives up.
    let asked = 0
    const api = { environmentsTicket: async () => ({ ok: false as const, code: 'unavailable', message: '' }) }
    configureEnvironmentStudio(api, {
      connect: async () => {
        asked += 1
        if (asked === 1) throw new StudioError('unavailable', 'It did not answer in time.')
        return client
      },
    })
    const heard: string[][] = []
    const stop = followMachineContributions(
      { route: 'wsl:Ubuntu', name: 'WSL: Ubuntu' },
      (contributions) => heard.push(contributions.extensions.map((extension) => extension.id)),
      (target) => holdEnvironmentStudio(target, { api }),
    )
    await vi.advanceTimersByTimeAsync(0)
    assert.deepEqual(heard, [])
    await vi.advanceTimersByTimeAsync(60_000)
    stop()
    assert.deepEqual(heard, [['local.tasks']])
  } finally {
    vi.useRealTimers()
  }
})
