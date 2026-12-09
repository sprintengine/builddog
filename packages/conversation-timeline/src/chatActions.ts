// What can be done to a chat as a whole, read off what its agent CLI and the
// client already say: the "This chat" group of the composer's "+" and the
// Actions card it opens ("All actions for this chat…"). Pure and wordless, so
// the desktop and the phone offer the same actions for the same chat, and each
// says them in its own words.
//
// Only what the app already does is listed (owner, 2026-12-03): an action an
// agent CLI offers that the app does not carry yet is not drawn, tagged or
// promised. Each is gated by the chat's own capabilities (what its agent CLI
// can do, as its server declared them, the same for a chat on a paired
// machine) and by what this client can carry out (`carries`), never by where
// the chat runs.

import type { TranscriptEntry } from './conversationProjection.js'

/**
 * Every action, in the order the Actions card lists them. The first four are
 * the "+" menu's "This chat" rows; the rest already have a door of their own
 * (the "+" menu's Side question, the `/terminal` command) and are listed in
 * the card so it is the whole list for the chat.
 */
export const CHAT_ACTIONS = ['compact', 'handoff', 'fork', 'rewind', 'sideQuestion', 'terminal'] as const
export type ChatActionId = (typeof CHAT_ACTIONS)[number]

/** The "+" menu's "This chat" rows, in order: Compact and Hand off are one click; Fork and Rewind slide to a message. */
export const CHAT_MENU_ACTIONS = ['compact', 'handoff', 'fork', 'rewind'] as const satisfies readonly ChatActionId[]

/**
 * The agent CLIs whose chats the app compacts: each reads `/compact` as its
 * own command (Claude Code natively, Codex through the app-server's thread
 * compaction). Other agents are passed over, as the automation's own
 * compaction passes them over.
 */
export const COMPACTING_CLIS: ReadonlySet<string> = new Set(['claude-code', 'codex'])

/** Whether the app can compact a chat of this agent CLI. */
export function chatCompacts(cli: string | null | undefined): boolean {
  return typeof cli === 'string' && COMPACTING_CLIS.has(cli)
}

/** The parts of a chat's declared capabilities the actions read. */
export type ChatActionCapabilities = {
  handoff?: boolean
  fork?: boolean
  rewind?: boolean
  sideQuestion?: boolean
}

export type ChatActionsInput = {
  /** The chat's agent CLI, by its plugin id; null where the client cannot tell. */
  cli: string | null | undefined
  /** What the chat's agent declared it can do; null before anything was said. */
  capabilities: ChatActionCapabilities | null | undefined
  /** This client may drive the chat (send, fork, rewind). Read-only, nothing is offered. */
  operate: boolean
  /** A sub-agent's own chat is driven by its parent: nothing is offered. */
  subagent?: boolean
  /**
   * What this client can carry out, per action: the transport has the call,
   * the connection the capability. Absent means it can; `false` leaves the
   * action out, as on a phone that opens no terminal.
   */
  carries?: Partial<Record<ChatActionId, boolean>>
}

/** The actions offered for this chat, in `CHAT_ACTIONS` order. */
export function chatActionsOffered(input: ChatActionsInput): ChatActionId[] {
  if (!input.operate || input.subagent) return []
  const capabilities = input.capabilities ?? {}
  const runtime: Record<ChatActionId, boolean> = {
    compact: chatCompacts(input.cli),
    handoff: capabilities.handoff === true,
    fork: capabilities.fork === true,
    rewind: capabilities.rewind === true,
    sideQuestion: capabilities.sideQuestion === true,
    // Whether a terminal can resume the chat is the client's to say, from its
    // CLI's plugin: nothing in the chat's capabilities carries it.
    terminal: true,
  }
  return CHAT_ACTIONS.filter((id) => runtime[id] && input.carries?.[id] !== false)
}

/** One of the person's messages, as the Fork from… and Rewind to… pages list it. */
export type ChatActionMessage = {
  id: string
  /** Its sequence in the chat's log: where a fork or a rewind cuts. */
  seq: number
  text: string
  createdAt?: number
  entry: Extract<TranscriptEntry, { kind: 'user' }>
}

/**
 * The person's own messages a fork or a rewind can cut at, newest first, at
 * most `limit`. A message the app sent into the chat itself (a launched
 * agent's notice, a resume after a usage limit) is not the person's and has
 * no Fork or Edit of its own, so it is left out; so is a bubble not yet in
 * the log, which has no point to cut at.
 */
export function chatActionMessages(entries: readonly TranscriptEntry[], limit = 50): ChatActionMessage[] {
  const out: ChatActionMessage[] = []
  for (let index = entries.length - 1; index >= 0 && out.length < limit; index--) {
    const entry = entries[index]
    if (entry.kind !== 'user' || entry.seq === undefined || entry.origin?.kind === 'studio') continue
    out.push({
      id: entry.id,
      seq: entry.seq,
      text: entry.text,
      ...(entry.createdAt !== undefined ? { createdAt: entry.createdAt } : {}),
      entry,
    })
  }
  return out
}

/**
 * How full the chat's context window is, as a whole percentage for Compact's
 * hint, or null where the chat has not said (no reading, or no window size).
 */
export function contextUsedPercent(used: number | null | undefined, total: number | null | undefined): number | null {
  if (typeof used !== 'number' || typeof total !== 'number' || !(total > 0) || !(used >= 0)) return null
  return Math.min(100, Math.round((used / total) * 100))
}

// ── The agent's own commands ───────────────────────────────────────────────
//
// The Actions card also lists the commands that the chat's agent CLI runs
// (owner, 2026-12-09: Actions is what typing `/` lists, without the typing).
// They are the rows of the chat's `/` list that are the CLI's own or the
// person's custom commands. Skills have the Skills card, and the app's own
// commands have controls of their own.

/** A row of the chat's `/` list, as far as the card reads it: either side's shape will do. */
export type ChatCommand = {
  name: string
  description?: string
  argumentHint?: string
  insertText?: string
  source?: string
}

/**
 * The commands the card lists under the chat's actions, by name. A command
 * that an action above already runs (`/compact`, where the chat compacts) is
 * left out, so nothing is listed twice. A read-only chat or a sub-agent's has
 * no actions, and no commands either.
 */
export function chatActionCommands<Command extends ChatCommand>(
  commands: readonly Command[],
  offered: readonly ChatActionId[],
): Command[] {
  if (offered.length === 0) return []
  const seen = new Set<string>(offered.includes('compact') ? ['compact'] : [])
  const listed: Command[] = []
  for (const command of commands) {
    if (command.source !== 'cli' && command.source !== 'custom') continue
    const key = command.name.toLowerCase()
    if (!command.name || command.name.startsWith('.') || seen.has(key)) continue
    seen.add(key)
    listed.push(command)
  }
  return listed.sort((a, b) => a.name.localeCompare(b.name))
}

/** Whether a name or a description holds the query, case and a leading `/` aside. An empty query holds everything. */
export function chatActionMatches(query: string, name: string, description?: string): boolean {
  const needle = query.trim().toLowerCase().replace(/^\//u, '')
  if (!needle) return true
  return name.toLowerCase().includes(needle) || (description ?? '').toLowerCase().includes(needle)
}

/**
 * The draft with a picked command opening it, and where the caret goes. A
 * CLI runs a command only where it opens the message, so it goes in first
 * and what was typed follows it as its arguments. A draft that opens with a
 * command already has that one replaced, since only the first would run; a
 * path (`/Users/dev/notes.md`) is not a command and stays.
 */
export function commandIntoDraft(draft: string, command: ChatCommand): { draft: string; caret: number } {
  const text = command.insertText ?? `/${command.name} `
  const rest = draft.replace(/^\s*(?:\/[^\s/]+(?:\s+|$))?/u, '')
  return { draft: text + rest, caret: text.length }
}
