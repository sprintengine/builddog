// What Studio checks of a components panel's tree before it draws it: the
// whole-render limits refuse it (the last good tree stays), a component over
// its own cap is a placeholder, unknown props and components degrade with a
// warning, and structure is held to the catalogue.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { COMPONENT_CATALOG, COMPONENT_LIMITS as L, componentPropNames } from '../src/components/catalog.js'
import { parseComponentTree, type ComponentNode } from '../src/components/tree.js'
import * as module from '../src/components/index.js'

const node = (type: string, props: Record<string, unknown> = {}, children: unknown[] = [], key?: string) => ({
  type,
  props,
  children,
  ...(key === undefined ? {} : { key }),
})

function refused(tree: unknown, pattern: RegExp) {
  const result = parseComponentTree(tree)
  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.error, pattern)
}

function drawn(tree: unknown) {
  const result = parseComponentTree(tree)
  assert.ok(result.ok, result.ok ? '' : result.error)
  return result as Extract<typeof result, { ok: true }>
}

test('every catalogue component is exported by the module, named as itself', () => {
  for (const name of Object.keys(COMPONENT_CATALOG)) {
    assert.equal((module as Record<string, unknown>)[name], name, name)
  }
  assert.equal(module.ui.catalog, 7)
  assert.ok(module.ui.has('Table', 'onLoadMore'))
  assert.ok(module.ui.has('Table', 'visible'))
  assert.ok(!module.ui.has('Table', '$edit'))
  assert.ok(!module.ui.has('Carousel'))
  assert.deepEqual(componentPropNames('Badge'), ['tone', 'visible'])
})

test('a component that is not visible is checked, and then neither it nor what it holds is drawn', () => {
  const result = drawn(
    node('Stack', {}, [
      node('Text', {}, ['shown'], 'a'),
      node('Card', { visible: false }, [node('Text', {}, ['inside'], 'c')], 'b'),
      node('Text', { visible: true }, ['also shown'], 'd'),
      node('Carousel', { visible: false }, [], 'e'),
    ]),
  )
  const stack = result.tree as ComponentNode
  assert.deepEqual(
    stack.children.map((child) => (typeof child === 'string' ? child : child.key)),
    ['a', 'd'],
  )
  assert.equal((stack.children[1] as ComponentNode).props.visible, undefined, 'visible is not drawn as a prop')
  // Hidden is not exempt: its structure is still held to the catalogue.
  refused(node('Stack', {}, [node('Button', { visible: false }, [node('Text', {}, ['x'])])]), /takes only text/)
  // A hidden root draws nothing, as a null tree does.
  assert.equal(drawn(node('Stack', { visible: false })).tree, null)
  assert.match(drawn(node('Text', { visible: 'no' }, ['x'])).warnings.join('\n'), /ignored invalid visible/)
})

test('the node, depth, size, text, label, props and Select caps refuse the render', () => {
  const many = Array.from({ length: L.maxNodes + 1 }, (_, index) => node('Text', {}, ['x'], `k${index}`))
  refused(node('Stack', {}, many), /more than 5000/)
  let deep: unknown = node('Text', {}, ['x'])
  for (let level = 0; level < L.maxDepth; level++) deep = node('Stack', {}, [deep])
  refused(deep, /deeper than 64/)
  refused(node('Text', {}, ['x'.repeat(L.maxTextLength + 1)]), /longer than/)
  refused(node('Card', { title: 'x'.repeat(L.maxLabelLength + 1) }), /title is longer than 1024/)
  const props = Object.fromEntries(Array.from({ length: L.maxPropsPerNode + 1 }, (_, index) => [`p${index}`, 1]))
  refused(node('Stack', props), /at most 32 fields/)
  const options = Array.from({ length: L.maxSelectOptions + 1 }, (_, index) => ({
    value: `${index}`,
    label: `${index}`,
  }))
  refused(node('Select', { label: 'Pick', options }), /more than 500 options/)
  const big = Array.from({ length: 40 }, (_, index) => node('Text', {}, ['y'.repeat(15_000)], `t${index}`))
  refused(node('Stack', {}, big), /larger than 512 KiB/)
})

test('a component over its own cap is drawn as a placeholder, with a warning', () => {
  const option = (index: number) => ({ value: `${index}`, label: `${index}` })
  const cases: Array<[string, Record<string, unknown>]> = [
    ['RadioGroup', { label: 'Pick', options: Array.from({ length: 51 }, (_, index) => option(index)) }],
    [
      'Table',
      {
        label: 'Rows',
        columns: Array.from({ length: 33 }, (_, index) => ({ key: `c${index}`, label: `C${index}` })),
        rows: [],
      },
    ],
    [
      'Table',
      {
        label: 'Rows',
        columns: [{ key: 'a', label: 'A' }],
        rows: Array.from({ length: 5001 }, (_, index) => ({ key: `r${index}`, cells: {} })),
      },
    ],
    ['Tree', { label: 'Files', items: Array.from({ length: 2001 }, (_, index) => ({ key: `i${index}`, label: 'x' })) }],
    ['KeyValue', { items: Array.from({ length: 201 }, (_, index) => ({ label: `k${index}`, value: index })) }],
    ['Markdown', { content: 'x'.repeat(L.maxDocumentLength + 1) }],
    ['CodeView', { code: 'x'.repeat(L.maxDocumentLength + 1) }],
  ]
  for (const [type, props] of cases) {
    const result = drawn(node('Stack', {}, [node(type, props)]))
    const child = (result.tree as ComponentNode).children[0] as ComponentNode
    assert.equal(child.type, 'Unsupported', type)
    assert.ok(
      result.warnings.some((warning) => warning.startsWith(type)),
      type,
    )
  }
  // Tree items nest at most 16 deep.
  let items: unknown[] = [{ key: 'leaf', label: 'leaf' }]
  for (let level = 0; level < 16; level++) items = [{ key: `l${level}`, label: 'x', children: items }]
  const deep = drawn(node('Tree', { label: 'Deep', items }))
  assert.equal(deep.tree?.type, 'Unsupported')
})

test('unknown props, values and components degrade; structure refuses', () => {
  const result = drawn(
    node('Stack', { gap: 'huge', className: 'x' }, [node('Carousel', { label: 'x' }), node('Button', {}, ['Go'])]),
  )
  assert.deepEqual((result.tree as ComponentNode).props, {})
  assert.equal(((result.tree as ComponentNode).children[0] as ComponentNode).type, 'Unsupported')
  assert.ok(result.warnings.some((warning) => /unknown prop "className"/.test(warning)))
  assert.ok(result.warnings.some((warning) => /invalid gap/.test(warning)))
  // A missing required prop is a placeholder.
  assert.equal(drawn(node('Input', {})).tree?.type, 'Unsupported')
  refused(node('Stack', {}, [node('ListItem', { title: 'x' })]), /direct child of List/)
  refused(node('List', {}, [node('Text', {}, ['x'])]), /holds only ListItem/)
  refused(node('Text', {}, [node('Stack')]), /takes only text, Text/)
  refused(node('Button', {}, [node('Text')]), /takes only text/)
  refused(
    node('List', {}, [node('ListItem', { onPress: { $callback: 'c1' } }, [node('Button', {}, ['x'])])]),
    /cannot hold a Button/,
  )
  refused(node('Stack', {}, [node('Text', {}, ['a'], 'k'), node('Text', {}, ['b'], 'k')]), /duplicate key/)
  refused(node('div'), /invalid component name/)
  refused({ type: 'Stack', props: {}, children: [], style: 'x' }, /unknown node field/)
  refused('bare text', /the root does not take text/)
  // Row and item keys must be unique: that component is a placeholder.
  const rows = [
    { key: 'a', cells: {} },
    { key: 'a', cells: {} },
  ]
  assert.equal(
    drawn(node('Table', { label: 'T', columns: [{ key: 'a', label: 'A' }], rows })).tree?.type,
    'Unsupported',
  )
})

test('Box takes only px and whole percents, tones and the gap scale', () => {
  const result = drawn(
    node('Box', {
      width: '50%',
      height: 120,
      maxWidth: '50px',
      minHeight: '120%',
      background: '#ff0000',
      border: 'danger',
      padding: 'sm',
    }),
  )
  assert.deepEqual((result.tree as ComponentNode).props, { width: '50%', height: 120, border: 'danger', padding: 'sm' })
  assert.equal(result.warnings.length, 3)
})

test('a Link only takes web and mail addresses; an Image only the extension’s own image files', () => {
  assert.deepEqual((drawn(node('Link', { href: 'javascript:alert(1)' }, ['x'])).tree as ComponentNode).props, {})
  assert.deepEqual((drawn(node('Link', { href: 'https://example.com' }, ['x'])).tree as ComponentNode).props, {
    href: 'https://example.com',
  })
  for (const src of ['https://example.com/a.png', '../a.png', '/a.png', 'a.gif', 'assets/../a.png'])
    assert.equal(drawn(node('Image', { src, alt: '' })).tree?.type, 'Unsupported', src)
  assert.equal(drawn(node('Image', { src: 'assets/logo.png', alt: '' })).tree?.type, 'Image')
})

test('a Board holds Lanes, a Lane holds BoardCards and a LaneFoot, and each lives only there', () => {
  const card = (id: string, children: unknown[] = []) => node('BoardCard', { id, title: `Task ${id}` }, children, id)
  const board = drawn(
    node('Board', { label: 'Sprint', onMove: { $callback: 'm' } }, [
      node(
        'Lane',
        { id: 'triage', title: 'Triage', emptyText: 'Nothing to sort', acceptsDrop: true, icon: 'lifecycle-idea' },
        [
          card('1', ['3h ', node('AgentIcon', { cli: 'claude-code', model: 'Opus 5.5' })]),
          node('LaneFoot', {}, [node('Input', { label: 'Add' })]),
        ],
        'triage',
      ),
    ]),
  )
  assert.deepEqual(board.warnings, [])
  refused(node('Board', { label: 'B' }, [node('Text', {}, ['x'])]), /holds only Lane/)
  refused(
    node('Board', { label: 'B' }, [node('Lane', { id: 'a', title: 'A' }, [node('Text', {}, ['x'])])]),
    /holds only BoardCard and LaneFoot/,
  )
  refused(node('Stack', {}, [card('1')]), /BoardCard must be a direct child of Lane/)
  refused(node('Stack', {}, [node('LaneFoot')]), /LaneFoot must be a direct child of Lane/)
  // A card is one target, pressed or not: no control inside it.
  refused(
    node('Board', { label: 'B' }, [
      node('Lane', { id: 'a', title: 'A' }, [card('1', [node('Link', { href: 'https://example.com' }, ['x'])])]),
    ]),
    /a BoardCard cannot hold a Link/,
  )
  refused(
    node('Board', { label: 'B' }, [node('Lane', { id: 'a', title: 'A' }, [card('1', [node('Stack')])])]),
    /takes only text, Text, Link, Code, Badge, RelativeTime, Icon and AgentIcon/,
  )
  // Ids are short and plain; an agent runtime is named as BuildDog names it.
  assert.equal(drawn(node('Board', { label: 'B' }, [node('Lane', { id: 'a b', title: 'A' })])).tree?.type, 'Board')
  const laneWithBadId = (
    drawn(node('Board', { label: 'B' }, [node('Lane', { id: 'a b', title: 'A' })])).tree as ComponentNode
  ).children[0] as ComponentNode
  assert.equal(laneWithBadId.type, 'Unsupported')
  assert.equal(drawn(node('AgentIcon', { cli: 'Claude Code' })).tree?.type, 'Unsupported')
  const icon = drawn(node('Icon', { name: 'not-a-glyph' }))
  assert.ok(icon.warnings.some((warning) => /unknown icon "not-a-glyph"/.test(warning)))
})

test('a Board whose lane ids repeat, or whose card ids repeat across its lanes, is drawn as a placeholder', () => {
  const card = (id: string) => node('BoardCard', { id, title: `Task ${id}` }, [], id)
  const lanes = drawn(
    node('Board', { label: 'B' }, [
      node('Lane', { id: 'a', title: 'A' }, [], 'one'),
      node('Lane', { id: 'a', title: 'A' }, [], 'two'),
    ]),
  )
  assert.equal(lanes.tree?.type, 'Unsupported')
  assert.ok(lanes.warnings.some((warning) => /lane id "a" is used twice; lane ids must be unique/.test(warning)))
  const cards = drawn(
    node('Board', { label: 'B' }, [
      node('Lane', { id: 'a', title: 'A' }, [card('1')], 'a'),
      node('Lane', { id: 'b', title: 'B' }, [card('1')], 'b'),
    ]),
  )
  assert.equal(cards.tree?.type, 'Unsupported')
  assert.ok(
    cards.warnings.some((warning) => /card id "1" is used twice; card ids must be unique on the board/.test(warning)),
  )
  // Unique ids draw the board.
  const fine = drawn(
    node('Board', { label: 'B' }, [
      node('Lane', { id: 'a', title: 'A' }, [card('1')], 'a'),
      node('Lane', { id: 'b', title: 'B' }, [card('2')], 'b'),
    ]),
  )
  assert.equal(fine.tree?.type, 'Board')
  assert.deepEqual(fine.warnings, [])
})

test('an AgentPicker takes a runtime id, a model and an effort, and holds no children', () => {
  const props = (
    drawn(node('AgentPicker', { label: 'Agent', cli: 'codex', model: 'gpt-5.5', effort: 'high' })).tree as ComponentNode
  ).props
  assert.deepEqual(props, { label: 'Agent', cli: 'codex', model: 'gpt-5.5', effort: 'high' })
  const odd = drawn(node('AgentPicker', { label: 'Agent', cli: 'Not a runtime!', effort: 'very high' }))
  assert.deepEqual((odd.tree as ComponentNode).props, { label: 'Agent' })
  assert.equal(odd.warnings.length, 2)
  refused(node('AgentPicker', { label: 'Agent' }, ['text']), /AgentPicker/)
})

const onBoard = (card: unknown) => node('Board', { label: 'B' }, [node('Lane', { id: 'l', title: 'L' }, [card])])

test('a Menu holds MenuItems and one button, or with none is the context menu of the card that holds it', () => {
  const item = node('MenuItem', { label: 'Delete', tone: 'danger' })
  const button = node('Button', {}, ['More'])
  drawn(node('Menu', { label: 'Actions' }, [button, item]))
  refused(
    node('Menu', { label: 'Actions' }, [button, node('IconButton', { icon: 'more', label: 'More' }), item]),
    /one Button or IconButton/,
  )
  refused(node('Menu', { label: 'Actions' }, [item]), /needs a Button or IconButton/)
  refused(node('Menu', { label: 'Actions' }, [button, 'text']), /does not take text/)
  refused(node('Menu', { label: 'Actions' }, [button, node('Text', {}, ['x'])]), /holds only MenuItem and one Button/)
  refused(node('Stack', {}, [item]), /MenuItem must be a direct child of Menu/)
  // A context menu: in a pressable card or row, and the card stays the one control.
  const menu = node('Menu', { label: 'Actions' }, [item])
  drawn(onBoard(node('BoardCard', { id: 'a', title: 'A', onPress: { $callback: 'p' } }, ['opus', menu])))
  drawn(node('List', {}, [node('ListItem', { title: 'A', onPress: { $callback: 'p' } }, [menu])]))
  refused(onBoard(node('BoardCard', { id: 'a', title: 'A' }, [menu, menu])), /one context menu/)
  refused(
    node('List', {}, [node('ListItem', { title: 'A', onPress: { $callback: 'p' } }, [node('Stack', {}, [menu])])]),
    /needs a Button/,
  )
  // A button that opens a menu is still a second control inside a pressable card.
  refused(
    onBoard(node('BoardCard', { id: 'a', title: 'A' }, [node('Menu', { label: 'Actions' }, [button, item])])),
    /cannot hold a Button/,
  )
  // The button opens the menu, so its own onPress is dropped, with a warning.
  const result = drawn(
    node('Menu', { label: 'Actions' }, [node('Button', { onPress: { $callback: 'x' } }, ['More']), item]),
  )
  assert.deepEqual(((result.tree as ComponentNode).children[0] as ComponentNode).props, {})
  assert.match(result.warnings.join('\n'), /onPress is ignored/)
})

test('a Dialog holds any component and needs an onClose, and a pressable row or card cannot hold one', () => {
  const onClose = { $callback: 'close' }
  const dialog = node('Dialog', { title: 'Delete?', open: true, onClose, confirmTone: 'danger' }, [
    node('Text', {}, ['Sure?']),
  ])
  assert.deepEqual((drawn(dialog).tree as ComponentNode).props, {
    title: 'Delete?',
    open: true,
    onClose,
    confirmTone: 'danger',
  })
  assert.equal(drawn(node('Dialog', { open: true, onClose })).tree?.type, 'Unsupported')
  // The person can always close a dialog, so one that the panel cannot hear close is not drawn.
  const unheard = drawn(node('Dialog', { title: 'Delete?', open: true }))
  assert.equal(unheard.tree?.type, 'Unsupported')
  assert.match(unheard.warnings.join('\n'), /onClose/)
  refused(
    node('List', {}, [node('ListItem', { title: 'A', onPress: { $callback: 'p' } }, [dialog])]),
    /cannot hold a Dialog/,
  )
})

test('a Drawer needs a title and an onClose, since the person can always close it', () => {
  const onClose = { $callback: 'close' }
  assert.equal(
    drawn(node('Drawer', { title: 'Details', open: true, onClose }, [node('Text', {}, ['x'])])).tree?.type,
    'Drawer',
  )
  assert.equal(drawn(node('Drawer', { title: 'Details', open: true })).tree?.type, 'Unsupported')
  refused(
    onBoard(node('BoardCard', { id: 'a', title: 'A' }, [node('Drawer', { title: 'D', onClose })])),
    /takes only text/,
  )
})

test('a DateTimeInput takes an instant or null, and drops anything else', () => {
  const at = Date.UTC(2026, 11, 9, 14, 30)
  assert.deepEqual((drawn(node('DateTimeInput', { label: 'Start', value: at, min: at })).tree as ComponentNode).props, {
    label: 'Start',
    value: at,
    min: at,
  })
  assert.deepEqual((drawn(node('DateTimeInput', { label: 'Start', value: null })).tree as ComponentNode).props, {
    label: 'Start',
    value: null,
  })
  const odd = drawn(node('DateTimeInput', { label: 'Start', value: '2026-12-09T14:30', max: 1.5 }))
  assert.deepEqual((odd.tree as ComponentNode).props, { label: 'Start' })
  assert.equal(odd.warnings.length, 2)
})
