import type { ReasoningSegment, TranscriptToolEntry } from './conversationProjection.js'

// Split a turn's steps where the model paused to think or to write: each part
// opens with the reasoning and prose that came before its first step. A part
// carries `reasoning` only when it has some.
export function partitionWorkTimeline(
  tools: TranscriptToolEntry[],
  intermediateText: { text: string; beforeToolUseId: string }[] = [],
  reasoning: ReasoningSegment[] = [],
): { text: string[]; reasoning?: ReasoningSegment[]; tools: TranscriptToolEntry[] }[] {
  const textBefore = new Map<string, string[]>()
  for (const part of intermediateText) {
    const text = textBefore.get(part.beforeToolUseId) ?? []
    text.push(part.text)
    textBefore.set(part.beforeToolUseId, text)
  }
  const reasoningBefore = new Map<string, ReasoningSegment[]>()
  for (const segment of reasoning) {
    reasoningBefore.set(segment.beforeToolUseId, [...(reasoningBefore.get(segment.beforeToolUseId) ?? []), segment])
  }
  const parts: { text: string[]; reasoning?: ReasoningSegment[]; tools: TranscriptToolEntry[] }[] = []
  for (const tool of tools) {
    const text = textBefore.get(tool.id) ?? []
    const thought = reasoningBefore.get(tool.id)
    if (!parts.length || text.length || thought)
      parts.push({ text, ...(thought ? { reasoning: thought } : {}), tools: [] })
    parts.at(-1)!.tools.push(tool)
  }
  return parts
}
