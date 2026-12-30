// The window's side of one extension frame's bridge. The frame speaks the
// envelope (`{ se: 1, kind, … }`, shared/extension-frames.ts) over
// postMessage; this hears only the frame's own window, holds every message to
// the frame's budget, and:
//
// - answers `ready` with `hello`: the theme, the workspace a panel was
//   opened in and what it was opened with (`args`), after which the bootstrap
//   mounts the extension's entry; a panel opened again with a new argument
//   hears it as `open`;
// - passes each host call to the window's Studio (`extension.call`), where the
//   host's gate checks it as the extension and as this window's connection;
//   a client method the Studio admitted (a toast, a drafted chat, opening a
//   door) is then carried out here;
// - sends the theme again when the window's changes, and the extension's
//   worker events as `push`;
// - keeps a door's list in the sidebar (`nav.set`, `nav.select`), for a door
//   that declares `"sidebar": true`, and tells the frame what the person did
//   with it (`nav.select`, `nav.create`, `nav.menu`) once it was greeted;
// - reports when the surface said it was ready, and its first paint;
// - lets only a surface that the person can see, and has just pressed, move
//   them to another chat or file (`tabs.focus`) or put a quote in a chat's
//   message box (`chat.quote`), and lets only a surface that
//   the person has just pressed open a web address in their browser
//   (`links.open`), so a panel cannot pull them around on a timer. A frame is
//   admitted once, and then not again for a second: the window cannot see a
//   press inside the frame, only that the person activated it a moment ago.
//   A link is opened through the extension opener, which asks the person
//   first (extensionOpener.ts).
//
// The frame is told apart by its window object alone, never by anything it
// says about itself.

import { copy } from '../../../shared/copy'
import { errorMessage } from '../../../shared/errors'
import type { ModuleFocusTabInput } from './workspace-tabs'
import type { SurfaceChatQuoted, SurfaceChatShown } from '../../../../packages/surface-reader/src/session'
import type { JsonValue } from '../../../../packages/extension-sdk/src/json-value'
import { extensionFrameMethod } from '../../../../packages/extension-sdk/src/services'
import type { StudioExtensionCallAnswer } from '../../../../packages/studio-protocol/src/public'
import { EXTENSION_EDITOR_TEXT_MAX_BYTES } from '../../../../packages/extension-sdk/src/custom-editors'
import {
  DOOR_NAV_MAX_BYTES,
  doorNavProblem,
  doorNavSelectProblem,
  normalizeDoorNav,
  type ExtensionDoorNav,
  type ExtensionDoorNavEventName,
  type ExtensionDoorNavEvents,
} from '../../../../packages/extension-sdk/src/door-nav'
import {
  EXTENSION_EDITOR_APPLY_EDIT,
  EXTENSION_FRAME_EVENTS,
  EXTENSION_FRAME_PRESS_COOLDOWN_MS,
  EXTENSION_FRAME_PROTOCOL,
  createExtensionFrameBudget,
  isExtensionFrameWebLink,
  extensionFrameMessageBytes,
  type ExtensionFrameTheme,
} from '../../../shared/extension-frames'

/** What a client method does in this window, once the Studio admitted it. */
export type ExtensionFrameClient = {
  toast(params: Record<string, unknown>): void
  chatDraft(params: Record<string, unknown>): Promise<unknown>
  openDoor(id: string): boolean
  focusTab(input: ModuleFocusTabInput): boolean | Promise<boolean>
  /** Bring a chat to the front at one of its items. */
  showChatItem(input: { workspaceId: string; id: string; item: string }): Promise<SurfaceChatShown>
  /** Bring a chat to the front with a quote in its message box, unsent. */
  quoteInChat(input: { workspaceId: string; id: string; text: string }): Promise<SurfaceChatQuoted>
  /** Open a web address in the person's browser, once they agreed. Answers whether it opened. */
  openLink(url: string): Promise<boolean>
  /**
   * The door's list in the sidebar, for a door that declares `"sidebar": true`;
   * absent for every other surface, which is refused `nav.set` and `nav.select`.
   * It is handed a list that was checked already.
   */
  nav?: { set(nav: ExtensionDoorNav): void; select(id: string | null): void }
  /**
   * Follow one of Studio's events for the frame, once the Studio admitted it:
   * its Studio's stream, held there to the extension and this window's grant,
   * or the window's own (the editor's typography). Returns the stop.
   */
  followStudioEvent(event: string, deliver: (payload: unknown) => void): () => void
}

/**
 * A custom editor's document, kept by the window (extension-editor-session.ts):
 * the frame's edits are answered here and never reach the Studio.
 */
export type ExtensionFrameDocumentChannel = {
  applyEdit(params: unknown): { ok: true } | { ok: false; code: string; message: string; document?: unknown }
  /** The frame answered a flush. */
  flushed(id: number, ok: boolean): void
  /** The person pressed Cmd/Ctrl+S inside the frame. */
  save(): void
}

export type ExtensionFrameHostOptions = {
  /** The frame's window: a message from any other source is not the frame's. */
  source: () => MessageEventSource | null
  /** Post to the frame. */
  post: (message: unknown) => void
  /** The workspace a panel or custom editor was opened in. */
  workspaceId?: string
  /** What a panel was opened with and has not been handed yet, taken when `hello` is sent; undefined for none. */
  args?: () => JsonValue | undefined
  /** A custom editor's document; absent for every other surface. */
  document?: ExtensionFrameDocumentChannel
  /** Studio's language, handed to the frame with `hello`. Default: the window's. */
  locale?: () => string
  /** Which client this window is: a desktop window (local or paired) or the web client. */
  clientKind?: 'desktop' | 'web'
  /** The frame's bootstrap is listening and was sent `hello`: a custom editor is handed its document now. */
  onFrameReady?: () => void
  /**
   * Whether the person can see the surface now (`frameShownToPerson`). Only a
   * surface in sight may bring another chat or file to the front
   * (`tabs.focus`). Without it, the surface is taken to be out of sight.
   */
  shown?: () => boolean
  /**
   * Whether the person's own gesture went to this frame just now: the window
   * has transient user activation, and keyboard focus is in the frame, which
   * only a gesture toward it puts there (extension-frame-focus.ts). A frame
   * needs this for `tabs.focus` and `links.open`. Without it, the frame has
   * no such gesture.
   */
  activated?: () => boolean
  call: (method: string, params: unknown) => Promise<StudioExtensionCallAnswer>
  client: ExtensionFrameClient
  theme: () => ExtensionFrameTheme
  onReady: (atEpochMs: number) => void
  onPaint: (atEpochMs: number) => void
  onFailed: (message: string) => void
  /** The frame's document is unloading: whatever loads next must not inherit the bridge. */
  onLeaving?: () => void
  now?: () => number
}

export type ExtensionFrameHost = {
  receive(event: MessageEvent): void
  /** Hand a custom editor its document. */
  sendDocument(document: unknown): void
  /** Ask a custom editor to hand over what it holds back before a save. */
  requestFlush(id: number): void
  sendTheme(): void
  push(topic: string, payload?: unknown): void
  /**
   * Tell a door what the person did with its list in the sidebar. Before the
   * frame was greeted it is held, and sent just after `hello`.
   */
  nav<E extends ExtensionDoorNavEventName>(event: E, payload: ExtensionDoorNavEvents[E]): void
  /**
   * The panel was opened again with a new argument: told as `open` once the
   * frame was sent `hello`. Answers whether it was told; before `hello` it is
   * not, and is left for `hello`, which reads `args` when it is sent.
   */
  open(args: JsonValue): boolean
  dispose(): void
}

const RETRYABLE = new Set(['rate_limited', 'unavailable', 'timeout'])

type Envelope = {
  kind?: unknown
  id?: unknown
  method?: unknown
  params?: unknown
  event?: unknown
  payload?: unknown
}

export function createExtensionFrameHost(options: ExtensionFrameHostOptions): ExtensionFrameHost {
  const budget = createExtensionFrameBudget()
  // A custom editor's edits are whole documents: up to the document's size,
  // on a budget of their own so typing never starves the frame's calls.
  const editBudget = createExtensionFrameBudget({ maxBytes: EXTENSION_EDITOR_TEXT_MAX_BYTES + 4096 })
  // A door's whole list is one message, so it may be larger than the rest, on a budget of its own.
  const navBudget = createExtensionFrameBudget({ maxBytes: DOOR_NAV_MAX_BYTES + 4096 })
  const now = options.now ?? Date.now
  // The calls waiting for the Studio, and those of them the frame gave up on:
  // a cancel counts only for a call still waiting, and both forget an id once
  // it is answered.
  const waiting = new Set<number>()
  const cancelled = new Set<number>()
  let alive = true
  // When the frame last used a press: it brought a tab to the front or opened a link.
  let lastPressUsedAt: number | null = null
  // One `tabs.focus`, `chat.quote` or `links.open` for the person's activation: an
  // activation while the frame has the keyboard, and not again within the
  // cooldown, so one press cannot become a run of them.
  const admitPress = (): boolean => {
    if (options.activated?.() !== true) return false
    const at = now()
    if (lastPressUsedAt !== null && at - lastPressUsedAt < EXTENSION_FRAME_PRESS_COOLDOWN_MS) return false
    lastPressUsedAt = at
    return true
  }
  // `hello` went out: a later argument is the frame's to hear as `open`.
  let greeted = false
  // What the person did with a door's list before `hello` went out.
  const heldNav: Array<{ event: ExtensionDoorNavEventName; payload: unknown }> = []

  const post = (message: Record<string, unknown>) => {
    if (alive) options.post({ se: EXTENSION_FRAME_PROTOCOL, ...message })
  }
  const answer = (
    id: number,
    outcome: { result: unknown } | { code: string; message: string; document?: unknown; retryAfterMs?: number },
  ) => {
    waiting.delete(id)
    if (cancelled.delete(id)) return
    if ('result' in outcome) post({ kind: 'res', id, result: outcome.result })
    else
      post({
        kind: 'res',
        id,
        error: {
          code: outcome.code,
          message: outcome.message.slice(0, 8192),
          retryable: RETRYABLE.has(outcome.code),
          ...(outcome.document === undefined ? {} : { document: outcome.document }),
          ...(outcome.retryAfterMs === undefined ? {} : { retryAfterMs: outcome.retryAfterMs }),
        },
      })
  }

  // Studio's events the frame follows, each with its stop.
  const followed = new Map<string, () => void>()

  async function carryOut(method: string, params: unknown): Promise<unknown> {
    const given = (params ?? {}) as Record<string, unknown>
    if (method === 'toast') {
      options.client.toast(given)
      return { ok: true }
    }
    if (method === 'chat.draft') return options.client.chatDraft(given)
    if (method === 'doors.open') return { opened: typeof given.id === 'string' && options.client.openDoor(given.id) }
    // The address was checked, and the press admitted, before the Studio was asked (`request`).
    if (method === 'links.open') return { opened: await options.client.openLink(given.url as string) }
    if (method === 'nav.set' || method === 'nav.select') {
      const nav = options.client.nav
      if (!nav) throw new Error(copy.modules.extensionFrameHost.navIsForASidebarDoor(method))
      const problem = method === 'nav.set' ? doorNavProblem(params) : doorNavSelectProblem(params)
      if (problem) throw new Error(problem)
      if (method === 'nav.set') nav.set(normalizeDoorNav(params as ExtensionDoorNav))
      else nav.select(given.id as string | null)
      return { ok: true }
    }
    if (method === 'events.subscribe') {
      const event = given.event
      if (typeof event !== 'string') throw new Error(copy.modules.extensionFrameHost.eventsSubscribeTakesAnEvent)
      // Once per event: more listeners in the frame share it.
      if (!followed.has(event))
        followed.set(
          event,
          options.client.followStudioEvent(event, (payload) =>
            post({ kind: 'evt', event: EXTENSION_FRAME_EVENTS.studio, payload: { event, payload } }),
          ),
        )
      return { ok: true }
    }
    if (method === 'tabs.focus') {
      const { workspaceId, kind, id, line, column, item } = given
      if (typeof workspaceId !== 'string' || (kind !== 'chat' && kind !== 'file') || typeof id !== 'string')
        throw new Error(copy.modules.extensionFrameHost.tabsFocusTakesAWorkspaceId)
      const position = (value: unknown) =>
        value === undefined || (Number.isSafeInteger(value) && (value as number) >= 1)
      if (!position(line) || !position(column)) throw new Error(copy.modules.extensionFrameHost.focusPositionNotWhole)
      if (kind === 'chat' && (line !== undefined || column !== undefined))
        throw new Error(copy.modules.extensionFrameHost.focusPositionForChat)
      if (column !== undefined && line === undefined)
        throw new Error(copy.modules.extensionFrameHost.focusColumnWithoutLine)
      if (item !== undefined && (typeof item !== 'string' || item.length === 0 || item.length > 256))
        throw new Error(copy.modules.extensionFrameHost.focusItemNotText)
      if (item !== undefined && kind !== 'chat') throw new Error(copy.modules.extensionFrameHost.focusItemForFile)
      // Bringing a chat forward closes an open door or Settings, so only a
      // surface the person is looking at may do it. A panel in a hidden tab,
      // a door that is not open, or a minimized window answers false
      // and moves nothing.
      if (options.shown?.() !== true) return { focused: false }
      if (item !== undefined) {
        const shown = await options.client.showChatItem({ workspaceId, id, item })
        return shown === false ? { focused: false } : { focused: true, found: shown === true }
      }
      return {
        focused: await options.client.focusTab({
          workspaceId,
          kind,
          id,
          ...(line === undefined ? {} : { line: line as number }),
          ...(column === undefined ? {} : { column: column as number }),
        }),
      }
    }
    if (method === 'chat.quote') {
      const { workspaceId, id, text } = given
      if (typeof workspaceId !== 'string' || typeof id !== 'string' || typeof text !== 'string' || !text.trim())
        throw new Error(copy.modules.extensionFrameHost.quoteTakesAText)
      if (options.shown?.() !== true) return { quoted: false }
      const quoted = await options.client.quoteInChat({ workspaceId, id, text })
      if (quoted === 'too-long') throw new Error(copy.modules.extensionFrameHost.quoteTooLong)
      return { quoted }
    }
    throw new Error(copy.modules.extensionFrameHost.isNotCarriedOutIn(method))
  }

  async function request(id: number, method: string, params: unknown): Promise<void> {
    // Moving the person to another chat or file, or out to their browser, is
    // theirs to ask for, so it needs a press (`admitPress`). An address that
    // is not a web address is refused first, so it does not use the press.
    if (method === 'tabs.focus' && !admitPress())
      return answer(id, { code: 'not_permitted', message: copy.modules.extensionFrameHost.focusNeedsAPress })
    if (method === 'chat.quote' && !admitPress())
      return answer(id, { code: 'not_permitted', message: copy.modules.extensionFrameHost.quoteNeedsAPress })
    if (method === 'links.open') {
      const url = params !== null && typeof params === 'object' ? (params as { url?: unknown }).url : undefined
      if (!isExtensionFrameWebLink(url))
        return answer(id, {
          code: 'invalid_params',
          message: copy.modules.extensionFrameHost.linksOpenTakesAWebAddress,
        })
      if (!admitPress())
        return answer(id, { code: 'not_permitted', message: copy.modules.extensionFrameHost.linkNeedsAPress })
    }
    const answered = await options.call(method, params)
    if (!answered.ok) return answer(id, { code: answered.code, message: answered.message })
    if (extensionFrameMethod(method)?.runs !== 'client') return answer(id, { result: answered.result })
    try {
      answer(id, { result: await carryOut(method, params) })
    } catch (error) {
      answer(id, { code: 'invalid_params', message: errorMessage(error) })
    }
  }

  // Followed events end with the surface; calls still waiting are answered into nothing.
  function stop(): void {
    for (const unfollow of followed.values()) unfollow()
    followed.clear()
  }

  const epoch = (payload: unknown): number | null => {
    const at = (payload as { at?: unknown } | null)?.at
    return typeof at === 'number' && Number.isFinite(at) ? at : null
  }

  return {
    receive(event) {
      if (!alive || event.source === null) return
      if (event.source !== options.source()) return
      const message = event.data as Envelope & { se?: unknown }
      if (!message || typeof message !== 'object' || message.se !== EXTENSION_FRAME_PROTOCOL) return
      const id = Number.isSafeInteger(message.id) ? (message.id as number) : null
      const edit = message.kind === 'req' && message.method === EXTENSION_EDITOR_APPLY_EDIT
      const navList = message.kind === 'req' && message.method === 'nav.set'
      const refused = edit
        ? editBudget.admit(now(), extensionFrameMessageBytes(message, EXTENSION_EDITOR_TEXT_MAX_BYTES + 4096))
        : navList
          ? navBudget.admit(now(), extensionFrameMessageBytes(message, DOOR_NAV_MAX_BYTES + 4096))
          : budget.admit(now(), extensionFrameMessageBytes(message))
      if (refused) {
        if (message.kind === 'req' && id !== null)
          answer(id, {
            code: refused,
            message:
              refused === 'too_large'
                ? edit
                  ? copy.modules.extensionFrameHost.documentTooLarge
                  : navList
                    ? copy.modules.extensionFrameHost.navListTooLarge
                    : copy.modules.extensionFrameHost.messageTooLarge
                : copy.modules.extensionFrameHost.tooManyMessages,
          })
        return
      }
      if (edit && id !== null) {
        // Answered by the window's document session alone, at once.
        const answered = options.document
          ? options.document.applyEdit(message.params)
          : { ok: false as const, code: 'unknown_method', message: copy.modules.extensionFrameHost.onlyCustomEditor }
        answer(id, answered.ok ? { result: null } : answered)
      } else if (message.kind === 'req' && id !== null && typeof message.method === 'string') {
        waiting.add(id)
        void request(id, message.method, message.params).catch((error: unknown) =>
          answer(id, { code: 'unavailable', message: errorMessage(error) }),
        )
      } else if (message.kind === 'cancel' && id !== null) {
        if (waiting.has(id)) cancelled.add(id)
      } else if (message.kind === 'evt') {
        if (message.event === EXTENSION_FRAME_EVENTS.ready) {
          const args = options.args?.()
          post({
            kind: 'evt',
            event: EXTENSION_FRAME_EVENTS.hello,
            payload: {
              theme: options.theme(),
              locale: options.locale?.() ?? navigator.language,
              client: options.clientKind ?? 'desktop',
              ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
              ...(args !== undefined ? { args } : {}),
            },
          })
          greeted = true
          for (const held of heldNav.splice(0)) post({ kind: 'evt', event: held.event, payload: held.payload })
          options.onFrameReady?.()
        } else if (message.event === EXTENSION_FRAME_EVENTS.surfaceReady) {
          const at = epoch(message.payload)
          if (at !== null) options.onReady(at)
        } else if (message.event === EXTENSION_FRAME_EVENTS.paint) {
          const at = epoch(message.payload)
          if (at !== null) options.onPaint(at)
        } else if (message.event === EXTENSION_FRAME_EVENTS.documentFlushed) {
          const flushed = message.payload as { id?: unknown; ok?: unknown } | null
          if (typeof flushed?.id === 'number') options.document?.flushed(flushed.id, flushed.ok === true)
        } else if (message.event === EXTENSION_FRAME_EVENTS.documentSave) {
          options.document?.save()
        } else if (message.event === EXTENSION_FRAME_EVENTS.leaving) {
          alive = false
          options.onLeaving?.()
        } else if (message.event === EXTENSION_FRAME_EVENTS.failed) {
          const words = (message.payload as { message?: unknown } | null)?.message
          options.onFailed(
            typeof words === 'string' ? words.slice(0, 500) : copy.modules.extensionFrameHost.theExtensionCouldNotDraw,
          )
        }
      }
    },
    sendDocument(document) {
      post({ kind: 'evt', event: EXTENSION_FRAME_EVENTS.document, payload: document })
    },
    requestFlush(id) {
      post({ kind: 'evt', event: EXTENSION_FRAME_EVENTS.documentFlush, payload: { id } })
    },
    sendTheme() {
      post({ kind: 'evt', event: EXTENSION_FRAME_EVENTS.theme, payload: options.theme() })
    },
    nav(event, payload) {
      if (!alive) return
      if (greeted) return post({ kind: 'evt', event, payload })
      if (heldNav.length >= 16) heldNav.shift()
      heldNav.push({ event, payload })
    },
    open(args) {
      if (!greeted || !alive) return false
      post({ kind: 'evt', event: EXTENSION_FRAME_EVENTS.open, payload: { args } })
      return true
    },
    push(topic, payload) {
      post({
        kind: 'evt',
        event: EXTENSION_FRAME_EVENTS.push,
        payload: payload === undefined ? { topic } : { topic, payload },
      })
    },
    dispose() {
      alive = false
      stop()
    },
  }
}

/** The part of an element that `frameShownToPerson` reads. */
export type ShownElement = Pick<Element, 'isConnected' | 'closest' | 'getBoundingClientRect'> & {
  ownerDocument: Pick<Document, 'visibilityState'>
  checkVisibility?: (options?: Record<string, boolean>) => boolean
}

/**
 * Whether the person can see a surface's element now: its window is on
 * screen, and the element is in the page, has a size, and is not in a hidden
 * or inert layer. A workspace that is not in front is `invisible`, a pane tab
 * that is not selected is `invisible` or not mounted, a closed pane is zero
 * wide, and the workspaces under an open door are `inert`.
 */
export function frameShownToPerson(element: ShownElement | null | undefined): boolean {
  if (!element?.isConnected) return false
  if (element.ownerDocument.visibilityState !== 'visible') return false
  if (element.closest('[inert], [aria-hidden="true"]')) return false
  const box = element.getBoundingClientRect()
  if (box.width <= 0 || box.height <= 0) return false
  // `display: none`, `visibility: hidden` and `content-visibility: hidden`
  // on the element or above it. Chromium has had this since 105.
  return element.checkVisibility?.({ visibilityProperty: true, checkVisibilityCSS: true }) ?? true
}

/** The window's theme as a frame is drawn in it: light or dark, and each token's value now. */
export function readWindowFrameTheme(
  tokens: readonly string[],
  root: HTMLElement = document.documentElement,
): ExtensionFrameTheme {
  const style = getComputedStyle(root)
  const values: Record<string, string> = {}
  for (const token of tokens) {
    const value = style.getPropertyValue(token).trim()
    if (value) values[token] = value
  }
  return { colorScheme: root.getAttribute('data-mode') === 'light' ? 'light' : 'dark', tokens: values }
}
