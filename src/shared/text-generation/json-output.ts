/**
 * Whatever parses out of a model's answer that was asked to be JSON, nearest
 * reading first: the whole text, what a code fence holds, and what lies between
 * the outermost braces. Nothing when none of them is JSON.
 */
export function* parsedJsonIn(text: string): Generator<unknown> {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1]?.trim()
  const braced = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
  for (const candidate of [text, fenced, braced]) {
    if (!candidate) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(candidate)
    } catch {
      continue
    }
    yield parsed
  }
}
