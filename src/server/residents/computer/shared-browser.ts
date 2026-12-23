import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { CdpEvent } from './cdp'
import { startChrome, type Chrome } from './chrome'

// The one browser that the agents share: Chrome, started when it is first
// needed and again if it died, and the pages that are open in it.
//
// `agent-browser` keeps a process of its own for each agent, bound to the
// Chrome that it first met. So each Chrome gets a new folder for those
// processes' files, and the ones of a Chrome that has gone are ended with it.

export type Page = { id: string; url: string; title: string; openerId: string | null }

export type Browser = {
  send(method: string, params?: Record<string, unknown>, session?: string): Promise<Record<string, unknown>>
  /** The pages that are open now, by id. */
  pages: ReadonlyMap<string, Page>
  /** Wait until `pages` is as Chrome has it now, titles included, which Chrome does not tell of by itself. */
  settled(): Promise<void>
  /** The variables that make `agent-browser` act on this Chrome as one agent. */
  envOf(resident: string): Record<string, string>
  /** The page that the agent's `agent-browser` is on. */
  pageOf(resident: string): Promise<string | null>
  /** End the agent's own `agent-browser` process. */
  endSession(resident: string): Promise<void>
}

export type SharedBrowser = {
  /** The browser, if it runs now. */
  now(): Browser | null
  /** The browser, started when it does not run. Many calls at once start one. */
  running(): Promise<Browser>
  /** Close it cleanly and wait until it has gone. The next `running` starts it again. */
  close(): Promise<void>
}

export type SharedBrowserEvents = {
  opened(page: Page): void
  changed(page: Page): void
  closed(page: Page): void
  /** Chrome has gone, and every page with it. */
  ended(): void
  /** What a page that a session is attached to reports. */
  fromSession(event: CdpEvent & { sessionId: string }): void
}

type TargetInfo = { targetId: string; type: string; url: string; title: string; openerId?: string }

function pageIn(info: TargetInfo | undefined): Page | null {
  return info?.type === 'page'
    ? { id: info.targetId, url: info.url, title: info.title, openerId: info.openerId ?? null }
    : null
}

async function endProcess(pidFile: string): Promise<void> {
  try {
    const pid = Number((await readFile(pidFile, 'utf8')).trim())
    if (Number.isInteger(pid) && pid > 1) process.kill(pid, 'SIGTERM')
  } catch {
    // It has already ended.
  }
}

/** End what `agent-browser` ran for a Chrome that has gone, and delete its files. */
async function clear(sessions: string): Promise<void> {
  for (const name of await readdir(sessions)) if (name.endsWith('.pid')) await endProcess(join(sessions, name))
  await rm(sessions, { recursive: true, force: true })
}

export function createSharedBrowser(input: {
  /** Where Chrome's program is. */
  chrome(): Promise<string>
  profile: string
  events: SharedBrowserEvents
  start?: (input: { binary: string; profile: string }) => Promise<Chrome>
}): SharedBrowser {
  const { events } = input
  const start = input.start ?? startChrome
  let current: { browser: Browser; chrome: Chrome } | null = null
  // Starting and closing take turns, so that no Chrome starts on a profile that another still writes to.
  let turn: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = turn.then(work)
    turn = next.catch(() => undefined)
    return next
  }

  const open = async (): Promise<Browser> => {
    if (current) return current.browser
    const chrome = await start({ binary: await input.chrome(), profile: input.profile })
    const pages = new Map<string, Page>()
    const sessions = await mkdtemp(join(tmpdir(), 'bd-tabs-'))
    const browser: Browser = {
      send: (method, params, session) => chrome.cdp.send(method, params, session),
      pages,
      async settled() {
        const { targetInfos } = await chrome.cdp.send('Target.getTargets')
        for (const info of targetInfos as TargetInfo[]) {
          const page = pageIn(info)
          const known = page ? pages.get(page.id) : undefined
          if (!page || !known || (known.url === page.url && known.title === page.title)) continue
          pages.set(page.id, page)
          events.changed(page)
        }
      },
      envOf: (resident) => ({
        AGENT_BROWSER_SESSION: resident,
        AGENT_BROWSER_CDP: String(chrome.port),
        AGENT_BROWSER_SOCKET_DIR: sessions,
        // A command whose tab was closed fails, where it would otherwise move to another agent's tab.
        AGENT_BROWSER_PIN_TAB: '1',
        // The profile keeps the logins. A copy that `--restore` kept beside it could bring an old one back.
        AGENT_BROWSER_RESTORE_SAVE: 'never',
      }),
      async pageOf(resident) {
        try {
          // `agent-browser` writes down the tab that it is on each time that it moves to another.
          const kept = JSON.parse(await readFile(join(sessions, `${resident}.target`), 'utf8')) as {
            targetId?: unknown
          }
          return typeof kept.targetId === 'string' ? kept.targetId : null
        } catch {
          return null
        }
      },
      async endSession(resident) {
        await endProcess(join(sessions, `${resident}.pid`))
        await rm(join(sessions, `${resident}.target`), { force: true })
      },
    }
    chrome.cdp.onEvent((event) => {
      if (event.sessionId) return events.fromSession({ ...event, sessionId: event.sessionId })
      if (event.method === 'Target.targetDestroyed') {
        const page = pages.get(event.params.targetId as string)
        if (!page) return
        pages.delete(page.id)
        events.closed(page)
        return
      }
      if (event.method !== 'Target.targetCreated' && event.method !== 'Target.targetInfoChanged') return
      const page = pageIn(event.params.targetInfo as TargetInfo | undefined)
      if (!page) return
      const known = pages.has(page.id)
      pages.set(page.id, page)
      if (known) events.changed(page)
      else events.opened(page)
    })
    const running = { browser, chrome }
    let ended = false
    const end = () => {
      if (ended) return
      ended = true
      if (current === running) current = null
      pages.clear()
      events.ended()
      void clear(sessions).catch(() => undefined)
    }
    void chrome.exited.then(end)
    void chrome.cdp.closed.then(end)
    current = running
    await browser.send('Target.setDiscoverTargets', { discover: true })
    await browser.settled()
    return browser
  }

  return {
    now: () => current?.browser ?? null,
    running: () => inTurn(open),
    close: () => inTurn(async () => current?.chrome.close()),
  }
}
