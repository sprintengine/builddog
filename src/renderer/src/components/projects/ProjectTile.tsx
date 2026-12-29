import type { JSX } from 'react'

import { projectGlyphShapes } from '../../../../../packages/conversation-timeline/src/projectLook'
import { projectColorStyle } from '../../utils/projectColor'
import { SkillGlyphDrawing } from '../ui/SkillMark'

/** A tile's corner as a share of its side, so that every size is one shape. */
const CORNER = 0.28

/**
 * A project's look: its glyph on its colour in two tones. The same tile in the
 * sidebar, on the project's empty page, and large where a project is made.
 * Decorative: the name is always beside it in words.
 */
export function ProjectTile({ glyph, hue, size }: { glyph: string; hue: number; size: number }): JSX.Element {
  return (
    <span
      aria-hidden="true"
      data-project-glyph={glyph}
      data-project-hue={hue}
      className="project-tile grid shrink-0 place-items-center"
      style={{ ...projectColorStyle(hue), width: size, height: size, borderRadius: Math.round(size * CORNER) }}
    >
      <SkillGlyphDrawing shapes={projectGlyphShapes(glyph)} className="h-[58%] w-[58%]" />
    </span>
  )
}
