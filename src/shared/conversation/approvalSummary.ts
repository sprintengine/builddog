/** Compact fallback text for a permission card; tool rows use structured input. */
export function summarizeToolInput(tool: string, input: Record<string, unknown>): string {
  return named(tool, input, truncate)
}
/** The same text with nothing cut, for the card that asks. */
export function toolInputText(tool: string, input: Record<string, unknown>): string {
  return named(tool, input, (value) => value)
}
function named(tool: string, input: Record<string, unknown>, cut: (value: string) => string): string {
  for (const key of ['command', 'file_path', 'path', 'url', 'pattern', 'query', 'description', 'prompt']) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) return `${tool}: ${cut(value.trim())}`
  }
  let json = ''
  try {
    json = JSON.stringify(input) ?? ''
  } catch {
    /* A malformed card still names its tool. */
  }
  return json && json !== '{}' ? `${tool}: ${cut(json)}` : tool
}
function truncate(value: string): string {
  return value.length > 200 ? `${value.slice(0, 199)}…` : value
}
