import { filesInAnswer, type FileViewFile } from '../../../../../../shared/file-view'
import type { TranscriptToolEntry } from '../conversationProjection'

// The decisions behind the editor an agent's `file.view` draws in a chat,
// kept apart from the drawing so each can be tested on its own.

export { fileViewLabels, type FileViewFile } from '../../../../../../shared/file-view'

/** How long a pause in typing is before the file is saved. */
export const FILE_VIEW_SAVE_PAUSE_MS = 800

/** The editor's height bounds, in lines: it grows with a short file, and scrolls past the most. */
const FILE_VIEW_MIN_LINES = 3
const FILE_VIEW_MAX_LINES = 18

/** The files a `file.view` call showed. None for a failed call, which stays its tool row. */
export function fileViewFiles(tool: Pick<TranscriptToolEntry, 'output' | 'outputStatus'>): FileViewFile[] {
  return tool.outputStatus === 'error' ? [] : filesInAnswer(tool.output)
}

/** How many lines tall the editor is for a file of `lines`. */
export function fileViewHeightLines(lines: number): number {
  return Math.min(FILE_VIEW_MAX_LINES, Math.max(FILE_VIEW_MIN_LINES, lines))
}

/** What the view says of a file's save, beside its path. */
export type FileViewSaveState =
  | { kind: 'loading' }
  | { kind: 'saved' }
  | { kind: 'unsaved' }
  | { kind: 'saving' }
  | { kind: 'conflict'; gone: boolean }
  | { kind: 'error'; message: string }
  | { kind: 'unreadable'; message: string }

/** One file's state in the view: its text as typed, the hash the next save is conditional on, how its save stands. */
export type FileViewEntry = {
  text: string
  /** The SHA-256 of the file as last read or saved; null before it is read. */
  hash: string | null
  /** The text as last read or saved, to tell an edit from none. */
  savedText: string
  save: FileViewSaveState
}

export const LOADING_ENTRY: FileViewEntry = { text: '', hash: null, savedText: '', save: { kind: 'loading' } }

/** Whether the person's edits are not on disk: what a save, now or after the pause, is for. */
export function fileViewDirty(entry: FileViewEntry): boolean {
  return entry.hash !== null && entry.text !== entry.savedText
}
