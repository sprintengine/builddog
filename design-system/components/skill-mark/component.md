# Skill mark

The mark every skill wears beside its name. A skill from a plugin with a logo
wears that logo, through the [extension icon](../extension-icon/component.md).
Every other skill wears a glyph read off its name, on the Skills pink, so a
list of skills can be scanned by shape without anyone drawing a mark for each
one (owner ruling 2026-12-03).

The glyph is picked in shared code, `skillGlyph(name)` in
`packages/conversation-timeline/src/skillGlyphs.ts`, and reads the name alone.
Nothing about the glyph is stored or sent, and the same skill looks the same on
this computer, a paired machine and the phone. Only a plugin's own artwork
travels with the skill (see Usage).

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
   own built-in skills wear their glyph like any other skill. The plugin's
   glyph is drawn before its picture, on the extension icon's paper plate,
   and the picture only when it is an https address.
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

- **Every skill, every surface.** The catalogue, a skill's page, the
  palette, the Skills card and its recent chips, the MCP card's plugin
  skills, the Extensions page's Skills tab, the composer's pickers and the
  phone use this mark. A second way of drawing a skill is how two surfaces
  start disagreeing.
- **The skill's machine says which plugin it came from.** The catalogue reads
  a skill's plugin off its source's scan. Everywhere else a skill arrives as
  an installed copy or as a CLI's command, so the machine that has the skill
  reads the same scans and puts the plugin's artwork on it
  (`pluginArtwork` on `WorkspaceSkill` and on a skill's command). That is
  how a paired machine and the phone, which only see the skill's name, draw
  the same logo. Every client checks the artwork again before drawing it.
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

- **A plugin that no listed source holds keeps its skills' glyphs.** The
  artwork is read from the scans of the sources in the catalogue. A plugin
  installed into a CLI from a marketplace that is not one of those sources
  has no scan here, so its skills wear the glyph their names pick.

## Shipped implementation

- Desktop: `src/renderer/src/components/ui/SkillMark.tsx` (`SkillMark`, with
  `pluginArtwork` or a ready `logo`).
- Phone: `mobile/src/components/glyphs/SkillMark.tsx` (`artwork`).
- Which artwork a skill wears, and the checks on it:
  `packages/conversation-protocol/src/skillArtwork.ts`. Finding a skill's
  plugin: `src/shared/skill-plugin-artwork.ts`, run on the skill's machine by
  `src/server/core/studio-skill-artwork.ts`.
- The picking and the drawings: `packages/conversation-timeline/src/skillGlyphs.ts`,
  mirrored one file each in `glyphs/skill-*.svg` (word glyphs) and
  `glyphs/skill-shape-*.svg` (hashed shapes); a test keeps the two the same.
