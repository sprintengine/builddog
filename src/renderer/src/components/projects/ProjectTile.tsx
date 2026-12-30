import { useState, type JSX } from 'react'

import { projectGlyphShapes } from '../../../../../packages/conversation-timeline/src/projectLook'
import { projectColorStyle } from '../../utils/projectColor'
import { SkillGlyphDrawing } from '../ui/SkillMark'
import { useProjectPicture, type PicturedProject } from './projectPicture'

/** A tile's corner as a share of its side, so that every size is one shape. */
const CORNER = 0.28

/**
 * A project's look: its picture, or its glyph on its colour in two tones while
 * it has none or the picture can't be drawn. The same tile in the sidebar, on
 * the project's empty page, and large where a project is made. Decorative: the
 * name is always beside it in words. A picture with clear parts stands on the
 * colour, so that it reads in light and in dark.
 */
export function ProjectTile({
  glyph,
  hue,
  picture = null,
  size,
}: {
  glyph: string
  hue: number
  /** The picture itself, as an address that an image draws (`ProjectMark` reads a project's). */
  picture?: string | null
  size: number
}): JSX.Element {
  const [broken, setBroken] = useState<string | null>(null)
  const drawn = picture !== null && picture !== broken
  return (
    <span
      aria-hidden="true"
      data-project-glyph={glyph}
      data-project-hue={hue}
      data-project-picture={drawn ? '' : undefined}
      className="project-tile grid shrink-0 place-items-center overflow-hidden"
      style={{ ...projectColorStyle(hue), width: size, height: size, borderRadius: Math.round(size * CORNER) }}
    >
      {drawn ? (
        <img
          src={picture}
          alt=""
          draggable={false}
          onError={() => setBroken(picture)}
          className="size-full object-cover"
        />
      ) : (
        <SkillGlyphDrawing shapes={projectGlyphShapes(glyph)} className="h-[58%] w-[58%]" />
      )}
    </span>
  )
}

/** The tile of a project that there is, with its picture read from the machine that keeps it. */
export function ProjectMark({ project, size }: { project: PicturedProject; size: number }): JSX.Element {
  return <ProjectTile glyph={project.glyph} hue={project.hue} picture={useProjectPicture(project)} size={size} />
}
