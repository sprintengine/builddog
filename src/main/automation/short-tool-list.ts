// The gateway's short list of tools, for an agent that puts every tool it is
// given in front of its model (OpenCode). Our whole list costs such a chat tens
// of thousands of tokens before its first word.
//
// Its connection is listed a few tools and `tool_search`, whose description
// names the rest. A search adds what it finds to that connection's own list, so
// the agent then calls the tool by its own name: its permission rules, the
// approval card, the chat's step, the audit and the gate all see the real tool,
// as they do for every other agent. Only what the gate lets the caller see is
// ever named, found or listed.

import { copy } from '../../shared/copy'
import type { McpConnectionContext, McpToolRegistration, McpToolResult } from '../../shared/modules/mcp-tools'

export const TOOL_SEARCH = 'tool_search'

/** The tools listed from the start: what most chats that use any of ours use. */
const ALWAYS_LISTED: ReadonlySet<string> = new Set([
  'subagent.start',
  'subagent.status',
  'subagent.resume',
  'subagent.cancel',
  'surface.show',
  'surface.ask',
])
const MAX_FOUND = 8
// How long a search waits for the agent to read its list again, and then for
// it to take the list in before the answer sends its model on.
const RELIST_WAIT_MS = 3_000
const RELISTED_SETTLE_MS = 100

type ShortList = { found: Set<string>; relisted: Set<() => void> }

const shortLists = new WeakMap<McpConnectionContext, ShortList>()

/** Gives a connection the short list, for as long as it lasts. */
export function giveShortToolList(context: McpConnectionContext): void {
  if (!shortLists.has(context)) shortLists.set(context, { found: new Set(), relisted: new Set() })
}

export function hasShortToolList(context: McpConnectionContext): boolean {
  return shortLists.has(context)
}

/** What a connection is listed of the tools that it may see: all of them, unless it has the short list. */
export function listedTools(
  context: McpConnectionContext,
  visible: McpToolRegistration[],
): Array<Pick<McpToolRegistration, 'name' | 'description' | 'inputSchema'>> {
  const short = shortLists.get(context)
  if (!short) return visible
  for (const relisted of short.relisted) relisted()
  const isListed = ({ name }: McpToolRegistration) => ALWAYS_LISTED.has(name) || short.found.has(name)
  const held = visible.filter((tool) => !isListed(tool))
  if (held.length === 0) return visible
  return [...visible.filter(isListed), searchTool(held)]
}

/** Finds tools among those the connection may see and adds them to its list, which `tellAgent` says has changed. */
export async function searchTools(
  context: McpConnectionContext,
  visible: readonly McpToolRegistration[],
  query: string,
  tellAgent: () => void,
): Promise<McpToolResult> {
  const words = copy.main.automation.shortToolList
  const found = matching(visible, query)
  if (found.length === 0) return { content: [{ type: 'text', text: words.nothingFound(query) }] }
  const short = shortLists.get(context)
  if (short && found.some(({ name }) => !ALWAYS_LISTED.has(name) && !short.found.has(name))) {
    for (const { name } of found) short.found.add(name)
    // The agent answers its model from the list it last read, so the search is
    // answered once it has read the new one.
    await new Promise<void>((resolve) => {
      const relisted = () => {
        clearTimeout(giveUp)
        short.relisted.delete(relisted)
        setTimeout(resolve, RELISTED_SETTLE_MS)
      }
      const giveUp = setTimeout(relisted, RELIST_WAIT_MS)
      short.relisted.add(relisted)
      tellAgent()
    })
  }
  const lines = found.map(({ name, description }) => `${name}: ${firstSentence(description)}`)
  return { content: [{ type: 'text', text: [words.found, ...lines].join('\n') }] }
}

function searchTool(held: readonly McpToolRegistration[]) {
  const families = new Map<string, string[]>()
  for (const { name } of held) {
    const dot = name.indexOf('.')
    const [family, tool] = dot === -1 ? ['', name] : [name.slice(0, dot), name.slice(dot + 1)]
    families.set(family, [...(families.get(family) ?? []), tool])
  }
  const names = [...families].map(([family, tools]) => (family ? `${family}: ${tools.join(', ')}` : tools.join(', ')))
  const words = copy.main.automation.shortToolList
  return {
    name: TOOL_SEARCH,
    description: `${words.searchTool}\n${names.join('\n')}`,
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: words.query } },
      required: ['query'],
      additionalProperties: false,
    },
  }
}

/** The tools a query names, or else those whose name or description holds most of its words. */
function matching(tools: readonly McpToolRegistration[], query: string): McpToolRegistration[] {
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}_.-]+/gu) ?? [])]
  // An agent may write the dot of a name as it writes its own tools' names.
  const spelled = (name: string) => name.toLowerCase().replace(/\./gu, '_')
  const named = tools.filter(({ name }) => terms.some((term) => spelled(term) === spelled(name)))
  if (named.length > 0) return named
  const wanted = terms.filter((term) => term.length > 2)
  return tools
    .map((tool) => {
      const parts = tool.name.toLowerCase().split(/[._]/u)
      const description = tool.description.toLowerCase()
      // "schedules" is a word for `schedule.list` too.
      const names = (term: string) =>
        parts.some((part) => part.startsWith(term) || (part.length > 3 && term.startsWith(part)))
      const score = wanted.reduce((sum, term) => sum + (names(term) ? 5 : description.includes(term) ? 1 : 0), 0)
      return { tool, score }
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_FOUND)
    .map(({ tool }) => tool)
}

function firstSentence(description: string): string {
  const sentence = /^.*?[.!?](?=\s|$)/su.exec(description)?.[0] ?? description
  return sentence.length > 200 ? `${sentence.slice(0, 199)}…` : sentence
}
