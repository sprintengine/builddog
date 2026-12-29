// The mark every skill wears beside its name. A skill from a plugin with a logo
// wears that logo (through ExtensionIcon); every other skill wears a glyph read
// off its name, on the Skills pink: one a word in the name picked, or a shape
// the name hashed to, a shade quieter (owner ruling 2026-12-03).
//
// Every place passes the plugin's artwork it has: the catalogue its scanned
// plugin, and every other place the `pluginArtwork` that the skill's machine
// put on the installed skill or on the CLI's command. The phone's SkillMark
// draws the same artwork by the same rules.
//
// Which glyph is `skillGlyph` in the shared timeline package, the same code
// the phone runs, so a skill looks the same on every client with nothing
// stored or sent.
//
// Spec: design-system/components/skill-mark/component.md.

import React, { useState, type JSX } from 'react'

import {
  SKILL_GLYPH_STROKE,
  SKILL_GLYPH_VIEWBOX,
  SKILL_WORD_GLYPHS,
  skillGlyph,
  type SkillGlyphShape,
} from '../../../../../packages/conversation-timeline/src/skillGlyphs'
import { pickConversationSkillArtwork } from '../../../../../packages/conversation-protocol/src/skillArtwork'
import type { SkillPluginArtwork } from '../../../../shared/electron-api'
import { useArtworkSrc } from '../../studio/remoteArtwork'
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

/**
 * A plugin's artwork as the logo the mark draws: its glyph first, then its
 * https picture, which brings its own ground. Checked again here, because
 * the artwork may have come from another machine.
 */
function skillLogoOf(artwork: SkillPluginArtwork | null | undefined): SkillLogo | null {
  const pick = pickConversationSkillArtwork(artwork)
  if (!pick) return null
  return pick.kind === 'glyph' ? { glyph: pick.glyph } : { icon: pick.url, iconPlated: true }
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

/** A skill glyph's drawing alone, in `currentColor`. A project's tile draws the same glyphs. */
export function SkillGlyphDrawing({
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

/** One of the skill glyphs that mean something, by its id, for another thing that it stands for. */
export function SkillWordGlyphDrawing({ id, className }: { id: string; className?: string }): JSX.Element | null {
  const glyph = SKILL_WORD_GLYPHS.find((each) => each.id === id)
  return glyph ? <SkillGlyphDrawing shapes={glyph.shapes} className={className} /> : null
}

export function SkillMark({
  name,
  logo: given,
  pluginArtwork,
  size = 24,
}: {
  /** The skill's name; a `plugin:` prefix is ignored. */
  name: string
  /** Its plugin's logo, when it has one, drawn as it is. */
  logo?: SkillLogo | null
  /** Its plugin's artwork (`icon`, `logo`), when it has some: the logo when `logo` is not given. */
  pluginArtwork?: SkillPluginArtwork | null
  /** The tile's side in CSS pixels; one size per surface. */
  size?: number
}): JSX.Element {
  const [failed, setFailed] = useState<string | null>(null)
  const logo = hasLogo(given) ? given : skillLogoOf(pluginArtwork)
  // A logo at a web address is read through the window's BuildDog (`useArtworkSrc`).
  const shown = useArtworkSrc(hasLogo(logo) && logo.icon && !logo.glyph && !logo.mark ? logo.icon : null)
  if (hasLogo(logo)) {
    const { icon, iconPlated, glyph, mark } = logo
    if (icon && !glyph && !mark) {
      // A picture brings its own ground and fills the tile. One that will not
      // load falls back to the skill's glyph below, never to the plugin's
      // letters, as on the phone.
      if (failed !== icon && shown)
        return (
          <img
            src={shown}
            alt=""
            aria-hidden
            width={size}
            height={size}
            loading="lazy"
            decoding="async"
            onError={() => setFailed(icon)}
            className="pointer-events-none shrink-0 select-none rounded-lg object-contain"
          />
        )
    } else {
      return <ExtensionIcon name={name} size={size} icon={icon} iconPlated={iconPlated} glyph={glyph} mark={mark} />
    }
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
        // not-copy: a CSS colour value, which the browser reads and no person does.
        background: `color-mix(in srgb, var(--sem-color-pill-skills) ${shape ? 7 : 14}%, transparent)`,
      }}
      className="grid shrink-0 place-items-center rounded-lg"
    >
      <SkillGlyphDrawing shapes={pick.glyph.shapes} className="h-[66%] w-[66%]" />
    </span>
  )
}
