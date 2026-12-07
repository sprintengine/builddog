// A2UI written for the basic catalogue draws with ours: every example of the
// specification's version 1.0 (test/fixtures/basic-1.0, copied from
// @a2ui/web_core 0.17.0) is translated message by message, read, and checked
// by the catalogue's checker, and each draws a tree.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'

import type { ComponentChild, ComponentNode } from '../../extension-sdk/src/components/tree.js'
import { copy as appCopy } from '../../../src/shared/copy/index.js'
import {
  BASIC_CATALOG_ID,
  createBasicCatalogTranslator,
  createSurfaceReader,
  translateBasicComponent,
  type SurfaceReader,
} from '../src/index.js'

// The host supplies the sentences drawn in place of what cannot be drawn, from the app's copy.
const copy = appCopy.extensions.basicCatalog

const FIXTURES = join(process.cwd(), 'packages/surface-reader/test/fixtures/basic-1.0')
type Example = { name: string; messages: Record<string, unknown>[] }
const examples = readdirSync(FIXTURES)
  .filter((file) => file.endsWith('.json'))
  .map((file) => [file, JSON.parse(readFileSync(join(FIXTURES, file), 'utf8')) as Example] as const)

function surfaceOf(message: Record<string, unknown>): string {
  const body = Object.values(message).find((value) => typeof value === 'object' && value !== null) as {
    surfaceId: string
  }
  return body.surfaceId
}

/** Each surface of an example in a reader of its own, as each panel has one. */
function readExample(example: Example): Map<string, SurfaceReader> {
  const translate = createBasicCatalogTranslator(copy)
  const readers = new Map<string, SurfaceReader>()
  for (const message of example.messages) {
    const id = surfaceOf(message)
    if (!readers.has(id)) readers.set(id, createSurfaceReader({ onAction: () => {}, locale: 'en-US', timeZone: 'UTC' }))
    const applied = readers.get(id)!.apply(translate(message))
    assert.ok(applied.ok, `${example.name}: ${applied.ok ? '' : applied.error}`)
  }
  return readers
}

function nodes(root: ComponentChild): ComponentNode[] {
  if (typeof root === 'string') return []
  return [root as ComponentNode, ...root.children.flatMap(nodes)]
}

function texts(root: ComponentChild): string[] {
  return typeof root === 'string' ? [root] : root.children.flatMap(texts)
}

function drawn(reader: SurfaceReader): ComponentNode {
  const view = reader.view()
  assert.ok(view.ok, view.ok ? '' : view.error)
  assert.ok(view.ok && view.tree, 'a tree is drawn')
  return (view as { tree: ComponentNode }).tree
}

test('the specification has its examples here, every one written for the basic catalogue in 1.0', () => {
  assert.ok(examples.length >= 40, `${examples.length} examples`)
  for (const [file, example] of examples) {
    const create = example.messages.find((message) => 'createSurface' in message)
    assert.ok(create, file)
    assert.equal((create.createSurface as { catalogId: string }).catalogId, BASIC_CATALOG_ID, file)
    for (const message of example.messages) assert.equal(message.version, '1.0', file)
  }
})

test('every example is translated, read and checked, and draws a tree that the checker accepts', () => {
  for (const [file, example] of examples) {
    for (const [surface, reader] of readExample(example)) {
      if (reader.surfaceId === null) continue
      const tree = drawn(reader)
      assert.ok(nodes(tree).length > 0, `${file} ${surface}`)
    }
  }
})

test('a basic template draws one row for each item, keyed by position, with paths relative to the item', () => {
  const example = examples.find(([file]) => file === 'child-list-template.json')![1]
  const tree = drawn(readExample(example).values().next().value!)
  const list = nodes(tree).find((node) => node.key === 'item_list')!
  assert.equal(list.type, 'Stack')
  assert.deepEqual(
    list.children.map((row) => (row as ComponentNode).key),
    ['0', '1', '2'],
  )
  assert.deepEqual(texts(list.children[1]!), ['Banana', ' - Qty: ', '5'])
  // The basic catalogue's Markdown heading is our Heading.
  const heading = nodes(tree).find((node) => node.key === 'title_text')!
  assert.deepEqual([heading.type, heading.props.level, heading.children], ['Heading', 3, ['Dynamic Item List']])
})

test("the login form's checks disable its button until the email and the password pass", () => {
  const example = examples.find(([file]) => file === 'login-form.json')![1]
  const reader = readExample(example).values().next().value!
  const button = () => nodes(drawn(reader)).find((node) => node.key === 'login_btn')!
  assert.equal(button().type, 'Button')
  assert.deepEqual(button().children, ['Sign in'], "the child Text's text is the Button's own")
  assert.equal(button().props.disabled, true)
  assert.equal(button().props.tooltip, 'Please fix errors before signing in')
  const field = (key: string) => nodes(drawn(reader)).find((node) => node.key === key)!
  assert.equal(field('password_field').props.type, 'password')
  reader.dispatch((field('email_field').props.onChange as { $callback: string }).$callback, ['dev@example.com'])
  reader.dispatch((field('password_field').props.onChange as { $callback: string }).$callback, ['long enough'])
  assert.equal(button().props.disabled, undefined)
})

test('a basic component that ours cannot draw says so in a muted line of text', () => {
  const known = new Map()
  for (const [type, sentence] of [
    ['Image', copy.image],
    ['Video', copy.video],
    ['AudioPlayer', copy.audioPlayer],
    ['Modal', copy.modal],
    ['DateTimeInput', copy.dateTimeInput],
    ['ChoicePicker', copy.severalChoices],
    ['Carousel', 'A Carousel is not shown here.'],
  ] as const) {
    const component = { id: 'x', component: type, ...(type === 'ChoicePicker' ? { variant: 'multipleSelection' } : {}) }
    assert.deepEqual(translateBasicComponent(component, known, copy), [
      { id: 'x', component: 'Text', muted: true, text: sentence },
    ])
  }
  // One choice is a RadioGroup; an icon button is an IconButton.
  assert.equal(
    translateBasicComponent(
      { id: 'c', component: 'ChoicePicker', options: [{ label: 'A', value: 'a' }], value: { '@path': '/c' } },
      known,
      copy,
    )[0]!.component,
    'RadioGroup',
  )
  known.set('i', { id: 'i', component: 'Icon', name: 'moreVert' })
  assert.deepEqual(
    translateBasicComponent(
      { id: 'b', component: 'Button', child: 'i', action: { event: { name: 'more' } } },
      known,
      copy,
    ),
    [{ id: 'b', component: 'IconButton', icon: 'more', label: 'moreVert', onPress: { event: { name: 'more' } } }],
  )
})

test('messages for our own catalogue pass the translator unchanged', () => {
  const translate = createBasicCatalogTranslator(copy)
  const ours = {
    version: '1.0',
    createSurface: { surfaceId: 's', catalogId: 'builddog/catalog/7', components: [{ id: 'root', component: 'Text' }] },
  }
  assert.equal(translate(ours), ours)
  const update = { version: '1.0', updateComponents: { surfaceId: 's', components: [] } }
  assert.equal(translate(update), update)
})
