// The "+" menu of a pane whose chat is on another machine offers that
// machine's surface panels, and no panel that only a frame on that machine
// could draw.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ExtensionContributionsResult } from '../../../../../../packages/studio-protocol/src/extensions-types'
import { surfacePanelRowsOf } from './machinePanelRows'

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
