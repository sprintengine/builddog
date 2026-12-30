// What a `file.view` call showed, read the same way by the window's editor card
// and the phone's.

import { basename } from './paths'
import { isRecord } from './records'

/** Lines the agent pointed at in a file, with what it said of them. */
export type FileViewHighlight = { from: number; to: number; note?: string }

/** One file a `file.view` call showed: its path on the chat's machine, its name, and the lines to look at. */
export type FileViewFile = { path: string; name: string; highlights: FileViewHighlight[] }

function highlightsOf(value: unknown): FileViewHighlight[] {
  if (!Array.isArray(value)) return []
  const ranges: FileViewHighlight[] = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.from !== 'number' || !Number.isFinite(item.from)) continue
    const from = Math.max(1, Math.trunc(item.from))
    const to = typeof item.to === 'number' && Number.isFinite(item.to) ? Math.max(from, Math.trunc(item.to)) : from
    const note = typeof item.note === 'string' && item.note.trim() ? item.note.trim() : undefined
    ranges.push({ from, to, ...(note ? { note } : {}) })
  }
  return ranges.sort((a, b) => a.from - b.from)
}

/**
 * The files in a call's answer: each by the real path the chat's Studio
 * resolved, which is the only path it reads and saves by. Empty when the answer
 * cannot be read (one cut short on the wire, say): the call then stays its row.
 */
export function filesInAnswer(output: string | undefined): FileViewFile[] {
  if (!output) return []
  let answer: unknown
  try {
    answer = JSON.parse(output)
  } catch {
    return []
  }
  if (!isRecord(answer) || !Array.isArray(answer.files)) return []
  const files: FileViewFile[] = []
  for (const item of answer.files) {
    if (!isRecord(item) || typeof item.path !== 'string' || !item.path) continue
    if (files.some((file) => file.path === item.path)) continue
    files.push({
      path: item.path,
      name: typeof item.name === 'string' && item.name ? item.name : basename(item.path),
      highlights: highlightsOf(item.highlights),
    })
  }
  return files
}

/**
 * Each file's label among the others: its name, or, where two share it, as
 * many of its last path parts as tell it apart (`a/CLAUDE.md`, `b/CLAUDE.md`).
 */
export function fileViewLabels(files: readonly FileViewFile[]): string[] {
  const parts = files.map((file) => file.path.split(/[\\/]/u).filter(Boolean))
  const tail = (index: number, depth: number) => parts[index]!.slice(-depth).join('/')
  return files.map((file, index) => {
    const twins = files.map((_, other) => other).filter((other) => other !== index && files[other]!.name === file.name)
    if (twins.length === 0) return file.name
    for (let depth = 2; depth <= parts[index]!.length; depth += 1) {
      const label = tail(index, depth)
      if (twins.every((other) => tail(other, depth) !== label)) return label
    }
    return file.path
  })
}
