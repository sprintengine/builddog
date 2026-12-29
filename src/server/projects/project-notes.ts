import { copy } from '../../shared/copy'

// The notes that a project's agent keeps, as Markdown in the project's folder
// (`notes.md`): a heading for each kind of note and a line for each. The agent
// changes one line at a time with `project.note`, so it cannot lose the rest
// by writing the file again, and a person may edit the file by hand.

export const PROJECT_NOTE_KINDS = ['decision', 'preference', 'pitfall'] as const
export type ProjectNoteKind = (typeof PROJECT_NOTE_KINDS)[number]

export const PROJECT_NOTE_MAX_CHARS = 400
/** The notes go back to the agent with every session, so they are kept small. */
export const PROJECT_NOTES_MAX_CHARS = 16_000

export const isProjectNoteKind = (value: unknown): value is ProjectNoteKind =>
  (PROJECT_NOTE_KINDS as readonly unknown[]).includes(value)

// not-copy: the headings of a file that the agent keeps for itself.
const HEADINGS: Record<ProjectNoteKind, string> = {
  decision: '## Decisions',
  preference: '## Preferences',
  pitfall: '## Pitfalls',
}

export type ProjectNoteChange = {
  kind: ProjectNoteKind
  /** The new line; absent to only take one away. */
  text?: string
  /** The line that this one takes the place of, as the notes have it. */
  replaces?: string
}

const oneLine = (text: string): string => text.replace(/\s+/gu, ' ').trim()
const noteOf = (line: string): string | null => /^\s*[-*]\s+(.*\S)\s*$/u.exec(line)?.[1] ?? null

/** The notes with one line added, changed or taken away. */
export function changeProjectNotes(
  notes: string,
  change: ProjectNoteChange,
): { ok: true; notes: string } | { ok: false; message: string } {
  const words = copy.server.projects.notes
  const text = change.text === undefined ? '' : oneLine(change.text)
  const replaces = change.replaces === undefined ? '' : oneLine(change.replaces)
  if (!text && !replaces) return { ok: false, message: words.nothingToWrite }
  if (text.length > PROJECT_NOTE_MAX_CHARS) return { ok: false, message: words.tooLong(PROJECT_NOTE_MAX_CHARS) }
  const lines = notes.split('\n')
  if (replaces) {
    const at = lines.findIndex((line) => oneLine(noteOf(line) ?? '') === replaces)
    if (at < 0) return { ok: false, message: words.noSuchNote }
    if (text) lines[at] = `- ${text}`
    else lines.splice(at, 1)
  } else if (!lines.some((line) => oneLine(noteOf(line) ?? '') === text)) {
    const heading = HEADINGS[change.kind]
    const start = lines.findIndex((line) => line.trim() === heading)
    if (start < 0) {
      while (lines.length > 0 && !lines[lines.length - 1]!.trim()) lines.pop()
      lines.push(...(lines.length > 0 ? [''] : []), heading, `- ${text}`)
    } else {
      let end = start + 1
      while (end < lines.length && !/^#{1,6}\s/u.test(lines[end]!)) end += 1
      while (end > start + 1 && !lines[end - 1]!.trim()) end -= 1
      lines.splice(end, 0, `- ${text}`)
    }
  }
  const next = `${lines.join('\n').trim()}\n`
  if (next.length > PROJECT_NOTES_MAX_CHARS && next.length > notes.length) return { ok: false, message: words.full }
  return { ok: true, notes: next === '\n' ? '' : next }
}
