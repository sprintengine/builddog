import { STUDIO_PRODUCT_NAME } from '../../../shared/product-identity'
import {
  StudioError,
  connect,
  isStudioVersionFailure,
  presentStudioFailure,
  webSocketTransport,
  type StudioClient,
  type StudioClientState,
  type StudioWebSocketConstructor,
} from '../../../../packages/client-runtime/src/public'
import { formatTailnetEndpoint, requestTailnetJson, type TailnetEndpoint } from './tailnet-remote-client'
import { CARRIED_TICKET_TIMEOUT_MS, TAILNET_WS_TICKET_PATH, tailnetEnvironmentStudioPath } from './tailnet-routes'
import { copy } from '../../../shared/copy'

// This Studio's client of a paired machine's Studio: the protocol every
// client speaks, on that machine's tailnet listener at `/tailnet/v1/studio`,
// through the shared client runtime. One connection per paired machine,
// opened on the first ask with the device token this machine holds for it,
// reconnecting by itself while it is used, and closed once it has sat idle.
//
// What it may ask is that machine's grant to this one, read there at every
// request: a narrowed pairing is refused `scope_required`, a removed one is
// closed. Each connection is opened with a ticket the token buys, good once
// for thirty seconds; the token never rides a URL. A Node socket says no
// Origin, which the listener requires of everything but a desktop window.

export type PeerStudioTarget = { id: string; endpoint: TailnetEndpoint; deviceToken: string; machineName: string }

/** Words for a machine whose Studio is from before the protocol. */
export function peerStudioOutdated(machineName: string): string {
  return copy.main.automation.tailnet.tailnetPeerStudio.updateBuildDogOnToUse(machineName)
}

/**
 * A ticket for one connection to a paired machine's Studio, bought with the
 * device token this machine holds for it: good once, for thirty seconds. One
 * for a desktop window names the window's `origin`, and the far listener lets
 * only a socket saying exactly that origin open with it; one for this
 * process's own socket names none. Rejects with a `StudioError`: `unauthorized`
 * for a pairing the machine no longer knows, `outdated` for a machine from
 * before the protocol, `unavailable` for one that did not answer.
 */
export async function peerStudioTicket(
  target: Omit<PeerStudioTarget, 'id'>,
  origin?: string,
  /** A chat container that machine made: the ticket is the container's, and may start it first. */
  environmentId?: string,
): Promise<{ url: string; token: string }> {
  let answer: Awaited<ReturnType<typeof requestTailnetJson>>
  try {
    answer = await requestTailnetJson({
      endpoint: target.endpoint,
      method: 'POST',
      path: TAILNET_WS_TICKET_PATH,
      token: target.deviceToken,
      body: {
        ...(origin === undefined ? {} : { origin }),
        ...(environmentId === undefined ? {} : { environmentId }),
      },
      ...(environmentId === undefined ? {} : { timeoutMs: CARRIED_TICKET_TIMEOUT_MS }),
    })
  } catch {
    throw new StudioError(
      'unavailable',
      copy.main.automation.tailnet.tailnetPeerStudio.didNotAnswer(target.machineName),
    )
  }
  if (answer.status === 401)
    throw new StudioError(
      'unauthorized',
      copy.main.automation.tailnet.tailnetPeerStudio.noLongerKnowsThisPairing(target.machineName),
    )
  const body = answer.body as { ticket?: unknown; studioPath?: unknown; error?: { message?: unknown } } | null
  // A container that is not there any more, or will not let this device in, says why in words.
  if (environmentId !== undefined && answer.status !== 200 && typeof body?.error?.message === 'string')
    throw new StudioError(answer.status === 404 ? 'not_found' : 'unavailable', body.error.message)
  if (answer.status !== 200 || typeof body?.ticket !== 'string')
    throw new StudioError(
      'unavailable',
      copy.main.automation.tailnet.tailnetPeerStudio.answered(target.machineName, answer.status),
    )
  if (typeof body.studioPath !== 'string') throw new StudioError('outdated', peerStudioOutdated(target.machineName))
  // A desktop from before carried sockets ignores the container and answers with its own path.
  if (environmentId !== undefined && body.studioPath !== tailnetEnvironmentStudioPath(environmentId))
    throw new StudioError('outdated', peerStudioOutdated(target.machineName))
  return {
    url: `ws://${formatTailnetEndpoint(target.endpoint)}${body.studioPath}?ticket=${encodeURIComponent(body.ticket)}`,
    token: body.ticket,
  }
}

/** How long a paired machine's connection is kept with nothing asked of it. */
const IDLE_CLOSE_MS = 5 * 60_000
/** How long one ask waits for an answer, unless it says otherwise. */
const ASK_TIMEOUT_MS = 15_000

type Held = {
  key: string
  opening: Promise<StudioClient>
  idle: ReturnType<typeof setTimeout> | null
  asking: number
  /** Who follows something on it (`hold`): each is told as it opens, drops and ends. */
  holds: Set<(state: StudioClientState) => void>
}

/** The connections to paired machines' Studios, one each, closed after a while with nothing asked. */
export type PeerStudios = {
  /**
   * Ask a paired machine's Studio something, on its connection: opened now if
   * there is none. Rejects with a `StudioError`: `outdated` for a machine from
   * before the protocol, `unauthorized` for a pairing it no longer knows,
   * `unavailable` for one that did not answer in time, or the refusal it gave.
   */
  ask<T>(target: PeerStudioTarget, work: (client: StudioClient) => Promise<T>, timeoutMs?: number): Promise<T>
  /**
   * Keep a paired machine's connection open while something is followed on it:
   * a subscription asks nothing, so the idle wait would close it. `onState`
   * hears `open` each time that it is up, `reconnecting` while it is down, and
   * `closed` once it is over, by when it is held no more. Returns the release.
   */
  hold(target: PeerStudioTarget, onState: (state: StudioClientState) => void): () => void
  /** Close a machine's connection: it was forgotten, or its token changed. */
  forget(connectionId: string): void
  closeAll(): void
}

export function createPeerStudios(
  options: { WebSocket?: StudioWebSocketConstructor; idleCloseMs?: number } = {},
): PeerStudios {
  const held = new Map<string, Held>()
  const idleCloseMs = options.idleCloseMs ?? IDLE_CLOSE_MS

  const tell = (entry: Held, state: StudioClientState) => {
    for (const onState of [...entry.holds]) onState(state)
  }

  function close(connectionId: string): void {
    const entry = held.get(connectionId)
    if (!entry) return
    held.delete(connectionId)
    if (entry.idle) clearTimeout(entry.idle)
    tell(entry, 'closed')
    entry.holds.clear()
    entry.opening.then(
      (client) => client.close(),
      () => undefined,
    )
  }

  function open(target: PeerStudioTarget): Held {
    const key = `${target.endpoint.host}:${target.endpoint.port}\n${target.deviceToken}`
    const known = held.get(target.id)
    if (known && known.key === key) return known
    if (known) close(target.id)
    const NodeWebSocket =
      options.WebSocket ?? (globalThis as unknown as { WebSocket: StudioWebSocketConstructor }).WebSocket
    const opening = connect({
      client: { name: STUDIO_PRODUCT_NAME },
      transport: webSocketTransport({ ticket: () => peerStudioTicket(target), WebSocket: NodeWebSocket }),
      reconnect: { initialDelayMs: 500, maxDelayMs: 30_000 },
      // Its end is told as the entry is let go (`close`).
      onStateChange: (state) => {
        if (state !== 'closed') tell(entry, state)
      },
    })
    const entry: Held = { key, opening, idle: null, asking: 0, holds: new Set() }
    held.set(target.id, entry)
    const forget = () => {
      if (held.get(target.id) === entry) close(target.id)
    }
    opening.then((client) => client.closed.then(forget, forget), forget)
    return entry
  }

  /** Close it after the idle wait, once nothing asks of it. */
  function settle(target: PeerStudioTarget, entry: Held): void {
    if (entry.asking > 0 || entry.holds.size > 0 || held.get(target.id) !== entry) return
    if (entry.idle) clearTimeout(entry.idle)
    entry.idle = setTimeout(() => {
      if (held.get(target.id) === entry && entry.asking === 0 && entry.holds.size === 0) close(target.id)
    }, idleCloseMs)
    // An idle connection waiting to close holds no process open.
    entry.idle.unref?.()
  }

  function use(target: PeerStudioTarget): Held {
    const entry = open(target)
    if (entry.idle) clearTimeout(entry.idle)
    entry.idle = null
    return entry
  }

  return {
    async ask(target, work, timeoutMs = ASK_TIMEOUT_MS) {
      const entry = use(target)
      entry.asking += 1
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        return await Promise.race([
          entry.opening.then(work),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(
              () =>
                reject(
                  new StudioError(
                    'unavailable',
                    copy.main.automation.tailnet.tailnetPeerStudio.didNotAnswerInTime(target.machineName),
                  ),
                ),
              timeoutMs,
            )
          }),
        ])
      } finally {
        clearTimeout(timer)
        entry.asking -= 1
        settle(target, entry)
      }
    },
    hold(target, onState) {
      const entry = use(target)
      entry.holds.add(onState)
      // One that is open already says so once, as a new one does by its first change.
      entry.opening.then(
        (client) => {
          if (entry.holds.has(onState) && client.state === 'open') onState('open')
        },
        () => undefined,
      )
      return () => {
        if (entry.holds.delete(onState)) settle(target, entry)
      }
    },
    forget: close,
    closeAll() {
      for (const connectionId of [...held.keys()]) close(connectionId)
    },
  }
}

/**
 * Why a paired machine did not answer, in the kinds a caller tells apart.
 * `outdated` is that machine's Studio behind this one; `incompatible` a
 * protocol mismatch where it is not, or not known to be (this app behind it),
 * whose words say which side to update.
 */
export type PeerRefusal = {
  kind: 'outdated' | 'incompatible' | 'unauthorized' | 'unavailable' | 'refused'
  /** The refusal's own code, for a caller that names it. */
  code: string
  message: string
}

/**
 * A failed ask, read (`presentStudioFailure`): an older Studio, an older app,
 * a pairing it refuses, a machine away, or a refusal of what was asked.
 */
export function peerRefusal(target: { machineName: string }, error: unknown): PeerRefusal {
  const code = error instanceof StudioError ? error.code : 'unavailable'
  const failure = presentStudioFailure(error)
  const message =
    isStudioVersionFailure(failure.kind) || (error instanceof Error && error.message)
      ? failure.message
      : copy.main.automation.tailnet.tailnetPeerStudio.couldNotAnswer(target.machineName)
  switch (failure.kind) {
    case 'server-outdated':
      return {
        kind: 'outdated',
        code,
        message: code === 'unsupported_protocol_version' ? message : peerStudioOutdated(target.machineName),
      }
    case 'client-outdated':
    case 'incompatible':
      return { kind: 'incompatible', code, message }
    case 'unauthorized':
    case 'forbidden':
      return { kind: 'unauthorized', code, message }
    default:
      // A machine away is said `unavailable` here too, by the ticket that could not be bought.
      return {
        kind: failure.kind === 'connection' || code === 'unavailable' ? 'unavailable' : 'refused',
        code,
        message,
      }
  }
}
