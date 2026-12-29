import { describe, expect, it } from 'vitest'

import {
  PROJECT_GLYPHS,
  PROJECT_LOOK_HUES,
  projectGlyphShapes,
  projectLookOf,
  surprisingProjectLook,
} from '../src/projectLook'

describe('how a project looks by its name', () => {
  it('reads the glyph off a word in the name, and a colour that is always the same', () => {
    expect(projectLookOf('Release tools').glyph).toBe('rocket')
    expect(projectLookOf('Docs site').glyph).toBe('page')
    expect(projectLookOf('Release tools')).toEqual(projectLookOf('  Release tools '))
    expect(PROJECT_LOOK_HUES).toContain(projectLookOf('Release tools').hue)
  })

  it('has a plain look before a name is typed', () => {
    expect(projectLookOf('   ')).toEqual(projectLookOf(''))
  })

  it('names every glyph once and draws one for an id it does not know', () => {
    expect(new Set(PROJECT_GLYPHS.map((glyph) => glyph.id)).size).toBe(PROJECT_GLYPHS.length)
    expect(projectGlyphShapes('rocket')).toBe(PROJECT_GLYPHS.find((glyph) => glyph.id === 'rocket')?.shapes)
    expect(projectGlyphShapes('from-next-year').length).toBeGreaterThan(0)
    expect(projectGlyphShapes('from-next-year')).toBe(projectGlyphShapes('from-next-year'))
  })

  it('never surprises with the look it already has', () => {
    const now = { glyph: 'rocket', hue: 25 }
    for (const roll of [0, 0.3, 0.999]) {
      const next = surprisingProjectLook(now, () => roll)
      expect(next.glyph).not.toBe(now.glyph)
      expect(next.hue).not.toBe(now.hue)
    }
  })
})
