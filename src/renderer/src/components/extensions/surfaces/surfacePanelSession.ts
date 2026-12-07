import type { StudioClient } from '../../../../../../packages/client-runtime/src/public'
import {
  STUDIO_SURFACE_LIMITS,
  parseStudioSurfaceDown,
  studioUtf8Bytes,
  type StudioSurfacePanelRef,
  type StudioSurfacePush,
} from '../../../../../../packages/studio-protocol/src/public'
import {
  createSurfaceReader,
  type SurfaceFileTarget,
  type SurfaceReader,
  type SurfaceView,
} from '../../../../../../packages/surface-reader/src/index'
import { copy } from '../../../../../shared/copy'

// One surface panel as a client draws it, over the Studio that runs its
// extension: the `surfaces.panel` subscription, the surface reader that
// holds the panel, and the actions that go back up. Every client draws a
// surface panel through this, whatever its window: a desktop window, a
// window paired to another machine and a browser tab alike. It holds no
// React; the pane's view (SurfacePanelView.tsx) draws what it says.
//
// Everything that comes down is hostile: an envelope is measured before
// anything reads it and read for its shape before the reader takes it. The
// Studio may end a viewer and make another under a new id (the panel started
// again, the client fell behind, the worker restarted, the connection came
// back); the first envelope under the new id is a snapshot, which the reader
// takes as a fresh start. An action names the viewer of the newest envelope
// that was applied, so the Studio drops one from before a fresh start.

/** What a surface panel session needs of a Studio client. */
export type SurfacePanelClient = Pick<StudioClient, 'subscribe' | 'request'>

/** What the pane draws. */
export type SurfacePanelState = {
  /** The surface as a checked tree; null before the first snapshot. */
  view: SurfaceView | null
  /** Bumped whenever something drawn may have changed. */
  revision: number
  /** The viewer whose snapshot the reader holds: a new one starts the window's count of edits again. */
  run: string
  /** Why the panel cannot be drawn now, in one sentence; null while it can. */
  unavailable: string | null
  /** The newest refusal of one of this viewer's actions, in the panel's own words; null when none. */
  refused: string | null
}

export type SurfacePanelSession = {
  state(): SurfacePanelState
  subscribe(listener: () => void): () => void
  /** A press or an edit from the drawn tree, with the window's gesture grant for this press. */
  dispatch(callback: string, args: readonly unknown[], options?: { edit?: number; gesture?: boolean }): void
  /** The panel was opened again with new `args`: sent now, or once the panel can be drawn. */
  reopen(args: unknown): void
  close(): void
}

export type SurfacePanelSessionOptions = {
  client: SurfacePanelClient
  panel: StudioSurfacePanelRef
  /** The window's own handlers, which the reader calls only from a granted press. */
  openUrl(url: string): void
  openChat(id: string): void
  openFile(file: SurfaceFileTarget): void
  locale?: string
  timeZone?: string
  warn?: (message: string) => void
}

export function createSurfacePanelSession(options: SurfacePanelSessionOptions): SurfacePanelSession {
  const listeners = new Set<() => void>()
  let state: SurfacePanelState = { view: null, revision: 0, run: '', unavailable: null, refused: null }
  // The viewer whose envelopes the reader holds now; null until the first, and while the panel cannot be drawn.
  let viewer: string | null = null
  let closed = false
  // An opening that came while no viewer was there, sent to the next one.
  let opening: { args: unknown } | null = null

  function change(next: Partial<SurfacePanelState>): void {
    state = { ...state, ...next, revision: state.revision + 1 }
    for (const listener of [...listeners]) listener()
  }

  const reader: SurfaceReader = createSurfaceReader({
    send(up) {
      const to = viewer
      if (closed || to === null) return
      if (studioUtf8Bytes(JSON.stringify(up)) > STUDIO_SURFACE_LIMITS.upBytes) {
        change({ refused: copy.extensions.surfacePanel.actionTooLarge })
        return
      }
      // Answered in an envelope; a refusal of the request itself has nothing to tell the person.
      void options.client.request('surfaces.act', { viewer: to, up }).catch((error: unknown) => {
        options.warn?.(`an action was not sent: ${error instanceof Error ? error.message : String(error)}`)
      })
    },
    openUrl: (url) => options.openUrl(url),
    openChat: (id) => options.openChat(id),
    openFile: (file) => options.openFile(file),
    ...(options.locale ? { locale: options.locale } : {}),
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
  })
  const stopReading = reader.subscribe(() => {
    if (!closed) change({ view: reader.view() })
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
      change({ unavailable: copy.extensions.surfacePanel.tooLarge })
      return
    }
    const down = parseStudioSurfaceDown(payload.down)
    if (!down || typeof payload.viewer !== 'string') {
      options.warn?.('an envelope was not one, so it was dropped')
      return
    }
    // A new viewer starts with its snapshot; until the reader has taken it, nothing is sent under it.
    const fresh = payload.viewer !== viewer
    const received = reader.receive(down)
    if (!received.ok) {
      options.warn?.(`an envelope was refused: ${received.error}`)
      if (fresh) return
    }
    viewer = payload.viewer
    if (fresh && opening) {
      const { args } = opening
      opening = null
      sendReopen(args)
    }
    change({
      view: reader.view(),
      unavailable: null,
      run: payload.viewer,
      ...(fresh ? { refused: null } : {}),
      ...(received.refused ? { refused: received.refused } : {}),
    })
  }

  function sendReopen(args: unknown): void {
    const to = viewer
    if (closed || to === null) {
      opening = { args }
      return
    }
    void options.client
      .request('surfaces.reopen', { viewer: to, ...(args === undefined ? {} : { args }) })
      .catch(() => undefined)
  }

  const unsubscribe = options.client.subscribe('surfaces.panel', options.panel, {
    onPayload: heard,
    onEnd: (error) => {
      if (closed) return
      viewer = null
      change({ unavailable: error?.message ?? copy.extensions.surfacePanel.ended })
    },
  })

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
    reopen: sendReopen,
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
