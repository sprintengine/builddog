// What Grok Build says over ACP in shapes of its own: its tool calls, and the
// token counts that it puts in a message's `_meta` where the protocol has a
// field for them. The shapes are those of Grok 1.0.41 to 1.0.116.

import type { Usage } from '@agentclientprotocol/sdk/unstable'
import type { AcpToolCall, AcpToolReading } from './acp-tool-calls'

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)
const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined

/** The bytes of a command's output, which Grok sends as a list of numbers. */
const decoded = (output: unknown): string | undefined =>
  Array.isArray(output) && output.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
    ? Buffer.from(output as number[]).toString('utf8')
    : undefined

/** What a raw result says in words, by the type that Grok names it with. */
function resultText(result: Record<string, unknown>): string | undefined {
  switch (result.type) {
    case 'Bash':
      return decoded(result.output) ?? text(result.output_for_prompt)
    case 'TaskOutput':
      return text(record(result.Result)?.output)
    case 'ListDir':
      return text(record(result.Content)?.content)
    case 'ReadFile':
      return text(record(result.FileContent)?.raw_output) ?? text(result.FileNotFound)
    case 'Todo':
      return text(record(result.TodosUpdated)?.summary_for_prompt)
    case 'MCP': {
      const output = record(result.output)
      return text(output?.OkayOutput) ?? text(output?.Error)
    }
    // Only the ids that Grok follows a monitor by.
    case 'Monitor':
      return ''
    default:
      return text(result.text) ?? text(result.content) ?? text(result.summary)
  }
}

/** An MCP call as every agent's are named, from the one tool that Grok makes them all through. */
function mcpCall(call: AcpToolCall): Pick<AcpToolReading, 'name' | 'rawInput' | 'role'> | undefined {
  const input = record(call.rawInput)
  if (input?.variant !== 'UseTool' && call.title !== 'use_tool') return undefined
  const named = text(input?.tool_name)
  const split = named?.indexOf('__') ?? -1
  if (!named || split <= 0 || split + 2 >= named.length) return undefined
  return { name: `mcp__${named}`, rawInput: input?.tool_input ?? {}, role: 'mcp' }
}

/**
 * Grok's calls. A result comes as an object of its own for each tool, a
 * command's holding its output as a list of bytes, most often with the same in
 * words in the update's content, which is what is shown.
 */
export function readGrokToolCall(call: AcpToolCall): AcpToolReading {
  const reading: AcpToolReading = { ...call, ...mcpCall(call) }
  const result = record(call.rawOutput)
  if (!result || typeof result.type !== 'string') {
    // Before a command runs, its content is only the line that describes it.
    if (record(call.rawInput)?.variant === 'Bash' && call.status !== 'completed' && call.status !== 'failed')
      reading.content = undefined
    return reading
  }
  const said = (call.content ?? []).flatMap((entry) =>
    entry.type === 'content' && entry.content.type === 'text' ? [entry.content.text] : [],
  )
  // A file's text comes without the line numbers that the content gives it.
  const plain = result.type === 'ReadFile' ? resultText(result) : undefined
  const words = plain ?? (said.some((part) => part !== '') ? said.join('\n') : resultText(result))
  // A step that changed a file shows the change, and needs no words.
  const changed = call.content?.some((entry) => entry.type === 'diff')
  if (words !== undefined || changed) reading.rawOutput = words ?? ''
  if (call.status !== 'completed' && call.status !== 'failed') return reading
  const exitCode = count(result.exit_code) ?? count(record(result.Result)?.exit_code)
  if (exitCode !== undefined) reading.exitCode = exitCode
  if ((exitCode || result.is_error === true) && call.status === 'completed') reading.status = 'failed'
  return reading
}

/** The tokens that the conversation takes up, which Grok adds to every update. */
export const grokContextUsed = (updateMeta: unknown): number | undefined => count(record(updateMeta)?.totalTokens)

/** How many tokens a model's context holds, from the model's own row in the handshake. */
export function grokContextWindow(handshakeModels: unknown, modelId: string | undefined): number | undefined {
  const state = record(handshakeModels)
  const id = modelId ?? state?.currentModelId
  const row = (Array.isArray(state?.availableModels) ? state.availableModels : []).find(
    (entry) => record(entry)?.modelId === id,
  )
  return count(record(record(row)?._meta)?.totalContextTokens) || undefined
}

/** What a turn spent, off the answer to its prompt. The tokens read from the cache are counted in the input too. */
export function grokTurnUsage(resultMeta: unknown): Usage | undefined {
  const usage = record(record(resultMeta)?.usage)
  const input = count(usage?.inputTokens)
  const output = count(usage?.outputTokens)
  if (input === undefined || output === undefined) return undefined
  const cached = count(usage?.cachedReadTokens) ?? 0
  return {
    inputTokens: Math.max(0, input - cached),
    outputTokens: output,
    totalTokens: input + output,
    cachedReadTokens: cached,
    cachedWriteTokens: count(usage?.cacheCreationTokens) ?? 0,
  }
}
