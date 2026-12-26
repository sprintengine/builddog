import type { TranscriptToolEntry } from './conversationProjection.js'
import { presentedToolTone, type PresentableTool } from './protocol.js'

// How a tool step reads, without drawing it: the shape the shared wording
// takes, and whether the step went wrong. The fold that summarises a turn
// counts the steps that went wrong, and every view draws them the same way,
// so the rule lives here rather than in any one view's row.

/** A step as the shared presentation reads it. */
export function toolPresentationInput(tool: TranscriptToolEntry): PresentableTool {
  return {
    kind: tool.toolKind,
    name: tool.name,
    input: tool.input,
    status: tool.status === 'running' ? 'running' : (tool.outputStatus ?? 'ok'),
    exitCode: tool.exitCode,
    summary: tool.summary,
    subagentType: tool.subagentType,
    ...(tool.displayTitle ? { displayTitle: tool.displayTitle } : {}),
    ...(tool.serverName ? { serverName: tool.serverName } : {}),
    ...(tool.drafting ? { drafting: true } : {}),
  }
}

/** Whether an outcome is one that went wrong: a non-zero exit, or one that the presentation tones as an error. */
export function outcomeWentWrong(outcome: Pick<PresentableTool, 'status' | 'exitCode'>): boolean {
  return outcome.status !== 'running' && (Boolean(outcome.exitCode) || presentedToolTone(outcome) === 'error')
}

/** Whether a finished step went wrong. */
export function stepWentWrong(tool: TranscriptToolEntry): boolean {
  return tool.status !== 'running' && outcomeWentWrong({ status: tool.outputStatus ?? 'ok', exitCode: tool.exitCode })
}
