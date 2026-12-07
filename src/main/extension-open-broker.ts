// The main half of `extension.open`: find a window of this machine that shows
// a workspace, and have it show an extension's panel or open a file in its
// custom editor there.
//
// Main does not know which workspace a window shows, so it asks. The windows
// are asked ONE AT A TIME, the one the person is in first, then the ones on
// screen, then the rest, and the first that opens it ends the search: asked
// at once, every window showing a workspace would open it, and the person
// would find it in each.
//
// A request that names a workspace (an agent's own, or the one an extension's
// `openPanel` named) opens in THAT workspace's pane, never in another one a
// window happens to show. Each window is asked to open it only if it shows the
// workspace; a window that holds the workspace but shows another says so
// (`not_shown`), and when no window shows it, the first that holds it is asked
// again to put the tab in that workspace's pane, where it waits for the person
// (`revealed: false`).
//
// Nothing here raises, shows or focuses a window: the person sees it when they
// look (extension-open.ts). An open is `revealed` only when the window that
// put it in front is the focused one and the person has used this machine in
// the last two minutes. A window here cannot tell whether the person is
// looking at it from another machine, where a paired window draws only its
// own machine's extensions, so a window they are not in front of never says
// that they can see the panel. A window that does not answer in time is passed
// over, the honest reading of silence being that it shows nothing to open in.
//
// Electron-free: a target is anything that can be sent a message, recognised
// again when it answers and asked whether it is focused or on screen, so the
// rules are testable with plain objects.

import { randomUUID } from 'node:crypto'

import type { ExtensionOpenOutcome, ExtensionOpener, ExtensionOpenRequest } from '../shared/extension-open'
import {
  EXTENSION_OPEN_REQUEST_CHANNEL,
  readExtensionOpenAck,
  type ExtensionOpenPlace,
  type ExtensionOpenWindowOutcome,
  type ExtensionOpenWindowRequest,
} from '../shared/extension-open-ipc'

export type ExtensionOpenTarget = {
  /** Identity, compared with the sender of an answer. */
  id: unknown
  isDestroyed(): boolean
  /** The person is in this window now. */
  isFocused(): boolean
  /** On screen: shown and not minimized. */
  isVisible(): boolean
  send(channel: string, payload: unknown): void
}

/**
 * How long one window gets to answer. A window answers as soon as it has put
 * the tab up, well inside this; a window still loading, or hung, costs the
 * request this much before the next window is asked.
 */
export const EXTENSION_OPEN_WAIT_MS = 3_000

export const NO_WINDOW_MESSAGE = 'No BuildDog window is open on this machine: open BuildDog and try again.'
export const NO_WORKSPACE_MESSAGE =
  'No BuildDog window on this machine is showing a workspace: open a workspace in BuildDog and try again.'
/** How long this machine may go without input before the person counts as away from it. */
export const PERSON_AWAY_AFTER_SECONDS = 120

export const WORKSPACE_NOT_HELD_MESSAGE =
  'No BuildDog window on this machine holds that workspace, so there is no pane to open it in.'

export type ExtensionOpenBrokerDeps = {
  /** The workspace windows: never an aux window, the splash or a worker window. */
  targets: () => ExtensionOpenTarget[]
  newRequestId?: () => string
  waitMs?: number
  /** Seconds since the person last used this machine's keyboard or pointer. Absent, they count as here. */
  idleSeconds?: () => number
}

export type ExtensionOpenBroker = {
  open: ExtensionOpener
  /** Wired to the windows' answers. `from` is the answering window, resolved by the transport. */
  handleAck(from: unknown, payload: unknown): void
  dispose(): void
}

type Waiter = { from: unknown; settle: (outcome: ExtensionOpenWindowOutcome | null) => void }

/** The order windows are asked in: the focused one, then the ones on screen, then the rest, each in list order. */
function askingOrder(targets: ExtensionOpenTarget[]): ExtensionOpenTarget[] {
  const rank = (target: ExtensionOpenTarget): number => (target.isFocused() ? 0 : target.isVisible() ? 1 : 2)
  return targets
    .map((target, index) => ({ target, index, rank: rank(target) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.target)
}

export function createExtensionOpenBroker(deps: ExtensionOpenBrokerDeps): ExtensionOpenBroker {
  const newRequestId = deps.newRequestId ?? randomUUID
  const waitMs = deps.waitMs ?? EXTENSION_OPEN_WAIT_MS
  const waiters = new Map<string, Waiter>()
  let disposed = false

  /** The outcome, revealed only when `target` is the window that the person is in front of now. */
  function asSeen(target: ExtensionOpenTarget, outcome: ExtensionOpenOutcome & { ok: true }): ExtensionOpenOutcome {
    if (!outcome.revealed) return outcome
    const here = (deps.idleSeconds?.() ?? 0) < PERSON_AWAY_AFTER_SECONDS
    return here && target.isFocused() ? outcome : { ...outcome, revealed: false }
  }

  /** Ask one window; null when it did not answer in time or went away. */
  function askOne(
    target: ExtensionOpenTarget,
    request: ExtensionOpenRequest,
    place?: ExtensionOpenPlace,
  ): Promise<ExtensionOpenWindowOutcome | null> {
    const requestId = newRequestId()
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | null = null
      const settle = (outcome: ExtensionOpenWindowOutcome | null): void => {
        if (!waiters.has(requestId)) return
        waiters.delete(requestId)
        if (timer) clearTimeout(timer)
        resolve(outcome)
      }
      // In place before the send: a window answering in the same tick must
      // find someone listening.
      waiters.set(requestId, { from: target.id, settle })
      timer = setTimeout(() => settle(null), waitMs)
      const ask: ExtensionOpenWindowRequest = { ...request, requestId, ...(place ? { place } : {}) }
      try {
        target.send(EXTENSION_OPEN_REQUEST_CHANNEL, ask)
      } catch {
        // A window torn down between the check and the send.
        settle(null)
      }
    })
  }

  return {
    async open(request) {
      if (disposed) return { ok: false, code: 'no_window', message: NO_WINDOW_MESSAGE }
      const ordered = askingOrder(deps.targets().filter((target) => !target.isDestroyed()))
      if (ordered.length === 0) return { ok: false, code: 'no_window', message: NO_WINDOW_MESSAGE }
      const named = request.workspaceId !== undefined
      let notFound: ExtensionOpenOutcome | null = null
      // The first window that holds the named workspace without showing it.
      let holder: ExtensionOpenTarget | null = null
      for (const target of ordered) {
        // A window closed while an earlier one was being asked.
        if (disposed || target.isDestroyed()) continue
        const outcome = await askOne(target, request, named ? 'shown' : undefined)
        if (!outcome) continue
        if (outcome.ok) return asSeen(target, outcome)
        if (outcome.code === 'not_shown') holder ??= target
        // A window that shows a workspace but lacks the panel or editor is
        // the more telling answer, kept in case no other window opens it.
        if (outcome.code === 'not_found') notFound ??= outcome
      }
      // No window shows it: the tab waits in its pane, in a window that holds it.
      if (holder && !disposed && !holder.isDestroyed()) {
        const outcome = await askOne(holder, request, 'held')
        if (outcome?.ok) return asSeen(holder, outcome)
        if (outcome && outcome.code === 'not_found') notFound ??= outcome
      }
      // The app is closing its windows: none is left to show it.
      if (disposed) return { ok: false, code: 'no_window', message: NO_WINDOW_MESSAGE }
      return (
        notFound ?? {
          ok: false,
          code: 'no_workspace',
          message: named ? WORKSPACE_NOT_HELD_MESSAGE : NO_WORKSPACE_MESSAGE,
        }
      )
    },

    handleAck(from, payload) {
      const ack = readExtensionOpenAck(payload)
      if (!ack) return
      const waiter = waiters.get(ack.requestId)
      // Only the window this ask went to may answer it.
      if (!waiter || waiter.from !== from) return
      waiter.settle(ack.outcome)
    },

    dispose() {
      disposed = true
      for (const waiter of [...waiters.values()]) waiter.settle(null)
    },
  }
}
