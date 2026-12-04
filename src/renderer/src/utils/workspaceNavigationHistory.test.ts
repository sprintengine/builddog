import assert from 'node:assert/strict'
import {
  EMPTY_WORKSPACE_NAVIGATION_HISTORY,
  WORKSPACE_NAVIGATION_HISTORY_CAP,
  NEW_CHAT_NAV_ENTRY,
  recordNavigationVisit,
  sameNavLocation,
  stepNavigationHistory,
  type NavHistoryEntry,
  type WorkspaceNavigationHistory,
} from './workspaceNavigationHistory'
import { test } from 'vitest'

test('workspaceNavigationHistory', async () => {
  function run(name: string, body: () => void): void {
    try {
      body()
      console.log(`ok - ${name}`)
    } catch (error) {
      console.error(`not ok - ${name}`)
      throw error
    }
  }

  const ws = (id: string): NavHistoryEntry => ({ kind: 'workspace', id })
  const surf = (id: string): NavHistoryEntry => ({ kind: 'surface', id })
  const NEW_CHAT = NEW_CHAT_NAV_ENTRY

  function visits(...workspaceIds: string[]): WorkspaceNavigationHistory {
    let history = EMPTY_WORKSPACE_NAVIGATION_HISTORY
    for (const workspaceId of workspaceIds) {
      history = recordNavigationVisit(history, ws(workspaceId))
    }
    return history
  }

  const navigableAmong = (...ids: string[]) => {
    const set = new Set(ids)
    return (entry: NavHistoryEntry) => set.has(entry.id)
  }

  run('recordNavigationVisit appends visits and keeps the cursor at the tail', () => {
    const history = visits('a', 'b', 'c')
    assert.deepEqual(history.entries, [ws('a'), ws('b'), ws('c')])
    assert.equal(history.index, 2)
  })

  run('recordNavigationVisit ignores re-recording the entry at the cursor', () => {
    const history = visits('a', 'b')
    assert.equal(recordNavigationVisit(history, ws('b')), history)
  })

  run('same id but different kind is a distinct entry (a door over its workspace)', () => {
    // Opening a door surface that happens to share an id string with the active
    // workspace must still record a new visit — kind is part of identity.
    const history = recordNavigationVisit(visits('a'), surf('a'))
    assert.deepEqual(history.entries, [ws('a'), surf('a')])
    assert.equal(history.index, 1)
  })

  run('recordNavigationVisit allows non-consecutive repeat visits', () => {
    const history = visits('a', 'b', 'a')
    assert.deepEqual(history.entries, [ws('a'), ws('b'), ws('a')])
  })

  run('stepping back walks to the previously visited location', () => {
    const history = visits('a', 'b', 'c')
    const step = stepNavigationHistory(history, -1, navigableAmong('a', 'b', 'c'))
    assert.ok(step)
    assert.deepEqual(step.entry, ws('b'))
    assert.equal(step.history.index, 1)
  })

  run('back from a door returns to the previously-visited door, not the workspace', () => {
    // workspace X, then door automations, then door roadmap: back lands on
    // automations (the previous door), matching the reported expectation.
    let history = visits('X')
    history = recordNavigationVisit(history, surf('automations'))
    history = recordNavigationVisit(history, surf('roadmap'))
    const step = stepNavigationHistory(history, -1, () => true)
    assert.ok(step)
    assert.deepEqual(step.entry, surf('automations'))
    assert.equal(step.history.index, 1)
  })

  run('stepping forward retraces a back step', () => {
    const history = visits('a', 'b', 'c')
    const back = stepNavigationHistory(history, -1, navigableAmong('a', 'b', 'c'))
    assert.ok(back)
    const forward = stepNavigationHistory(back.history, 1, navigableAmong('a', 'b', 'c'))
    assert.ok(forward)
    assert.deepEqual(forward.entry, ws('c'))
    assert.equal(forward.history.index, 2)
  })

  run('a fresh visit after going back truncates the forward branch', () => {
    const back = stepNavigationHistory(visits('a', 'b', 'c'), -1, navigableAmong('a', 'b', 'c'))
    assert.ok(back)
    // Visiting d from b: c's forward entry is discarded, browser-style.
    const history = recordNavigationVisit(back.history, ws('d'))
    assert.deepEqual(history.entries, [ws('a'), ws('b'), ws('d')])
    assert.equal(history.index, 2)
    assert.equal(stepNavigationHistory(history, 1, navigableAmong('a', 'b', 'c', 'd')), null)
  })

  run('back returns null at the start of history and leaves history unchanged', () => {
    const history = visits('a')
    assert.equal(
      stepNavigationHistory(history, -1, () => true),
      null,
    )
    assert.equal(
      stepNavigationHistory(EMPTY_WORKSPACE_NAVIGATION_HISTORY, -1, () => true),
      null,
    )
  })

  run('non-navigable entries (closed or re-routed workspaces, disabled doors) are skipped in one press', () => {
    const history = visits('a', 'b', 'c')
    // b closed: back from c lands directly on a.
    const step = stepNavigationHistory(history, -1, navigableAmong('a', 'c'))
    assert.ok(step)
    assert.deepEqual(step.entry, ws('a'))
    assert.equal(step.history.index, 0)
  })

  run('back returns null when skips would only land on the active location', () => {
    // [a, b, a] with b closed and a currently active: the caller's predicate
    // excludes the active id, so back has nowhere meaningful to go.
    const history = visits('a', 'b', 'a')
    assert.equal(stepNavigationHistory(history, -1, navigableAmong()), null)
  })

  run('a move in place takes the entry at the cursor to the new view of the same door', () => {
    // Settings' sections walked with the arrow keys (integration review F5):
    // one Back stop, not one for each section passed.
    const section = (view: string): NavHistoryEntry => ({ kind: 'surface', id: 'settings', view })
    let history = recordNavigationVisit(visits('a'), section('general'))
    for (const view of ['appearance', 'keybindings', 'log']) {
      history = recordNavigationVisit(history, section(view), { inPlace: true })
    }
    assert.deepEqual(history.entries, [ws('a'), section('log')])
    assert.equal(history.index, 1)
    // A click is a stop of its own again.
    history = recordNavigationVisit(history, section('general'))
    assert.deepEqual(history.entries, [ws('a'), section('log'), section('general')])
    // In place only within one door: leaving it is a visit like any other.
    history = recordNavigationVisit(history, ws('b'), { inPlace: true })
    assert.deepEqual(history.entries.at(-1), ws('b'))
    assert.equal(history.entries.length, 4)
  })

  run('history is bounded by the cap, dropping the oldest visits', () => {
    let history = EMPTY_WORKSPACE_NAVIGATION_HISTORY
    for (let i = 0; i < WORKSPACE_NAVIGATION_HISTORY_CAP + 10; i += 1) {
      history = recordNavigationVisit(history, ws(`ws-${i}`))
    }
    assert.equal(history.entries.length, WORKSPACE_NAVIGATION_HISTORY_CAP)
    assert.deepEqual(history.entries[0], ws('ws-10'))
    assert.equal(history.index, WORKSPACE_NAVIGATION_HISTORY_CAP - 1)
  })

  run('New chat is a location: Back steps off it and Forward steps back onto it', () => {
    // Open New chat over workspace a, then Back: the cursor lands on a and the
    // New chat entry survives as the forward branch — so Forward returns to it.
    let history = visits('a')
    history = recordNavigationVisit(history, NEW_CHAT)
    assert.deepEqual(history.entries, [ws('a'), NEW_CHAT])
    const back = stepNavigationHistory(history, -1, (entry) => entry.kind !== 'new-chat')
    assert.deepEqual(back?.entry, ws('a'))
    const forward = stepNavigationHistory(back!.history, 1, (entry) => entry.kind === 'new-chat')
    assert.deepEqual(forward?.entry, NEW_CHAT)
    // Reopening is re-recording the entry at the cursor: no push, no duplicate.
    assert.equal(recordNavigationVisit(forward!.history, NEW_CHAT), forward!.history)
  })

  run('reopening New chat from a sidebar click after parking it is a fresh visit', () => {
    // a → New chat → sidebar to b (parks the panel) → New chat again: the
    // second open is a new visit, so Back from it returns to b, not to a.
    let history = visits('a')
    history = recordNavigationVisit(history, NEW_CHAT)
    history = recordNavigationVisit(history, ws('b'))
    history = recordNavigationVisit(history, NEW_CHAT)
    assert.deepEqual(history.entries, [ws('a'), NEW_CHAT, ws('b'), NEW_CHAT])
    assert.deepEqual(stepNavigationHistory(history, -1, (entry) => entry.kind !== 'new-chat')?.entry, ws('b'))
  })

  run('re-recording the place at the cursor is not a visit', () => {
    const history = visits('a')
    assert.equal(recordNavigationVisit(history, ws('a')), history)
  })

  run('sameNavLocation compares the page and its view', () => {
    assert.equal(sameNavLocation(ws('a'), ws('a')), true)
    assert.equal(sameNavLocation(ws('a'), ws('b')), false)
    assert.equal(sameNavLocation(null, ws('a')), false)
    const view = (id: string): NavHistoryEntry => ({ kind: 'surface', id: 'door', view: id })
    assert.equal(sameNavLocation(view('plugins'), view('plugins')), true)
    assert.equal(sameNavLocation(view('plugins'), view('skills')), false)
    assert.equal(sameNavLocation(NEW_CHAT_NAV_ENTRY, NEW_CHAT), true)
  })

  run('Back steps from a chat to the Extensions page, the catalogue it browsed, and the chat before', () => {
    let history = visits('a')
    history = recordNavigationVisit(history, surf('extensions-home'))
    history = recordNavigationVisit(history, { kind: 'surface', id: 'extensions', view: 'plugins' })
    history = recordNavigationVisit(history, ws('b'))
    const back = stepNavigationHistory(history, -1, () => true)
    assert.deepEqual(back?.entry, { kind: 'surface', id: 'extensions', view: 'plugins' })
    const backAgain = stepNavigationHistory(back!.history, -1, () => true)
    assert.deepEqual(backAgain?.entry, surf('extensions-home'))
    const third = stepNavigationHistory(backAgain!.history, -1, () => true)
    assert.deepEqual(third?.entry, ws('a'))
    const forward = stepNavigationHistory(third!.history, 1, () => true)
    assert.deepEqual(forward?.entry, surf('extensions-home'))
  })

  run('a door saying its view is not a visit, and neither is it remounting on Back', () => {
    const catalogue = (view?: string): NavHistoryEntry => ({
      kind: 'surface',
      id: 'extensions',
      ...(view ? { view } : {}),
    })
    let history = visits('a')
    history = recordNavigationVisit(history, surf('extensions-home'))
    history = recordNavigationVisit(history, catalogue())
    history = recordNavigationVisit(history, catalogue('plugins'))
    assert.deepEqual(
      history.entries,
      [ws('a'), surf('extensions-home'), catalogue('plugins')],
      'the view fills in its entry',
    )
    history = recordNavigationVisit(history, catalogue('skills'))
    assert.equal(history.entries.length, 4, 'moving between views is a visit')
    history = recordNavigationVisit(history, ws('b'))
    const back = stepNavigationHistory(history, -1, () => true)!
    assert.deepEqual(back.entry, catalogue('skills'))
    // The door mounts again before it says its view: that is the entry at the
    // cursor, and Forward to b survives it.
    const remounted = recordNavigationVisit(back.history, catalogue())
    assert.equal(remounted, back.history)
    assert.deepEqual(stepNavigationHistory(remounted, 1, () => true)?.entry, ws('b'))
    const backToPage = stepNavigationHistory(stepNavigationHistory(remounted, -1, () => true)!.history, -1, () => true)
    assert.deepEqual(backToPage?.entry, surf('extensions-home'), 'two Backs from Skills: Plugins, then the page')
  })

  console.log('workspaceNavigationHistory.test.ts: ok')
})
