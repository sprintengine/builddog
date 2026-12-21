import assert from 'node:assert/strict'

import type { WorkspacePaneState } from '../../../../shared/workspace'
import { paneCarrier } from './workspacePaneSlice.test-helper'
import {
  createWorkspacePaneSlice,
  normalizeWorkspacePaneState,
  partializeWorkspacePaneState,
} from './workspacePaneSlice'
import { AGENT_CARD_REVEAL, takePaneReveal } from '../../components/workspace/pane/paneReveal'
import { registerPaneSlot } from '../../components/workspace/pane/paneSlots'
import { test } from 'vitest'

test('workspacePaneSlice', async () => {
  function run(name: string, body: () => void): void {
    try {
      body()
      console.log(`ok - ${name}`)
    } catch (error) {
      console.error(`not ok - ${name}`)
      throw error
    }
  }

  const WS = 'ws-pane'

  function carrierWith(paneState?: WorkspacePaneState) {
    const carrier = paneCarrier(WS, paneState)
    const slice = createWorkspacePaneSlice((mutator) => mutator(carrier))
    return { carrier, slice, pane: () => carrier.chatViews[0].paneState! }
  }

  // --- the normalizer -------------------------------------------------------

  run('an unknown kind, a duplicate id and a second singleton are dropped, not fatal', () => {
    const normalized = normalizeWorkspacePaneState({
      open: true,
      activeTabId: 'gone',
      tabs: [
        { id: 'a', kind: 'files' },
        { id: 'a', kind: 'git' },
        { id: 'b', kind: 'files' },
        { id: 'c', kind: 'nonsense' },
        { id: 'd', kind: 'terminal' },
        { id: 'e', kind: 'terminal', terminalId: 't-1' },
        { id: 'f', kind: 'browser', url: 'http://localhost:5173', faviconUrl: 'data:image/png;base64,AAAA' },
      ],
    })
    assert.deepEqual(normalized, {
      open: true,
      activeTabId: 'a',
      tabs: [
        { id: 'a', kind: 'files' },
        { id: 'e', kind: 'terminal', terminalId: 't-1' },
        { id: 'f', kind: 'browser', url: 'http://localhost:5173', faviconUrl: 'data:image/png;base64,AAAA' },
      ],
    })
    assert.equal(normalizeWorkspacePaneState(undefined), undefined)
    assert.equal(normalizeWorkspacePaneState('nope'), undefined)
  })

  run('partialize keeps the record but drops the favicon cache', () => {
    const persisted = partializeWorkspacePaneState({
      open: false,
      activeTabId: 'f',
      tabs: [{ id: 'f', kind: 'browser', url: 'http://localhost:5173', faviconUrl: 'data:image/png;base64,AAAA' }],
    })
    assert.deepEqual(persisted, {
      open: false,
      activeTabId: 'f',
      tabs: [{ id: 'f', kind: 'browser', url: 'http://localhost:5173' }],
    })
  })

  // --- the actions ------------------------------------------------------------

  // A slot that measures as on screen, for the tabs that the layout shows.
  const onScreenSlot = {
    isConnected: true,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 200 }),
  } as unknown as HTMLElement

  run('openPaneTab activates the tab, asks the layout to bring it forward, and reuses a singleton', () => {
    const { slice, pane } = carrierWith()
    takePaneReveal(WS)
    const files = slice.openPaneTab(WS, { kind: 'files' })
    assert.ok(files)
    assert.equal(pane().open, false, 'the agent summary is not shown by opening a tool')
    assert.equal(pane().activeTabId, files)
    assert.equal(takePaneReveal(WS), files)
    const again = slice.openPaneTab(WS, { kind: 'files' })
    assert.equal(again, files, 'Files opens once')
    assert.equal(pane().tabs.length, 1)
    const library = slice.openPaneTab(WS, { kind: 'library' })
    assert.equal(slice.openPaneTab(WS, { kind: 'library' }), library, 'the library opens once too')
    assert.equal(pane().tabs.length, 2)
    slice.closePaneTab(WS, library!)
    const term1 = slice.openPaneTab(WS, { kind: 'terminal' })
    const term2 = slice.openPaneTab(WS, { kind: 'terminal' })
    assert.notEqual(term1, term2, 'terminals open many')
    assert.ok(pane().tabs.find((tab) => tab.id === term1)?.terminalId, 'a terminal tab mints its pty id')
    assert.equal(pane().activeTabId, term2)
    assert.equal(slice.openPaneTab('missing', { kind: 'files' }), null)
  })

  run('a background open neither activates nor comes forward', () => {
    const { slice, pane } = carrierWith({ open: false, activeTabId: null, tabs: [] })
    takePaneReveal(WS)
    const id = slice.openPaneTab(WS, { kind: 'browser', url: 'http://localhost:3000', activate: false })
    assert.equal(pane().open, false)
    assert.equal(takePaneReveal(WS), null)
    assert.equal(pane().activeTabId, id, 'the first tab still becomes the remembered active one')
    const second = slice.openPaneTab(WS, { kind: 'browser', activate: false })
    assert.notEqual(pane().activeTabId, second)
  })

  run('closing the active tab moves to the right neighbour, then the left', () => {
    const { slice, pane } = carrierWith()
    const a = slice.openPaneTab(WS, { kind: 'files' })!
    const b = slice.openPaneTab(WS, { kind: 'git' })!
    const c = slice.openPaneTab(WS, { kind: 'terminal' })!
    slice.setActivePaneTab(WS, b)
    slice.closePaneTab(WS, b)
    assert.equal(pane().activeTabId, c, 'the right neighbour takes over')
    slice.closePaneTab(WS, c)
    assert.equal(pane().activeTabId, a, 'then the left one')
    slice.closePaneTab(WS, a)
    assert.equal(pane().activeTabId, null)
  })

  run('setActivePaneTab asks the layout to bring the tab forward, unless the layout reported it', () => {
    const { slice, pane } = carrierWith()
    const a = slice.openPaneTab(WS, { kind: 'files' })!
    const b = slice.openPaneTab(WS, { kind: 'git' })!
    takePaneReveal(WS)
    slice.setActivePaneTab(WS, a)
    assert.equal(takePaneReveal(WS), a)
    slice.setActivePaneTab(WS, b, { reveal: false })
    assert.equal(pane().activeTabId, b)
    assert.equal(takePaneReveal(WS), null)
  })

  run('togglePaneKind: absent opens, off screen brings forward, on screen closes', () => {
    const { slice, pane } = carrierWith()
    assert.equal(slice.togglePaneKind(WS, 'git'), true)
    const git = pane().activeTabId!
    assert.equal(slice.togglePaneKind(WS, 'files'), true)
    assert.notEqual(pane().activeTabId, git)
    assert.equal(slice.togglePaneKind(WS, 'git'), true, 'Git was not on screen: brought forward')
    assert.equal(pane().activeTabId, git)
    assert.equal(pane().tabs.length, 2)
    registerPaneSlot(WS, git, onScreenSlot)
    try {
      assert.equal(slice.togglePaneKind(WS, 'git'), false, 'Git was on screen: closed')
    } finally {
      registerPaneSlot(WS, git, null)
    }
    assert.equal(pane().tabs.length, 1)
  })

  run('updatePaneTab patches a tab and re-normalizes it', () => {
    const { slice, pane } = carrierWith()
    const id = slice.openPaneTab(WS, { kind: 'browser', url: 'http://localhost:5173' })!
    slice.updatePaneTab(WS, id, { title: 'Chat', faviconUrl: 'data:image/png;base64,AAAA' })
    assert.deepEqual(pane().tabs[0], {
      id,
      kind: 'browser',
      url: 'http://localhost:5173',
      title: 'Chat',
      faviconUrl: 'data:image/png;base64,AAAA',
    })
    slice.updatePaneTab(WS, id, { faviconUrl: 'https://not-a-data-url' })
    assert.equal(pane().tabs[0].faviconUrl, undefined, 'a non-data favicon is refused')
  })

  // The Diff tab carries the repository the row came from.
  // A Git panel showing a worktree scope is not showing the workspace's own
  // checkout, and the pane used to re-derive a root from the workspace — so the
  // tab opened on a different repository than the row that asked for it.
  run('a Diff tab remembers the repository it was opened for', () => {
    const { slice, pane } = carrierWith()
    const id = slice.openPaneTab(WS, {
      kind: 'diff',
      diff: { repoRoot: '/repos/app-worktree', focusPath: '/repos/app-worktree/src/a.ts', focusKind: 'unstaged' },
    })!
    assert.deepEqual(pane().tabs[0].diff, {
      repoRoot: '/repos/app-worktree',
      focusPath: '/repos/app-worktree/src/a.ts',
      focusKind: 'unstaged',
    })
    // Retargeting the singleton to another repository replaces the root rather
    // than leaving the first one's beside the second one's path.
    slice.openPaneTab(WS, {
      kind: 'diff',
      diff: { repoRoot: '/repos/other', focusPath: '/repos/other/b.ts', focusKind: 'staged' },
    })
    assert.equal(pane().tabs.length, 1)
    assert.equal(pane().tabs[0].id, id)
    assert.equal(pane().tabs[0].diff?.repoRoot, '/repos/other')
    // And it survives a persist round trip: a restart reopens the tab on the
    // repository it was reading, not on the workspace's.
    const restored = normalizeWorkspacePaneState(partializeWorkspacePaneState(pane()))
    assert.equal(restored?.tabs[0].diff?.repoRoot, '/repos/other')
    // A Diff tab opened from the pane's own + menu names no repository; absent
    // is absent, and the pane falls back to the workspace's worktree.
    const bare = carrierWith()
    bare.slice.openPaneTab(WS, { kind: 'diff' })
    assert.deepEqual(bare.pane().tabs[0].diff, { focusPath: null, focusKind: null })
  })

  // --- a tab of a kind this build does not know --------------------------------
  // A layout saved by a build with a kind that is gone (the built-in Canvas
  // tab, which is an extension now) restores without it: the kind is dropped, the tabs beside it stay, and the
  // pane is not left pointing at a tab that is not there.

  run('a saved tab of an unknown kind is dropped on restore, and the rest stay', () => {
    const normalized = normalizeWorkspacePaneState({
      open: true,
      activeTabId: 'gone',
      tabs: [
        { id: 'files', kind: 'files' },
        { id: 'gone', kind: 'canvas', canvas: { path: 'plan.excalidraw' } },
        { id: 'web', kind: 'browser', url: 'http://localhost:3000/' },
      ],
    })
    assert.deepEqual(
      normalized?.tabs.map((tab) => tab.id),
      ['files', 'web'],
    )
    assert.notEqual(normalized?.activeTabId, 'gone', 'the active tab is one that is there')
  })

  run('two spellings of one document are one tab on a case-insensitive platform', () => {
    const anyGlobal = globalThis as unknown as { window?: unknown }
    const hadWindow = 'window' in anyGlobal
    const previous = anyGlobal.window
    anyGlobal.window = { api: { platform: 'darwin' } }
    try {
      const { slice, pane } = carrierWith()
      const first = slice.openPaneTab(WS, { kind: 'document', document: { path: '/Users/dev/app/Plan.md' } })!
      const again = slice.openPaneTab(WS, { kind: 'document', document: { path: '/Users/dev/app/plan.md' } })
      assert.equal(again, first, 'the same file under another spelling focuses the tab that has it')
      assert.equal(pane().tabs.length, 1)

      // And the normalizer, on a record that already holds both, keeps the person
      // on the surviving tab rather than dropping them at the front of the strip.
      const normalized = normalizeWorkspacePaneState({
        open: true,
        activeTabId: 'b',
        tabs: [
          { id: 'z', kind: 'files' },
          { id: 'a', kind: 'document', document: { path: '/Users/dev/app/Plan.md' } },
          { id: 'b', kind: 'document', document: { path: '/Users/dev/app/plan.md' } },
        ],
      })
      assert.deepEqual(
        normalized?.tabs.map((tab) => tab.id),
        ['z', 'a'],
      )
      assert.equal(normalized?.activeTabId, 'a', 'the dropped duplicate hands its focus to the tab that survived')
    } finally {
      if (hadWindow) anyGlobal.window = previous
      else delete anyGlobal.window
    }
  })

  // --- the agent's summary ---------------------------------------------------

  run('the toggle shows the agent summary and brings it forward, then takes it away', () => {
    const { slice, pane } = carrierWith()
    const files = slice.openPaneTab(WS, { kind: 'files' })!
    takePaneReveal(WS)
    slice.togglePaneMenu(WS)
    assert.equal(pane().open, true)
    assert.equal(takePaneReveal(WS), AGENT_CARD_REVEAL)
    slice.togglePaneMenu(WS)
    assert.equal(pane().open, false)
    assert.equal(takePaneReveal(WS), null, 'taking it away brings nothing forward')
    assert.equal(pane().activeTabId, files, 'the tool in front stays the active one')
  })

  console.log('workspacePaneSlice tests passed')
})
