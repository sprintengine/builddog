import type { ComputerDestination, ComputerFrame, ComputerView } from '../../../../packages/studio-protocol/src/public'
import { copy } from '../../../shared/copy'
import type { ResidentAnswer } from '../../rpc/studio-residents'
import type { StudioResidentComputer } from '../../rpc/studio-resident-computer'
import type { CommandGate } from './agent-browser-command'
import type { CdpEvent } from './cdp'
import { createInputMapper, type InputMapper } from './input'
import type { Browser, Page, SharedBrowser, SharedBrowserEvents } from './shared-browser'

// Each agent's tab of the shared browser: which page it is, who watches it,
// who has the mouse, and what the agent asked the person to do.
//
// The agent acts through `agent-browser`, and this server talks to Chrome
// directly for pictures and for the person's input. `agent-browser` decides
// which tab the agent is on, and this server follows it. Only when the person
// has control and a page opens another one (a sign-in in a small window does)
// does the server move the agent's session, by the same command that the
// agent would use.

const JPEG_QUALITY = 60
// Headless Chrome draws the open list of a drop-down outside the page, so no
// picture shows it. With this style Chrome draws it in the page.
const DROP_DOWNS_IN_PAGE = 'select, ::picker(select) { appearance: base-select !important }'
/** How often the agent's session is asked to move to a page before it is given up. */
const MOVE_TRIES = 10
/** How long one press or key may hold up the next, on a page that does not answer. */
const INPUT_LIMIT_MS = 1_000
/** How long an agent waits for the person it asked, before it goes on without them. */
export const HELP_LIMIT_MS = 30 * 60_000
/**
 * How long an agent's CLI lets a call take, so that asking for help ends here
 * first and says how. Codex gives up after 5 minutes, and Claude Code after
 * 30 in which it hears nothing from a server on stdio.
 */
export const RESIDENT_TOOL_TIMEOUT_MS = HELP_LIMIT_MS + 60_000

export type HelpOutcome = 'handed-back' | 'timed-out' | 'cancelled' | 'already-asked'

type Frames = {
  resident: string
  connectionId: string
  maxWidth: number
  deliver: (frame: ComputerFrame) => void
  /** The page that it shows, and Chrome's session on it once attached. */
  page: string | null
  session: string | null
  newest: ComputerFrame | null
  /** The frame that was sent and not yet seen. */
  sent: number | null
  stopped: boolean
}

type Hand = { page: string; session: Promise<string>; id: string | null; mapper: InputMapper; styles: string[] }

type Screen = {
  page: string | null
  /** The page before this one was lost, which says what to go back to. */
  last: Page | null
  control: string | null
  hand: Hand | null
  inputs: Promise<unknown>
  help: { reason: string; since: number; end(outcome: HelpOutcome): void } | null
  viewers: Set<{ connectionId: string; deliver: (view: ComputerView) => void; shown: string }>
  frames: Set<Frames>
  turn: Promise<unknown>
}

type Screens = Pick<
  StudioResidentComputer,
  | 'view'
  | 'take'
  | 'handBack'
  | 'input'
  | 'navigate'
  | 'frameSeen'
  | 'close'
  | 'followView'
  | 'followFrames'
  | 'connectionClosed'
> &
  Pick<CommandGate, 'begin' | 'end'> & {
    askForHelp(
      resident: string,
      reason: string,
      options?: { signal?: AbortSignal; limitMs?: number },
    ): Promise<HelpOutcome>
    /** Close an agent's tabs and forget it. */
    forget(resident: string): Promise<void>
    /** Whether somebody watches a screen, has control, or was asked for help. */
    busy(): boolean
  }

export type ResidentScreensDeps = {
  /** Whether an agent by this id lives here. */
  known(resident: string): boolean
  /** Null where a policy turned the browser off. */
  browser: ((events: SharedBrowserEvents) => SharedBrowser) | null
  /** Run `agent-browser` as an agent's own session. */
  run(args: readonly string[], env: Record<string, string>): Promise<void>
  now?(): number
  log?(message: string): void
}

const refused = (
  code: 'not_found' | 'conflict' | 'unavailable',
  message: string,
): { ok: false; error: { code: typeof code; message: string } } => ({ ok: false, error: { code, message } })
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createResidentScreens(deps: ResidentScreensDeps): Screens {
  const now = deps.now ?? Date.now
  const words = copy.server.residentsComputer
  const screens = new Map<string, Screen>()
  /** Whose tab each page is. */
  const owners = new Map<string, string>()
  const framesBySession = new Map<string, Frames>()
  let sequence = 0

  const screenOf = (resident: string): Screen => {
    let screen = screens.get(resident)
    if (!screen) {
      screen = {
        page: null,
        last: null,
        control: null,
        hand: null,
        inputs: Promise.resolve(),
        help: null,
        viewers: new Set(),
        frames: new Set(),
        turn: Promise.resolve(),
      }
      screens.set(resident, screen)
    }
    return screen
  }

  const viewOf = (resident: string, connectionId: string): ComputerView => {
    const screen = screens.get(resident)
    const page = screen?.page ? shared?.now()?.pages.get(screen.page) : undefined
    const open = page !== undefined && page.url !== '' && page.url !== 'about:blank'
    return {
      available: shared !== null,
      open,
      url: open ? page.url : null,
      title: open && page.title ? page.title : null,
      control: !screen?.control ? 'agent' : screen.control === connectionId ? 'you' : 'someone-else',
      help: screen?.help ? { reason: screen.help.reason, since: screen.help.since } : null,
    }
  }
  const tell = (resident: string): void => {
    for (const viewer of screens.get(resident)?.viewers ?? []) {
      const view = viewOf(resident, viewer.connectionId)
      const shown = JSON.stringify(view)
      if (shown === viewer.shown) continue
      viewer.shown = shown
      viewer.deliver(view)
    }
  }

  // ── Pictures ───────────────────────────────────────────────────────────────

  const attach = async (browser: Browser, page: string): Promise<string> => {
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId: page, flatten: true })
    const session = sessionId as string
    await browser.send('Page.enable', {}, session)
    // Chrome draws only the tab in front. This makes the page draw as if it were, beside the other agents' tabs.
    await browser.send('Emulation.setFocusEmulationEnabled', { enabled: true }, session)
    return session
  }
  const detach = (session: string): void => {
    void shared
      ?.now()
      ?.send('Target.detachFromTarget', { sessionId: session })
      .catch(() => undefined)
  }
  const sendNewest = (frames: Frames): void => {
    if (frames.sent !== null || !frames.newest || frames.stopped) return
    const frame = frames.newest
    frames.newest = null
    frames.sent = frame.seq
    frames.deliver(frame)
  }
  /** Show the page that the agent is on now, in place of the one before. */
  const point = async (frames: Frames, page: string | null): Promise<void> => {
    if (frames.page === page) return
    frames.page = page
    frames.newest = null
    if (frames.session) {
      framesBySession.delete(frames.session)
      detach(frames.session)
      frames.session = null
    }
    const browser = shared?.now()
    if (!page || !browser) return
    try {
      const session = await attach(browser, page)
      // It stopped, or moved to another page, while it was being attached.
      if (frames.stopped || frames.page !== page) return detach(session)
      frames.session = session
      framesBySession.set(session, frames)
      await browser.send(
        'Page.startScreencast',
        { format: 'jpeg', quality: JPEG_QUALITY, maxWidth: frames.maxWidth, maxHeight: frames.maxWidth * 4 },
        session,
      )
      // It may have loaded before it was attached.
      await browser.settled()
    } catch (error) {
      if (frames.page === page) frames.page = null
      deps.log?.(`A page could not be shown: ${reasonOf(error)}`)
    }
  }

  // ── The agent's tab ────────────────────────────────────────────────────────

  const showPage = (resident: string, page: string | null): void => {
    const screen = screenOf(resident)
    if (page) owners.set(page, resident)
    if (screen.page !== page) {
      screen.page = page
      dropHand(screen)
      const browser = shared?.now()
      if (screen.control && page && browser) handOn(screen, browser, page)
    }
    for (const frames of screen.frames) void point(frames, page)
    tell(resident)
  }
  /** Read which tab the agent's session is on. */
  const follow = async (resident: string, browser: Browser): Promise<void> => {
    const [page] = await Promise.all([browser.pageOf(resident), browser.settled()])
    const owner = page ? owners.get(page) : undefined
    const live = page !== null && browser.pages.has(page) && (owner === undefined || owner === resident)
    if (shared?.now() === browser) showPage(resident, live ? page : null)
  }
  const inTurn = <T>(screen: Screen, work: () => Promise<T>): Promise<T> => {
    const next = screen.turn.then(work)
    screen.turn = next.catch(() => undefined)
    return next
  }
  /** Move the agent's session to a page that is open. */
  const moveTo = (resident: string, page: string): Promise<void> =>
    inTurn(screenOf(resident), async () => {
      const browser = shared?.now()
      // The agent's own session may hear of a new page a moment after this server does.
      for (let tries = 1; browser?.pages.has(page); tries += 1) {
        try {
          await deps.run(['tab', page], browser.envOf(resident))
          return await follow(resident, browser)
        } catch (error) {
          if (tries === MOVE_TRIES) throw error
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
      }
    })
  /** The browser running, and the agent on a tab of its own. */
  const withTab = (resident: string): Promise<Browser> => {
    const screen = screenOf(resident)
    return inTurn(screen, async () => {
      const browser = await shared!.running()
      await follow(resident, browser)
      if (screen.page) return browser
      // The page that opened the lost one, when it is still there: a sign-in window closes itself.
      const opener = screen.last?.openerId
      if (opener && browser.pages.has(opener) && owners.get(opener) === resident)
        await deps.run(['tab', opener], browser.envOf(resident)).catch(() => undefined)
      await follow(resident, browser)
      if (!screen.page) {
        await deps.run(['tab', 'new'], browser.envOf(resident))
        await follow(resident, browser)
      }
      if (!screen.page) throw new Error(words.noTab)
      return browser
    })
  }

  const events: SharedBrowserEvents = {
    opened(page) {
      if (!page.openerId) return
      for (const [resident, screen] of screens)
        if (screen.control && screen.page === page.openerId) {
          owners.set(page.id, resident)
          moveTo(resident, page.id).catch((error: unknown) =>
            deps.log?.(`A new page was not followed: ${reasonOf(error)}`),
          )
        }
    },
    changed(page) {
      const owner = owners.get(page.id)
      if (owner) tell(owner)
    },
    closed(page) {
      const owner = owners.get(page.id)
      owners.delete(page.id)
      const screen = owner === undefined ? undefined : screens.get(owner)
      if (owner === undefined || screen?.page !== page.id) return
      screen.last = page
      showPage(owner, null)
      if (screen.control && page.openerId && owners.get(page.openerId) === owner)
        moveTo(owner, page.openerId).catch((error: unknown) =>
          deps.log?.(`A page was not gone back to: ${reasonOf(error)}`),
        )
    },
    ended() {
      owners.clear()
      framesBySession.clear()
      for (const [resident, screen] of screens) {
        screen.last = null
        for (const frames of screen.frames) frames.session = null
        showPage(resident, null)
      }
    },
    fromSession(event) {
      // The page has its title by then.
      if (event.method === 'Page.domContentEventFired' || event.method === 'Page.loadEventFired')
        return void shared
          ?.now()
          ?.settled()
          .catch(() => undefined)
      const frames = framesBySession.get(event.sessionId)
      if (frames) return pictured(frames, event)
      if (event.method === 'Page.frameNavigated') {
        // A new document has none of the styles that the one before it was given.
        const browser = shared?.now()
        const { frame } = event.params as { frame: { id: string } }
        for (const { hand } of screens.values())
          if (hand?.id === event.sessionId && browser) void showDropDowns(browser, hand, event.sessionId, frame.id)
        return
      }
      if (event.method !== 'Page.javascriptDialogOpening') return
      // A headless page draws no dialog, so the person could neither see nor
      // answer one, and the page waits for it. A message is accepted, and a
      // question is answered no.
      for (const screen of screens.values())
        if (screen.hand?.id === event.sessionId) {
          const accept = event.params.type === 'alert' || event.params.type === 'beforeunload'
          void shared
            ?.now()
            ?.send('Page.handleJavaScriptDialog', { accept }, event.sessionId)
            .catch(() => undefined)
        }
    },
  }
  const pictured = (frames: Frames, event: CdpEvent & { sessionId: string }): void => {
    if (event.method !== 'Page.screencastFrame') return
    const { data, metadata, sessionId } = event.params as {
      data: string
      sessionId: number
      metadata: { deviceWidth: number; deviceHeight: number }
    }
    // Chrome is told at once, so that it never drops the last picture of a page that then stands still.
    void shared
      ?.now()
      ?.send('Page.screencastFrameAck', { sessionId }, event.sessionId)
      .catch(() => undefined)
    frames.newest = {
      seq: ++sequence,
      jpeg: data,
      width: Math.round(metadata.deviceWidth),
      height: Math.round(metadata.deviceHeight),
    }
    sendNewest(frames)
  }
  const shared = deps.browser?.(events) ?? null

  // ── Control ────────────────────────────────────────────────────────────────

  /** Have a frame draw its drop-down lists in the page, until the person's hand leaves it. */
  const showDropDowns = async (browser: Browser, hand: Hand, session: string, frameId: string): Promise<void> => {
    try {
      const made = await browser.send('CSS.createStyleSheet', { frameId, force: true }, session)
      const styleSheetId = made.styleSheetId as string
      hand.styles.push(styleSheetId)
      await browser.send('CSS.setStyleSheetText', { styleSheetId, text: DROP_DOWNS_IN_PAGE }, session)
    } catch {
      // The frame went, or another process runs it: its lists stay as they were.
    }
  }
  const layHand = async (browser: Browser, hand: Hand): Promise<string> => {
    const session = await attach(browser, hand.page)
    // Known before the rest, which a dialog would hold up until it is answered.
    hand.id = session
    try {
      await browser.send('DOM.enable', {}, session)
      await browser.send('CSS.enable', {}, session)
      type Tree = { frame: { id: string }; childFrames?: Tree[] }
      const idsIn = (tree: Tree): string[] => [tree.frame.id, ...(tree.childFrames ?? []).flatMap(idsIn)]
      const { frameTree } = await browser.send('Page.getFrameTree', {}, session)
      await Promise.all(idsIn(frameTree as Tree).map((frame) => showDropDowns(browser, hand, session, frame)))
    } catch {
      // The person can still act on the page.
    }
    return session
  }
  /** The session that the person's input goes through, on the page that is shown. */
  const handOn = (screen: Screen, browser: Browser, page: string): Hand => {
    if (screen.hand?.page === page) return screen.hand
    dropHand(screen)
    const hand: Hand = { page, session: Promise.resolve(''), id: null, mapper: createInputMapper(), styles: [] }
    hand.session = layHand(browser, hand)
    hand.session.catch(() => {
      if (screen.hand === hand) screen.hand = null
    })
    screen.hand = hand
    return hand
  }
  function dropHand(screen: Screen): void {
    const hand = screen.hand
    screen.hand = null
    if (!hand) return
    hand.session.then(
      (session) => {
        for (const { method, params } of hand.mapper.letGo())
          void shared
            ?.now()
            ?.send(method, params, session)
            .catch(() => undefined)
        // The page looks as it did before, for the agent.
        for (const styleSheetId of hand.styles)
          void shared
            ?.now()
            ?.send('CSS.setStyleSheetText', { styleSheetId, text: '' }, session)
            .catch(() => undefined)
        detach(session)
      },
      () => undefined,
    )
  }
  const release = (resident: string, screen: Screen): void => {
    screen.control = null
    dropHand(screen)
    tell(resident)
  }

  const answerFor = async <R>(resident: string, work: () => Promise<ResidentAnswer<R>> | ResidentAnswer<R>) => {
    if (!deps.known(resident)) return refused('not_found', words.noSuchAgent)
    try {
      return await work()
    } catch (error) {
      return refused('unavailable', words.browserDidNotStart(reasonOf(error)))
    }
  }
  const viewed = (resident: string, connectionId: string): ResidentAnswer<ComputerView> => ({
    ok: true,
    result: viewOf(resident, connectionId),
  })
  const navigateTo = async (browser: Browser, session: string, to: ComputerDestination): Promise<void> => {
    if ('url' in to) return void (await browser.send('Page.navigate', { url: to.url }, session))
    if (to.go === 'reload') return void (await browser.send('Page.reload', {}, session))
    const history = (await browser.send('Page.getNavigationHistory', {}, session)) as {
      currentIndex: number
      entries: Array<{ id: number }>
    }
    const entry = history.entries[history.currentIndex + (to.go === 'back' ? -1 : 1)]
    if (entry) await browser.send('Page.navigateToHistoryEntry', { entryId: entry.id }, session)
  }

  return {
    view: (resident, { connectionId }) => answerFor(resident, () => viewed(resident, connectionId)),
    take: (resident, { connectionId }) =>
      answerFor(resident, () => {
        if (!shared) return refused('unavailable', words.noBrowser)
        const screen = screenOf(resident)
        if (screen.control && screen.control !== connectionId) return refused('conflict', words.someoneElseHasControl)
        screen.control = connectionId
        // At once, so that a page whose lists change size does so before the person aims at one.
        const browser = shared.now()
        if (browser && screen.page) handOn(screen, browser, screen.page)
        tell(resident)
        return viewed(resident, connectionId)
      }),
    handBack: (resident, { connectionId }) =>
      answerFor(resident, () => {
        const screen = screenOf(resident)
        if (screen.control && screen.control !== connectionId) return refused('conflict', words.someoneElseHasControl)
        const help = screen.help
        screen.help = null
        release(resident, screen)
        help?.end('handed-back')
        return viewed(resident, connectionId)
      }),
    input: (resident, events, { connectionId }) =>
      answerFor(resident, () => {
        const screen = screenOf(resident)
        if (screen.control !== connectionId) return refused('conflict', words.takeControlFirst)
        // In the order that they came. Chrome hands keys to the page by a shorter way than the mouse, so a key that
        // is sent right after a click arrives before it, in a field that has no focus yet. So each press, release
        // and key is waited for, though not for long, as a page may be stuck. Moves and scrolls are not.
        const sent = screen.inputs.then(async () => {
          const browser = shared?.now()
          if (!browser || !screen.page || screen.control !== connectionId) return
          const hand = handOn(screen, browser, screen.page)
          const session = await hand.session
          if (screen.hand !== hand) return
          for (const event of events)
            for (const { method, params } of hand.mapper.commandsOf(event)) {
              const taken = browser.send(method, params, session).catch(() => undefined)
              if (params.type !== 'mouseMoved' && params.type !== 'mouseWheel')
                await Promise.race([taken, new Promise((resolve) => setTimeout(resolve, INPUT_LIMIT_MS))])
            }
        })
        screen.inputs = sent.catch(() => undefined)
        return sent.then(
          () => ({ ok: true as const, result: {} }),
          // The page went as the input was on its way to it.
          () => ({ ok: true as const, result: {} }),
        )
      }),
    navigate: (resident, to, { connectionId }) =>
      answerFor(resident, async () => {
        if (!shared) return refused('unavailable', words.noBrowser)
        const screen = screenOf(resident)
        if (screen.control !== connectionId) return refused('conflict', words.takeControlFirst)
        const browser = await withTab(resident)
        if (screen.control !== connectionId || !screen.page) return refused('conflict', words.takeControlFirst)
        const session = await handOn(screen, browser, screen.page).session
        await navigateTo(browser, session, to)
        await browser.settled()
        return viewed(resident, connectionId)
      }),
    frameSeen(resident, seq, { connectionId }) {
      for (const frames of screens.get(resident)?.frames ?? []) {
        if (frames.connectionId !== connectionId || frames.sent !== seq) continue
        frames.sent = null
        sendNewest(frames)
      }
    },
    async close() {
      await shared?.close()
      return { ok: true, result: {} }
    },
    followView(resident, { connectionId }, deliver) {
      const screen = screenOf(resident)
      const view = viewOf(resident, connectionId)
      const viewer = { connectionId, deliver, shown: JSON.stringify(view) }
      screen.viewers.add(viewer)
      deliver(view)
      return () => void screen.viewers.delete(viewer)
    },
    followFrames({ resident, maxWidth }, { connectionId }, deliver) {
      const screen = screenOf(resident)
      const frames: Frames = {
        resident,
        connectionId,
        maxWidth,
        deliver,
        page: null,
        session: null,
        newest: null,
        sent: null,
        stopped: false,
      }
      screen.frames.add(frames)
      void point(frames, screen.page)
      return () => {
        frames.stopped = true
        screen.frames.delete(frames)
        void point(frames, null)
      }
    },
    connectionClosed(connectionId) {
      // What the agent asked for stays asked: a phone that lost its signal has not finished signing in.
      for (const [resident, screen] of screens) if (screen.control === connectionId) release(resident, screen)
    },
    async begin(resident) {
      if (!shared) return { ok: false, message: words.noBrowser }
      const screen = screenOf(resident)
      if (screen.control) return { ok: false, message: words.personHasControl }
      const browser = await withTab(resident)
      // The person took control while the browser started.
      if (screen.control) return { ok: false, message: words.personHasControl }
      return { ok: true, env: browser.envOf(resident) }
    },
    end(resident) {
      const browser = shared?.now()
      if (!browser || !screens.has(resident)) return
      inTurn(screenOf(resident), () => follow(resident, browser)).catch(() => undefined)
    },
    askForHelp(resident, reason, { signal, limitMs = HELP_LIMIT_MS } = {}) {
      const screen = screenOf(resident)
      if (screen.help) return Promise.resolve('already-asked')
      if (signal?.aborted) return Promise.resolve('cancelled')
      return new Promise((resolve) => {
        const end = (outcome: HelpOutcome) => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', cancelled)
          if (screen.help === help) {
            screen.help = null
            tell(resident)
          }
          resolve(outcome)
        }
        const help = { reason, since: now(), end }
        const cancelled = () => end('cancelled')
        const timer = setTimeout(() => end('timed-out'), limitMs)
        signal?.addEventListener('abort', cancelled, { once: true })
        screen.help = help
        tell(resident)
      })
    },
    async forget(resident) {
      const screen = screens.get(resident)
      if (!screen) return
      screen.help?.end('cancelled')
      release(resident, screen)
      // After whatever is being done to its tab.
      await inTurn(screen, async () => {
        const browser = shared?.now()
        if (!browser) return
        await browser.endSession(resident)
        const pages = [...owners].filter(([, owner]) => owner === resident).map(([page]) => page)
        await Promise.all(
          pages.map((targetId) => browser.send('Target.closeTarget', { targetId }).catch(() => undefined)),
        )
      })
      showPage(resident, null)
      // Whoever still watches keeps its subscription, which says nothing more.
      if (screen.viewers.size === 0 && screen.frames.size === 0) screens.delete(resident)
    },
    busy: () => [...screens.values()].some((screen) => screen.control || screen.help || screen.frames.size > 0),
  }
}
