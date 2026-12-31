import { expect, test } from 'vitest'

import { normalizeWorkspacePaneState, partializeWorkspacePaneState } from './workspacePaneSlice'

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
