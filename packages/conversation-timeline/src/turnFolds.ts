import type { TranscriptEntry, TranscriptToolEntry } from './conversationProjection.js'
import { flattenToolEntries } from './conversationTimeline.js'
import { stepWentWrong } from './stepOutcome.js'

// A turn reads in the order it happened: what the agent said and thought
// between its steps is drawn where it said it, and each run of steps between
// two of those rests folded behind its own line (owner ruling 2026-11-29: the
// words between steps often carry the answer, and a fold over the whole turn
// hid them). Two things are never folded with a run: the agents a turn sent
// off, which are cards of their own (`turnAgentLanes`), and whatever the agent
// made for the person to look at (`stepShownToUser`), which a fold would hide
// from the one it was made for (owner ruling 2026-10-02).

/**
 * A step whose result is for the person to look at, not for the agent to work
 * from: a picture it generated, or a plugin it offered them to install. A
 * picture it only read, or a screenshot it took to check its own work, is how
 * it got there and folds with the rest. A new kind of thing an agent shows (an
 * embedded page, a map) belongs here.
 */
export function stepShownToUser(tool: TranscriptToolEntry): boolean {
  if (tool.outputStatus === 'error') return false
  return (
    tool.name === 'GenerateImage' ||
    isPluginOffer(tool) ||
    isCliToolOffer(tool) ||
    isFileView(tool) ||
    agentSurfaceCall(tool) !== null ||
    secretAskCall(tool) !== null ||
    isWorkflowCall(tool)
  )
}

/**
 * A workflow the agent started: one row that opens its board, never folded,
 * and whose agents' steps are theirs rather than the turn's (a step that went
 * wrong inside one is not the turn's failure).
 */
export function isWorkflowCall(tool: TranscriptToolEntry): boolean {
  return tool.name === 'Workflow' && !tool.subagentLane
}

// The Studio MCP server's id (`STUDIO_MCP_SERVER_ID` in the app's
// product-identity.ts), spelled out because this package imports nothing of
// the app's.
const STUDIO_SERVER_ID = 'builddog'

/**
 * Studio's `plugin.offer`, under any runtime's spelling of it:
 * `mcp__builddog__plugin_offer`, `builddog.plugin_offer`,
 * OpenCode's `builddog_plugin_offer` (one underscore, and no server
 * named beside it), or `plugin_offer` with the server named beside it. Another
 * server's tool of the same name draws no card of ours.
 */
export function isPluginOffer(tool: Pick<TranscriptToolEntry, 'name' | 'serverName'>): boolean {
  const studio = tool.serverName === STUDIO_SERVER_ID || tool.name.includes(STUDIO_SERVER_ID)
  return studio && /(?:^|[_./])plugin[._]offer$/u.test(tool.name)
}

/**
 * Studio's `plugin.offer_tool`, a command-line tool that the agent offered
 * the person to install, under any runtime's spelling of it, as
 * `isPluginOffer` reads one.
 */
export function isCliToolOffer(tool: Pick<TranscriptToolEntry, 'name' | 'serverName'>): boolean {
  const studio = tool.serverName === STUDIO_SERVER_ID || tool.name.includes(STUDIO_SERVER_ID)
  return studio && /(?:^|[_./])plugin[._]offer_tool$/u.test(tool.name)
}

/**
 * Studio's `file.view`, under any runtime's spelling of it, as
 * `isPluginOffer` reads one: the files an agent showed the person, drawn as
 * an editor of each, in tabs.
 */
export function isFileView(tool: Pick<TranscriptToolEntry, 'name' | 'serverName'>): boolean {
  const studio = tool.serverName === STUDIO_SERVER_ID || tool.name.includes(STUDIO_SERVER_ID)
  return studio && /(?:^|[_./])file[._]view$/u.test(tool.name)
}

/**
 * Studio's `editor.open` or `editor.open_diff`, under any runtime's spelling
 * of it, as `isFileView` reads one: a call that changed what the chat's editor
 * shows, which each client reads from the chat's server and draws.
 */
export function isEditorShow(tool: Pick<TranscriptToolEntry, 'name' | 'serverName'>): boolean {
  const studio = tool.serverName === STUDIO_SERVER_ID || tool.name.includes(STUDIO_SERVER_ID)
  return studio && /(?:^|[_./])editor[._]open(?:_diff)?$/u.test(tool.name)
}

/** The id of the chat's latest finished call that changed what its editor shows; null for none. */
export function latestEditorShowId(entries: readonly TranscriptEntry[]): string | null {
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]!
    if (entry.kind === 'tool' && entry.status === 'done' && isEditorShow(entry)) return entry.id
  }
  return null
}

/**
 * Studio's `surface.show` or `surface.ask`, under any runtime's spelling of
 * it, as `isPluginOffer` reads one: a surface that the agent drew in its chat
 * for the person. Null for any other call, and for `surface.update`,
 * `surface.close` and `surface.check`, which change or check a surface and
 * stay steps of the work. A `surface.ask` that gives no components waits
 * again on a surface already drawn, so it is a step too, unless its input was
 * too large to keep, which only a call that draws one can be.
 */
export function agentSurfaceCall(
  tool: Pick<TranscriptToolEntry, 'name' | 'serverName' | 'input' | 'inputTruncated'>,
): 'show' | 'ask' | null {
  const studio = tool.serverName === STUDIO_SERVER_ID || tool.name.includes(STUDIO_SERVER_ID)
  const drawn = studio ? /(?:^|[_./])surface[._](show|ask)$/u.exec(tool.name) : null
  if (!drawn) return null
  const input = tool.input
  const draws =
    tool.inputTruncated === true ||
    (typeof input === 'object' && input !== null && !Array.isArray(input) && 'components' in input)
  return drawn[1] === 'show' || draws ? (drawn[1] as 'show' | 'ask') : null
}

/**
 * The name of the password, key or other secret that a call of Studio's
 * `secret.ask` asks the person for, under any runtime's spelling of the tool.
 * Null for any other call, and for a `secret.ask` that gives only the name,
 * which reads what came of an ask and so is a step of the work.
 */
export function secretAskCall(tool: Pick<TranscriptToolEntry, 'name' | 'serverName' | 'input'>): string | null {
  const studio = tool.serverName === STUDIO_SERVER_ID || tool.name.includes(STUDIO_SERVER_ID)
  if (!studio || !/(?:^|[_./])secret[._]ask$/u.test(tool.name)) return null
  const input = tool.input as Record<string, unknown> | undefined
  return typeof input?.name === 'string' && typeof input.title === 'string' ? input.name : null
}

/** The agents a turn spawned, drawn as cards outside its runs' folds. */
export function turnAgentLanes(tools: readonly TranscriptToolEntry[]): TranscriptToolEntry[] {
  return tools.filter((tool) => tool.subagentLane)
}

/** The turn's steps its runs' folds hold: everything but its agents and what it showed. */
export function turnFoldedSteps(tools: readonly TranscriptToolEntry[]): TranscriptToolEntry[] {
  return tools.filter((tool) => !tool.subagentLane && !stepShownToUser(tool))
}

/**
 * How many of the turn's folded steps went wrong, so its footer can say so
 * beside its step count. Apart from the count because it reads every step: the
 * turn running now is drawn on every token, and its steps change only when a
 * step does.
 */
export function turnFoldFailures(tools: readonly TranscriptToolEntry[]): number {
  return flattenToolEntries(turnFoldedSteps(tools).filter((tool) => tool.status !== 'running')).filter(stepWentWrong)
    .length
}

/**
 * The turn that answers the latest message: the one a fork from the newest
 * reply starts from. A continuation turn (a background agent reporting after
 * its turn ended) has no message of its own, so it must not take that place.
 */
export function latestReplyTurnId(entries: readonly TranscriptEntry[]): string | undefined {
  let latest: string | undefined
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]
    // A message still waiting for its reply leaves the previous reply open.
    if (entry.kind === 'user' && latest !== undefined) return latest
    if (entry.kind === 'assistant') latest = entry.turnId
  }
  return latest
}
