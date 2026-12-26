import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

import { JSDOM } from 'jsdom'

import { escapesOf } from './components/escapes.mjs'

// jsdom lays nothing out, so each element says its own right edge.
function sheet(html) {
  const { window } = new JSDOM(`<div id="cell" data-right="200">${html}</div>`)
  const edge = (element) => ({ right: Number(element.dataset.right ?? 0), width: 1 })
  window.Element.prototype.getBoundingClientRect = function () {
    return edge(this)
  }
  window.Range.prototype.getClientRects = function () {
    return [edge(this.startContainer.parentElement)]
  }
  for (const name of ['document', 'NodeFilter', 'getComputedStyle']) globalThis[name] = window[name]
  return window.document.getElementById('cell')
}
afterEach(() => {
  for (const name of ['document', 'NodeFilter', 'getComputedStyle']) delete globalThis[name]
})

test('words that pass the edge of the cell are named, with how far', () => {
  assert.deepEqual(escapesOf(sheet('<p data-right="260">a/long/path</p>')), ['“a/long/path” passes the edge by 60 px'])
})

test('words that pass the edge of a drawn box inside the cell are named too', () => {
  const root = sheet(
    '<div data-right="100" style="border: 1px solid rgb(0, 0, 0)"><p data-right="140">a/long/path</p></div>',
  )
  assert.equal(escapesOf(root).length, 1)
})

test('what is cut, or placed on purpose, is not an escape', () => {
  assert.deepEqual(
    escapesOf(
      sheet('<div style="overflow-x: hidden; border: 1px solid rgb(0, 0, 0)"><p data-right="260">cut</p></div>'),
    ),
    [],
  )
  assert.deepEqual(escapesOf(sheet('<span style="position: absolute" data-right="206">3</span>')), [])
  assert.deepEqual(escapesOf(sheet('<p data-right="200">fits</p>')), [])
})
