import { fnv1a, SKILL_SHAPE_GLYPHS, SKILL_WORD_GLYPHS, skillGlyph, type SkillGlyphShape } from './skillGlyphs.js'

// How a project looks before anyone chooses: a glyph and a colour, both read
// off its name as it is typed. The desktop, the browser client and the phone
// run this same code, so a name gives one look whichever of them made the
// project. What a person picks is stored with the project and is no business
// of this file.

/**
 * The colours the maker offers, as whole degrees on the OKLCH wheel, each far
 * enough from its neighbours to be told apart on two rows of the sidebar. A
 * project may hold any other degree: these are what is offered, not what is
 * allowed.
 */
export const PROJECT_LOOK_HUES: readonly number[] = [25, 45, 70, 100, 145, 175, 205, 235, 265, 295, 325, 355]

export type ProjectLook = { glyph: string; hue: number }

/** The look a name gives. A name with nothing in it gives the plain one that the maker opens on. */
export function projectLookOf(name: string): ProjectLook {
  const typed = name.trim()
  if (!typed) return { glyph: 'cube', hue: 45 }
  return { glyph: skillGlyph(typed).glyph.id, hue: PROJECT_LOOK_HUES[fnv1a(typed) % PROJECT_LOOK_HUES.length]! }
}

/** Every glyph a project can wear, by id: the ones that mean something first, then the plain shapes. */
export const PROJECT_GLYPHS: readonly { id: string; shapes: readonly SkillGlyphShape[] }[] = [
  ...SKILL_WORD_GLYPHS,
  ...SKILL_SHAPE_GLYPHS,
]

const shapesById = new Map(PROJECT_GLYPHS.map((glyph) => [glyph.id, glyph.shapes]))

/**
 * A glyph's drawing. An id this build does not know, from a newer one, is
 * drawn as the shape its own letters pick: some glyph, and always the same.
 */
export function projectGlyphShapes(id: string): readonly SkillGlyphShape[] {
  return shapesById.get(id) ?? SKILL_SHAPE_GLYPHS[fnv1a(id) % SKILL_SHAPE_GLYPHS.length]!.shapes
}

/** Another look than `now`, by chance: what Surprise me puts on. `random` is `Math.random` outside a test. */
export function surprisingProjectLook(now: ProjectLook, random: () => number): ProjectLook {
  const other = <T>(all: readonly T[], held: T): T => {
    const rest = all.filter((each) => each !== held)
    return rest[Math.min(rest.length - 1, Math.floor(random() * rest.length))]!
  }
  return {
    glyph: other(
      SKILL_WORD_GLYPHS.map((glyph) => glyph.id),
      now.glyph,
    ),
    hue: other(PROJECT_LOOK_HUES, now.hue),
  }
}
