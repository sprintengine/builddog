// @vitest-environment jsdom
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { JSDOM } from 'jsdom'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { test, vi } from 'vitest'

import {
  SKILL_GLYPH_STROKE,
  SKILL_SHAPE_GLYPHS,
  SKILL_WORD_GLYPHS,
} from '../../../../../packages/conversation-timeline/src/skillGlyphs'
import { SkillMark } from './SkillMark'

// The window's BuildDog reads a web picture for the window (`useArtworkSrc`).
// Here it answers each one as it is, so the picture that a mark chose shows.
vi.mock('../../studio/remoteArtwork', () => ({ useArtworkSrc: (src: string | null | undefined) => src ?? null }))

// The skill glyphs are drawn twice: the data the desktop and the phone render
// (packages/conversation-timeline), and the framework-neutral asset in
// `design-system/glyphs/` that the catalog shows a reviewer. A drawing edited
// in one and not the other would show the reviewer a mark the product does
// not draw.

const GLYPHS = join(process.cwd(), 'design-system', 'glyphs')
const dom = new JSDOM('<!doctype html><html><body></body></html>')

function parse(markup: string): Element {
  const host = dom.window.document.createElement('div')
  host.innerHTML = markup
  return host
}

/** A drawing as what it draws: each element's tag and geometry, in order. */
function shapes(root: Element): string[] {
  return Array.from(root.querySelectorAll('path, rect, circle, ellipse')).map((node) => {
    const geometry = ['d', 'x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'transform', 'stroke-dasharray']
      .map((name) => node.getAttribute(name))
      .filter((value) => value !== null)
      .map((value) => value.replace(/-?\d*\.?\d+/gu, (number) => String(Number(number))))
      .join(' ')
    return `${node.tagName.toLowerCase()} ${geometry}`
  })
}

function render(name: string, logo?: React.ComponentProps<typeof SkillMark>['logo']): Element {
  return parse(renderToStaticMarkup(<SkillMark name={name} logo={logo} size={24} />))
}

/** A name that picks the given glyph: its first word, or for a shape, found by trying. */
function nameFor(kind: 'word' | 'shape', id: string): string {
  if (kind === 'word') return SKILL_WORD_GLYPHS.find((glyph) => glyph.id === id)!.words[0]!
  for (let index = 0; index < 20000; index += 1) {
    const name = `zq-${index.toString(36).replace(/[0-9]/gu, (digit) => 'xjkvwyzqfh'[Number(digit)]!)}`
    const mark = render(name).querySelector('[data-skill-glyph]')
    if (mark?.getAttribute('data-skill-glyph') === id) return name
  }
  throw new Error(`no name hashes to ${id}`)
}

test('a skill with no logo wears the glyph a word in its name picks', () => {
  const mark = render('security-review').querySelector('[data-skill-glyph]')
  assert.ok(mark)
  assert.equal(mark.getAttribute('data-skill-glyph'), 'shield')
  assert.equal(mark.getAttribute('data-skill-glyph-kind'), 'word')
  assert.equal(mark.getAttribute('aria-hidden'), 'true', 'the name beside it says what it is')
})

test('a name no word matches wears a hashed shape, a shade quieter', () => {
  const word = render('code-review').querySelector<HTMLElement>('[data-skill-glyph]')!
  const shape = render('grill-me').querySelector<HTMLElement>('[data-skill-glyph]')!
  assert.equal(shape.getAttribute('data-skill-glyph-kind'), 'shape')
  assert.equal(shape.getAttribute('data-skill-glyph'), 'dice')
  assert.match(word.getAttribute('style') ?? '', /14%/u)
  assert.match(shape.getAttribute('style') ?? '', /7%/u)
  assert.notEqual(word.style.color, shape.style.color)
})

test('a plugin logo wins over the glyph', () => {
  const host = render('security-review', { icon: 'https://example.com/logo.png', iconPlated: true })
  assert.equal(host.querySelector('[data-skill-glyph]'), null)
  assert.equal(host.querySelector('img')?.getAttribute('src'), 'https://example.com/logo.png')
  assert.ok(render('security-review', {}).querySelector('[data-skill-glyph]'), 'empty artwork is no logo')
})

test("a plugin's artwork from the skill's machine draws its glyph first, then its picture, and only what passes", () => {
  const mark = (pluginArtwork: React.ComponentProps<typeof SkillMark>['pluginArtwork']) =>
    parse(renderToStaticMarkup(<SkillMark name="security-review" pluginArtwork={pluginArtwork} size={24} />))
  const glyph = mark({ icon: '🛰️', logo: 'https://example.com/logo.png' })
  assert.equal(glyph.querySelector('[data-skill-glyph]'), null)
  assert.equal(glyph.querySelector('img'), null)
  assert.ok(glyph.textContent?.includes('🛰️'))
  const picture = mark({ logo: 'https://example.com/logo.png' })
  assert.equal(picture.querySelector('img')?.getAttribute('src'), 'https://example.com/logo.png')
  // Another machine's word is checked again: an http picture is not drawn.
  assert.ok(mark({ logo: 'http://example.com/logo.png' }).querySelector('[data-skill-glyph]'))
  assert.ok(mark(undefined).querySelector('[data-skill-glyph]'))
})

test("a plugin's picture that will not load falls back to the skill's glyph, not two letters", async () => {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () =>
    root.render(<SkillMark name="security-review" pluginArtwork={{ logo: 'https://example.com/x.png' }} />),
  )
  const img = host.querySelector('img')!
  assert.equal(img.getAttribute('src'), 'https://example.com/x.png')
  await act(async () => img.dispatchEvent(new Event('error')))
  assert.equal(host.querySelector('img'), null)
  assert.equal(host.querySelector('[data-skill-glyph]')?.getAttribute('data-skill-glyph'), 'shield')
  await act(async () => root.unmount())
  host.remove()
})

test('each skill glyph and its design-system asset are one drawing', () => {
  const all = [
    ...SKILL_WORD_GLYPHS.map((glyph) => ({ kind: 'word' as const, glyph, file: `skill-${glyph.id}.svg` })),
    ...SKILL_SHAPE_GLYPHS.map((glyph) => ({ kind: 'shape' as const, glyph, file: `skill-shape-${glyph.id}.svg` })),
  ]
  for (const { kind, glyph, file } of all) {
    const disk = parse(readFileSync(join(GLYPHS, file), 'utf8'))
    const svg = disk.querySelector('svg')!
    assert.equal(svg.getAttribute('viewBox'), '0 0 24 24', file)
    assert.equal(svg.getAttribute('stroke'), 'currentColor', file)
    assert.equal(Number(svg.getAttribute('stroke-width')), SKILL_GLYPH_STROKE, file)
    const drawn = render(nameFor(kind, glyph.id)).querySelector('[data-skill-glyph]')!
    assert.equal(drawn.getAttribute('data-skill-glyph'), glyph.id)
    assert.deepEqual(shapes(drawn), shapes(disk), file)
  }
  const onDisk = readdirSync(GLYPHS).filter((name) => name.startsWith('skill-'))
  assert.deepEqual(onDisk.sort(), all.map(({ file }) => file).sort(), 'one asset per glyph, and none left over')
})
