import assert from 'node:assert/strict'
import React from 'react'

import type { RegisteredGlobalSurface } from '../../modules/renderer-host'
import { extensionContributionRows } from './extensionContributionRows'
import { test } from 'vitest'

const Icon = ({ className }: { className?: string }) => React.createElement('svg', { className })

function surface(id: string, extra: Partial<RegisteredGlobalSurface> = {}): RegisteredGlobalSurface {
  return { id, moduleId: id, Component: () => null, ...extra }
}

test('each installed door is one row, keyed by its surface id, and the app’s own surfaces stay out', () => {
  const rows = extensionContributionRows({
    surfaces: [
      surface('design', { label: 'Design', Icon }),
      surface('extensions', { label: 'Plugins', Icon }),
      surface('extensions-home'),
      surface('acme.compass', { label: 'Compass', Icon }),
      surface('acme.reports', {
        label: 'Reports',
        Icon,
        views: [
          { id: 'recent', label: 'Recent reports', Icon, open: () => undefined },
          { id: 'saved', label: 'Saved reports', Icon, open: () => undefined },
        ],
      }),
      surface('acme.nameless'),
    ],
    openGlobalSurface: () => undefined,
  })
  assert.deepEqual(
    rows.map((row) => [row.key, row.rowId, row.label]),
    [
      ['contribution:acme.compass', 'acme.compass', 'Compass'],
      ['contribution:acme.reports', 'acme.reports', 'Reports'],
      ['contribution:acme.nameless', 'acme.nameless', 'Acme.nameless'],
    ],
  )
})

test('opening a row prepares the door and then opens it', () => {
  const events: string[] = []
  const [row] = extensionContributionRows({
    surfaces: [surface('acme.compass', { label: 'Compass', Icon, onOpen: () => events.push('prepare') })],
    openGlobalSurface: (id) => events.push(`open:${id}`),
  })
  row?.open()
  assert.deepEqual(events, ['prepare', 'open:acme.compass'])
})
