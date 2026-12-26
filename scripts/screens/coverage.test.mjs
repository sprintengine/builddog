// What the coverage reads from a source tree, checked on a small made-up one:
// a pattern that stops matching would find nothing missing. Run by
// `npm run test:screens`.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { parts, uncovered } from './coverage.mjs'

const RENDERER = 'src/renderer/src'

const SOURCE = {
  [`${RENDERER}/main.tsx`]: "const Setup = lazy(() => import('./components/SetupPage'))",
  [`${RENDERER}/components/workspace/WorkspaceManager.tsx`]: '',
  [`${RENDERER}/components/auxWindows/AuxWindowApp.tsx`]: '',
  [`${RENDERER}/components/settings/SettingsPanel.tsx`]: "const settingsTabs = [\n  { id: 'general' },\n]",
  [`${RENDERER}/components/workspace/pane/paneKinds.tsx`]: "[{ kind: 'files', label: 'Files' }]",
  [`${RENDERER}/components/panels/GitPanel.tsx`]:
    "const gitViewTabs = [\n  { id: 'changes' },\n  { id: 'stash' },\n]\nconst menu = <OverflowMenu label={x} />",
  [`${RENDERER}/components/diagnostics/DiagnosticsContent.tsx`]: "const DIAGNOSTIC_TABS = [\n  { id: 'memory' },\n]",
  [`${RENDERER}/components/usage/UsageDashboard.tsx`]: "const VIEWS = [\n  { value: 'cost' },\n]",
  [`${RENDERER}/components/commandPaletteSearch.ts`]: "export const PALETTE_SCOPE_ORDER = [\n  'files',\n]",
  [`${RENDERER}/components/RenameChat.tsx`]: '<Modal title={x}>',
  [`${RENDERER}/components/PopoverTitle.tsx`]: '<PopoverHeading>',
  [`${RENDERER}/components/ui/ContextMenu.tsx`]: '<SlidingMenu>',
  'packages/conversation-timeline/src/chatPills.ts': "const CHAT_STATUS_PILLS = ['tasks', 'agents']",
}

function tree(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'screens-coverage-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

test('every kind of part is read, and the kit and its lookalikes are not', (t) => {
  assert.deepEqual([...parts(tree(t, SOURCE)).keys()].sort(), [
    'component:RenameChat',
    'component:SetupPage',
    'menu:GitPanel',
    'pane:files',
    'pill:agents',
    'pill:tasks',
    'settings:general',
    'tab:diagnostics/memory',
    'tab:git/changes',
    'tab:git/stash',
    'tab:palette/files',
    'tab:usage/cost',
  ])
})

test('a part that no screen names is missing', (t) => {
  const root = tree(t, SOURCE)
  const covered = new Set([...parts(root).keys()].filter((tag) => tag !== 'menu:GitPanel'))
  assert.deepEqual(uncovered(root, covered), ['menu:GitPanel'])
})

test('a list of tabs that has moved is said, not passed over', (t) => {
  const root = tree(t, { ...SOURCE, [`${RENDERER}/components/usage/UsageDashboard.tsx`]: 'const TABS = []' })
  assert.throws(() => parts(root), /reads no tabs from components\/usage\/UsageDashboard.tsx/)
})
