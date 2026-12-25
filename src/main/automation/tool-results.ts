import { isRecord, type McpToolResult } from '../../shared/modules/mcp-tools'

/**
 * A refusal whose text is the same JSON as its structured content: the shape
 * the terminal, browser, editor and visual tools answer with. The chat tools
 * answer through `toolError`, whose text is `code: message`.
 */
export function failure(code: string, message: string): McpToolResult {
  const structured = { error: { code, message } }
  return {
    content: [{ type: 'text', text: JSON.stringify(structured, null, 2) }],
    structuredContent: structured,
    isError: true,
  }
}

/** A helper's answer that is already the whole result of the call, rather than what it was asked for. */
export const isResult = (value: unknown): value is McpToolResult => isRecord(value) && Array.isArray(value.content)
