// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest'

import type { WorkspacePaneTab } from '../../../../shared/workspace'
import { registerPaneSlot } from '../../components/workspace/pane/paneSlots'
import { resetClosedTabs, takeLastClosedTab } from '../../utils/recentlyClosedTabs'
import { paneCarrier } from './workspacePaneSlice.test-helper'
import {
  createWorkspacePaneSlice,
  normalizeWorkspacePaneState,
  partializeWorkspacePaneState,
} from './workspacePaneSlice'

const artifact = { rootAgentId: 'agent-1', under: [], agentId: 'agent-2', artifactId: 'plan' }
const tab = (id: string, over: object = {}) => ({ id, kind: 'artifact', artifact: { ...artifact, ...over } })

test('an artifact tab is kept across a restart without what it was last opened on', () => {
  const asked = { key: 'k', version: 1, turnId: 'turn-1' }
  const saved = partializeWorkspacePaneState({
    open: true,
    activeTabId: 'a',
    tabs: [{ ...tab('a', { asked }), title: 'Launch plan' }],
  })
  expect(saved?.tabs).toEqual([{ id: 'a', kind: 'artifact', title: 'Launch plan', artifact }])
})

test('the normalizer drops an artifact tab that names none, and a second tab on one artifact', () => {
  const pane = normalizeWorkspacePaneState({
    open: true,
    activeTabId: 'b',
    tabs: [
      tab('a'),
      tab('b'),
      tab('c', { agentId: 'agent-3' }),
      { id: 'd', kind: 'artifact' },
      tab('e', { artifactId: '' }),
    ],
  })
  expect(pane?.tabs.map(({ id }) => id)).toEqual(['a', 'c'])
  // The one that was in front was the same artifact as the first.
  expect(pane?.activeTabId).toBe('a')
})

/** A full side: browser tabs, with the artifacts `a` and `b` among them. `inView` is on screen. */
function fullSide(kinds: Record<number, string>, inView: string[]) {
  const tabs = Array.from({ length: 24 }, (_, index) =>
    kinds[index]
      ? tab(kinds[index], { artifactId: kinds[index] })
      : { id: `web-${index}`, kind: 'browser', url: `http://localhost:${3000 + index}/` },
  ) as WorkspacePaneTab[]
  const carrier = paneCarrier('ws', { open: true, activeTabId: inView[0] ?? null, tabs } as never)
  for (const id of inView) {
    const slot = document.body.appendChild(document.createElement('div'))
    slot.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 300 }) as DOMRect
    registerPaneSlot('ws', id, slot)
  }
  const slice = createWorkspacePaneSlice((mutator) => mutator(carrier))
  return { slice, ids: () => carrier.chatViews[0]!.paneState!.tabs.map(({ id }) => id) }
}
const opening = { kind: 'artifact' as const, artifact: { ...artifact, artifactId: 'new' } }

afterEach(() => {
  for (const id of ['a', 'b', 'web-0']) registerPaneSlot('ws', id, null)
  document.body.replaceChildren()
  resetClosedTabs()
})

test('in a full side, an artifact takes the place of the oldest one that is out of view', () => {
  const { slice, ids } = fullSide({ 3: 'a', 7: 'b' }, ['a'])
  const before = ids()
  const opened = slice.openPaneTab('ws', opening)
  expect(opened).not.toBeNull()
  // The older one is in view, so the other goes, and every other tab stays.
  expect(ids()).toEqual([...before.filter((id) => id !== 'b'), opened])
  expect(takeLastClosedTab('ws')).toMatchObject({ open: { kind: 'artifact', artifact: { artifactId: 'b' } } })
})

test('a full side gives up nothing but an artifact, and only to one', () => {
  const none = fullSide({ 3: 'a' }, ['a'])
  const before = none.ids()
  expect(none.slice.openPaneTab('ws', opening)).toBeNull()
  expect(none.ids()).toEqual(before)
  const other = fullSide({ 3: 'b' }, ['web-0'])
  expect(other.slice.openPaneTab('ws', { kind: 'browser', url: 'http://localhost:9000/' })).toBeNull()
  expect(other.ids()).toContain('b')
})
