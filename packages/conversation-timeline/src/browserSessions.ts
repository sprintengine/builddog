import type { TranscriptToolEntry } from './conversationProjection.js'

// A turn's work in Studio's in-app browser reads as one card in the
// conversation, where the agent first opened the page (owner ruling
// 2026-12-10): the page's title, the words "In-app browser" and a picture of
// the page, opening the page when clicked. It took the place of a player that
// came up over the chat by itself. The steps themselves still fold with the
// turn's other work, so nothing that the agent did is hidden.

// The Studio MCP server's id, as turnFolds.ts spells it out.
const STUDIO_SERVER_ID = 'sprintengine-studio'

/**
 * Studio's `browser.*` tools, under any runtime's spelling of them, as
 * `isPluginOffer` reads one. A browser tool that another MCP server offers
 * drives no tab of ours, so it is not one.
 */
export function isStudioBrowserStep(tool: Pick<TranscriptToolEntry, 'name' | 'serverName'>): boolean {
  const studio = tool.serverName === STUDIO_SERVER_ID || tool.name.includes(STUDIO_SERVER_ID)
  return studio && /(?:^|[_./])browser[._][a-z_]+$/u.test(tool.name)
}

/** What a turn's card says about the page that the agent used. */
export type BrowserSession = {
  /** The step the card stands in front of: the turn's first browser step. */
  firstToolId: string
  /** The page the agent was last on, as the tab reported it, else as the agent asked for it. */
  url: string | null
  /** That page's title, when a step's answer named one. */
  title: string | null
  /** The newest picture of the page that a step returned, read as any step's pictures are. */
  image: { toolUseId: string; path: string } | null
  /** A browser step of the turn is still running. */
  live: boolean
}

function inputUrl(tool: TranscriptToolEntry): string | null {
  const input = tool.input
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const value = (input as Record<string, unknown>).url
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function unescapeJson(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string
  } catch {
    return raw
  }
}

// A step's answer names the tab's `url` and `title` at its top level. A long
// answer reaches the transcript cut, so both are looked for in the text too.
function answerOf(output: string | undefined): { url: string | null; title: string | null } {
  if (!output) return { url: null, title: null }
  try {
    const parsed = JSON.parse(output) as { url?: unknown; title?: unknown; tab?: { url?: unknown; title?: unknown } }
    const tab = parsed.tab && typeof parsed.tab === 'object' ? parsed.tab : parsed
    return {
      url: typeof tab.url === 'string' && tab.url ? tab.url : null,
      title: typeof tab.title === 'string' && tab.title.trim() ? tab.title.trim() : null,
    }
  } catch {
    const url = /"url":\s*"((?:[^"\\]|\\.)*)"/u.exec(output)?.[1]
    const title = /"title":\s*"((?:[^"\\]|\\.)*)"/u.exec(output)?.[1]
    return {
      url: url ? unescapeJson(url) : null,
      title: title?.trim() ? unescapeJson(title).trim() : null,
    }
  }
}

/** The turn's work in the in-app browser, or null when it used none. */
export function turnBrowserSession(tools: readonly TranscriptToolEntry[]): BrowserSession | null {
  let session: BrowserSession | null = null
  for (const tool of tools) {
    if (tool.subagentLane || !isStudioBrowserStep(tool)) continue
    const answer = tool.outputStatus === 'error' ? { url: null, title: null } : answerOf(tool.output)
    const url = answer.url ?? inputUrl(tool)
    const image = tool.images?.length ? { toolUseId: tool.id, path: tool.images.at(-1)! } : null
    if (!session) session = { firstToolId: tool.id, url: null, title: null, image: null, live: false }
    // A new page drops the old page's title: it no longer describes it.
    if (url && url !== session.url) {
      session.url = url
      session.title = null
    }
    if (answer.title) session.title = answer.title
    if (image) session.image = image
    if (tool.status === 'running') session.live = true
  }
  return session
}
