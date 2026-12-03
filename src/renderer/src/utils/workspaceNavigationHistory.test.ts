import assert from 'node:assert/strict'
import {
  EMPTY_WORKSPACE_NAVIGATION_HISTORY,
  WORKSPACE_NAVIGATION_HISTORY_CAP,
  newChatNavEntry,
  recordNavigationVisit,
  sameNavLocation,
  stepNavigationHistory,
  type NavHistoryEntry,
  type WorkspaceNavigationHistory,
} from './workspaceNavigationHistory'
import type { SidebarSection } from '../store/slices/settingsSlice'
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

  const ws = (id: string, sidebar: SidebarSection = 'home'): NavHistoryEntry => ({ kind: 'workspace', id, sidebar })
  const surf = (id: string, sidebar: SidebarSection = 'home'): NavHistoryEntry => ({ kind: 'surface', id, sidebar })
  const NEW_CHAT = newChatNavEntry('home')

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

  run('a change of sidebar alone updates the entry it happened on, keeping Forward', () => {
    // A chat beside the drawer (a door left with Escape keeps the drawer),
    // then Home: the same place, now beside the chats. No new stop, so Back
    // never lands on a step that changes only the sidebar.
    let history = visits('a')
    history = recordNavigationVisit(history, surf('extensions-home', 'extensions'))
    history = recordNavigationVisit(history, ws('a', 'extensions'))
    history = recordNavigationVisit(history, ws('a'))
    assert.deepEqual(history.entries, [ws('a'), surf('extensions-home', 'extensions'), ws('a')])
    assert.equal(history.index, 2)
    // Re-recording the same place beside the same sidebar is a no-op.
    assert.equal(recordNavigationVisit(history, ws('a')), history)
    // Amending an entry behind the cursor's forward branch keeps that branch.
    const back = stepNavigationHistory(visits('a', 'b'), -1, () => true)!
    const amended = recordNavigationVisit(back.history, ws('a', 'extensions'))
    assert.deepEqual(amended.entries, [ws('a', 'extensions'), ws('b')])
    assert.equal(amended.index, 0)
  })

  run('sameNavLocation compares the page and its view, not the sidebar', () => {
    assert.equal(sameNavLocation(ws('a'), ws('a')), true)
    assert.equal(sameNavLocation(ws('a'), ws('a', 'extensions')), true)
    assert.equal(sameNavLocation(ws('a'), ws('b')), false)
    assert.equal(sameNavLocation(null, ws('a')), false)
    const view = (id: string): NavHistoryEntry => ({ kind: 'surface', id: 'door', view: id, sidebar: 'extensions' })
    assert.equal(sameNavLocation(view('plugins'), view('plugins')), true)
    assert.equal(sameNavLocation(view('plugins'), view('skills')), false)
    assert.equal(sameNavLocation(newChatNavEntry('home'), NEW_CHAT), true)
  })

  run('Back after Extensions restores the drawer, and Back again the chats', () => {
    // Chat a beside the chats → Extensions (its page beside the drawer) → chat
    // b beside the chats. Each step hands back the sidebar with the page.
    let history = visits('a')
    history = recordNavigationVisit(history, surf('extensions-home', 'extensions'))
    history = recordNavigationVisit(history, ws('b'))
    const back = stepNavigationHistory(history, -1, () => true)
    assert.deepEqual(back?.entry, surf('extensions-home', 'extensions'))
    const backAgain = stepNavigationHistory(back!.history, -1, () => true)
    assert.deepEqual(backAgain?.entry, ws('a'))
    assert.equal(backAgain?.entry.sidebar, 'home')
    const forward = stepNavigationHistory(backAgain!.history, 1, () => true)
    assert.equal(forward?.entry.sidebar, 'extensions')
  })

  console.log('workspaceNavigationHistory.test.ts: ok')
})
