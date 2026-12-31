// What a background agent was asked to run on, and the first line of what it
// reported. The window loads this file when it starts (the workspace's tabs show
// both), and subagentResult.tsx, which draws the report, only with a chat.

import { asRecord } from '../../../../../shared/records'
import { copy } from '../../../../../shared/copy'
import type { TranscriptToolEntry } from './conversationProjection'

/** The report's first line of prose, with the markdown that opens it dropped. */
export function subagentResultPreview(output: string | undefined): string {
  const line = output?.split(/\r?\n/u).find((candidate) => candidate.trim()) ?? ''
  return line
    .trim()
    .replace(/^(?:#{1,6}\s+|[-*+]\s+|>\s*|\d+[.)]\s+)/u, '')
    .replace(/^(\*\*|__)(.+)\1$/u, '$2')
    .trim()
}

// The model the call asked the agent to run on, when it named one; otherwise
// the agent ran on the conversation's own and there is nothing to add.
export function subagentModel(tool: TranscriptToolEntry): string | undefined {
  const model = asRecord(tool.input)?.model
  return typeof model === 'string' && model.trim() ? model.trim() : undefined
}

// The level names the effort picker shows for Claude Code
// (resources/plugins/claude-code/plugin.json), so a lane says "Extra high"
// where the composer does rather than the flag's `xhigh`.
const EFFORT_LABELS: Record<string, string> = {
  low: copy.panels.agentChat.subagentResult.low,
  medium: copy.panels.agentChat.subagentResult.medium,
  high: copy.panels.agentChat.subagentResult.high,
  xhigh: copy.panels.agentChat.subagentResult.extraHigh,
  max: copy.panels.agentChat.subagentResult.max,
}

// The reasoning effort the call asked the agent to run at, when it set one, in
// the picker's words; otherwise the agent ran at the conversation's own, and
// there is nothing to add — the same rule the model follows.
export function subagentEffort(tool: TranscriptToolEntry): string | undefined {
  const effort = asRecord(tool.input)?.effort
  if (typeof effort !== 'string' || !effort.trim()) return undefined
  const level = effort.trim()
  return EFFORT_LABELS[level.toLowerCase()] ?? level
}

/** What the agent was asked to run on — "haiku · High effort", either alone, or nothing. */
export function subagentRunsOn(tool: TranscriptToolEntry): string | undefined {
  const effort = subagentEffort(tool)
  return (
    [subagentModel(tool), effort && copy.panels.agentChat.subagentResult.effort(effort)].filter(Boolean).join(' · ') ||
    undefined
  )
}
