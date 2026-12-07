import assert from 'node:assert/strict'

import { test } from 'vitest'

import type { ExtensionOpenOutcome, ExtensionOpenRequest } from '../../shared/extension-open'
import { openExtensionPanel } from './extension-panel-open'
import type { ModuleLifecycle } from './module-lifecycle'

// An extension's own `openPanel`, past the kernel: the extension checked as
// `extension.open` checks it, its panel resolved from its extension.json, and
// a window asked to show it in the workspace it named.

function lifecycle(over: Record<string, unknown> = {}, enabled = true) {
  return {
    installed: async () => ({
      modules: [
        {
          manifest: { id: 'acme.notes' },
          approval: { state: 'approved' },
          extension: {
            contributes: {
              panels: [
                { id: 'board', title: 'Board' },
                { id: 'archive', title: 'Archive' },
              ],
              customEditors: [],
            },
          },
          ...over,
        },
      ],
      rejected: [],
    }),
    list: () => [{ id: 'acme.notes', enabled }],
  } as unknown as ModuleLifecycle
}

function opener(outcome: (request: ExtensionOpenRequest) => ExtensionOpenOutcome) {
  const asked: ExtensionOpenRequest[] = []
  return {
    asked,
    open: async (request: ExtensionOpenRequest) => {
      asked.push(request)
      return outcome(request)
    },
  }
}

test('its first panel, or the one named, is shown in the workspace it named, with its argument', async () => {
  const windows = opener((request) => ({ ok: true, workspaceId: request.workspaceId ?? 'ws-1', revealed: true }))
  const deps = { lifecycle: () => lifecycle(), opener: windows.open }
  assert.deepEqual(await openExtensionPanel(deps, { moduleId: 'acme.notes' }), {
    ok: true,
    revealed: true,
    panel: 'board',
  })
  await openExtensionPanel(deps, {
    moduleId: 'acme.notes',
    panel: 'archive',
    workspaceId: 'ws-2',
    args: [1],
    background: true,
  })
  assert.deepEqual(windows.asked, [
    { moduleId: 'acme.notes', panel: 'board', title: 'Board' },
    { moduleId: 'acme.notes', panel: 'archive', title: 'Archive', workspaceId: 'ws-2', args: [1], background: true },
  ])
})

test('a panel its extension.json does not list is the extension’s own mistake', async () => {
  const windows = opener(() => ({ ok: true, workspaceId: 'ws-1', revealed: true }))
  const answer = await openExtensionPanel(
    { lifecycle: () => lifecycle(), opener: windows.open },
    { moduleId: 'acme.notes', panel: 'settings' },
  )
  assert.equal(!answer.ok && answer.code, 'invalid_params')
  assert.equal(windows.asked.length, 0)
})

test('an extension switched off, killed or waiting for approval is refused, and no window is asked', async () => {
  const windows = opener(() => ({ ok: true, workspaceId: 'ws-1', revealed: true }))
  for (const [state, code] of [
    [lifecycle({}, false), 'extension_unavailable'],
    [lifecycle({ killed: { reason: 'bad' } }), 'extension_unavailable'],
    [lifecycle({ approval: { state: 'pending' } }), 'approval_required'],
  ] as const) {
    const answer = await openExtensionPanel(
      { lifecycle: () => state, opener: windows.open },
      { moduleId: 'acme.notes' },
    )
    assert.equal(!answer.ok && answer.code, code)
  }
  assert.equal(windows.asked.length, 0)
})

test('no window to show it in, or none holding the workspace, is not revealed rather than an error', async () => {
  for (const outcome of [
    { ok: false, code: 'no_window', message: 'none' },
    { ok: false, code: 'no_workspace', message: 'none' },
    { ok: true, workspaceId: 'ws-2', revealed: false },
  ] as const) {
    const windows = opener(() => outcome)
    assert.deepEqual(
      await openExtensionPanel({ lifecycle: () => lifecycle(), opener: windows.open }, { moduleId: 'acme.notes' }),
      { ok: true, revealed: false, panel: 'board' },
    )
  }
  assert.deepEqual(
    await openExtensionPanel({ lifecycle: () => lifecycle(), opener: null }, { moduleId: 'acme.notes' }),
    { ok: true, revealed: false, panel: 'board' },
  )
})
