// What Dog is doing while he sits at the foot of a chat, read off the chat's
// own transcript, so it reads the same for a chat on this machine, one on a
// paired machine and one open on the phone, which all draw him by this rule.
//
// While subagents run, he is at his laptop (the `typing` clip): a subagent
// step that is still running in this turn, or a background subagent that
// keeps going after the turn has ended (owner, 2026-12-18). Otherwise, while
// a turn runs, the newest step that is still running picks the clip: reading
// is studying, writing a file is typing, searching is searching, and anything
// else is plain work. Between turns, and while the chat waits on the person,
// he faces them and waits.

import type { TranscriptEntry, TranscriptToolEntry } from './conversationProjection.js'

/** The clips of the brand kit's sprite sheet (`resources/brand/mascot`) that a chat's state picks. */
export type DogMood = 'waiting-for-input' | 'working' | 'studying' | 'typing' | 'searching'

/** How long a quiet chat waits before Dog curls up and sleeps. */
export const DOG_SLEEP_AFTER_MS = 3 * 60_000

export function dogMoodOf(input: {
  activeTurn: boolean
  awaitingApproval: boolean
  entries: readonly TranscriptEntry[]
  /** Background subagents still running, from the session's summary. */
  backgroundAgents?: number
}): DogMood {
  if (input.awaitingApproval) return 'waiting-for-input'
  if ((input.backgroundAgents ?? 0) > 0) return 'typing'
  if (!input.activeTurn) return 'waiting-for-input'
  for (let index = input.entries.length - 1; index >= 0; index -= 1) {
    const entry = input.entries[index]!
    if (entry.kind === 'user') break
    if (entry.kind === 'tool' && runsSubagent(entry)) return 'typing'
  }
  // The running steps are in the current turn, after the person's last
  // message, so the walk stops there rather than reading the whole chat.
  for (let index = input.entries.length - 1; index >= 0; index -= 1) {
    const entry = input.entries[index]!
    if (entry.kind === 'user') break
    if (entry.kind !== 'tool') continue
    const running = newestRunning(entry)
    if (running) return moodOfTool(running)
  }
  return 'working'
}

function runsSubagent(tool: TranscriptToolEntry): boolean {
  if (tool.status !== 'running') return false
  return tool.toolKind === 'subagent' || (tool.children ?? []).some(runsSubagent)
}

function newestRunning(tool: TranscriptToolEntry): TranscriptToolEntry | null {
  if (tool.status !== 'running') return null
  const children = tool.children ?? []
  for (let index = children.length - 1; index >= 0; index -= 1) {
    const inner = newestRunning(children[index]!)
    if (inner) return inner
  }
  return tool
}

function moodOfTool(tool: TranscriptToolEntry): DogMood {
  switch (tool.toolKind) {
    case 'file_read':
    case 'list':
      return 'studying'
    case 'file_edit':
    case 'file_write':
      return 'typing'
    case 'search':
    case 'web':
      return 'searching'
    default:
      return 'working'
  }
}
