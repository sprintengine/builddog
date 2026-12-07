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
// - reports when the surface said it was ready, and its first paint;
// - keeps a components panel's timers (`timer`, answered with `wake`, or
//   dropped on `clear`): its frame is not drawn, and the browser runs an
//   undrawn frame's own timers about once a second;
// - gives a components panel's persisted writes (`atoms.write`) a lane of
//   their own, bigger than a call's;
// - lets only a surface that the person can see, and has just pressed, move
//   them to another chat or file (`tabs.focus`), so a panel cannot pull them
//   around on a timer. A components panel spends the press itself. A frame
//   that draws itself is admitted once, and then not again for a second, as a
//   sealed visual's link is: the window cannot see a press inside the frame,
//   only that the person activated it a moment ago.
//
// The frame is told apart by its window object alone, never by anything it
// says about itself.

import { copy } from '../../../shared/copy'
import { LINK_OPEN_COOLDOWN_MS } from '../lib/visual/sealedVisualMessages'
import type { ModuleFocusTabInput } from './workspace-tabs'
import type { JsonValue } from '../../../../packages/extension-sdk/src/json-value'
import { extensionFrameMethod } from '../../../../packages/extension-sdk/src/services'
import type { StudioExtensionCallAnswer } from '../../../../packages/studio-protocol/src/public'
import { EXTENSION_EDITOR_TEXT_MAX_BYTES } from '../../../../packages/extension-sdk/src/custom-editors'
import {
  COMPONENT_ATOMS_LANE,
  COMPONENT_LANE_RETRY_MS,
  COMPONENT_MESSAGES,
  COMPONENT_RENDER_LANE,
} from '../../../../packages/extension-sdk/src/components/messages'
import {
  COMPONENT_FRAME_MAX_TIMERS,
  EXTENSION_EDITOR_APPLY_EDIT,
  EXTENSION_FRAME_EVENTS,
  EXTENSION_FRAME_PROTOCOL,
  createExtensionFrameBudget,
  extensionFrameMessageBytes,
  type ExtensionFrameTheme,
} from '../../../shared/extension-frames'

/** What a client method does in this window, once the Studio admitted it. */
export type ExtensionFrameClient = {
  toast(params: Record<string, unknown>): void
  chatDraft(params: Record<string, unknown>): Promise<unknown>
  openDoor(id: string): boolean
  focusTab(input: ModuleFocusTabInput): boolean
  /**
   * Follow one of Studio's events for the frame, once the Studio admitted it:
   * its Studio's stream, held there to the extension and this window's grant,
   * or the window's own (the editor's typography). Returns the stop.
   */
  followStudioEvent(event: string, deliver: (payload: unknown) => void): () => void
  /**
   * Open a URL in this machine's system browser, asking the person first for
   * a web address; resolves whether it opened. Reached only by a components
   * panel's gesture (`shell.openExternal`).
   */
  openExternal(url: string): Promise<boolean>
}

/**
 * A components panel's side of the bridge: its runtime's `ui.*` events, and
 * the gestures a press on one of Studio's own controls grants it.
 */
export type ExtensionFrameComponentsChannel = {
  /**
   * One `ui.*` event from the guest. `refused` says the render lane refused
   * it (too large, or too many), so the host answers that render as refused.
   */
  receive(event: string, payload: unknown, refused?: 'too_large' | 'rate_limited'): void
  /** Spend the one gesture a recent press on a still control granted; false when there is none. */
  takeGesture(): boolean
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
  /** A components panel's runtime; absent for every surface that draws itself. */
  components?: ExtensionFrameComponentsChannel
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
   * that draws itself needs this for `tabs.focus`; a components panel spends
   * a press instead. Without it, the frame has no such gesture.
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
  /** Send a components panel's runtime one of its `ui.*` events. */
  sendComponents(event: string, payload: unknown): void
  sendTheme(): void
  push(topic: string, payload?: unknown): void
  /**
   * The panel was opened again with a new argument: told as `open` once the
   * frame was sent `hello`. Answers whether it was told; before `hello` it is
   * not, and is left for `hello`, which reads `args` when it is sent.
   */
  open(args: JsonValue): boolean
  dispose(): void
  /**
   * The surface closed: stop at once, but for up to `graceMs` still pass on
   * the writes (`atoms.write`, `storage.set`, `ui.retain`) its unloading
   * document sends, until it says it is leaving. Resolves once it stopped
   * listening for good.
   */
  close(graceMs: number): Promise<void>
}

/** The calls a closed surface's unloading document may still make: its last writes. */
const CLOSING_METHODS = new Set(['atoms.write', 'storage.set'])

const RETRYABLE = new Set(['rate_limited', 'unavailable', 'timeout'])

type Envelope = {
  kind?: unknown
  id?: unknown
  method?: unknown
  params?: unknown
  event?: unknown
  payload?: unknown
  ms?: unknown
}

export function createExtensionFrameHost(options: ExtensionFrameHostOptions): ExtensionFrameHost {
  const budget = createExtensionFrameBudget()
  // A custom editor's edits are whole documents: up to the document's size,
  // on a budget of their own so typing never starves the frame's calls.
  const editBudget = createExtensionFrameBudget({ maxBytes: EXTENSION_EDITOR_TEXT_MAX_BYTES + 4096 })
  // A components panel's trees ride a lane of their own, bigger than a call and
  // apart from it, so a busy panel never starves its own host calls.
  const renderBudget = createExtensionFrameBudget(COMPONENT_RENDER_LANE)
  // Its persisted writes ride their own, so a large atom is stored and never starves the calls.
  const atomsBudget = createExtensionFrameBudget(COMPONENT_ATOMS_LANE)
  const now = options.now ?? Date.now
  // The calls waiting for the Studio, and those of them the frame gave up on:
  // a cancel counts only for a call still waiting, and both forget an id once
  // it is answered.
  const waiting = new Set<number>()
  const cancelled = new Set<number>()
  let alive = true
  // When a frame that draws itself last brought a tab to the front.
  let lastFocusedAt: number | null = null
  // One `tabs.focus` for the person's activation: in a components panel, the
  // press that it spends; in a frame that draws itself, an activation while
  // the frame has the keyboard, and not again within the cooldown, so one
  // press cannot become a run of them.
  const admitFocus = (): boolean => {
    if (options.components) return options.components.takeGesture()
    if (options.activated?.() !== true) return false
    const at = now()
    if (lastFocusedAt !== null && at - lastFocusedAt < LINK_OPEN_COOLDOWN_MS) return false
    lastFocusedAt = at
    return true
  }
  // `hello` went out: a later argument is the frame's to hear as `open`.
  let greeted = false
  // Closed, and waiting a moment for the unloading document's last writes.
  let closing: { finish: () => void } | null = null
  // The frame's window as last heard: a closed surface's frame is no longer in the page.
  let lastSource: MessageEventSource | null = null
  // A components panel's clock: the timers its undrawn frame asked the window
  // to keep, by the frame's id for each, so a cleared one gives its slot back.
  const timers = new Map<number, ReturnType<typeof setTimeout>>()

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
    if (method === 'shell.openExternal') {
      const url = typeof given.url === 'string' ? given.url : ''
      if (url.length > 2048 || !/^(https?:\/\/|mailto:)/iu.test(url))
        throw new Error('"shell.openExternal" opens an https:, http: or mailto: URL of at most 2048 characters.')
      return { opened: await options.client.openExternal(url) }
    }
    if (method === 'events.subscribe') {
      const event = given.event
      if (typeof event !== 'string') throw new Error('"events.subscribe" takes an event.')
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
      const { workspaceId, kind, id, line, column } = given
      if (typeof workspaceId !== 'string' || (kind !== 'chat' && kind !== 'file') || typeof id !== 'string')
        throw new Error('"tabs.focus" takes a workspaceId, a kind (chat or file) and an id.')
      const position = (value: unknown) =>
        value === undefined || (Number.isSafeInteger(value) && (value as number) >= 1)
      if (!position(line) || !position(column)) throw new Error(copy.modules.extensionFrameHost.focusPositionNotWhole)
      if (kind === 'chat' && (line !== undefined || column !== undefined))
        throw new Error(copy.modules.extensionFrameHost.focusPositionForChat)
      if (column !== undefined && line === undefined)
        throw new Error(copy.modules.extensionFrameHost.focusColumnWithoutLine)
      // Bringing a chat forward closes an open door or Settings, so only a
      // surface the person is looking at may do it. A panel in a hidden tab,
      // a door that is not open, or a minimized window answers false
      // and moves nothing.
      if (options.shown?.() !== true) return { focused: false }
      return {
        focused: options.client.focusTab({
          workspaceId,
          kind,
          id,
          ...(line === undefined ? {} : { line: line as number }),
          ...(column === undefined ? {} : { column: column as number }),
        }),
      }
    }
    throw new Error(`"${method}" is not carried out in a window.`)
  }

  async function request(id: number, method: string, params: unknown): Promise<void> {
    // Only a press on one of Studio's own controls that stood still grants
    // this, and only a components panel has such presses: a frame drawing
    // itself shares the window's activation, which any keystroke sets.
    if (method === 'shell.openExternal' && !options.components?.takeGesture())
      return answer(id, {
        code: 'not_permitted',
        message: copy.modules.extensionFrameHost.openingNeedsAPress,
      })
    // Moving the person to another chat or file is theirs to ask for, so it
    // needs a press as well (`admitFocus`).
    if (method === 'tabs.focus' && !admitFocus())
      return answer(id, { code: 'not_permitted', message: copy.modules.extensionFrameHost.focusNeedsAPress })
    const answered = await options.call(method, params)
    if (!answered.ok) return answer(id, { code: answered.code, message: answered.message })
    if (extensionFrameMethod(method)?.runs !== 'client') return answer(id, { result: answered.result })
    try {
      answer(id, { result: await carryOut(method, params) })
    } catch (error) {
      answer(id, { code: 'invalid_params', message: error instanceof Error ? error.message : String(error) })
    }
  }

  // Timers and followed events end with the surface; calls still waiting are answered into nothing.
  function stop(): void {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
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
      const source = options.source() ?? (closing ? lastSource : null)
      if (event.source !== source) return
      lastSource = source
      const message = event.data as Envelope & { se?: unknown }
      if (!message || typeof message !== 'object' || message.se !== EXTENSION_FRAME_PROTOCOL) return
      const id = Number.isSafeInteger(message.id) ? (message.id as number) : null
      if (closing) {
        const write =
          message.kind === 'req' && typeof message.method === 'string' && CLOSING_METHODS.has(message.method)
        const retained = message.kind === 'evt' && message.event === COMPONENT_MESSAGES.retain
        const leaving = message.kind === 'evt' && message.event === EXTENSION_FRAME_EVENTS.leaving
        if (leaving) return closing.finish()
        if (!write && !retained) return
      }
      const edit = message.kind === 'req' && message.method === EXTENSION_EDITOR_APPLY_EDIT
      if (
        options.components &&
        message.kind === 'evt' &&
        typeof message.event === 'string' &&
        message.event.startsWith('ui.')
      ) {
        const lane = renderBudget.admit(
          now(),
          extensionFrameMessageBytes(message, COMPONENT_RENDER_LANE.maxBytes, COMPONENT_RENDER_LANE),
        )
        options.components.receive(message.event, message.payload, lane ?? undefined)
        return
      }
      if (options.components && message.kind === 'timer') {
        const ms = message.ms
        if (id === null || id % 2 !== 1 || typeof ms !== 'number' || !(ms >= 0 && ms < 2 ** 31)) return
        // The same id again (an interval armed for its next turn) replaces the one it had.
        const before = timers.get(id)
        if (before !== undefined) clearTimeout(before)
        else if (timers.size >= COMPONENT_FRAME_MAX_TIMERS) return
        timers.set(
          id,
          setTimeout(() => {
            timers.delete(id)
            post({ kind: 'wake', id })
          }, ms),
        )
        return
      }
      if (options.components && message.kind === 'clear') {
        // Once: an id already woken, or never kept, has no slot to give back.
        const timer = id === null ? undefined : timers.get(id)
        if (timer === undefined) return
        clearTimeout(timer)
        timers.delete(id!)
        return
      }
      const atoms = Boolean(options.components) && message.kind === 'req' && message.method === 'atoms.write'
      const refused = edit
        ? editBudget.admit(now(), extensionFrameMessageBytes(message, EXTENSION_EDITOR_TEXT_MAX_BYTES + 4096))
        : atoms
          ? atomsBudget.admit(
              now(),
              extensionFrameMessageBytes(message, COMPONENT_ATOMS_LANE.maxBytes, COMPONENT_ATOMS_LANE),
            )
          : budget.admit(now(), extensionFrameMessageBytes(message))
      if (refused) {
        if (message.kind === 'req' && id !== null)
          answer(id, {
            code: refused,
            message:
              refused === 'too_large'
                ? edit
                  ? copy.modules.extensionFrameHost.documentTooLarge
                  : atoms
                    ? copy.modules.extensionFrameHost.persistedWriteTooLarge(COMPONENT_ATOMS_LANE.maxBytes / 1024)
                    : copy.modules.extensionFrameHost.messageTooLarge
                : copy.modules.extensionFrameHost.tooManyMessages,
            ...(refused === 'rate_limited' && atoms ? { retryAfterMs: COMPONENT_LANE_RETRY_MS } : {}),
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
          answer(id, { code: 'unavailable', message: error instanceof Error ? error.message : String(error) }),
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
          for (const timer of timers.values()) clearTimeout(timer)
          timers.clear()
          options.onLeaving?.()
        } else if (message.event === EXTENSION_FRAME_EVENTS.failed) {
          const words = (message.payload as { message?: unknown } | null)?.message
          options.onFailed(typeof words === 'string' ? words.slice(0, 500) : 'The extension could not draw this.')
        }
      }
    },
    sendDocument(document) {
      post({ kind: 'evt', event: EXTENSION_FRAME_EVENTS.document, payload: document })
    },
    requestFlush(id) {
      post({ kind: 'evt', event: EXTENSION_FRAME_EVENTS.documentFlush, payload: { id } })
    },
    sendComponents(event, payload) {
      post({ kind: 'evt', event, payload })
    },
    sendTheme() {
      post({ kind: 'evt', event: EXTENSION_FRAME_EVENTS.theme, payload: options.theme() })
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
      closing?.finish()
      stop()
    },
    close(graceMs) {
      if (!alive || closing) return Promise.resolve()
      // Asked, not waited on: the frame flushes and says `leaving`, or the grace ends it.
      post({ kind: 'evt', event: EXTENSION_FRAME_EVENTS.leave, payload: {} })
      stop()
      return new Promise<void>((resolve) => {
        const timer = setTimeout(() => closing?.finish(), Math.max(0, graceMs))
        closing = {
          finish: () => {
            clearTimeout(timer)
            closing = null
            alive = false
            resolve()
          },
        }
      })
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
