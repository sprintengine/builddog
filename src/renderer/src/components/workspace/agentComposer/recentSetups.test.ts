// @vitest-environment jsdom
import { beforeEach, expect, test } from 'vitest'

import type { CliRuntimeOption } from '../../ui/cliRuntimeCatalog'
import type { PermissionModeOption } from './agentSpawnShared'
import {
  cliOptionsByUse,
  recentSetupRows,
  rememberLaunchedSetup,
  rememberRecentSetup,
  storedRecentSetups,
  type ChatSetup,
} from './recentSetups'

const STORAGE_KEY = 'builddog.recent-setups'
const setup = (patch: Partial<ChatSetup> = {}): ChatSetup => ({
  cli: 'claude-code',
  model: 'opus',
  reasoning: 'high',
  fast: false,
  preset: 'manual',
  mode: null,
  ...patch,
})

const levels = [
  { id: 'low', label: 'Low' },
  { id: 'high', label: 'High' },
  { id: 'max', label: 'Max' },
]
const options: CliRuntimeOption[] = [
  {
    value: 'claude-code',
    label: 'Claude Code',
    modelSelection: {
      allowCustomId: true,
      options: [
        { id: 'opus', label: 'Opus 5', fastMode: true },
        { id: 'opus[1m]', label: 'Opus 5 (1M context)' },
        { id: 'haiku', label: 'Haiku 5', effortLevels: ['low', 'high'] },
      ],
    },
    reasoningSelection: { levels },
  },
  { value: 'kimi-code', label: 'Kimi Code' },
  { value: 'codex', label: 'Codex' },
]
const access = (id: PermissionModeOption['value'], label: string, mode?: string): PermissionModeOption => ({
  id: mode ?? id,
  value: id,
  ...(mode ? { mode } : {}),
  label,
  summary: '',
  title: '',
})
const accessOffered = () => [
  access('manual', 'Manual'),
  access('auto', 'Auto'),
  access('auto', 'Accept edits', 'acceptEdits'),
]
const rows = (setups: ChatSetup[], patch: Partial<Parameters<typeof recentSetupRows>[0]> = {}) =>
  recentSetupRows({ setups, options, accessOffered, effortOffered: true, current: setup(), ...patch })
const said = (setups: ChatSetup[], patch?: Parameters<typeof rows>[1]) =>
  rows(setups, patch).map((row) => `${row.name}: ${row.detail}`)

beforeEach(() => window.localStorage.clear())

test('a setup is kept at the front, once only, and the list is capped', () => {
  for (let index = 0; index < 14; index += 1) rememberRecentSetup(setup({ model: `m${index}` }))
  rememberRecentSetup(setup({ model: 'm8' }))
  const kept = storedRecentSetups().map(({ model }) => model)
  expect(kept).toHaveLength(12)
  expect(kept.slice(0, 3)).toEqual(['m8', 'm13', 'm12'])
  expect(kept.filter((model) => model === 'm8')).toHaveLength(1)
})

test('what was stored damaged, or with an access that is not known, is left out', () => {
  window.localStorage.setItem(STORAGE_KEY, '{nope')
  expect(storedRecentSetups()).toEqual([])
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify([null, { ...setup(), preset: 'anything' }, setup()]))
  expect(storedRecentSetups()).toEqual([setup()])
})

test('a chat started on another machine is kept with the preset that it carried', () => {
  rememberLaunchedSetup({ cli: 'codex', cliModel: null, fast: true, permissionPreset: 'auto' })
  expect(storedRecentSetups()).toEqual([
    setup({ cli: 'codex', model: null, reasoning: null, fast: true, preset: 'auto' }),
  ])
})

test('a row says the window when it is not the usual one, the reasoning, Fast when it is on, and the access', () => {
  expect(
    said([
      setup(),
      setup({ model: 'opus[1m]', reasoning: null, preset: 'auto' }),
      setup({ fast: true, preset: 'auto', mode: 'acceptEdits' }),
      setup({ cli: 'kimi-code', model: null, reasoning: null }),
    ]),
  ).toEqual([
    'Opus 5: High · Manual',
    'Opus 5: 1M · Auto · Auto access',
    'Opus 5: High · Fast · Accept edits',
    'Kimi Code: Manual',
  ])
})

test('a row applies what it says: a level or a speed that the model does not have is neither said nor applied', () => {
  const [row] = rows([setup({ model: 'haiku', reasoning: 'max', fast: true })])
  expect(row.detail).toBe('High · Manual')
  expect(row.setup).toEqual(setup({ model: 'haiku', reasoning: 'high' }))
  const [unsaid] = rows([setup()], { effortOffered: false })
  expect(unsaid.detail).toBe('Manual')
  expect(unsaid.setup.reasoning).toBeNull()
})

test('a setup whose CLI, model or access is not offered is not shown', () => {
  expect(
    rows([
      setup({ cli: 'grok', model: null }),
      setup({ model: 'gone' }),
      setup({ preset: 'bypass' }),
      setup({ preset: 'manual', mode: 'dontAsk' }),
    ]),
  ).toEqual([])
})

test('at most five rows show, each once, and the one in use is selected', () => {
  const many = ['low', 'high', 'max'].flatMap((reasoning) => [
    setup({ reasoning }),
    setup({ reasoning, preset: 'auto' }),
  ])
  expect(rows(many)).toHaveLength(5)
  expect(
    rows(many)
      .filter((row) => row.selected)
      .map((row) => row.setup),
  ).toEqual([setup()])
  // Two that the model now runs the same way are one row.
  expect(rows([setup({ model: 'haiku', reasoning: 'max' }), setup({ model: 'haiku' })])).toHaveLength(1)
})

test('the CLIs used last come first, and the others keep their order', () => {
  const order = (setups: ChatSetup[]) => cliOptionsByUse(options, setups).map(({ value }) => value)
  expect(order([])).toEqual(['claude-code', 'kimi-code', 'codex'])
  expect(order([setup({ cli: 'codex' }), setup({ cli: 'grok' }), setup({ cli: 'codex' })])).toEqual([
    'codex',
    'claude-code',
    'kimi-code',
  ])
})
