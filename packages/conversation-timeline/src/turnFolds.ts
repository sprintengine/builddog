import type { TranscriptEntry, TranscriptToolEntry } from './conversationProjection.js'
import { flattenToolEntries } from './conversationTimeline.js'
import { isRecord } from './records.js'
import { stepWentWrong } from './stepOutcome.js'

// What a turn's steps are to the person: work, which folds into runs
// (`workRuns.ts`), or something to look at, which never does. The agents that a
// turn sent off are cards of their own (`turnAgentLanes`), and whatever the
// agent made for the person to look at (`stepShownToUser`) stays in view,
// because a fold would hide it from the one it was made for (owner ruling
// 2026-10-02).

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
    isArtifactSave(tool) ||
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

/** The call's name read by `name`, when the tool is one of Studio's own; null for any other server's. */
function studioCall(tool: Pick<TranscriptToolEntry, 'name' | 'serverName'>, name: RegExp): RegExpExecArray | null {
  return tool.serverName === STUDIO_SERVER_ID || tool.name.includes(STUDIO_SERVER_ID) ? name.exec(tool.name) : null
}

/**
 * Studio's `plugin.offer`, under any runtime's spelling of it:
 * `mcp__builddog__plugin_offer`, `builddog.plugin_offer`,
 * OpenCode's `builddog_plugin_offer` (one underscore, and no server
 * named beside it), or `plugin_offer` with the server named beside it. Another
 * server's tool of the same name draws no card of ours.
 */
export function isPluginOffer(tool: Pick<TranscriptToolEntry, 'name' | 'serverName'>): boolean {
  return studioCall(tool, /(?:^|[_./])plugin[._]offer$/u) !== null
}

/**
 * Studio's `plugin.offer_tool`, a command-line tool that the agent offered
 * the person to install, under any runtime's spelling of it, as
 * `isPluginOffer` reads one.
 */
export function isCliToolOffer(tool: Pick<TranscriptToolEntry, 'name' | 'serverName'>): boolean {
  return studioCall(tool, /(?:^|[_./])plugin[._]offer_tool$/u) !== null
}

/**
 * Studio's `subagent.start`, under any runtime's spelling of it: the
 * transcript draws it as the sub-agent that it started.
 */
export function isSubagentStart(tool: Pick<TranscriptToolEntry, 'name' | 'serverName'>): boolean {
  return studioCall(tool, /(?:^|[_./])subagent[._]start$/u) !== null || tool.name.endsWith('subagent.start')
}

/**
 * Studio's `file.view`, under any runtime's spelling of it, as
 * `isPluginOffer` reads one: the files an agent showed the person, drawn as
 * an editor of each, in tabs.
 */
export function isFileView(tool: Pick<TranscriptToolEntry, 'name' | 'serverName'>): boolean {
  return studioCall(tool, /(?:^|[_./])file[._]view$/u) !== null
}

/**
 * Studio's `editor.open` or `editor.open_diff`, under any runtime's spelling
 * of it, as `isFileView` reads one: a call that changed what the chat's editor
 * shows, which each client reads from the chat's server and draws.
 */
export function isEditorShow(tool: Pick<TranscriptToolEntry, 'name' | 'serverName'>): boolean {
  return studioCall(tool, /(?:^|[_./])editor[._]open(?:_diff)?$/u) !== null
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
  const drawn = studioCall(tool, /(?:^|[_./])surface[._](show|ask)$/u)
  if (!drawn) return null
  const input = tool.input
  const draws = tool.inputTruncated === true || (isRecord(input) && 'components' in input)
  return drawn[1] === 'show' || draws ? (drawn[1] as 'show' | 'ask') : null
}

/**
 * The name of the password, key or other secret that a call of Studio's
 * `secret.ask` asks the person for, under any runtime's spelling of the tool.
 * Null for any other call, and for a `secret.ask` that gives only the name,
 * which reads what came of an ask and so is a step of the work.
 */
export function secretAskCall(tool: Pick<TranscriptToolEntry, 'name' | 'serverName' | 'input'>): string | null {
  if (!studioCall(tool, /(?:^|[_./])secret[._]ask$/u)) return null
  const input = tool.input
  return isRecord(input) && typeof input.name === 'string' && typeof input.title === 'string' ? input.name : null
}

/**
 * Studio's `artifact.save`, under any runtime's spelling of it, as
 * `isPluginOffer` reads one: something that the agent made for the person and
 * named, drawn as a card that opens it.
 */
export function isArtifactSave(tool: Pick<TranscriptToolEntry, 'name' | 'serverName'>): boolean {
  return studioCall(tool, /(?:^|[_./])artifact[._]save$/u) !== null
}

/**
 * What a finished `artifact.save` saved, from its answer: the artifact's id,
 * its title then and the version that it made. Null while it runs, or for an
 * answer that names none.
 */
export function savedArtifactOf(
  tool: Pick<TranscriptToolEntry, 'output'>,
): { artifactId: string; title: string; version: number } | null {
  if (!tool.output) return null
  try {
    const answered: unknown = JSON.parse(tool.output)
    if (!isRecord(answered)) return null
    const { artifactId, title, version } = answered
    return typeof artifactId === 'string' && typeof title === 'string' && typeof version === 'number'
      ? { artifactId, title, version }
      : null
  } catch {
    return null
  }
}

/** The agents a turn spawned, drawn as cards outside its runs' folds. */
export function turnAgentLanes(tools: readonly TranscriptToolEntry[]): TranscriptToolEntry[] {
  return tools.filter((tool) => tool.subagentLane)
}

/** The turn's steps of work: everything but its agents, the sub-agents that it started and what it showed. */
export function turnFoldedSteps(tools: readonly TranscriptToolEntry[]): TranscriptToolEntry[] {
  return tools.filter(
    (tool) => !tool.subagentLane && !stepShownToUser(tool) && !(isSubagentStart(tool) && tool.outputStatus !== 'error'),
  )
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
