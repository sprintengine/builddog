// The artwork a plugin publishes for itself, as every client reads it: its
// glyph (`icon`) and its picture (`logo`). A skill that ships inside a plugin
// wears that artwork in every place it is listed, on every client (owner
// ruling 2026-12-03), so the rules for what may be drawn live here, beside
// the command list that carries it to a paired machine and the phone.
//
// Neither field is in the documented field table of a plugin marketplace, but
// the marketplace schema says any field valid in a plugin manifest may be
// written on an entry, and marketplaces in the wild already write both. So
// they are read where they appear and VALIDATED rather than trusted, because
// a field nobody specified is a field publishers will put anything in.

/**
 * A plugin's own artwork: a glyph, an https picture, or both. A client draws
 * the glyph first, the picture when there is no glyph, and neither when
 * neither passes the checks below. Absent fields are absent, never `''`.
 */
export type ConversationSkillArtwork = { icon?: string; logo?: string }

/**
 * A glyph is text a client prints inside a small chip: at most
 * `MAX_PLUGIN_ICON_CODE_POINTS` code points (a family emoji is seven) making
 * at most `MAX_PLUGIN_ICON_GRAPHEMES` things the eye sees, at least one of
 * them visible, no control or bidi characters, and nothing that is really a
 * path or a URL. `./icon.png` is a picture, and printing it as text would put
 * a filename in the slot.
 */
export const MAX_PLUGIN_ICON_CODE_POINTS = 8

/**
 * The most grapheme clusters a glyph may hold. Two: "an emoji, or a character
 * or two of text" is what the slot draws, and eight code points of plain
 * letters, inside the code-point cap, would spill past a 36px chip at any
 * size an emoji reads at.
 */
export const MAX_PLUGIN_ICON_GRAPHEMES = 2

/** The longest logo address a client takes. */
const MAX_PLUGIN_LOGO_CHARS = 2_048

/**
 * How many things the eye sees in a glyph: 👨‍👩‍👧‍👦 is one, `AI` is two. What the
 * chip must size its text by, since code points say nothing about width. Falls
 * back to code points where `Intl.Segmenter` is missing, which over-counts and
 * so only ever draws smaller.
 */
export function glyphGraphemeCount(text: string): number {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    let count = 0
    for (const _ of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) count += 1
    return count
  }
  return [...text].length
}

/** A plugin's `icon` as a glyph a client may print, or '' when it is not one. */
export function pluginIconGlyph(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return ''
  if ([...text].length > MAX_PLUGIN_ICON_CODE_POINTS) return ''
  if (glyphGraphemeCount(text) > MAX_PLUGIN_ICON_GRAPHEMES) return ''
  // Control characters and line breaks, not every `\p{C}`: the zero-width
  // joiner is a format character, and rejecting it would reject 👩‍💻 and every
  // other emoji built by joining two. The bidi controls ARE rejected by name,
  // though they are format characters too: a right-to-left override in the
  // glyph slot reverses the plugin's name printed beside it, and nothing an
  // emoji is built from is one of them.
  if (/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(text)) return ''
  // At least one character that draws. A lone joiner or variation selector
  // passes every test above and renders as an empty chip, which is the one
  // thing the slot must never show.
  if (!/[^\p{C}\p{M}\p{Z}]/u.test(text)) return ''
  if (/[/\\]/.test(text) || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(text)) return ''
  return text
}

/**
 * A plugin's `logo` as an https URL, or '' when it is not one. Only https: the
 * logo is fetched by whichever client draws it, so http would be a downgrade
 * and `data:` or `file:` a way to hand a window bytes nobody fetched. Checked
 * without `URL`, which not every client's runtime implements in full.
 */
export function pluginLogoUrl(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '' || text.length > MAX_PLUGIN_LOGO_CHARS) return ''
  // The scheme, then a host that is at least one character and is not the
  // start of a path, and nothing a URL never holds: white space, quotes,
  // angle brackets and backslashes.
  return /^https:\/\/[^/?#\s"'<>\\]+(?:[/?#][^\s"'<>\\]*)?$/iu.test(text) ? text : ''
}

/**
 * The artwork that passes the checks, or undefined when none of it does. What
 * a server sends and what a client reads back both go through this, so a
 * field a newer server adds, or one a publisher filled with anything, never
 * reaches a drawing.
 */
export function readConversationSkillArtwork(value: unknown): ConversationSkillArtwork | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const icon = pluginIconGlyph(record.icon)
  const logo = pluginLogoUrl(record.logo)
  if (icon === '' && logo === '') return undefined
  return { ...(icon === '' ? {} : { icon }), ...(logo === '' ? {} : { logo }) }
}

/** What a skill's mark draws of its plugin's artwork: the glyph, else the picture. */
export type ConversationSkillArtworkPick = { kind: 'glyph'; glyph: string } | { kind: 'image'; url: string }

/**
 * The one piece of a plugin's artwork that a skill's mark draws: its glyph
 * when it has one that passes, else its https picture, else null, and the
 * skill wears the glyph its name picks. Every client picks by this.
 */
export function pickConversationSkillArtwork(
  artwork: { icon?: unknown; logo?: unknown } | null | undefined,
): ConversationSkillArtworkPick | null {
  if (!artwork) return null
  const glyph = pluginIconGlyph(artwork.icon)
  if (glyph !== '') return { kind: 'glyph', glyph }
  const url = pluginLogoUrl(artwork.logo)
  return url === '' ? null : { kind: 'image', url }
}
