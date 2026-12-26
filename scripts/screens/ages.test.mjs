import assert from 'node:assert/strict'
import { test } from 'node:test'

import { JSDOM } from 'jsdom'

import { markAges } from './ui.mjs'

function page(html) {
  const { window } = new JSDOM(html)
  for (const name of ['document', 'NodeFilter', 'getComputedStyle']) globalThis[name] = window[name]
  return window.document
}

test('a running time that ends a phrase is drawn as a fixed one, and any other age is not drawn', () => {
  const document = page('<p>Working · <b>12s</b></p><p>Seen · <i>2m ago</i></p><p>Seen · <u>now</u></p><em>3h</em>')
  markAges()
  assert.equal(document.querySelector('b').getAttribute('data-screen-age-as'), '8s')
  for (const tag of ['i', 'u', 'em']) {
    assert.equal(document.querySelector(tag).hasAttribute('data-screen-age-as'), false, tag)
    assert.equal(document.querySelector(tag).hasAttribute('data-screen-age'), true, tag)
  }
})

test('an element that is kept and given other words is drawn with them', () => {
  const document = page('<p>Working · <b>12s</b></p>')
  markAges()
  const kept = document.querySelector('b')
  kept.textContent = 'stopped'
  markAges()
  assert.equal(kept.hasAttribute('data-screen-age-as'), false)
  assert.equal(kept.style.getPropertyValue('--screen-age-size'), '')
})
