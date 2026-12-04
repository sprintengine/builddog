// The mark every skill wears beside its name. A skill from a plugin with a logo
// is to wear that logo (through ExtensionIcon), and `logo` is how it is drawn;
// every other skill wears a glyph read off its name, on the Skills pink: one a
// word in the name picked, or a shape the name hashed to, a shade quieter
// (owner ruling 2026-12-03).
//
// For now no place passes a logo, so a skill wears its glyph everywhere. Only
// some places knew a skill's plugin, and the same skill wore a logo in one
// and a glyph in the next. The logo comes back once every client, the phone
// included, knows which plugin a skill came from (`skillArtwork`).
//
// Which glyph is `skillGlyph` in the shared timeline package, the same code
// the phone runs, so a skill looks the same on every client with nothing
// stored or sent.
//
// Spec: design-system/components/skill-mark/component.md.

import React, { type JSX } from 'react'

import {
  SKILL_GLYPH_STROKE,
  SKILL_GLYPH_VIEWBOX,
  skillGlyph,
  type SkillGlyphShape,
} from '../../../../../packages/conversation-timeline/src/skillGlyphs'
import { ExtensionIcon } from './ExtensionIcon'

/**
 * A plugin's own artwork, in `ExtensionIcon`'s terms. Only a real logo counts:
 * the plugin's picture or icon, or a mark the app ships for its own skills.
 */
export type SkillLogo = {
  icon?: string
  iconPlated?: boolean
  glyph?: string
  mark?: React.ReactNode
}

function hasLogo(logo: SkillLogo | null | undefined): logo is SkillLogo {
  return Boolean(logo && (logo.icon || logo.glyph || logo.mark))
}

/** One element of a skill glyph's drawing, stroked in the ink around it. */
function GlyphShape({ shape }: { shape: SkillGlyphShape }): JSX.Element {
  switch (shape.kind) {
    case 'path':
      return <path d={shape.d} />
    case 'rect':
      return <rect x={shape.x} y={shape.y} width={shape.width} height={shape.height} rx={shape.rx} />
    case 'circle':
      return <circle cx={shape.cx} cy={shape.cy} r={shape.r} strokeDasharray={shape.dash} />
    case 'ellipse':
      return <ellipse cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} transform={shape.transform} />
  }
}

/** A skill glyph's drawing alone, in `currentColor`. */
function SkillGlyphDrawing({
  shapes,
  className,
}: {
  shapes: readonly SkillGlyphShape[]
  className?: string
}): JSX.Element {
  return (
    <svg
      viewBox={SKILL_GLYPH_VIEWBOX}
      fill="none"
      stroke="currentColor"
      strokeWidth={SKILL_GLYPH_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {shapes.map((shape, index) => (
        <GlyphShape key={index} shape={shape} />
      ))}
    </svg>
  )
}

export function SkillMark({
  name,
  logo,
  size = 24,
}: {
  /** The skill's name; a `plugin:` prefix is ignored. */
  name: string
  /** Its plugin's logo, when it has one. */
  logo?: SkillLogo | null
  /** The tile's side in CSS pixels; one size per surface. */
  size?: number
}): JSX.Element {
  if (hasLogo(logo)) {
    const { icon, iconPlated, glyph, mark } = logo
    return <ExtensionIcon name={name} size={size} icon={icon} iconPlated={iconPlated} glyph={glyph} mark={mark} />
  }
  const pick = skillGlyph(name)
  const shape = pick.kind === 'shape'
  return (
    <span
      aria-hidden="true"
      data-skill-glyph={pick.glyph.id}
      data-skill-glyph-kind={pick.kind}
      style={{
        width: size,
        height: size,
        // The hashed shape sits a shade quieter: half the ground, and its ink
        // drawn toward the muted text.
        color: shape
          ? 'color-mix(in srgb, var(--sem-color-pill-skills) 75%, var(--text-muted))'
          : 'var(--sem-color-pill-skills)',
        background: `color-mix(in srgb, var(--sem-color-pill-skills) ${shape ? 7 : 14}%, transparent)`,
      }}
      className="grid shrink-0 place-items-center rounded-lg"
    >
      <SkillGlyphDrawing shapes={pick.glyph.shapes} className="h-[66%] w-[66%]" />
    </span>
  )
}
