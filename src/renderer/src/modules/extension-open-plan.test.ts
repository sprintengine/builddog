import assert from 'node:assert/strict'

import { test } from 'vitest'

import { extensionOpenScope, planExtensionOpen, type ExtensionOpenContext } from './extension-open-plan'

// What a window does with an `extension.open` ask, decided from what the
// window has: the workspace it shows, the panels and custom editors loaded.

const KEY = 'local.weather-deck'

function context(overrides: Partial<ExtensionOpenContext> = {}): ExtensionOpenContext {
  return {
    activeWorkspaceId: 'ws-1',
    panelsOf: (moduleId) =>
      moduleId === KEY
        ? [
            { id: 'forecast', title: 'Forecast' },
            { id: 'radar', title: 'Radar' },
          ]
        : [],
    editorViewsFor: (file) => (file.endsWith('.deck') ? ['local.other/deck', `${KEY}/deck`, `${KEY}/deck-raw`] : []),
    ...overrides,
  }
}

test('a window showing no workspace says no_workspace, whatever was asked', () => {
  for (const request of [{ moduleId: KEY }, { moduleId: KEY, panel: 'radar' }, { moduleId: KEY, file: '/a.deck' }]) {
    const plan = planExtensionOpen(request, context({ activeWorkspaceId: null }))
    assert.equal(plan.kind, 'refuse')
    assert.equal(plan.kind === 'refuse' && plan.outcome.code, 'no_workspace')
  }
})

test('a named panel opens in the active workspace, under the asked title or its own', () => {
  assert.deepEqual(planExtensionOpen({ moduleId: KEY, panel: 'radar' }, context()), {
    kind: 'panel',
    workspaceId: 'ws-1',
    moduleId: KEY,
    panel: 'radar',
    title: 'Radar',
    revealed: true,
    activate: true,
  })
  const titled = planExtensionOpen({ moduleId: KEY, panel: 'radar', title: 'Rain radar' }, context())
  assert.equal(titled.kind === 'panel' && titled.title, 'Rain radar')
})

test('a panel opens behind, not revealed, while the person is busy in the workspace or the extension’s own work asked', () => {
  const busy = planExtensionOpen({ moduleId: KEY }, context({ busyIn: (id) => id === 'ws-1' }))
  assert.deepEqual(busy.kind === 'panel' && [busy.activate, busy.revealed], [false, false])
  const own = planExtensionOpen({ moduleId: KEY, background: true }, context())
  assert.deepEqual(own.kind === 'panel' && [own.activate, own.revealed], [false, false])
  // A press in the person's own window (a panel's button) is not their being busy.
  const pressed = planExtensionOpen({ moduleId: KEY, personAsked: true }, context({ busyIn: (id) => id === 'ws-1' }))
  assert.deepEqual(pressed.kind === 'panel' && [pressed.activate, pressed.revealed], [true, true])
  // Busy in another workspace is not busy here.
  const elsewhere = planExtensionOpen({ moduleId: KEY }, context({ busyIn: (id) => id === 'ws-2' }))
  assert.deepEqual(elsewhere.kind === 'panel' && [elsewhere.activate, elsewhere.revealed], [true, true])
})

test('neither a panel nor a file named opens the extension’s first panel', () => {
  const plan = planExtensionOpen({ moduleId: KEY }, context())
  assert.equal(plan.kind === 'panel' && plan.panel, 'forecast')
})

test('a panel this window has not loaded, or an extension with none, is not_found', () => {
  const missing = planExtensionOpen({ moduleId: KEY, panel: 'tides' }, context())
  assert.equal(missing.kind === 'refuse' && missing.outcome.code, 'not_found')
  assert.match(missing.kind === 'refuse' ? missing.outcome.message : '', /tides/u)
  const none = planExtensionOpen({ moduleId: 'local.other' }, context())
  assert.equal(none.kind === 'refuse' && none.outcome.code, 'not_found')
})

test('a file opens in the named custom editor of this extension, never another’s', () => {
  assert.deepEqual(
    planExtensionOpen({ moduleId: KEY, file: '/Users/dev/notes/week.deck', editor: 'deck-raw' }, context()),
    {
      kind: 'file',
      workspaceId: 'ws-1',
      file: '/Users/dev/notes/week.deck',
      name: 'week.deck',
      viewId: `${KEY}/deck-raw`,
      revealed: true,
    },
  )
  // No editor named: this extension's best match, not the other extension's
  // that ranks above it.
  const best = planExtensionOpen({ moduleId: KEY, file: 'C:\\Users\\dev\\week.deck' }, context())
  assert.equal(best.kind === 'file' && best.viewId, `${KEY}/deck`)
  assert.equal(best.kind === 'file' && best.name, 'week.deck')
})

test('a file no loaded editor of this extension opens is not_found', () => {
  const wrongEditor = planExtensionOpen({ moduleId: KEY, file: '/Users/dev/a.deck', editor: 'slides' }, context())
  assert.equal(wrongEditor.kind === 'refuse' && wrongEditor.outcome.code, 'not_found')
  const wrongFile = planExtensionOpen({ moduleId: KEY, file: '/Users/dev/a.txt', editor: 'deck' }, context())
  assert.equal(wrongFile.kind === 'refuse' && wrongFile.outcome.code, 'not_found')
  const otherExtension = planExtensionOpen({ moduleId: 'local.third', file: '/Users/dev/a.deck' }, context())
  assert.equal(otherExtension.kind === 'refuse' && otherExtension.outcome.code, 'not_found')
})

test('an ask naming the workspace this window shows opens there, with its argument', () => {
  const plan = planExtensionOpen(
    { moduleId: KEY, panel: 'radar', workspaceId: 'ws-1', place: 'shown', args: { station: 'north' } },
    context({ holds: () => true }),
  )
  assert.equal(plan.kind, 'panel')
  assert.equal(plan.kind === 'panel' && plan.workspaceId, 'ws-1')
  assert.equal(plan.kind === 'panel' && plan.revealed, true)
  assert.deepEqual(plan.kind === 'panel' && plan.args, { station: 'north' })
})

test('an ask naming a workspace this window holds but does not show says not_shown, never opens in the shown one', () => {
  const plan = planExtensionOpen(
    { moduleId: KEY, workspaceId: 'ws-2', place: 'shown' },
    context({ holds: (id) => id === 'ws-1' || id === 'ws-2' }),
  )
  assert.equal(plan.kind === 'refuse' && plan.outcome.code, 'not_shown')
})

test('asked again with held, the window opens it in that workspace’s pane, not revealed', () => {
  const plan = planExtensionOpen(
    { moduleId: KEY, workspaceId: 'ws-2', place: 'held', args: 7 },
    context({ holds: (id) => id === 'ws-1' || id === 'ws-2' }),
  )
  assert.equal(plan.kind === 'panel' && plan.workspaceId, 'ws-2')
  assert.equal(plan.kind === 'panel' && plan.revealed, false)
  assert.equal(plan.kind === 'panel' && plan.args, 7)
})

test('an ask naming a workspace this window does not hold is no_workspace', () => {
  for (const place of ['shown', 'held'] as const) {
    const plan = planExtensionOpen(
      { moduleId: KEY, workspaceId: 'ws-9', place },
      context({ holds: (id) => id === 'ws-1' }),
    )
    assert.equal(plan.kind === 'refuse' && plan.outcome.code, 'no_workspace')
  }
})

test('another machine’s chat that the window shows by its address is no workspace for an open', () => {
  const recordIds = new Set(['ws-1', 'ws-2'])
  const far = extensionOpenScope({ activeId: 'far-layer', recordIds, railIds: recordIds })
  assert.equal(far.activeWorkspaceId, null)
  assert.equal(far.heldWorkspaceIds.has('far-layer'), false)
  const plan = planExtensionOpen({ moduleId: KEY }, context({ activeWorkspaceId: far.activeWorkspaceId }))
  assert.equal(plan.kind === 'refuse' && plan.outcome.code, 'no_workspace')
  assert.equal(extensionOpenScope({ activeId: 'ws-2', recordIds, railIds: recordIds }).activeWorkspaceId, 'ws-2')
})

test('a workspace hidden from the rail is held only while the window shows it', () => {
  const recordIds = new Set(['ws-1', 'automations'])
  const railIds = new Set(['ws-1'])
  const elsewhere = extensionOpenScope({ activeId: 'ws-1', recordIds, railIds })
  assert.deepEqual([...elsewhere.heldWorkspaceIds], ['ws-1'])
  // The agent's own workspace is that hidden one: no window holds it, so nothing waits there.
  const plan = planExtensionOpen(
    { moduleId: KEY, workspaceId: 'automations', place: 'held' },
    context({ activeWorkspaceId: elsewhere.activeWorkspaceId, holds: (id) => elsewhere.heldWorkspaceIds.has(id) }),
  )
  assert.equal(plan.kind === 'refuse' && plan.outcome.code, 'no_workspace')
  const shown = extensionOpenScope({ activeId: 'automations', recordIds, railIds })
  assert.equal(shown.heldWorkspaceIds.has('automations'), true)
})

test('a workspace that Settings, a door or New chat covers is held, not shown, so an open waits there unrevealed', () => {
  const recordIds = new Set(['ws-1'])
  const covered = extensionOpenScope({ activeId: 'ws-1', recordIds, railIds: recordIds, covered: true })
  assert.equal(covered.activeWorkspaceId, null)
  assert.equal(covered.heldWorkspaceIds.has('ws-1'), true)
  const where = context({
    activeWorkspaceId: covered.activeWorkspaceId,
    holds: (id) => covered.heldWorkspaceIds.has(id),
  })
  const shown = planExtensionOpen({ moduleId: KEY, workspaceId: 'ws-1', place: 'shown' }, where)
  assert.equal(shown.kind === 'refuse' && shown.outcome.code, 'not_shown')
  const held = planExtensionOpen({ moduleId: KEY, workspaceId: 'ws-1', place: 'held' }, where)
  assert.equal(held.kind === 'panel' && held.revealed, false)
})
