// The SDK's sample components panels (examples/components-sample): the folder
// is one Studio loads as written, and each panel renders cleanly and does
// what its README says when the person uses it. Each panel's `.tsx` is
// compiled with Studio's own transpiler (its JSX for the components module),
// and that module is pointed at this package's source, so the panel and the
// testing kit share one runtime, as they do in an extension's own tests.
// Each panel's module is loaded once, as in Studio: its keyed atoms stay
// registered, and every mount starts them over.

import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { test } from 'vitest'

import { checkSurfaces, validateExtensionFolder } from '../src/cli-authoring.js'
import type { PanelModule } from '../src/components/runtime/renderer.js'
import { transpileExtensionSource } from '../src/source-modules.js'
import { mountPanel, runPanelScenario, type CheckScenario, type PanelTreeNode } from '../src/testing-components.js'

const SAMPLE = join(process.cwd(), 'packages/extension-sdk/examples/components-sample')
const SOURCE = join(process.cwd(), 'packages/extension-sdk/src')
// What Studio and `builddog-extension test` resolve to the SDK's own files.
const OWN: Array<[RegExp, string]> = [
  [/(['"])@builddog\/extension-sdk\/components(?:\/jsx-runtime)?\1/gu, join(SOURCE, 'components/index.ts')],
  [/(['"])@builddog\/extension-sdk\/testing\1/gu, join(SOURCE, 'testing.ts')],
]

/** A file of the sample as Studio compiles it, the SDK's modules this package's source. */
async function load(path: string): Promise<Record<string, unknown>> {
  let code = transpileExtensionSource(path, readFileSync(join(SAMPLE, path), 'utf8'), 'components')
  for (const [specifier, file] of OWN) code = code.replace(specifier, JSON.stringify(file))
  const out = join(tmpdir(), `${path.replace(/[^\w]/gu, '-')}.mjs`)
  writeFileSync(out, code)
  return (await import(/* @vite-ignore */ pathToFileURL(out).href)) as Record<string, unknown>
}

const loadPanel = (entry: string): Promise<PanelModule> => load(entry) as Promise<PanelModule>

const { manifest } = validateExtensionFolder(SAMPLE)

test('the sample is a folder BuildDog loads: five components panels, each with a default export', () => {
  assert.equal(manifest.tier, 'ui')
  assert.deepEqual(manifest.permissions, [])
  const surfaces = checkSurfaces(SAMPLE, manifest)
  assert.deepEqual(
    surfaces.map((surface) => [surface.id, surface.ui, surface.ok, surface.problem]),
    [
      ['counter', 'components', true, undefined],
      ['form', 'components', true, undefined],
      ['files', 'components', true, undefined],
      ['board', 'components', true, undefined],
      ['planner', 'components', true, undefined],
    ],
  )
})

test('every panel renders with nothing thrown, dropped or refused, in each of its check scenarios', async () => {
  const counterScenarios = (await load('src/counter.check.ts')).default as Record<string, CheckScenario>
  assert.deepEqual(Object.keys(counterScenarios), ['fresh', 'pressed before', 'dark'])
  for (const panel of manifest.contributes.panels) {
    const module = await loadPanel(panel.entry)
    const scenarios = panel.id === 'counter' ? counterScenarios : { default: {} }
    for (const [name, scenario] of Object.entries(scenarios)) {
      const result = await runPanelScenario(module, scenario, { manifest, panelId: panel.id })
      const label = `${panel.id} [${name}]`
      assert.deepEqual(result.errors, [], label)
      assert.deepEqual(result.warnings, [], label)
      assert.deepEqual(result.refusals, [], label)
      assert.ok(result.tree, label)
      if (panel.id === 'counter' && name === 'pressed before') assert.match(JSON.stringify(result.tree), /7 presses/u)
    }
  }
})

test('counter: presses count, and the count is stored for the extension', async () => {
  const view = await mountPanel(await loadPanel('src/counter.tsx'), {
    manifest,
    panelId: 'counter',
    persisted: { plugin: { 'counter.count': 2 } },
  })
  assert.ok(view.find({ text: '2 presses' }))
  await view.press({ role: 'button', text: 'Add one' })
  assert.ok(view.find({ text: '3 presses' }))
  await view.press({ role: 'button', text: 'Reset' })
  assert.ok(view.find({ text: '0 presses' }))
  assert.equal(view.find({ role: 'button', text: 'Reset' })?.props.disabled, true)
  assert.deepEqual(view.persisted.plugin, { 'counter.count': 0 })
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('form: a title, a kind and urgency make a sent request, and the form starts over', async () => {
  const view = await mountPanel(await loadPanel('src/form.tsx'), { manifest, panelId: 'form' })
  assert.equal(view.find({ role: 'button', text: 'Send' })?.props.disabled, true, 'nothing to send yet')
  await view.type({ role: 'textbox', label: 'Title' }, 'Export does nothing')
  await view.select({ label: 'Kind' }, 'idea')
  await view.toggle({ role: 'switch', label: 'Urgent' })
  await view.press({ role: 'button', text: 'Send' })
  const sent = view.find({ type: 'ListItem', label: 'Export does nothing' })
  assert.equal(sent?.props.description, 'Idea')
  assert.ok(view.find({ type: 'Badge', text: 'Urgent' }))
  assert.equal(view.valueOf({ role: 'textbox', label: 'Title' }), '')
  assert.equal(view.valueOf({ label: 'Kind' }), 'bug')
  assert.equal(view.valueOf({ role: 'switch', label: 'Urgent' }), false)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('files: the table sorts and selects, and the tree reports the item picked', async () => {
  const view = await mountPanel(await loadPanel('src/files.tsx'), { manifest, panelId: 'files' })
  const table = { type: 'Table' }
  assert.equal(view.rowsOf(table)[0], 'README.md')
  await view.sort(table, 'size')
  assert.deepEqual(view.rowsOf(table).slice(0, 2), ['extension.json', 'src/icons/add.png'])
  await view.sort(table, 'size')
  assert.equal(view.rowsOf(table)[0], 'src/panel.tsx', 'a second click sorts the other way')
  await view.selectRows(table, ['README.md', 'src/list.ts'])
  assert.ok(view.find({ text: '2 selected' }))

  const tree = { type: 'Tree' }
  assert.deepEqual(view.expandedOf(tree), ['src'])
  await view.expand(tree, 'src/icons')
  await view.selectItem(tree, 'src/icons/add.png')
  assert.ok(view.find({ text: 'Picked src/icons/add.png' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

/** Each lane of a drawn board, by id, with the titles of its cards in order. */
function boardLanes(tree: PanelTreeNode | null): Record<string, unknown[]> {
  const lanes: Record<string, unknown[]> = {}
  const visit = (node: PanelTreeNode | string): void => {
    if (typeof node === 'string') return
    if (node.type === 'Lane') {
      const cards = node.children.filter((child): child is PanelTreeNode => typeof child !== 'string')
      lanes[String(node.props.id)] = cards.filter((card) => card.type === 'BoardCard').map((card) => card.props.title)
    }
    node.children.forEach(visit)
  }
  if (tree) visit(tree)
  return lanes
}

test('board: a card moves by drag or keyboard, Done refuses cards, and the foot adds one', async () => {
  const view = await mountPanel(await loadPanel('src/board.tsx'), { manifest, panelId: 'board' })
  assert.deepEqual(boardLanes(view.tree()), {
    todo: ['Export a board as a file', 'Search card titles'],
    doing: ['Undo a move'],
    review: ['Lane colours follow the theme'],
    done: ['Move a card from the keyboard'],
  })
  assert.equal(view.find({ type: 'StackedProgress' })?.props.remaining, 2)

  await view.move({ label: 'Search card titles' }, { toLaneId: 'doing', index: 1 })
  await view.move({ label: 'Export a board as a file' }, { index: 0 })
  assert.deepEqual(boardLanes(view.tree()).doing, ['Undo a move', 'Search card titles'])
  assert.equal(view.find({ type: 'StackedProgress' })?.props.inProgress, 2)
  await assert.rejects(view.move({ label: 'Undo a move' }, { toLaneId: 'done', index: 0 }), /takes no drops/)

  await view.type({ label: 'Add a task' }, 'Archive a lane', { submit: true })
  assert.deepEqual(boardLanes(view.tree()).todo, ['Export a board as a file', 'Archive a lane'])
  assert.equal(view.valueOf({ label: 'Add a task' }), '')
  assert.equal(view.findAll({ type: 'AgentIcon' }).length, 3)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('board: two moves that arrive before a render leave the card in one lane', async () => {
  const view = await mountPanel(await loadPanel('src/board.tsx'), { manifest, panelId: 'board' })
  const card = { label: 'Search card titles' }
  // Neither move waits for a render: the second is worked out against the tree that the first left on screen.
  await Promise.all([
    view.move(card, { toLaneId: 'doing', index: 0 }),
    view.move(card, { toLaneId: 'review', index: 0 }),
  ])
  const lanes = boardLanes(view.tree())
  const holding = Object.entries(lanes).filter(([, titles]) => titles.includes('Search card titles'))
  assert.deepEqual(
    holding.map(([id]) => id),
    ['review'],
  )
  assert.equal(view.find({ type: 'Board' })?.type, 'Board')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('planner: the menu opens the dialog, the dialog adds a task, a row opens its drawer and its context menu acts on it', async () => {
  const view = await mountPanel(await loadPanel('src/planner.tsx'), { manifest, panelId: 'planner' })
  assert.ok(view.find({ type: 'EmptyState', label: 'Nothing planned' }))
  await view.choose({ role: 'button', label: 'Planner actions' }, 'New task')
  assert.equal(view.valueOf({ role: 'dialog', label: 'New task' }), true)
  await view.type({ label: 'Title' }, 'Fix the flaky upload test')
  await view.pick({ label: 'Agent' }, { cli: 'codex' })
  const startAt = new Date(2026, 11, 9, 9, 0).getTime()
  await view.setDateTime({ label: 'Start at' }, startAt)
  await view.confirm({ label: 'New task' })
  assert.equal(view.valueOf({ role: 'dialog', label: 'New task' }), false)
  assert.ok(view.find({ type: 'ListItem', label: 'Fix the flaky upload test' }))

  await view.press({ label: 'Fix the flaky upload test' })
  assert.equal(view.valueOf({ type: 'Drawer' }), true)
  assert.ok(view.find({ type: 'AgentIcon' }))
  await view.dismiss({ type: 'Drawer' })
  assert.equal(view.valueOf({ type: 'Drawer' }), false)

  await view.choose({ label: 'Fix the flaky upload test' }, 'Mark done')
  await assert.rejects(view.choose({ label: 'Fix the flaky upload test' }, 'Mark done'), /is disabled/u)
  await view.choose({ role: 'button', label: 'Planner actions' }, 'Clear done tasks')
  assert.ok(view.find({ type: 'EmptyState', label: 'Nothing planned' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})
