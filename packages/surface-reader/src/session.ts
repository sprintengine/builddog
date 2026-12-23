import type { StudioClient } from '../../client-runtime/src/public.js'
import {
  STUDIO_SURFACE_LIMITS,
  STUDIO_SURFACE_SECRETS_CAPABILITY,
  parseStudioSurfaceDown,
  studioUtf8Bytes,
  type StudioSurfacePanelRef,
  type StudioSurfacePush,
  type StudioSurfaceSecret,
  type StudioSurfaceUp,
} from '../../studio-protocol/src/public.js'
import {
  readSurfaceDoorNav,
  SURFACE_DOOR_NAV_SELECTED_PATH,
  type ExtensionDoorNav,
  type ExtensionDoorNavEventName,
  type ExtensionDoorNavEvents,
} from '../../extension-sdk/src/door-nav.js'
import type { SurfaceChatQuote, SurfaceChatTarget, SurfaceFileTarget } from './functions.js'
import { createSurfaceReader, type SurfaceDrawnNode, type SurfaceReader, type SurfaceView } from './reader.js'

// One surface panel as a client draws it, over the Studio that runs its
// extension: the `surfaces.panel` subscription, the surface reader that
// holds the panel, and the actions that go back up. Every client draws a
// surface panel through this, whatever its screen: a desktop window, a
// window paired to another machine, a browser tab and the phone alike. It
// holds no React and no words of its own; each client draws what it says,
// and hands it the sentences it shows in that client's words.
//
// Everything that comes down is hostile: an envelope is measured before
// anything reads it and read for its shape before the reader takes it. The
// Studio may end a viewer and make another under a new id (the panel started
// again, the client fell behind, the worker restarted, the connection came
// back); the first envelope under the new id is a snapshot, which the reader
// takes as a fresh start, and an envelope under a new id that is not one is
// refused. An action names the viewer of the newest envelope that was
// applied, so the Studio drops one from before a fresh start. A panel that
// stopped is tried again by subscribing afresh (`retry`).
//
// The same session draws a surface that a chat's agent drew in its chat
// (`createSurfaceSession` over the chat's own channel): only where its
// envelopes come from, where its presses go and its sentences differ.

/** What a surface panel session needs of a Studio client. */
export type SurfacePanelClient = Pick<StudioClient, 'subscribe' | 'request' | 'supports'>

/** What the client draws. */
export type SurfacePanelState = {
  /** The surface as a checked tree; null before the first snapshot. */
  view: SurfaceView | null
  /** Bumped whenever something drawn may have changed. */
  revision: number
  /** The viewer whose snapshot the reader holds: a new one starts the client's count of edits again. */
  run: string
  /** Why the panel cannot be drawn now, in one sentence; null while it can. */
  unavailable: string | null
  /** The newest refusal of one of this viewer's actions, in the panel's own words; null when none. */
  refused: string | null
  /** The edits that the tree draws ahead of the worker, by number, until it deals with them. */
  pendingEdits: readonly number[]
  /**
   * A surface door's navigation, which the client draws in its sidebar: the
   * list at `/nav` with this viewer's selection. Null while there is none, and
   * for a panel.
   */
  nav: ExtensionDoorNav | null
  /**
   * What each component instance of `view` was drawn from (reader.ts,
   * `drawn`), for the layer that merges one door from several servers.
   */
  drawn: ReadonlyMap<string, SurfaceDrawnNode>
  /** A fingerprint of the surface's layout (reader.ts, `layout`); empty before the first snapshot. */
  layout: string
}

export type SurfacePanelSession = {
  state(): SurfacePanelState
  subscribe(listener: () => void): () => void
  /** A press or an edit from the drawn tree, with the client's gesture grant for this press. */
  dispatch(callback: string, args: readonly unknown[], options?: { edit?: number; gesture?: boolean }): void
  /** Whether the Studio takes a SecretField's value now: one before that capability does not. */
  savesSecrets(): boolean
  /**
   * Save what the person typed in a SecretField, apart from every action. Once
   * the Studio has kept it, `callback` (the field's `onSaved`) is dispatched
   * with no argument: the panel hears that it was saved and never the value.
   */
  saveSecret(callback: string, secret: StudioSurfaceSecret): Promise<SurfaceSecretSaved>
  /**
   * The person used a surface door's navigation: a row (`nav.select`, which
   * also selects it here at once), the "New …" row or an item of a row's menu.
   * The worker hears it as an action of the same name.
   */
  navigate<E extends ExtensionDoorNavEventName>(event: E, payload: ExtensionDoorNavEvents[E]): void
  /** The panel was opened again with new `args`: sent now, or once the panel can be drawn. */
  reopen(args: unknown): void
  /** Subscribe afresh, with the newest args: the person's way back to a panel that stopped. */
  retry(): void
  close(): void
}

/** Whether a secret was kept; when it was not, the Studio's sentence for the person, or null when it gave none. */
export type SurfaceSecretSaved = { ok: true } | { ok: false; message: string | null }

/** The sentences that a session shows, in the client's own words. */
export type SurfacePanelWords = {
  /** An action that is too large to send. */
  actionTooLarge: string
  /** An envelope that is larger than a client draws. */
  tooLarge: string
  /** The subscription ended without saying why. */
  ended: string
  /** An envelope that could not be read. */
  unreadable: string
  /** A press that should have shown a chat, which the client could not show. */
  chatNotHere: string
  /** A press that named a place in a chat which the chat does not hold; the chat was still shown. */
  chatItemNotHere: string
  /** A press whose text is too long to put in a chat's message box as a quote. */
  quoteTooLong: string
  /** A press that should have shown a file, which the client could not show; nothing is said when absent. */
  fileNotHere?: string
}

/** Where a surface's envelopes come from and where its actions go: a panel's subscription, or a chat's surface. */
export type SurfaceChannel = {
  /** Subscribe afresh, opening with `args` where the surface takes them. */
  subscribe(
    args: { value: unknown } | null,
    on: { onPayload(payload: StudioSurfacePush): void; onEnd(message: string | null): void },
  ): () => void
  act(viewer: string, up: StudioSurfaceUp, commandId: string): Promise<unknown>
  /** The surface was opened again with new args: a panel's alone. */
  reopen?(viewer: string, args: unknown): Promise<unknown>
  /** A SecretField's value: a panel's alone, and only where the Studio takes one. */
  secrets?: {
    supported(): boolean
    save(viewer: string, secret: StudioSurfaceSecret, commandId: string): Promise<unknown>
  }
}

export type SurfacePanelSessionOptions = SurfaceSessionCommon & {
  client: SurfacePanelClient
  panel: StudioSurfacePanelRef
}

export type SurfaceSessionOptions = SurfaceSessionCommon & {
  channel: SurfaceChannel
  /** What the first subscription opens with; none for a surface without args. */
  args?: unknown
}

/**
 * What came of showing a chat: whether it could be shown, or `no-item` when it
 * was shown but does not hold the item that the press named.
 */
export type SurfaceChatShown = boolean | 'no-item'

/** What came of a quote: whether the chat's message box took it, or `too-long`. */
export type SurfaceChatQuoted = boolean | 'too-long'

type SurfaceSessionCommon = {
  /** The client's own handlers, which the reader calls only from a granted press. */
  openUrl(url: string): void
  /**
   * Brings a chat to the front, and answers whether it could, at once or once
   * it has tried: when it could not, the surface says so.
   */
  openChat(chat: SurfaceChatTarget): SurfaceChatShown | Promise<SurfaceChatShown>
  /** Brings a file to the front. When it answers false, at once or once it has tried, the surface says so. */
  openFile(file: SurfaceFileTarget): void | boolean | Promise<boolean>
  /** Puts a quote in a chat's message box, never sending it. When it could not, the surface says so. */
  quoteInChat(quote: SurfaceChatQuote): SurfaceChatQuoted | Promise<SurfaceChatQuoted>
  words: SurfacePanelWords
  /** A fresh command id for each action, which names it in the server's audit. */
  commandId(): string
  locale?: string
  timeZone?: string
  warn?: (message: string) => void
}

/** The channel of an extension's surface panel, over the Studio that runs its extension. */
function panelChannel(client: SurfacePanelClient, ref: StudioSurfacePanelRef): SurfaceChannel {
  const { args: _first, ...panel } = ref
  return {
    subscribe: (args, on) =>
      client.subscribe(
        'surfaces.panel',
        { ...panel, ...(args === null ? {} : { args: args.value }) },
        { onPayload: on.onPayload, onEnd: (error) => on.onEnd(error?.message ?? null) },
      ),
    act: (viewer, up, commandId) => client.request('surfaces.act', { viewer, up, commandId }),
    reopen: (viewer, args) => client.request('surfaces.reopen', { viewer, ...(args === undefined ? {} : { args }) }),
    secrets: {
      supported: () => client.supports(STUDIO_SURFACE_SECRETS_CAPABILITY),
      save: (viewer, secret, commandId) => client.request('surfaces.saveSecret', { viewer, secret, commandId }),
    },
  }
}

/**
 * The row of a door's list to choose again when the door opens anew: the one
 * that the person chose last time, while the fresh viewer has chosen none and
 * the list still has that row. A viewer starts with fresh data each time the
 * door opens, so the client remembers the row and the door is told again.
 */
export function doorRowToRestore(nav: ExtensionDoorNav | null, remembered: string | null | undefined): string | null {
  if (!remembered || !nav || nav.selected) return null
  return nav.items.some((item) => item.id === remembered) ? remembered : null
}

export function createSurfacePanelSession(options: SurfacePanelSessionOptions): SurfacePanelSession {
  const { client, panel, ...common } = options
  return createSurfaceSession({
    ...common,
    channel: panelChannel(client, panel),
    ...(panel.args === undefined ? {} : { args: panel.args }),
  })
}

export function createSurfaceSession(options: SurfaceSessionOptions): SurfacePanelSession {
  const { words } = options
  const listeners = new Set<() => void>()
  let state: SurfacePanelState = {
    view: null,
    revision: 0,
    run: '',
    unavailable: null,
    refused: null,
    pendingEdits: [],
    nav: null,
    drawn: new Map(),
    layout: '',
  }
  // The viewer whose envelopes the reader holds now; null until the first, and while the panel cannot be drawn.
  let viewer: string | null = null
  let closed = false
  // An opening that came while no viewer was there, sent to the next one.
  let opening: { args: unknown } | null = null
  // The newest args: what a fresh subscription opens with, and what a viewer that the Studio made again is sent.
  let args: { value: unknown } | null = options.args === undefined ? null : { value: options.args }
  let reopened = false

  // The last problem with a door's list that was warned of, so that each is said once.
  let navProblem: string | null = null

  /** The door's list as the reader's data holds it now. */
  function navNow(): ExtensionDoorNav | null {
    const read = readSurfaceDoorNav((path) => reader.read(path))
    if (read.problem !== null && read.problem !== navProblem) options.warn?.(read.problem)
    navProblem = read.problem
    return read.nav
  }

  function change(next: Partial<SurfacePanelState>): void {
    state = {
      ...state,
      ...next,
      ...('view' in next ? { nav: navNow(), drawn: reader.drawn(), layout: reader.layout() } : {}),
      revision: state.revision + 1,
    }
    for (const listener of [...listeners]) listener()
  }

  /** Does something for a press, and says the sentence that belongs to the client's answer, when there is one. */
  function tell<Answer extends string | boolean | void>(
    open: () => Answer | Promise<Answer>,
    sentenceFor: (answer: Answer | false) => string | undefined,
  ): void {
    const said = (answer: Answer | false) => {
      const sentence = sentenceFor(answer)
      if (sentence !== undefined && !closed) change({ refused: sentence })
    }
    let shown: Answer | false | Promise<Answer> = false
    try {
      shown = open()
    } catch {
      shown = false
    }
    if (shown instanceof Promise) void shown.then(said, () => said(false))
    else said(shown)
  }

  const reader: SurfaceReader = createSurfaceReader({
    send(up) {
      const to = viewer
      if (closed || to === null) return
      if (studioUtf8Bytes(JSON.stringify(up)) > STUDIO_SURFACE_LIMITS.upBytes) {
        change({ refused: words.actionTooLarge })
        return
      }
      // Answered in an envelope; a refusal of the request itself has nothing to tell the person.
      void options.channel.act(to, up, options.commandId()).catch((error: unknown) => {
        // not-copy: A warning for the client's diagnostics log, which no person reads in the panel.
        options.warn?.(`an action was not sent: ${error instanceof Error ? error.message : String(error)}`)
      })
    },
    openUrl: (url) => options.openUrl(url),
    // A press that opens nothing would look broken, so the surface says why.
    openChat: (chat) =>
      tell<SurfaceChatShown>(
        () => options.openChat(chat),
        (shown) => (shown === 'no-item' ? words.chatItemNotHere : shown ? undefined : words.chatNotHere),
      ),
    openFile: (file) =>
      tell<void | boolean>(
        () => options.openFile(file),
        (shown) => (shown === false ? words.fileNotHere : undefined),
      ),
    quoteInChat: (quote) =>
      tell<SurfaceChatQuoted>(
        () => options.quoteInChat(quote),
        (quoted) => (quoted === 'too-long' ? words.quoteTooLong : quoted ? undefined : words.chatNotHere),
      ),
    ...(options.locale ? { locale: options.locale } : {}),
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
  })
  // While an envelope is taken, the session says what changed once it is done, with the viewer that it names,
  // so that a listener that acts at once acts under that viewer.
  let receiving = false
  const stopReading = reader.subscribe(() => {
    if (!closed && !receiving) change({ view: reader.view(), pendingEdits: reader.pendingEdits })
  })

  function heard(payload: StudioSurfacePush): void {
    if (closed) return
    if (payload.type === 'unavailable') {
      viewer = null
      change({ unavailable: String(payload.message).slice(0, STUDIO_SURFACE_LIMITS.refusalChars) })
      return
    }
    // Measured before anything reads it, then read for its shape.
    const text = JSON.stringify(payload.down)
    if (text === undefined || studioUtf8Bytes(text) > STUDIO_SURFACE_LIMITS.downBytes) {
      viewer = null
      change({ unavailable: words.tooLarge })
      return
    }
    const down = parseStudioSurfaceDown(payload.down)
    if (!down || typeof payload.viewer !== 'string') {
      // not-copy: A warning for the client's diagnostics log, which no person reads in the panel.
      options.warn?.('an envelope was not one, so it was dropped')
      return
    }
    // A new viewer starts with its snapshot; until the reader has taken it, nothing is sent under it.
    const fresh = payload.viewer !== viewer
    if (fresh && !down.messages?.some((message) => 'createSurface' in message)) {
      viewer = null
      // not-copy: A warning for the client's diagnostics log, which no person reads in the panel.
      options.warn?.('an envelope under a new viewer was not a snapshot, so it was refused')
      change({ unavailable: words.unreadable })
      return
    }
    receiving = true
    let received: ReturnType<SurfaceReader['receive']>
    try {
      received = reader.receive(down)
    } finally {
      receiving = false
    }
    if (!received.ok) {
      // not-copy: A warning for the client's diagnostics log, which no person reads in the panel.
      options.warn?.(`an envelope was refused: ${received.error}`)
      if (fresh) {
        viewer = null
        change({ unavailable: words.unreadable })
        return
      }
    }
    viewer = payload.viewer
    if (fresh && (opening || (reopened && args))) {
      // A viewer that the Studio made again opened with the args that its subscription began with.
      const next = opening ? opening.args : args!.value
      opening = null
      sendReopen(next)
    }
    change({
      view: reader.view(),
      pendingEdits: reader.pendingEdits,
      unavailable: null,
      run: payload.viewer,
      ...(fresh ? { refused: null } : {}),
      ...(received.refused ? { refused: received.refused } : {}),
    })
  }

  function sendReopen(next: unknown): void {
    args = { value: next }
    reopened = true
    const to = viewer
    if (closed || to === null) {
      opening = { args: next }
      return
    }
    void options.channel.reopen?.(to, next).catch(() => undefined)
  }

  function subscribe(): () => void {
    return options.channel.subscribe(args, {
      onPayload: heard,
      onEnd: (message) => {
        if (closed) return
        viewer = null
        change({ unavailable: message ?? words.ended })
      },
    })
  }
  let unsubscribe = subscribe()

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispatch(callback, args, extra) {
      if (closed || viewer === null) return
      // A new action leaves the last refusal behind.
      if (state.refused !== null) change({ refused: null })
      reader.dispatch(callback, args, extra)
    },
    savesSecrets: () => options.channel.secrets?.supported() === true,
    async saveSecret(callback, secret) {
      const to = viewer
      if (closed || to === null || !options.channel.secrets) return { ok: false, message: null }
      try {
        await options.channel.secrets.save(to, secret, options.commandId())
      } catch (error) {
        const { code, message } = error as { code?: unknown; message?: unknown }
        return { ok: false, message: code === 'conflict' && typeof message === 'string' ? message : null }
      }
      if (!closed && viewer !== null) reader.dispatch(callback, [])
      return { ok: true }
    },
    navigate(event, payload) {
      if (closed || viewer === null) return
      if (state.refused !== null) change({ refused: null })
      const context = payload as Record<string, unknown>
      if (event === 'nav.select')
        reader.act(event, context, { path: SURFACE_DOOR_NAV_SELECTED_PATH, value: (payload as { id: string }).id })
      else reader.act(event, context)
    },
    reopen: sendReopen,
    retry() {
      if (closed) return
      unsubscribe()
      viewer = null
      opening = null
      // The new subscription opens with the newest args itself.
      reopened = false
      change({ unavailable: null, refused: null })
      unsubscribe = subscribe()
    },
    close() {
      if (closed) return
      closed = true
      unsubscribe()
      stopReading()
      reader.dispose()
      listeners.clear()
    },
  }
}
