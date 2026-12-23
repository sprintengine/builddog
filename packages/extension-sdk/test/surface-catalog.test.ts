// The components catalogue's A2UI document: one definition for each component
// of the table, with its children as references, its callbacks as actions,
// its value props bindable, and `visible` on every one; and the functions that
// run on the client, among them the three that change only the viewer's data.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { COMPONENT_CATALOG, COMPONENT_EDIT_PROP } from '../src/components/catalog.js'
import { parseComponentTree } from '../src/components/tree.js'
import {
  COMPONENT_CATALOG_ID,
  SURFACE_VIEW_STATE,
  SURFACE_PROTOCOL_VERSION,
  componentsCatalogDocument,
  surfacePropName,
  treePropName,
} from '../src/components/surface-catalog.js'

type Definition = {
  allOf: { $ref?: string; properties?: Record<string, Record<string, unknown>>; required?: string[] }[]
  allowedChildren?: string[]
  allowedParents?: string[]
  unevaluatedProperties: boolean
}

const document = componentsCatalogDocument() as {
  catalogId: string
  protocolVersion: string
  instructions: string
  components: Record<string, Definition>
  functions: Record<string, Record<string, unknown> & { properties: { args: { properties: object } } }>
  $defs: Record<string, { oneOf?: unknown[] }>
}

function own(name: string) {
  const part = document.components[name]!.allOf.find((each) => each.properties)!
  return { properties: part.properties!, required: part.required! }
}

test('the document names the catalogue by an id that carries its version, in protocol 1.0', () => {
  assert.equal(document.catalogId, 'builddog/catalog/10')
  assert.equal(COMPONENT_CATALOG_ID, document.catalogId)
  assert.equal(document.protocolVersion, '1.0')
  assert.equal(SURFACE_PROTOCOL_VERSION, '1.0')
  assert.ok(document.instructions.length > 0)
  for (const key of ['catalogId', 'protocolVersion', 'components', 'functions', '$defs', 'instructions'])
    assert.ok(Object.hasOwn(document, key), key)
})

test('every component of the table has a definition, with every prop but the wire-only edit count', () => {
  assert.deepEqual(Object.keys(document.components), Object.keys(COMPONENT_CATALOG))
  assert.equal(document.$defs.anyComponent!.oneOf!.length, Object.keys(COMPONENT_CATALOG).length)
  for (const [name, entry] of Object.entries(COMPONENT_CATALOG)) {
    const definition = document.components[name]!
    assert.equal(definition.unevaluatedProperties, false, name)
    assert.equal(definition.allOf[0]!.$ref, 'common_types.json#/$defs/ComponentCommon', name)
    const { properties, required } = own(name)
    assert.deepEqual(properties.component, { const: name })
    assert.deepEqual(properties.visible, { $ref: 'common_types.json#/$defs/DynamicBoolean' }, `${name}'s visible`)
    for (const [prop, spec] of Object.entries(entry.props)) {
      if (prop === COMPONENT_EDIT_PROP) {
        assert.ok(!Object.hasOwn(properties, prop), `${name} leaves out ${prop}`)
        continue
      }
      const named = surfacePropName(name, prop)
      assert.ok(Object.hasOwn(properties, named), `${name}.${named}`)
      // An overlay's open state is the viewer's own data in the data form: its `open` is required where the
      // table makes its close required, and the close is then optional.
      const viewState = Object.hasOwn(SURFACE_VIEW_STATE, name)
        ? SURFACE_VIEW_STATE[name as keyof typeof SURFACE_VIEW_STATE]
        : undefined
      const expected =
        viewState && prop === 'open'
          ? viewState.required
          : viewState && prop === viewState.change
            ? false
            : spec.required
      assert.equal(
        required.includes(named),
        expected,
        `${name}.${named} is required as the table and the view state say`,
      )
    }
  }
})

test('children reference the keyed child list, text is a string that may be bound, and callbacks are actions', () => {
  assert.deepEqual(own('Stack').properties.children, { $ref: '#/$defs/ChildList' })
  assert.ok(!Object.hasOwn(own('Stack').properties, 'text'))
  assert.deepEqual(own('Button').properties.text!.$ref, 'common_types.json#/$defs/DynamicString')
  assert.ok(!Object.hasOwn(own('Button').properties, 'children'), 'a Button holds text only')
  assert.ok(Object.hasOwn(own('Text').properties, 'text') && Object.hasOwn(own('Text').properties, 'children'))
  assert.ok(!Object.hasOwn(own('Input').properties, 'children') && !Object.hasOwn(own('Input').properties, 'text'))
  for (const [name, prop] of [
    ['Button', 'onPress'],
    ['Input', 'onChange'],
    ['Board', 'onMove'],
    ['Drawer', 'onClose'],
    ['Dialog', 'onClose'],
  ] as const)
    assert.deepEqual(own(name).properties[prop], { $ref: 'common_types.json#/$defs/Action' }, `${name}.${prop}`)
  for (const name of ['Drawer', 'Dialog']) {
    assert.ok(!own(name).required.includes('onClose'), `a ${name} closes by its open, so its onClose is optional`)
    assert.ok(own(name).required.includes('open'), `a ${name}'s open is required`)
    assert.deepEqual(
      own(name).properties.open!.$ref,
      'common_types.json#/$defs/DataBinding',
      `a ${name}'s open is bound`,
    )
  }
  assert.ok(!own('Menu').required.includes('open'), "a Menu's open is optional")
  assert.deepEqual(own('Menu').properties.open!.$ref, 'common_types.json#/$defs/DataBinding', "a Menu's open is bound")
  // A value with constraints keeps them beside the binding and the call.
  assert.deepEqual(own('Button').properties.tone, {
    oneOf: [
      { enum: ['neutral', 'accent', 'success', 'warning', 'danger'] },
      { $ref: 'common_types.json#/$defs/DataBinding' },
      { $ref: 'common_types.json#/$defs/FunctionCall' },
    ],
  })
  assert.deepEqual((own('Input').properties.value!.oneOf as unknown[])[0], { type: 'string', maxLength: 16384 })
  assert.deepEqual(own('Switch').properties.checked, { $ref: 'common_types.json#/$defs/DynamicBoolean' })
})

test('a template names the item key that identifies each item, and the slots name their parents and children', () => {
  const template = (document.$defs.ChildList!.oneOf as { required?: string[] }[])[1]!
  assert.deepEqual(template.required, ['componentId', 'path', 'key'])
  assert.deepEqual(document.components.Board!.allowedChildren, ['Lane'])
  assert.deepEqual(document.components.Lane!.allowedParents, ['Board'])
  assert.deepEqual(document.components.Menu!.allowedChildren, ['MenuItem', 'Button', 'IconButton'])
  assert.ok(document.components.BoardCard!.allowedChildren!.includes('Menu'))
  assert.equal(document.components.Stack!.allowedChildren, undefined)
  assert.ok(document.$defs.TreeItem, "a Tree's items are defined once and nest by reference")
})

test('the client functions run only on the client, and change nothing but its own data', () => {
  for (const name of ['set', 'toggle', 'clear']) {
    const definition = document.functions[name]!
    assert.equal(definition.allowedCallers, 'rendererOnly', name)
    assert.equal(definition.returnType, 'void', name)
    assert.ok(Object.hasOwn(definition.properties.args.properties, 'path'), name)
  }
  for (const [name, definition] of Object.entries(document.functions))
    assert.equal(definition.allowedCallers, 'rendererOnly', `${name} runs on the client`)
  assert.equal(document.functions.openUrl!.requiresUserActivation, true, 'only a press opens a link')
  assert.equal(document.$defs.anyFunction!.oneOf!.length, Object.keys(document.functions).length)
})

test('a check disables a button and marks an input as invalid, so only those components take checks', () => {
  const checkable = (name: string) =>
    document.components[name]!.allOf.some((each) => each.$ref === 'common_types.json#/$defs/Checkable')
  assert.ok(checkable('Button') && checkable('IconButton') && checkable('Input') && checkable('Textarea'))
  assert.ok(!checkable('Stack') && !checkable('Text'))
})

test('no prop takes a name that A2UI keeps for a component itself', () => {
  for (const name of Object.keys(COMPONENT_CATALOG))
    for (const prop of ['id', '@checks', '@catalogId', '@accessibility', '@metadata'])
      assert.ok(!Object.hasOwn(own(name).properties, prop), `${name} declares ${prop}`)
  assert.ok(own('Lane').required.includes('laneId'))
  assert.ok(own('BoardCard').required.includes('cardId'))
  assert.equal(treePropName('Lane', 'laneId'), 'id')
  assert.equal(treePropName('Lane', 'id'), null)
})

test('null is written as a const, which the A2UI reader reads as null alone', () => {
  const nulls: string[] = []
  const walk = (value: unknown, path: string): void => {
    if (value === null || typeof value !== 'object') return
    if ((value as Record<string, unknown>).type === 'null') nulls.push(path)
    for (const [key, each] of Object.entries(value)) walk(each, `${path}/${key}`)
  }
  walk(componentsCatalogDocument(), '')
  assert.deepEqual(nulls, [])
})

test('a pattern means the same in the document as in the checker, flags included', () => {
  const href = (own('Link').properties.href as { oneOf: { pattern: string }[] }).oneOf[0]!.pattern
  const schema = new RegExp(href, 'u')
  for (const value of [
    'https://example.com',
    'HTTPS://example.com',
    'Mailto:dev@example.com',
    'javascript:x',
    'file:///x',
  ]) {
    const checked = parseComponentTree({ type: 'Link', props: { href: value }, children: ['x'] })
    const drawn =
      checked.ok && checked.tree !== null && checked.tree.type === 'Link' && checked.tree.props.href === value
    assert.equal(schema.test(value), drawn, value)
  }
})
