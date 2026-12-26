import type { PaletteCommandMark, PaletteRowMark } from './paletteProvider'

// The mark of a command's row, by the command: the glyph that the product wears
// for the thing that the command is about. Every row has one, so that a list of
// commands is scanned as the rest of the palette is, and no row starts on a gap.

/** By the id, or by what it begins with. The first that fits is taken. */
const MARKS: readonly (readonly [prefix: string, mark: PaletteCommandMark])[] = [
  ['panel.files.', 'files'],
  ['panel.editor.', 'editor'],
  ['panel.subagents.', 'agents'],
  ['git.worktrees.', 'worktree'],
  ['panel.git.', 'git'],
  ['git.', 'git'],
  ['file.open', 'folder'],
  ['usage.', 'usage'],
  ['scheduled-agents.', 'schedule'],
  ['layout.template.', 'layout'],
  ['chat.', 'chat-command'],
]

/** A command that is none of these was brought by an extension. */
export function commandMark(id: string): PaletteRowMark {
  return { kind: MARKS.find(([prefix]) => id.startsWith(prefix))?.[1] ?? 'extension' }
}
