// @vitest-environment jsdom
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { bindSelectionPaneFocusAttribute, SELECTION_PANE_FOCUSED_ATTRIBUTE } from './selectionPaneFocus'

const settle = () => new Promise<void>((resolve) => queueMicrotask(resolve))
const focused = () => document.body.hasAttribute(SELECTION_PANE_FOCUSED_ATTRIBUTE)

let unbind: (() => void) | null = null
afterEach(() => {
  unbind?.()
  unbind = null
  document.body.innerHTML = ''
  document.body.removeAttribute(SELECTION_PANE_FOCUSED_ATTRIBUTE)
})

test('the body says whether focus is inside a selection pane', async () => {
  document.body.innerHTML = `
    <div data-selection-pane="primary"><button id="in-primary"></button></div>
    <div data-selection-pane="auto"><div><button id="in-auto"></button></div></div>
    <button id="outside"></button>`
  unbind = bindSelectionPaneFocusAttribute()
  assert.equal(focused(), false)

  document.getElementById('in-auto')!.focus()
  await settle()
  assert.equal(focused(), true)

  // From one pane straight to another: never unset in between.
  document.getElementById('in-primary')!.focus()
  await settle()
  assert.equal(focused(), true)

  document.getElementById('outside')!.focus()
  await settle()
  assert.equal(focused(), false)
})

test('a focused element that is removed is noticed at the next press', async () => {
  document.body.innerHTML = `<div data-selection-pane="auto"><button id="row"></button></div>`
  unbind = bindSelectionPaneFocusAttribute()
  document.getElementById('row')!.focus()
  await settle()
  assert.equal(focused(), true)

  document.body.innerHTML = '<button id="other"></button>'
  document.getElementById('other')!.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  await settle()
  assert.equal(focused(), false)
})

test('unbinding stops the attribute following focus', async () => {
  document.body.innerHTML = `<div data-selection-pane="auto"><button id="row"></button></div>`
  bindSelectionPaneFocusAttribute()()
  document.getElementById('row')!.focus()
  await settle()
  assert.equal(focused(), false)
})

// Each comma-separated selector of each rule in the app's stylesheet that uses :has().
function hasSelectors(): string[] {
  const css = readFileSync(join(process.cwd(), 'src/renderer/src/assets/index.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  const selectors: string[] = []
  for (const match of css.matchAll(/([^{}]+)\{/g)) {
    const prelude = match[1]!.trim()
    if (prelude.startsWith('@') || !prelude.includes(':has(')) continue
    let depth = 0
    let current = ''
    for (const char of prelude) {
      if (char === '(') depth += 1
      if (char === ')') depth -= 1
      if (char === ',' && depth === 0) {
        selectors.push(current.trim())
        current = ''
      } else current += char
    }
    selectors.push(current.trim())
  }
  return selectors.filter((selector) => selector.includes(':has(')).map((selector) => selector.replace(/\s+/g, ' '))
}

test('no :has() in the stylesheet is asked of the whole window', () => {
  // The body, the root or the app's root as the element that :has() is asked
  // of: the browser asks again on every element added or removed in the window.
  const anchored = hasSelectors().filter((selector) =>
    /(^|[\s>+~])(body|html|:root|#root)[^\s>+~]*:has\(/.test(selector),
  )
  assert.deepEqual(anchored, [])
})

// What follows the last :has() of a selector that stands outside any bracket.
function afterLastHas(selector: string): string {
  let depth = 0
  let rest = ''
  for (let index = 0; index < selector.length; index += 1) {
    if (depth === 0 && selector.startsWith(':has(', index)) rest = ''
    if (selector[index] === '(') depth += 1
    else if (selector[index] === ')') depth -= 1
    else if (depth === 0) rest += selector[index]
  }
  return rest
}

/** Whether a selector goes on from its :has() to an element named by position alone, or to any element. */
function endsOnAnyElement(selector: string): boolean {
  const rest = afterLastHas(selector).replace(/::[\w-]+$/, '')
  if (!/[\s>+~]/.test(rest)) return false
  const last = rest.split(/[\s>+~]+/).at(-1) ?? ''
  return last === '*' || /^(:(first|last|only)-child)+$/.test(last)
}

test('nothing after a :has() ends on an element named by position alone', () => {
  // `.tray:has(…) > :first-child` names no class, attribute or tag at its end,
  // so the browser takes a change to any :has() as able to restyle every
  // descendant of the element it was asked of.
  assert.equal(endsOnAnyElement('.tray:has(> [data-rows] > *) > [data-pinned] > :first-child'), true)
  assert.equal(endsOnAnyElement('.bar:has([data-strip]) *'), true)
  assert.equal(endsOnAnyElement('.bar:has([data-strip]) .button'), false)
  assert.equal(endsOnAnyElement('.band:has([data-composer])::before'), false)
  assert.equal(endsOnAnyElement('.tray:not(:has(> [data-rows] > *))'), false)
  assert.deepEqual(hasSelectors().filter(endsOnAnyElement), [])
})
