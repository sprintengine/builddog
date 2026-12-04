# Skill mark

The mark every skill wears beside its name. A skill from a plugin with a logo
wears that logo, through the [extension icon](../extension-icon/component.md).
Every other skill wears a glyph read off its name, on the Skills pink, so a
list of skills can be scanned by shape without anyone drawing a mark for each
one (owner ruling 2026-12-03).

The glyph is picked in shared code, `skillGlyph(name)` in
`packages/conversation-timeline/src/skillGlyphs.ts`, and reads the name alone.
Nothing is stored or sent, and the same skill looks the same on this computer,
a paired machine and the phone.

## Anatomy

| Part           | Class                   | Required                                                                                            |
| -------------- | ----------------------- | --------------------------------------------------------------------------------------------------- |
| Tile           | `.ds-skill-mark`        | yes: a square at the extension icon's corner, the Skills pink at 14% for its ground                 |
| Drawing        | `svg` inside the tile   | yes: one of the `glyphs/skill-*.svg` drawings, 24 grid, stroke 1.7, `currentColor`, 66% of the tile |
| Shape modifier | `.ds-skill-mark--shape` | when the hash picked the drawing: a quieter ink and half the ground                                 |

The tile scales from one number, `--ds-skill-mark-size` (default 24px). The
React component takes it as `size`.

## Variants

The order is fixed, and the first that answers wins:

1. **The plugin's logo.** A skill shipped inside a plugin that has a logo or
   an icon of its own wears it, drawn by the extension icon. A repository
   owner's avatar is not a plugin's logo and does not count, and the app's
   own built-in skills wear their glyph like any other skill. No place draws
   this rung yet (see Known drift).
2. **A glyph a word picked.** Fifty glyphs carry words, about 600 in all, in a
   list ordered from specific to generic; each word belongs to one glyph. The
   name is read after its last `:`, split at `-`, `_`, spaces, dots and
   capitals (a run of capitals ends where the next word starts, so
   `APIReview` is `api review`), and lower-cased. A trailing `s` is ignored, and a word of five or
   more letters also matches the longer words it starts
   (`container` matches `containerize`). When several words match, the glyph
   higher in the list wins: `security-review` wears the shield,
   `code-review` the eye. A word in a glyph's list always picks that glyph,
   even when a shorter word higher up starts it: `server` wears the server,
   not the play glyph `serve` would give it.
3. **A shape the name hashed to.** When no word matches, FNV-1a of the
   lower-cased name picks one of 39 shapes that mean nothing. The hash never
   lands on a glyph with words, so nothing looks meaningful by chance. Two
   skills may share a shape; a shape never changes to avoid a clash.

The glyphs with words may repeat the app's own symbols (the shield, the pull
request, the calendar, the bell, the server) because the pink tile says
"skill"; the hashed shapes avoid anything that reads as a thing or a state.

## States

| State                            | Treatment                                                                                            |
| -------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Rest                             | The only state. The mark is identity, and identity does not hover                                    |
| Inside a hovered or selected row | Unchanged: the row paints around it                                                                  |
| Picked by the hash               | `.ds-skill-mark--shape`: a shade quieter, so a glyph that means something reads as meaning something |

## Usage

- **Every skill, every surface.** The Skills card and its recent chips, the
  MCP card's plugin skills, the Extensions page's Skills tab, the composer's
  pickers and the phone use this mark. A second way of drawing a skill is how
  two surfaces start disagreeing.
- **One hue.** Every glyph is the Skills pink (`sem.color.pill.skills`).
  Colour does not tell skills apart and is never re-tinted per skill.
- **One size per surface.** A list picks a size and holds it for every row,
  logo or glyph, so the column stays straight.
- **It never carries status.** Enabled, installed or failing belongs to the
  row's words.
- **The word list is data.** Adding a word can change a skill's glyph, and a
  renamed skill can change glyph too; both are accepted.

## Accessibility

- The mark is **decorative**: `aria-hidden`. It rides a row that names the
  skill in text.
- The drawing is distinguishable in grayscale; the pink only says "skill".
- The hashed shape's quieter ink still clears 3:1 against the tile's ground.

## Known drift

- **No skill wears its plugin's logo yet.** Only the catalogue, a skill's
  page and the palette could tell which plugin a skill came from. The
  Extensions page, the Skills and MCP cards, the composer's pickers and the
  phone could not, because the installed-skill inventory (`WorkspaceSkill`)
  and a chat's skill list do not say. So the same skill wore its plugin's
  logo in one place and its glyph one click later. Until the plugin travels
  with the skill, across the wire for a paired machine and the phone too,
  every place draws the glyph. `skillArtwork` is the lookup that the logo
  will come back through.

## Shipped implementation

- Desktop: `src/renderer/src/components/ui/SkillMark.tsx` (`SkillMark`).
- Phone: `mobile/src/components/glyphs/SkillMark.tsx`.
- The picking and the drawings: `packages/conversation-timeline/src/skillGlyphs.ts`,
  mirrored one file each in `glyphs/skill-*.svg` (word glyphs) and
  `glyphs/skill-shape-*.svg` (hashed shapes); a test keeps the two the same.
