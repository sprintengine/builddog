export type WebSearchLink = { title: string; url: string }

/**
 * What a web search found, when its output carries the pages as data. Claude
 * Code prints them as a line of JSON (`Links: [{"title":…,"url":…}]`) between
 * a heading that repeats the query, what the search model wrote, and a
 * reminder to the agent about its sources; the heading and the reminder say
 * nothing to a person. Null for any other output, and for one cut short in the
 * middle of its links, which is then drawn as the text it is.
 */
export function webSearchLinks(output: string): { links: WebSearchLink[]; text: string } | null {
  const links: WebSearchLink[] = []
  const seen = new Set<string>()
  const text: string[] = []
  let found = false
  for (const line of output.split('\n')) {
    if (!line.startsWith('Links: [')) {
      text.push(line)
      continue
    }
    let pages: unknown
    try {
      pages = JSON.parse(line.slice('Links: '.length))
    } catch {
      return null
    }
    found = true
    for (const page of pages as unknown[]) {
      const { title, url } = (page ?? {}) as Record<string, unknown>
      if (typeof url !== 'string' || !/^https?:\/\//iu.test(url) || seen.has(url)) continue
      seen.add(url)
      links.push({ title: (typeof title === 'string' && title.trim()) || url, url })
    }
  }
  if (!found) return null
  const words = text
    .join('\n')
    .replace(/^Web search results for query: .*\n/u, '')
    // not-copy: Claude Code's own words to its model, which this takes out.
    .replace(/\nREMINDER: You MUST include the sources above[^\n]*\s*$/u, '')
  return { links, text: words.trim() }
}
