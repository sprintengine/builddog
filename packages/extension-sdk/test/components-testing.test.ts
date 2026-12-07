// The testing kit for components panels (`mountPanel`, `defineCheck`): a
// panel's module on the real runtime, drawn as Studio draws it, acted on as
// the person would, against a fake Studio that refuses what Studio refuses.

import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import {
  atom,
  env,
  host,
  jsx,
  mount,
  on,
  read,
  set,
  settings,
  shell,
  update,
  type AgentChoice,
  type Atom,
  type BoardMove,
} from '../src/components/index.js'
import { forgetKeyedAtoms } from '../src/components/runtime/atoms.js'
import { hostError } from '../src/testing.js'
import { defineCheck, mountPanel, runPanelScenario, stored } from '../src/testing-components.js'

afterEach(() => forgetKeyedAtoms())

const manifest = { id: 'kit', permissions: ['settings:own'] }

test('a counter with a persisted atom: press, then the stored value', async () => {
  const count = atom('count', 0, { persist: 'plugin' })
  const Panel = () =>
    jsx('Stack', {
      children: [
        jsx('Text', { children: ['Clicked ', read(count), ' times'] }),
        jsx('Button', { onPress: () => update(count, (n: number) => n + 1), children: 'Click' }),
        jsx('Button', { variant: 'ghost', onPress: () => set(count, 0), children: 'Reset' }),
      ],
    })
  const view = await mountPanel({ default: Panel }, { manifest, persisted: { plugin: { count: 4 } } })
  assert.ok(view.find({ text: 'Clicked 4 times' }))
  await view.press({ role: 'button', text: 'Click' })
  await view.press({ role: 'button', text: 'Click' })
  assert.ok(view.find({ text: /Clicked 6/ }))
  assert.deepEqual(view.persisted.plugin, { count: 6 })
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('an atom stored by an older version is migrated', async () => {
  const name = atom(
    'name',
    { first: '', last: '' },
    {
      persist: 'workspace',
      version: 2,
      migrate: (old, from) => (from === 1 ? { first: String(old), last: '' } : { first: '', last: '' }),
    },
  )
  const view = await mountPanel(() => jsx('Text', { children: read(name).first }), {
    manifest,
    persisted: { workspace: { name: stored('Ada', 1) } },
  })
  assert.equal(view.tree()?.children[0], 'Ada')
  await view.unmount()
})

test('a form: typed text survives renders that lag it, a submit resets it, a Select and a Switch report', async () => {
  const draft = atom('draft', '')
  const items = atom<string[]>([])
  const kind = atom('kind', 'bug')
  const urgent = atom('urgent', false)
  const Panel = () =>
    jsx('Stack', {
      children: [
        jsx('Input', {
          label: 'Title',
          value: read(draft),
          onChange: (value: string) => set(draft, value),
          onSubmit: (value: string) => {
            update(items, (now: string[]) => [...now, value])
            set(draft, '')
          },
        }),
        jsx('Select', {
          label: 'Kind',
          value: read(kind),
          options: [
            { value: 'bug', label: 'Bug' },
            { value: 'idea', label: 'Idea' },
            { value: 'gone', label: 'Gone', disabled: true },
          ],
          onChange: (value: string) => set(kind, value),
        }),
        jsx('Switch', { label: 'Urgent', checked: read(urgent), onChange: (value: boolean) => set(urgent, value) }),
        jsx('List', {
          label: 'Items',
          children: read(items).map((item, index) => jsx('ListItem', { title: item }, index)),
        }),
      ],
    })
  const view = await mountPanel(Panel, { manifest })
  await view.type({ label: 'Title' }, 'Ship')
  assert.equal(view.valueOf({ label: 'Title' }), 'Ship')
  await view.type({ label: 'Title' }, ' it', { submit: true })
  assert.equal(view.valueOf({ label: 'Title' }), '')
  assert.ok(view.find({ role: 'listitem', label: 'Ship it' }))
  await view.select({ label: 'Kind' }, 'idea')
  assert.equal(view.valueOf({ label: 'Kind' }), 'idea')
  await assert.rejects(view.select({ label: 'Kind' }, 'gone'), /disabled/)
  await view.toggle({ role: 'switch' })
  assert.equal(view.valueOf({ label: 'Urgent' }), true)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a panel that ignores edits keeps what the person typed (uncontrolled), and a read-only value refuses typing', async () => {
  const view = await mountPanel(
    () =>
      jsx('Stack', {
        children: [
          jsx('Input', { label: 'Free', onChange: () => undefined }),
          jsx('Input', { label: 'Fixed', value: 'set by the panel' }),
        ],
      }),
    { manifest },
  )
  await view.type({ label: 'Free' }, 'abc')
  assert.equal(view.valueOf({ label: 'Free' }), 'abc')
  await assert.rejects(view.type({ label: 'Fixed' }, 'x'), /takes no edits/)
  await view.unmount()
})

test('a Table sorts, selects, activates and loads more; a Tree expands and selects', async () => {
  const sort = atom<{ column: string; direction: 'asc' | 'desc' }>({ column: 'name', direction: 'asc' })
  const picked = atom<string[]>([])
  const opened = atom<string[]>([])
  const more = atom(0)
  const rows = [
    { key: 'a', cells: { name: 'Alpha', size: 3 } },
    { key: 'b', cells: { name: 'Beta', size: 1 } },
  ]
  const Panel = () => {
    const { column, direction } = read(sort)
    const ordered = [...rows].sort((x, y) => {
      const order = String(x.cells[column as 'name']).localeCompare(String(y.cells[column as 'name']))
      return direction === 'asc' ? order : -order
    })
    return jsx('Stack', {
      children: [
        jsx('Table', {
          label: 'Files',
          columns: [
            { key: 'name', label: 'Name', sortable: true },
            { key: 'size', label: 'Size' },
          ],
          rows: ordered,
          sort: read(sort),
          selectionMode: 'multiple',
          selected: read(picked),
          hasMore: read(more) === 0,
          onSortChange: (next: { column: string; direction: 'asc' | 'desc' }) => set(sort, next),
          onSelectionChange: ({ keys }: { keys: string[] }) => set(picked, keys),
          onRowAction: ({ key }: { key: string }) => update(opened, (now: string[]) => [...now, key]),
          onLoadMore: () => update(more, (n: number) => n + 1),
        }),
        jsx('Tree', {
          label: 'Folders',
          items: [{ key: 'src', label: 'src', children: [{ key: 'src/a', label: 'a.ts' }] }],
          onSelect: ({ key }: { key: string }) => update(opened, (now: string[]) => [...now, `tree:${key}`]),
        }),
      ],
    })
  }
  const view = await mountPanel(Panel, { manifest })
  assert.deepEqual(view.rowsOf({ role: 'table' }), ['a', 'b'])
  await view.sort({ role: 'table' }, 'name')
  assert.deepEqual(view.rowsOf({ role: 'table' }), ['b', 'a'])
  await assert.rejects(view.sort({ role: 'table' }, 'size'), /not sortable/)
  await view.selectRows({ role: 'table' }, ['a', 'b'])
  assert.deepEqual(view.valueOf({ role: 'table' }), ['a', 'b'])
  await view.activateRow({ role: 'table' }, 'b')
  await view.loadMore({ role: 'table' })
  await assert.rejects(view.loadMore({ role: 'table' }), /no more rows/)
  await view.expand({ role: 'tree' }, 'src')
  assert.deepEqual(view.expandedOf({ role: 'tree' }), ['src'])
  await view.selectItem({ role: 'tree' }, 'src/a')
  assert.deepEqual(read(opened), ['b', 'tree:src/a'])
  await view.unmount()
})

test('finders see what BuildDog draws: the selected tab, an open Collapsible', async () => {
  const view = await mountPanel(
    () =>
      jsx('Stack', {
        children: [
          jsx('Tabs', {
            label: 'Views',
            onChange: () => undefined,
            children: [
              jsx('Tab', { value: 'one', label: 'One', children: jsx('Text', { children: 'first' }) }),
              jsx('Tab', { value: 'two', label: 'Two', children: jsx('Text', { children: 'second' }) }),
            ],
          }),
          jsx('Collapsible', {
            title: 'More',
            onChange: () => undefined,
            children: jsx('Text', { children: 'hidden' }),
          }),
        ],
      }),
    { manifest },
  )
  assert.ok(view.find({ text: 'first' }))
  assert.equal(view.find({ text: 'second' }), null)
  await view.select({ role: 'tablist' }, 'two')
  assert.ok(view.find({ text: 'second' }))
  assert.equal(view.find({ text: 'hidden' }), null)
  await view.toggle({ label: 'More' })
  assert.ok(view.find({ text: 'hidden' }))
  await view.unmount()
})

test('a switched tab unmounts its controls: what was typed in one tab is not in the next, nor kept for a return', async () => {
  const field = (value: string) =>
    jsx('Input', { key: 'name', label: 'Name', defaultValue: value, onChange: () => undefined })
  const view = await mountPanel(
    () =>
      jsx('Tabs', {
        label: 'Views',
        onChange: () => undefined,
        children: [
          jsx('Tab', { key: 'one', value: 'one', label: 'One', children: field('ONE') }),
          jsx('Tab', { key: 'two', value: 'two', label: 'Two', children: field('TWO') }),
        ],
      }),
    { manifest },
  )
  await view.type({ type: 'Input' }, ' DRAFT')
  assert.equal(view.valueOf({ type: 'Input' }), 'ONE DRAFT')
  await view.select({ role: 'tablist' }, 'two')
  assert.equal(view.valueOf({ type: 'Input' }), 'TWO')
  await view.select({ role: 'tablist' }, 'one')
  assert.equal(view.valueOf({ type: 'Input' }), 'ONE')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('errors, warnings and refusals: what BuildDog would refuse, drop, or the panel threw', async () => {
  const boom = atom(false)
  const Panel = () => {
    if (read(boom)) throw new Error('kaboom')
    return jsx('Stack', {
      children: [
        jsx('Button', { colour: 'red', onPress: () => set(boom, true), children: 'Break' }),
        jsx('Button', {
          onPress: async () => {
            // Caught by the panel, still a refusal: the manifest does not ask for files.
            await host.call('files.read', { workspaceId: 'ws-app', path: 'a' }).catch(() => undefined)
          },
          children: 'Read',
        }),
      ],
    })
  }
  const view = await mountPanel(Panel, { manifest })
  assert.deepEqual(view.warnings, ['Button: ignored unknown prop "colour"'])
  await view.press({ text: 'Read' })
  assert.equal(view.refusals[0]?.method, 'files.read')
  assert.equal(view.refusals[0]?.code, 'not_permitted')
  await view.press({ text: 'Break' })
  assert.match(view.errors[0]?.message ?? '', /kaboom/)
  // The last good tree stays.
  assert.ok(view.find({ text: 'Break' }))
  await view.unmount()

  const refused = await mountPanel(() => jsx('Text', { children: jsx('Button', { children: 'no' }) }), { manifest })
  assert.match(refused.errors[0]?.message ?? '', /BuildDog would not draw this render/)
  await refused.unmount()
})

test('setup runs before the first render and its cleanup on unmount; visibility and theme reach the panel', async () => {
  const log: string[] = []
  let visible: Atom<boolean> | null = null
  const view = await mountPanel(
    {
      setup(ctx: { visible: Atom<boolean> }) {
        log.push('setup')
        visible = ctx.visible
        return () => log.push('cleanup')
      },
      default: () => jsx('Text', { children: `${env.theme.colorScheme} ${read(visible!) ? 'shown' : 'hidden'}` }),
    },
    { manifest, theme: 'dark' },
  )
  assert.equal(view.tree()?.children[0], 'dark shown')
  await view.emit('theme', { colorScheme: 'light' })
  await view.setVisible(false)
  assert.equal(view.tree()?.children[0], 'light hidden')
  await view.unmount()
  assert.deepEqual(log, ['setup', 'cleanup'])
})

test('a panel reads what it was opened with, and draws again when it is opened with another', async () => {
  const heard: unknown[] = []
  let args: Atom<unknown> | null = null
  const view = await mountPanel(
    {
      setup(ctx: { args: Atom<unknown> }) {
        args = ctx.args
        const listening = on('open', (event) => heard.push(event))
        return () => listening.dispose()
      },
      default: () =>
        jsx('Text', { children: `card ${(read(args!) as { card?: string } | undefined)?.card ?? 'none'}` }),
    },
    { manifest, args: { card: 'c-7' } },
  )
  assert.equal(view.tree()?.children[0], 'card c-7')
  await view.open({ card: 'c-8' })
  await view.open({ card: 'c-8' })
  assert.equal(view.tree()?.children[0], 'card c-8')
  assert.deepEqual(heard, [{ args: { card: 'c-8' } }, { args: { card: 'c-8' } }])
  await view.unmount()
})

test('a panel opened by the person has no argument, and the kit refuses one that openPanel would', async () => {
  let args: Atom<unknown> | null = null
  const view = await mountPanel(
    {
      setup(ctx: { args: Atom<unknown> }) {
        args = ctx.args
      },
      default: () => jsx('Text', { children: String(read(args!)) }),
    },
    { manifest },
  )
  assert.equal(view.tree()?.children[0], 'undefined')
  await view.unmount()
  await assert.rejects(
    mountPanel(() => jsx('Text', { children: 'x' }), { manifest, args: 'x'.repeat(9000) }),
    /8192/u,
  )
})

test('a press grants one gesture: openExternal works after it, not before', async () => {
  const Panel = () =>
    jsx('Button', {
      onPress: () => void shell.openExternal('https://example.com/docs'),
      children: 'Docs',
    })
  const view = await mountPanel(Panel, { manifest })
  await view.press({ text: 'Docs' })
  assert.deepEqual(view.studio.openedUrls, ['https://example.com/docs'])
  await assert.rejects(shell.openExternal('https://example.com/again') as Promise<unknown>, /press/)
  await view.unmount()
})

test('a press opens a file at a line and a column, which the kit refuses unless they are whole numbers from 1', async () => {
  const Panel = () =>
    jsx('Stack', {
      children: [
        jsx('Link', {
          onPress: () =>
            void host.call('tabs.focus', {
              workspaceId: 'ws-app',
              kind: 'file',
              id: 'src/app.ts',
              line: 42,
              column: 7,
            }),
          children: 'src/app.ts:42',
        }),
      ],
    })
  const view = await mountPanel(Panel, { manifest })
  await view.press({ text: 'src/app.ts:42' })
  assert.deepEqual(view.studio.focusedTabs, [
    { workspaceId: 'ws-app', kind: 'file', id: 'src/app.ts', line: 42, column: 7 },
  ])
  view.studio.grantGesture()
  await assert.rejects(
    host.call('tabs.focus', { workspaceId: 'ws-app', kind: 'file', id: 'src/app.ts', line: 0 }) as Promise<unknown>,
    /whole numbers from 1/,
  )
  await view.unmount()
})

test('tabs.focus needs a press, one for each call, as openExternal does', async () => {
  const focus = (id: string) => void host.call('tabs.focus', { workspaceId: 'ws-app', kind: 'chat', id })
  const Panel = () =>
    jsx('Stack', {
      children: [
        jsx('Link', { onPress: () => focus('agent-1'), children: 'First chat' }),
        jsx('Link', { onPress: () => focus('agent-2'), children: 'Second chat' }),
      ],
    })
  const view = await mountPanel(Panel, { manifest })
  await view.press({ text: 'First chat' })
  await view.press({ text: 'Second chat' })
  assert.deepEqual(
    view.studio.focusedTabs.map((tab) => tab.id),
    ['agent-1', 'agent-2'],
  )
  // A timer has no press.
  await assert.rejects(
    host.call('tabs.focus', { workspaceId: 'ws-app', kind: 'chat', id: 'agent-1' }) as Promise<unknown>,
    /needs a press/,
  )
  assert.equal(view.studio.focusedTabs.length, 2)
  await view.unmount()
})

test('a scenario: stubbed results, storage and events, summarized', async () => {
  const scenarios = defineCheck({
    empty: {},
    full: {
      results: { 'settings.get': () => ({ greeting: 'hi' }) },
      storage: { note: 'kept' },
      events: [{ event: 'theme', payload: { colorScheme: 'dark' } }],
    },
    broken: { results: { 'settings.get': () => Promise.reject(hostError('unavailable')) } },
  })
  const greeting = atom('greeting', '')
  const note = atom('note', '', { persist: 'storage' })
  const panel = {
    setup() {
      void settings
        .get('greeting')
        .then((value) => set(greeting, String(value ?? '')))
        // Refused in one scenario: the panel shows its empty state, and the refusal is recorded.
        .catch(() => undefined)
    },
    default: () =>
      read(greeting)
        ? jsx('Stack', {
            children: [
              jsx('Heading', { children: read(greeting) }),
              jsx('Text', { tone: 'danger', children: read(note) }),
              jsx('Text', { children: env.theme.colorScheme }),
            ],
          })
        : jsx('EmptyState', { title: 'Nothing yet' }),
  }
  const base = { manifest: { ...manifest, permissions: ['settings:own', 'storage:own'] }, panelId: 'panel' }
  const empty = await runPanelScenario(panel, scenarios.empty, base)
  assert.deepEqual(empty.summary, ['empty state: Nothing yet'])
  const full = await runPanelScenario(panel, scenarios.full, base)
  assert.deepEqual(full.summary, ['heading: hi', 'danger text: kept'])
  assert.match(JSON.stringify(full.tree), /dark/)
  const broken = await runPanelScenario(panel, scenarios.broken, base)
  assert.deepEqual(broken.summary, ['empty state: Nothing yet'])
  assert.equal(broken.refusals[0]?.code, 'unavailable')
})

test('a module that mounts its panel with mount() draws in every mountPanel of the process', async () => {
  const Panel = () => jsx('Text', { children: 'Mounted panel' })
  // As a module's top level runs it: once, before any panel is mounted.
  mount(Panel)
  const panelModule = { setup: () => undefined }
  for (const _ of [1, 2]) {
    const view = await mountPanel(panelModule, { manifest })
    assert.ok(view.find({ text: 'Mounted panel' }))
    assert.deepEqual(view.errors, [])
    await view.unmount()
  }
})

test('settings.onDidChange hands the values as they are now, each time BuildDog says they changed', async () => {
  let values: Record<string, unknown> = { greeting: 'hi' }
  const greeting = atom('greeting-live', '')
  const view = await mountPanel(
    {
      setup() {
        const heard = settings.onDidChange((now) => set(greeting, String(now.greeting ?? '')))
        return () => heard.dispose()
      },
      default: () => jsx('Text', { children: read(greeting) || 'none' }),
    },
    { manifest, results: { 'settings.get': () => values } },
  )
  assert.equal(view.tree()?.children[0], 'none')
  values = { greeting: 'hello' }
  await view.emit('settings.changed', {})
  await view.settled()
  assert.equal(view.tree()?.children[0], 'hello')
  await view.unmount()
})

test('host.call is typed by the frame methods, and the module says its shape version', async () => {
  const { api } = await import('../src/components/index.js')
  assert.equal(api.version, 1)
  // @ts-expect-error Not a host method.
  const typed: Parameters<typeof host.call>[0] = 'no.such.method'
  void typed
})

test('a board: a card is moved as a drag or the keyboard moves it, and a lane that refuses drops refuses it', async () => {
  const lanes = atom<Record<string, string[]>>({ triage: ['1', '2'], ready: ['3'], done: [] })
  const moves: BoardMove[] = []
  const Panel = () =>
    jsx('Board', {
      label: 'Sprint',
      onMove: (move: BoardMove) => {
        moves.push(move)
        update(lanes, (now) => {
          const next = Object.fromEntries(
            Object.entries(now).map(([id, cards]) => [id, cards.filter((card) => card !== move.cardId)]),
          )
          next[move.toLaneId]!.splice(move.index, 0, move.cardId)
          return next
        })
      },
      children: Object.entries(read(lanes)).map(([id, cards]) =>
        jsx(
          'Lane',
          {
            id,
            title: id,
            acceptsDrop: id !== 'done',
            emptyText: id === 'done' ? 'Nothing finished yet' : undefined,
            children: cards.map((card) =>
              jsx('BoardCard', { id: card, title: `Task ${card}`, draggable: card !== '3' }, card),
            ),
          },
          id,
        ),
      ),
    })
  const view = await mountPanel({ default: Panel })
  await view.move({ label: 'Task 1' }, { toLaneId: 'ready', index: 1 })
  assert.deepEqual(moves, [{ cardId: '1', fromLaneId: 'triage', toLaneId: 'ready', index: 1 }])
  assert.deepEqual(read(lanes), { triage: ['2'], ready: ['3', '1'], done: [] })
  await view.move({ label: 'Task 1' }, { index: 0 })
  assert.deepEqual(read(lanes).ready, ['1', '3'])
  await assert.rejects(view.move({ label: 'Task 2' }, { toLaneId: 'done', index: 0 }), /takes no drops/)
  await assert.rejects(view.move({ label: 'Task 3' }, { index: 0 }), /not draggable/)
  await assert.rejects(view.move({ label: 'Task 2' }, { toLaneId: 'ready', index: 5 }), /index from 0 to 2/)
  assert.ok(view.find({ type: 'Lane', label: 'done' }))
  // A move to where the card already is sends nothing, as in BuildDog.
  await view.move({ label: 'Task 1' }, { index: 0 })
  assert.equal(moves.length, 2)
  // A card is a button only when it can be pressed.
  assert.equal(view.find({ role: 'button', label: 'Task 1' }), null)
  assert.ok(view.find({ type: 'BoardCard', label: 'Task 1' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('an AgentPicker: a choice is picked from what BuildDog lists here, and the kit refuses what the picker would not offer', async () => {
  const choice = atom<AgentChoice>({ cli: 'claude-code', model: 'opus' })
  const Panel = () =>
    jsx('AgentPicker', { label: 'Agent', ...read(choice), onChange: (next: AgentChoice) => set(choice, next) })
  const view = await mountPanel(
    { default: Panel },
    {
      chatRuntimes: [
        {
          id: 'claude-code',
          label: 'Claude Code',
          available: true,
          models: [
            { id: 'opus', label: 'Opus' },
            { id: 'sonnet', label: 'Sonnet' },
          ],
          lastSelected: true,
        },
        { id: 'codex', label: 'Codex', available: true, models: [], lastSelected: false },
        { id: 'cursor', label: 'Cursor', available: false, models: [], lastSelected: false },
      ],
    },
  )
  assert.deepEqual(view.valueOf({ role: 'button', label: 'Agent' }), { cli: 'claude-code', model: 'opus' })
  await view.pick({ label: 'Agent' }, { cli: 'claude-code', model: 'sonnet', effort: 'high' })
  assert.deepEqual(read(choice), { cli: 'claude-code', model: 'sonnet', effort: 'high' })
  assert.deepEqual(view.valueOf({ label: 'Agent' }), { cli: 'claude-code', model: 'sonnet', effort: 'high' })
  await view.pick({ label: 'Agent' }, { cli: 'codex' })
  assert.deepEqual(read(choice), { cli: 'codex' })
  await assert.rejects(view.pick({ label: 'Agent' }, { cli: 'cursor' }), /does not list "cursor"/)
  await assert.rejects(view.pick({ label: 'Agent' }, { cli: 'codex', model: 'gpt-5.5' }), /no model "gpt-5.5"/)
  await view.unmount()

  // A value with no handler shows the panel's choice and takes none, as in BuildDog.
  const shown = await mountPanel({ default: () => jsx('AgentPicker', { label: 'Agent', cli: 'codex' }) })
  await assert.rejects(shown.pick({ label: 'Agent' }, { cli: 'claude-code' }), /no onChange/)
  await shown.unmount()
  // With no handler and no value it is disabled too, and the kit says why.
  const bare = await mountPanel({ default: () => jsx('AgentPicker', { label: 'Agent' }) })
  await assert.rejects(
    bare.pick({ label: 'Agent' }, { cli: 'claude-code' }),
    /no onChange, so BuildDog draws it disabled/,
  )
  await bare.unmount()
})

test('an AgentPicker: a runtime that is no longer available can be picked again while it is the one selected', async () => {
  const choice = atom<AgentChoice>({ cli: 'cursor' })
  const Panel = () =>
    jsx('AgentPicker', { label: 'Agent', ...read(choice), onChange: (next: AgentChoice) => set(choice, next) })
  const runtimes = [
    { id: 'claude-code', label: 'Claude Code', available: true, models: [], lastSelected: true },
    { id: 'cursor', label: 'Cursor', available: false, models: [{ id: 'auto', label: 'Auto' }], lastSelected: false },
  ]
  const view = await mountPanel({ default: Panel }, { chatRuntimes: runtimes })
  // BuildDog's picker still lists the selected runtime, so the kit lets the person choose its model.
  await view.pick({ label: 'Agent' }, { cli: 'cursor', model: 'auto' })
  assert.deepEqual(read(choice), { cli: 'cursor', model: 'auto' })
  await view.pick({ label: 'Agent' }, { cli: 'claude-code' })
  // Once another runtime is chosen, the unavailable one is no longer listed.
  await assert.rejects(view.pick({ label: 'Agent' }, { cli: 'cursor' }), /does not list "cursor"/)
  await view.unmount()
})

test('a Menu: an item is chosen from its button or from a card’s context menu, and the kit refuses what BuildDog would not offer', async () => {
  const chosen: string[] = []
  const Panel = () =>
    jsx('Stack', {
      children: [
        jsx('Menu', {
          label: 'Actions',
          children: [
            jsx('Button', { children: 'More' }),
            jsx('MenuItem', { label: 'Rename', onSelect: () => chosen.push('rename') }),
            jsx('MenuItem', { label: 'Archive', disabled: true, onSelect: () => chosen.push('archive') }),
            jsx('MenuItem', { label: 'Share' }),
          ],
        }),
        jsx('List', {
          children: jsx('ListItem', {
            title: 'Nightly',
            onPress: () => chosen.push('open'),
            children: jsx('Menu', {
              label: 'Build actions',
              children: jsx('MenuItem', { label: 'Delete', tone: 'danger', onSelect: () => chosen.push('delete') }),
            }),
          }),
        }),
      ],
    })
  const view = await mountPanel({ default: Panel })
  // A menu's items are not drawn until it opens.
  assert.equal(view.find({ role: 'menuitem', label: 'Rename' }), null)
  await view.choose({ role: 'button', text: 'More' }, 'Rename')
  await view.choose({ label: 'Nightly' }, /delete/i)
  assert.deepEqual(chosen, ['rename', 'delete'])
  await assert.rejects(view.choose({ label: 'Actions' }, 'Archive'), /is disabled/)
  await assert.rejects(view.choose({ label: 'Actions' }, 'Share'), /no onSelect/)
  await assert.rejects(
    view.choose({ label: 'Actions' }, 'Print'),
    /no item Print; it holds "Rename", "Archive", "Share"/,
  )
  await assert.rejects(view.press({ role: 'button', text: 'More' }), /opens a menu/)
  await view.unmount()
})

test('a Dialog: its body is drawn while it is open, and the person dismisses or confirms it', async () => {
  const open = atom(false)
  const done: string[] = []
  const Panel = () =>
    jsx('Stack', {
      children: [
        jsx('Button', { onPress: () => set(open, true), children: 'Delete…' }),
        jsx('Dialog', {
          title: 'Delete this task?',
          open: read(open),
          onClose: () => set(open, false),
          confirmLabel: 'Delete',
          confirmTone: 'danger',
          onConfirm: () => {
            done.push('deleted')
            set(open, false)
          },
          cancelLabel: 'Keep it',
          children: jsx('Text', { children: 'The branch is deleted too.' }),
        }),
      ],
    })
  const view = await mountPanel({ default: Panel })
  assert.equal(view.find({ text: 'The branch is deleted too.' }), null)
  await assert.rejects(view.dismiss({ role: 'dialog' }), /not open/)
  await view.press({ role: 'button', text: 'Delete…' })
  assert.ok(view.find({ text: 'The branch is deleted too.' }))
  assert.equal(view.valueOf({ role: 'dialog' }), true)
  await view.dismiss({ label: 'Delete this task?' })
  assert.equal(read(open), false)
  assert.equal(view.find({ text: 'The branch is deleted too.' }), null)
  await view.press({ role: 'button', text: 'Delete…' })
  await view.confirm({ role: 'dialog' })
  assert.deepEqual(done, ['deleted'])
  assert.equal(view.valueOf({ role: 'dialog' }), false)
  await view.unmount()

  // With no confirmLabel there is no confirm button.
  const shown = atom(true)
  const bare = await mountPanel({
    default: () =>
      jsx('Dialog', {
        title: 'Working',
        open: read(shown),
        onClose: () => set(shown, false),
        onConfirm: () => {},
        children: jsx('Text', { children: 'Busy' }),
      }),
  })
  await assert.rejects(bare.confirm({ role: 'dialog' }), /no confirm button/)
  await bare.dismiss({ role: 'dialog' })
  assert.equal(read(shown), false)
  await bare.unmount()

  // With no onClose there is no dialog: the person could not be heard closing it.
  const unheard = await mountPanel({
    default: () => jsx('Dialog', { title: 'Working', open: true, children: jsx('Text', { children: 'Busy' }) }),
  })
  assert.equal(unheard.find({ role: 'dialog' }), null)
  assert.equal(unheard.find({ text: 'Busy' }), null)
  await unheard.unmount()
})

test('a Drawer: its body is drawn while it is open, and the person dismisses it', async () => {
  const open = atom(true)
  const Panel = () =>
    jsx('Drawer', {
      title: 'Fix the flaky upload test',
      open: read(open),
      onClose: () => set(open, false),
      children: jsx('Text', { children: 'Opened by the nightly run.' }),
    })
  const view = await mountPanel({ default: Panel })
  assert.ok(view.find({ text: 'Opened by the nightly run.' }))
  await assert.rejects(view.confirm({ role: 'dialog' }), /takes a Dialog/)
  await view.dismiss({ label: 'Fix the flaky upload test' })
  assert.equal(read(open), false)
  assert.equal(view.find({ text: 'Opened by the nightly run.' }), null)
  await assert.rejects(view.dismiss({ role: 'dialog' }), /not open/)
  await view.unmount()
})

test('a DateTimeInput: a moment on a whole minute is set as the person sets it, and one outside the bounds is brought in', async () => {
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime()
  const start = atom<number | null>(at(9, 14, 30))
  const Panel = () =>
    jsx('DateTimeInput', {
      label: 'Start at',
      value: read(start),
      min: at(9, 12),
      max: at(31, 18),
      onChange: (next: number | null) => set(start, next),
    })
  const view = await mountPanel({ default: Panel })
  assert.equal(view.valueOf({ role: 'group', label: 'Start at' }), at(9, 14, 30))
  await view.setDateTime({ label: 'Start at' }, at(11, 9, 15))
  assert.equal(read(start), at(11, 9, 15))
  await view.setDateTime({ label: 'Start at' }, at(1, 9))
  assert.equal(read(start), at(9, 12))
  await view.setDateTime({ label: 'Start at' }, null)
  assert.equal(read(start), null)
  await assert.rejects(view.setDateTime({ label: 'Start at' }, at(11, 9) + 1500), /whole minute/)
  await view.unmount()
})

test('a DateTimeInput: bounds that are not on a whole minute are rounded inward, min up and max down', async () => {
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime()
  const start = atom<number | null>(at(10, 9))
  const Panel = () =>
    jsx('DateTimeInput', {
      label: 'Start at',
      value: read(start),
      min: at(9, 12) + 20_000,
      max: at(31, 18) + 40_000,
      onChange: (next: number | null) => set(start, next),
    })
  const view = await mountPanel({ default: Panel })
  await view.setDateTime({ label: 'Start at' }, at(1, 9))
  assert.equal(read(start), at(9, 12, 1))
  await view.setDateTime({ label: 'Start at' }, new Date(2027, 0, 5, 9).getTime())
  assert.equal(read(start), at(31, 18))
  await view.unmount()
})

test('a DateTimeInput: with no whole minute between min and max, the kit refuses a moment as BuildDog does', async () => {
  const noon = new Date(2026, 11, 9, 12).getTime()
  const start = atom<number | null>(noon - 60_000)
  const Panel = () =>
    jsx('DateTimeInput', {
      label: 'Start at',
      value: read(start),
      min: noon + 20_000,
      max: noon + 40_000,
      onChange: (next: number | null) => set(start, next),
    })
  const view = await mountPanel({ default: Panel })
  await assert.rejects(view.setDateTime({ label: 'Start at' }, noon), /No whole minute lies between/)
  assert.equal(read(start), noon - 60_000)
  await view.setDateTime({ label: 'Start at' }, null)
  assert.equal(read(start), null)
  await view.unmount()
})
