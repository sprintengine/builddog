import { expect, test } from 'vitest'

import type { AppSettings } from '../../../../shared/workspace'
import { normalizeAppSettings } from './settingsSlice'
import { normalizeWorkspacePaneState } from './workspacePaneSlice'

test('a layout saved while a page could float over the app opens with the page as an ordinary tab', () => {
  const pane = normalizeWorkspacePaneState({
    open: false,
    activeTabId: 'page',
    tabs: [
      { id: 'files', kind: 'files' },
      {
        id: 'page',
        kind: 'browser',
        url: 'http://localhost:5173/',
        floating: true,
        float: { x: 1, y: 2, width: 420, height: 300 },
        title: 'Shop',
      },
    ],
  })
  expect(pane).toEqual({
    open: false,
    activeTabId: 'page',
    tabs: [
      { id: 'files', kind: 'files' },
      { id: 'page', kind: 'browser', url: 'http://localhost:5173/', title: 'Shop' },
    ],
  })
})

test('settings saved with the switch that turned the floating page off load without it', () => {
  const old = { browserAutoFloatAgentPreview: false } as Partial<AppSettings>
  expect(normalizeAppSettings(old, [])).not.toHaveProperty('browserAutoFloatAgentPreview')
})
