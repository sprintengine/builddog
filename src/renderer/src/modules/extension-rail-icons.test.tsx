// @vitest-environment jsdom
import assert from 'node:assert/strict'

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, test, vi } from 'vitest'

// A door's rail glyph reaches the window as a data URL from the Studio that
// the window draws, and only ever goes into an `<img>`: the SVG's markup never
// enters the page, so its scripts, handlers and links do nothing. Until it
// arrives, or when it cannot be had, the door's built-in glyph stands in.

const served = vi.hoisted(() => ({
  answer: null as null | (() => Promise<unknown>),
  requests: [] as unknown[],
}))
vi.mock('../studio/extensions', () => ({
  extensionsApi: {
    extensionContent: (request: unknown) => {
      served.requests.push(request)
      return served.answer!()
    },
  },
}))

import { extensionRailIcon, isOneColourGlyph, resetRailIconSources } from './extension-rail-icons'

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg>'
const DATA_URL = `data:image/svg+xml;base64,${btoa(SVG)}`
const Fallback = ({ className }: { className?: string }) => <svg data-builtin="" className={className} />

let root: Root | null = null
let host: HTMLElement | null = null

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  resetRailIconSources()
  served.requests = []
})

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = null
  host = null
})

async function mount(revision = 'r1'): Promise<HTMLElement> {
  const Icon = extensionRailIcon({ moduleId: 'local.tides', doorId: 'tides', revision, Fallback })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(<Icon className="icon-lg" />))
  return host
}

test('the glyph is drawn by an img from the served data URL, never as markup', async () => {
  served.answer = async () => ({ kind: 'railIcon', src: DATA_URL })
  const shown = await mount()
  assert.deepEqual(served.requests, [{ moduleId: 'local.tides', kind: 'railIcon', id: 'tides' }])
  const img = shown.querySelector('img')
  assert.ok(img)
  assert.equal(img.getAttribute('src'), DATA_URL)
  assert.equal(img.getAttribute('class'), 'icon-lg')
  assert.equal(img.getAttribute('alt'), '', 'the square is named by the door’s title, not by the picture')
  assert.equal(shown.querySelector('svg'), null, 'no SVG element from the image is in the page')
  assert.equal(shown.querySelector('script'), null)

  // Drawn again, it is not asked for again.
  await act(async () => root?.unmount())
  host?.remove()
  const again = await mount()
  assert.equal(again.querySelector('img')?.getAttribute('src'), DATA_URL)
  assert.equal(served.requests.length, 1)
})

test('until the image arrives, and when it cannot be had, the door’s own glyph stands in', async () => {
  served.answer = () => Promise.reject(new Error('extension_unavailable'))
  const shown = await mount()
  assert.ok(shown.querySelector('svg[data-builtin]'))
  assert.equal(shown.querySelector('img'), null)
  await act(async () => root?.unmount())
  host?.remove()

  // A failure is not kept: the next draw asks again.
  served.answer = async () => ({ kind: 'railIcon', src: DATA_URL })
  const later = await mount()
  assert.equal(served.requests.length, 2)
  assert.equal(later.querySelector('img')?.getAttribute('src'), DATA_URL)
})

test('anything but an SVG data URL is never put in the page', async () => {
  for (const src of ['https://example.com/rail.svg', 'data:text/html;base64,PHNjcmlwdD4=', 'javascript:alert(1)']) {
    resetRailIconSources()
    served.answer = async () => ({ kind: 'railIcon', src })
    const shown = await mount(src)
    assert.equal(shown.querySelector('img'), null, src)
    assert.ok(shown.querySelector('svg[data-builtin]'))
    await act(async () => root?.unmount())
    host?.remove()
  }
})

const dataUrl = (svg: string) => `data:image/svg+xml;base64,${btoa(svg)}`

test('a glyph in one colour takes the rail’s own ink, and is still never markup', async () => {
  const src = dataUrl('<svg fill="none" stroke="#857c73"><path d="M1 1h4"/><circle r="1" fill="#857C73"/></svg>')
  served.answer = async () => ({ kind: 'railIcon', src })
  const shown = await mount()
  const mark = shown.querySelector('span')
  assert.ok(mark)
  assert.match(mark.className, /bg-current/)
  assert.match(mark.className, /icon-lg/)
  assert.equal(shown.querySelector('img, svg, path'), null)
})

test('a glyph with more than one colour, or that could have, stays a picture', () => {
  for (const svg of [
    '<svg fill="none" stroke="#857c73"><circle stroke="#b4553a"/></svg>',
    '<svg><path stroke="#857c73"/></svg>',
    '<svg fill="none"><style>path{fill:red}</style><path stroke="#857c73"/></svg>',
    '<svg fill="url(#a)"><path stroke="#857c73"/></svg>',
  ])
    assert.equal(isOneColourGlyph(dataUrl(svg)), false, svg)
  assert.equal(isOneColourGlyph('data:image/svg+xml;base64,%%%'), false)
})
