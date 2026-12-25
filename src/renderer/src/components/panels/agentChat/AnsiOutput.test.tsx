import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { parseAnsi } from '../../../../../shared/conversation/ansi'
import { AnsiOutput } from './AnsiOutput'

const draw = (output: string) => renderToStaticMarkup(<AnsiOutput lines={parseAnsi(output)} />)

test('only text with a style of its own gets an element of its own', () => {
  const html = draw('plain \x1b[1mbold\x1b[0m after\n\nlast')
  expect(html.match(/<span/g)).toHaveLength(1)
  expect(html).toContain('<div>plain <span')
  expect(html).toContain('</span> after</div>')
  expect(html).toContain('<div>\u00a0</div><div>last</div>')
})

test('a long log is all in the page, in groups laid out only near the window', () => {
  const log = Array.from({ length: 1_050 }, (_, index) => `line ${index}`)
  const html = draw(log.join('\n'))
  for (const line of log) expect(html).toContain(`<div>${line}</div>`)
  expect(html.match(/data-output-group/g)).toHaveLength(6)
  expect(html.match(/content-visibility:auto/g)).toHaveLength(6)
  // The last group is held at its own height, not a full group's.
  expect(html).toContain('auto 50lh')
  expect(draw(log.slice(0, 100).join('\n'))).not.toContain('data-output-group')
})
