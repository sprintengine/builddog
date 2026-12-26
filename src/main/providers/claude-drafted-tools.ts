// The tool calls that Claude is still writing. A long file or a long command
// takes a minute to write, and the CLI hands the call over only once all of it
// is there; until then the chat showed nothing. So the calls whose input can be
// long are announced as their writing starts, and again once what has been
// written says which file or command it is.

/** The tools announced early. The rest are written at once, or are drawn as something other than a step. */
// not-copy: these are Claude Code's own tool names, which its stream is compared with.
const DRAFTED_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

/** How much of an input is read for its file or command. Both are written first. */
const HEAD_CHARS = 8_000

export type DraftedTool = {
  id: string
  name: string
  turnId: string | undefined
  /** The input written so far; dropped once the file or command is read from it. */
  written: string | null
}

export function startsDraft(name: string): boolean {
  return DRAFTED_TOOLS.has(name)
}

/**
 * What the input written so far says: the file, once its path is whole, or the
 * command, once its first line is. Null while it says neither.
 */
export function draftedInput(written: string): Record<string, string> | null {
  const file = /^\s*\{(?:.*?,)?\s*"(file_path|notebook_path)"\s*:\s*"((?:[^"\\]|\\.)*)"/su.exec(written)
  if (file) {
    const path = unescaped(file[2]!)
    return path ? { [file[1]!]: path, path } : null
  }
  // A line break in the command's JSON is `\n`, two characters.
  const command = /^\s*\{(?:.*?,)?\s*"command"\s*:\s*"((?:[^"\\]|\\[^n])*)(?:"|\\n)/su.exec(written)
  const line = command ? unescaped(command[1]!) : null
  return line?.trim() ? { command: line } : null
}

/** Adds more of the call's input; what it says of itself, the first time it says so. */
export function writeDraft(draft: DraftedTool, more: string): Record<string, string> | null {
  if (draft.written === null) return null
  draft.written += more
  const input = draftedInput(draft.written)
  if (input || draft.written.length > HEAD_CHARS) draft.written = null
  return input
}

function unescaped(json: string): string | null {
  try {
    return JSON.parse(`"${json}"`) as string
  } catch {
    return null
  }
}
