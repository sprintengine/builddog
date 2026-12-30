import { copy } from '../../../shared/copy'
import { CONNECTION_QUIET_MS } from '../hooks/useLasting'
import { errorMessage } from '../../../shared/errors'
import { StudioError, type StudioClient, type StudioClientState } from '../../../../packages/client-runtime/src/public'
import {
  STUDIO_CONTAINER_CHAT_LIST_CAPABILITY,
  STUDIO_CONVERSATIONS_CAPABILITY,
  STUDIO_PROJECTS_CAPABILITY,
  type StudioProject,
  type StudioWelcomeFrame,
} from '../../../../packages/studio-protocol/src/public'
import { containerChatsOf, type StudioContainerChat } from '../../../../packages/studio-protocol/src/environment-access'
import {
  formatChatAddress,
  formatEnvironmentRoute,
  isEnvironmentId,
  isEnvironmentRoute,
  parseEnvironmentRoute,
} from '../../../../packages/studio-protocol/src/environment'
import type { EnvironmentEntry } from '../../../shared/environments'
import type { ConversationEvent, ConversationSessionSummary } from '../../../shared/conversation-runtime'
import type { MeshConversation, MeshConversationAccess } from '../../../shared/tailnet-mesh'
import { createStudioChatServices } from '../components/panels/agentChat/studioChat'
import { windowActivity, type WindowActivity } from '../utils/windowActivity'
import { listEnvironmentChats } from './environmentChatRecords'
import {
  ANSWER_GRACE_MS,
  listFailureOf,
  readDue,
  retryDelayMs,
  UNANSWERED_QUIET_MS,
  type EnvironmentListFailure,
  type ReadHistory,
} from './environmentChatsFreshness'
import { windowEnvironmentChatSnapshots, type EnvironmentChatSnapshots } from './environmentChatSnapshots'
import { cachedRowsOf, windowEnvironmentChatsCache, type EnvironmentChatsCache } from './environmentChatsCache'
import { rememberEnvironment } from './forgottenEnvironments'
import { browseEnvironment, type EnvironmentBrowse } from './environmentDiscovery'
import {
  environmentRefusal,
  holdEnvironmentStudio,
  onEnvironmentStudioWake,
  WINDOW_STUDIO_ROUTE,
  type EnvironmentAsk,
  type EnvironmentHold,
  type EnvironmentRefusal,
  type EnvironmentTarget,
} from './environmentStudio'

// The chats one environment holds, as this window follows them: one source per
// route the window shows chats of, fed by that environment's own Studio over
// the window's client of it (`environmentStudio.ts`). Two lists:
//
// - its sessions (`session.list`), read again whenever its
//   `conversation.events` push says a session moved (a step or a usage report
//   does not count: `movesSessionList`), and once more after every
//   reconnect, keyed by chat address (`<environmentId>:<workspaceId>`), the
//   environment's own id as its welcome says it, so a chat is never taken for
//   another machine's chat of the same id;
// - its rows (`rows`): what it holds (`workspaces.list`) and its chats
//   (`conversation.list`), read again for what its `conversations.changed`
//   push names, whole once more whenever the window reaches it again, and on
//   the slow clock and focus of `environmentChatsFreshness.ts`.
//
// Nothing here knows what kind of machine the route reaches: an SSH machine's
// server, a paired desktop, a WSL distribution, and the window's own Studio
// (`local`) are each a route and a client. The window's own sessions are
// already the window's one list (`windowChatServices`), so its source reads
// only its rows, and hears each lifecycle event once.
// While the client is away (reconnecting, parked, the machine asleep) the
// source keeps the last lists it read and says they are stale, so the rows
// they feed stay where they are, dimmed, rather than vanish; nothing is asked
// of it on the clock until it is reached again, and that reconnect is what
// reads it. A read that fails keeps the rows it had and says why
// (`listFailure`); one that was not answered is asked again within seconds,
// and is said only once none has been answered for `UNANSWERED_QUIET_MS`. The rows it reads are kept by the environment's id
// (`environmentChatsCache.ts`), so a window that starts while the environment
// is away draws its last-known rows until it answers. A window nobody can see reads no rows or sessions on a push: it
// remembers what moved and reads it once it is seen again.

/** One environment's sessions as last read: who they belong to, and whether they are still current. */
export type EnvironmentChatsSnapshot = {
  route: string
  /** The environment's id, once its Studio has said it. */
  environmentId: string | null
  /** Its sessions as last listed, in the order it listed them. */
  sessions: readonly ConversationSessionSummary[]
  /** Each listed chat's sessions by its address; empty until the environment has said its id. */
  byAddress: ReadonlyMap<string, readonly ConversationSessionSummary[]>
  /** True until the first list lands, and while the client is away: the list is the last one read. */
  stale: boolean
  /**
   * Why the window's last connection to it was refused, until one opens: a
   * Studio from before the protocol (a paired desktop not yet updated) is
   * `outdated`, and says to update it there.
   */
  refusal?: EnvironmentRefusal
  /** What it holds and its chats, as the newest reads left them. */
  rows: EnvironmentRows
}

/** What an environment holds and its chats, as the window last read them of its Studio. */
export type EnvironmentRows = {
  /** What it holds, as the newest read that reached it said; kept across a read that did not. */
  browse: EnvironmentBrowse | null
  /** A read of what it holds is out. */
  loading: boolean
  /** Why the newest read of what it holds did not reach it; null when it did. */
  error: string | null
  /** Epoch ms of the newest read that settled; null before the first. */
  at: number | null
  /**
   * Epoch ms the newest read that brought back what it holds was asked at;
   * absent before one has. A chat that its Studio made before then is in that
   * browse, so a chat this window made since is one that no list names yet
   * (`localChatRows`).
   */
  browseAskedAt?: number
  /**
   * Its chats as the newest read that could list them listed them; absent
   * before one has. A device that may not read them, or a Studio that does not
   * serve them, simply has none.
   */
  conversations?: MeshConversation[]
  /** What this device may do with its chats, as its newest list said. Absent before a list. */
  access?: MeshConversationAccess
  /** What of its chats' records its Studio keeps for this one, as the newest browse that reached it said. */
  chatRecord?: EnvironmentBrowse['chatRecord']
  /** Epoch ms of the newest read that listed its chats (or got a refusal that is the answer); absent before one. */
  listedAt?: number
  /**
   * Epoch ms that read was asked at: a change its Studio took before then is
   * in the list it brought back (`pendingChatChanges.ts`).
   */
  listAskedAt?: number
  /**
   * Why the newest read of its chats did not replace them, or null when it
   * did: they are then a last-known list. A read that was not answered is not
   * said here until none has been for a while (`UNANSWERED_QUIET_MS`).
   */
  listFailure?: EnvironmentListFailure | null
  /**
   * It is followed, and its connection has been down for longer than a short
   * drop (`CONNECTION_QUIET_MS`). Its rows say nothing of that by themselves:
   * its agents are usually still working. What can only be opened by way of
   * it reads this, such as a project's thread on a machine that does answer.
   */
  away?: true
  /**
   * A paired desktop's chat containers and their chats, as it last listed
   * them (`containerChats.list`). Each container's chats are drawn from here
   * while its own `relay:` route rests.
   */
  containerChats?: readonly StudioContainerChat[]
  /** The projects it keeps, as its newest push said them. Absent from a server that keeps none. */
  projects?: readonly StudioProject[]
  /**
   * Its Studio itself has said its projects since this window opened. The ones
   * kept from last time are not that, and can lack a project made since.
   */
  projectsHeard?: true
}

export type EnvironmentChatSource = {
  readonly route: string
  snapshot(): EnvironmentChatsSnapshot
  /** Hear the snapshot change, following the environment from now. Returns the unsubscriber. */
  subscribe(listener: () => void): () => void
  /**
   * Hear the snapshot change without following the environment: nothing is
   * asked of it, so only its last-known rows are drawn. Returns the unsubscriber.
   */
  watch(listener: () => void): () => void
  /** Read both lists again now, whatever the clock says. */
  refresh(): void
  /**
   * The slow clock's tick, or a person coming back to the window: read its
   * rows if they are due. The clock asks only an environment the window is
   * connected to; coming back also asks one whose connection was let go or
   * refused, which may take this device again by now.
   */
  reread(trigger: 'clock' | 'focus'): void
  /** This window's client of the environment, held open while the source lives. */
  client(): Promise<StudioClient>
  /** The environment's latest welcome, once its client has opened. */
  welcome(): StudioWelcomeFrame | null
  /** Hear each time the client opens, a reconnect included. Returns the unsubscriber. */
  watchOpen(listener: () => void): () => void
  /**
   * Draw the environment's last-known rows from the window's cache, by its
   * id, until a read of its own answers. Once per source; an id already said
   * by its welcome wins.
   */
  loadCached(environmentId: string): void
  /**
   * The environment's id: as its welcome says it, else as the window's
   * environment list said it (`loadCached`); null before either.
   */
  environmentId(): string | null
  /**
   * The environment's id once it is known (`environmentId`): at once if it
   * is, else when its welcome or the window's environment list says it; null
   * if the source closes first.
   */
  whenEnvironmentId(): Promise<string | null>
  /**
   * Stop following the environment and let its connection go, but stay the
   * same source: what a chat view holds of it still works, and taking it
   * again (a read, a send) opens a connection again.
   */
  rest(): void
  /** Stop following the environment and let its connection go. */
  close(): void
}

/** How long a burst of lifecycle events is folded into one read. */
const REFRESH_SETTLE_MS = 300

/**
 * Lifecycle events that move nothing this window reads off another machine's
 * session list. A step starting or ending moves only the summary's current
 * step and file activity, and a usage report only its prompt cache; the
 * window reads those for its own chats from its own list, and a paired chat's
 * pane reads its step and usage from the chat's own stream. Re-reading for
 * them cost two whole lists for every step of every chat there.
 */
const UNLISTED_EVENT_TYPES: ReadonlySet<ConversationEvent['type']> = new Set<ConversationEvent['type']>([
  'tool_started',
  'tool_output',
  'usage_updated',
])

/** Whether a lifecycle event can move something the window reads off an environment's session list. */
export function movesSessionList(event: Pick<ConversationEvent, 'type'>): boolean {
  return !UNLISTED_EVENT_TYPES.has(event.type)
}
/** A change push arrives already folded; this folds the workspace and conversation pushes of one change into one read. */
const CHANGE_SETTLE_MS = 250
/** How often the slow clock looks for an environment due a read; it asks only those whose delay has passed. */
const REREAD_TICK_MS = 60_000
/** How long a read of the rows waits for an answer before it is one that did not come. */
const ROWS_ASK_TIMEOUT_MS = 15_000
/** How long the rows wait after a read before they are kept, so a burst of reads is one write. */
const CACHE_SAVE_MS = 1_000

/** The two reads behind an environment's rows: what it holds (a browse), and its chats (a conversation list). */
type RowsPart = 'browse' | 'conversations'
const EVERY_PART: ReadonlySet<RowsPart> = new Set(['browse', 'conversations'])

const NO_ROWS: EnvironmentRows = Object.freeze({ browse: null, loading: false, error: null, at: null })

const EMPTY_SESSIONS: readonly ConversationSessionSummary[] = Object.freeze([])

/** Sessions grouped by their chat's address in one environment. */
function byAddressOf(
  environmentId: string | null,
  sessions: readonly ConversationSessionSummary[],
): ReadonlyMap<string, readonly ConversationSessionSummary[]> {
  const grouped = new Map<string, ConversationSessionSummary[]>()
  if (!environmentId || !isEnvironmentId(environmentId)) return grouped
  for (const session of sessions) {
    let address: string
    try {
      address = formatChatAddress({ environmentId, chatId: session.workspaceId })
    } catch {
      continue
    }
    const list = grouped.get(address)
    if (list) list.push(session)
    else grouped.set(address, [session])
  }
  return grouped
}

/** Follow one environment's chats over this window's client of it. */
export function createEnvironmentChatSource(
  target: EnvironmentTarget,
  options: {
    /** How the connection is held; the window's own unless a test says otherwise. */
    hold?: (target: EnvironmentTarget) => EnvironmentHold
    settleMs?: number
    /** Whether anyone can see the window and is at it; the window's own unless a test says otherwise. */
    activity?: WindowActivity
    /** Where its last-known rows are kept; the window's own unless a test says otherwise. */
    cache?: EnvironmentChatsCache | null
    /** Where its chats' last-known conversations are kept; the window's own unless a test says otherwise. */
    snapshots?: EnvironmentChatSnapshots | null
  } = {},
): EnvironmentChatSource {
  const holdOf = options.hold ?? ((given: EnvironmentTarget) => holdEnvironmentStudio(given))
  const settleMs = options.settleMs ?? REFRESH_SETTLE_MS
  const activity = options.activity ?? windowActivity()
  const cache = options.cache === undefined ? windowEnvironmentChatsCache() : options.cache
  const snapshots = options.snapshots === undefined ? windowEnvironmentChatSnapshots() : options.snapshots
  // The window's own sessions are the window's list already; its source reads its rows.
  const readsSessions = target.route !== WINDOW_STUDIO_ROUTE
  const listeners = new Set<() => void>()
  const openListeners = new Set<() => void>()
  let closed = false
  let state: StudioClientState | 'opening' = 'opening'
  let hold: EnvironmentHold | null = null
  let stopState: (() => void) | null = null
  let current: StudioClient | null = null

  // A hold whose client has closed for good (the route refused, the machine
  // removed) is let go and taken again on the next ask, so a later list is
  // read on whatever client the window makes next.
  const take = (): EnvironmentHold => {
    if (hold) return hold
    const taken = holdOf(target)
    hold = taken
    // A connection says that it is open just before it hands its client over:
    // that first open is told once, when the client is here to be asked.
    let handedOver = false
    stopState = taken.onState((next) => {
      const wasOpen = state === 'open'
      state = next
      if (next === 'open' && !wasOpen && handedOver) tellOpen()
      if (next !== 'open') markStale()
    })
    taken.client.then(
      (client) => {
        if (hold !== taken) return
        handedOver = true
        current = client
        if (snapshot.refusal) {
          const { refusal: _cleared, ...rest } = snapshot
          publish(rest)
        }
        if (client.state === 'open') {
          state = 'open'
          tellOpen()
        }
        const letGo = () => {
          if (hold !== taken) return
          release()
          markStale()
        }
        client.closed.then(letGo, letGo)
      },
      (error: unknown) => {
        if (hold !== taken) return
        release()
        const refusal = environmentRefusal(target, error)
        if (closed) return
        if (snapshot.refusal?.code !== refusal.code || !snapshot.stale) publish({ ...snapshot, stale: true, refusal })
      },
    )
    return taken
  }

  const tellOpen = (): void => {
    // Every other source is live again once its sessions are read. The window's
    // own reads none, so it is live as soon as its connection is open: a chat
    // of this computer beside another machine's project would say that this
    // computer does not answer.
    if (!readsSessions && snapshot.stale && !closed) publish({ ...snapshot, stale: false })
    tellId()
    for (const listener of [...openListeners]) listener()
  }

  const release = (): void => {
    stopState?.()
    stopState = null
    hold?.release()
    hold = null
    state = 'opening'
  }

  // Asked on a later tick, so a hold that cannot be taken (no window to hold
  // it in) is a refusal its caller hears, never an exception thrown from a
  // retry's timer.
  const client = (): Promise<StudioClient> =>
    closed
      ? Promise.reject(new Error(copy.studio.environmentChats.closed))
      : Promise.resolve().then(() => take().client)
  const watchOpen = (listener: () => void): (() => void) => {
    openListeners.add(listener)
    return () => openListeners.delete(listener)
  }
  const services = createStudioChatServices(client, watchOpen)

  let snapshot: EnvironmentChatsSnapshot = {
    route: target.route,
    environmentId: null,
    sessions: EMPTY_SESSIONS,
    byAddress: new Map(),
    stale: true,
    rows: NO_ROWS,
  }
  /** Stops following the environment, while something does. */
  let following: (() => void) | null = null
  let awayTimer: ReturnType<typeof setTimeout> | null = null
  /** The rows with `away` as the connection stands now, or in a while if it stays down. */
  const notingAway = (next: EnvironmentChatsSnapshot): EnvironmentChatsSnapshot => {
    if (next.stale && following !== null && !closed) {
      if (!next.rows.away)
        awayTimer ??= setTimeout(() => publishRows((rows) => ({ ...rows, away: true })), CONNECTION_QUIET_MS)
      return next
    }
    if (awayTimer !== null) clearTimeout(awayTimer)
    awayTimer = null
    if (!next.rows.away) return next
    const { away: _back, ...rows } = next.rows
    return { ...next, rows }
  }
  const publish = (next: EnvironmentChatsSnapshot): void => {
    snapshot = notingAway(next)
    for (const listener of [...listeners]) listener()
  }
  function markStale(): void {
    if (!snapshot.stale && !closed) publish({ ...snapshot, stale: true })
  }

  let timer: ReturnType<typeof setTimeout> | null = null
  let reading = false
  let again = false
  // A session moved while nobody could see the window: read once it is seen.
  let sessionsMissed = false
  const read = (): void => {
    if (closed || !readsSessions) return
    if (reading) {
      again = true
      return
    }
    reading = true
    again = false
    sessionsMissed = false
    void (async () => {
      try {
        const connected = await client()
        const listed = await services.sessions.list()
        if (closed || !listed.ok) return
        const environmentId = connected.welcome?.environment?.id ?? null
        publish({
          ...snapshot,
          route: target.route,
          environmentId,
          sessions: listed.sessions,
          byAddress: byAddressOf(environmentId, listed.sessions),
          stale: connected.state !== 'open',
        })
      } catch {
        markStale()
      } finally {
        reading = false
        if (again) schedule()
      }
    })()
  }
  function schedule(): void {
    if (closed || timer !== null) return
    if (!activity.get().visible) {
      sessionsMissed = true
      return
    }
    timer = setTimeout(() => {
      timer = null
      if (activity.get().visible) read()
      else sessionsMissed = true
    }, settleMs)
  }

  // ── Its rows ────────────────────────────────────────────────────────────

  const publishRows = (update: (rows: EnvironmentRows) => EnvironmentRows): void => {
    if (closed) return
    // A session read says the id of every other environment. The window's own
    // Studio has none here, and a web tab has no environment list to say it.
    const environmentId = readsSessions ? snapshot.environmentId : (current?.welcome?.environment?.id ?? null)
    publish({ ...snapshot, environmentId, rows: update(snapshot.rows) })
  }
  // Asked on the client the source holds, given up on after a while: a read
  // that never comes back must not hold every later read behind it.
  const ask: EnvironmentAsk = async (work) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        client().then(work),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new StudioError('unavailable', copy.studio.environmentChats.didNotAnswerInTime(target.name))),
            ROWS_ASK_TIMEOUT_MS,
          )
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  // Reads that were not answered go unsaid at first: the newest one's reason
  // waits here until one is answered, or until the quiet time is over.
  let unanswered: { failure: EnvironmentListFailure; timer: ReturnType<typeof setTimeout> } | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  const clearUnanswered = (): void => {
    if (unanswered) clearTimeout(unanswered.timer)
    unanswered = null
    if (retryTimer !== null) clearTimeout(retryTimer)
    retryTimer = null
  }
  /** What the rows say of a read that settled so: `said` is what they say now. */
  const failureToSay = (
    failure: EnvironmentListFailure | null,
    said: EnvironmentListFailure | null | undefined,
  ): EnvironmentListFailure | null | undefined => {
    if (closed) return said
    if (failure?.kind !== 'unavailable') {
      clearUnanswered()
      return failure
    }
    // Said already, so there is nothing left to hold back.
    if (said) return failure
    if (unanswered) unanswered.failure = failure
    else
      unanswered = {
        failure,
        timer: setTimeout(() => {
          const held = unanswered?.failure
          unanswered = null
          if (held) publishRows((rows) => ({ ...rows, listFailure: held }))
        }, UNANSWERED_QUIET_MS),
      }
    return said
  }
  // Asked again soon, while the connection stands. One that is down reads
  // again when it is back, and a window that nobody can see waits to be seen.
  const retrySoon = (): void => {
    if (closed || following === null || retryTimer !== null) return
    retryTimer = setTimeout(
      () => {
        retryTimer = null
        if (state === 'open' && activity.get().visible) readRows()
        else retrySoon()
      },
      retryDelayMs(history?.failures ?? 1),
    )
  }

  let rowsOut = false
  let rowsWaiting = new Set<RowsPart>()
  let history: ReadHistory | undefined
  const readRows = (parts: ReadonlySet<RowsPart> = EVERY_PART): void => {
    if (closed) return
    if (rowsOut) {
      // A read is out, and may have left before whatever prompted this one:
      // what is asked now runs when it lands, once.
      for (const part of parts) rowsWaiting.add(part)
      return
    }
    const wantBrowse = parts.has('browse')
    const wantList = parts.has('conversations')
    if (!wantBrowse && !wantList) return
    rowsOut = true
    if (wantBrowse) publishRows((rows) => ({ ...rows, loading: true }))
    // The clock and its backoff are about the chats: a browse on its own (a
    // workspace push) leaves them alone.
    const askedAt = Date.now()
    if (wantList) history = { askedAt, failures: history?.failures ?? 0 }
    // A read that hangs is an environment not answering, said once the grace
    // has passed; the read landing later replaces it either way.
    let landed = false
    const grace = wantList
      ? setTimeout(() => {
          if (landed) return
          publishRows((rows) => ({
            ...rows,
            listFailure: failureToSay(
              { kind: 'unavailable', message: copy.studio.environmentChats.offline },
              rows.listFailure,
            ),
          }))
        }, ANSWER_GRACE_MS)
      : undefined
    let failed = false
    let notAnswered = false
    void (async () => {
      const result = wantBrowse ? await browseEnvironment(target, ask) : null
      // Its chats too, once it has answered. A device that may not read them,
      // or a Studio that does not serve them, lists none.
      const listed = wantList && (result === null || result.reachable) ? await listEnvironmentChats(target, ask) : null
      // A paired desktop's chat containers, read with its own chats. A read that fails keeps the last list.
      const containers =
        listed?.ok && parseEnvironmentRoute(target.route)?.kind === 'tailnet'
          ? await ask(async (client) =>
              client.supports(STUDIO_CONTAINER_CHAT_LIST_CAPABILITY)
                ? containerChatsOf(await client.request('containerChats.list', {}))
                : [],
            ).catch(() => undefined)
          : undefined
      // What this read says of the chats: listed (or a refusal that is the
      // answer, which lists none), or why the rows it had are kept.
      const failure: EnvironmentListFailure | null | undefined =
        result && !result.reachable
          ? {
              kind: result.unauthorized ? 'unauthorized' : 'unavailable',
              message: result.unreachableReason ?? copy.studio.environmentChats.offline,
            }
          : !wantList
            ? undefined
            : listed === null
              ? { kind: 'unavailable', message: copy.studio.environmentChats.offline }
              : listed.ok
                ? null
                : listFailureOf(listed.code, listed.message)
      failed = failure !== null && failure !== undefined
      notAnswered = failure?.kind === 'unavailable'
      const answered = wantList && failure === null
      publishRows((rows) => {
        const next: EnvironmentRows = { ...rows, at: Date.now() }
        if (result) {
          // One that did not answer keeps its last rows; only an answer replaces them.
          if (result.reachable) {
            next.browse = result
            next.browseAskedAt = askedAt
          }
          next.loading = false
          next.error = result.reachable ? null : (result.unreachableReason ?? copy.studio.environmentChats.offline)
          if (result.chatRecord) next.chatRecord = result.chatRecord
        }
        if (answered) {
          next.conversations = listed?.ok ? listed.conversations : []
          next.listedAt = Date.now()
          next.listAskedAt = askedAt
        }
        if (listed?.ok) next.access = listed.access
        if (containers) next.containerChats = containers
        if (failure !== undefined) next.listFailure = failureToSay(failure, rows.listFailure)
        return next
      })
      // A chat it no longer lists keeps no last-known conversation here. The
      // list cannot say it left one out (a workspace whose chats could not be
      // read is skipped there), so a chat is dropped only when its workspace
      // is gone from what the machine holds too, as its newest whole browse says.
      const listedId = current?.welcome?.environment?.id
      const held = snapshot.rows.browse
      const holdsAll = held?.reachable === true && !held.gaps.some((gap) => gap.part === 'workspaces')
      if (answered && listed?.ok && held && holdsAll && snapshots && listedId && isEnvironmentId(listedId))
        void snapshots
          .keepChats(
            listedId,
            new Set([
              ...listed.conversations.map((conversation) => conversation.workspaceId),
              ...held.workspaces.map((workspace) => workspace.id),
            ]),
          )
          .catch(() => undefined)
      // A list asked after the machine was removed says it is back (re-paired,
      // added again), whether or not the machine could say what it holds whole;
      // but only over a route the window's list still names (none read yet: a
      // web tab's), so a desktop just unpaired answering once more on a
      // socket still open does not let itself back in.
      const listedHere = directory.size === 0 || directory.has(target.route)
      if (answered && listedId && isEnvironmentId(listedId) && listedHere) {
        rememberEnvironment(listedId, askedAt)
        void snapshots?.admit(listedId, askedAt).catch(() => undefined)
      }
      if (result?.reachable || answered) {
        readLive = true
        keep()
      }
    })()
      .catch((error: unknown) => {
        failed = true
        notAnswered = true
        const message = errorMessage(error)
        publishRows((rows) => ({
          ...rows,
          loading: false,
          error: message,
          at: Date.now(),
          listFailure: failureToSay({ kind: 'unavailable', message }, rows.listFailure),
        }))
      })
      .finally(() => {
        landed = true
        if (grace !== undefined) clearTimeout(grace)
        if (history && wantList) history = { ...history, failures: failed ? history.failures + 1 : 0 }
        rowsOut = false
        const waiting = rowsWaiting
        rowsWaiting = new Set()
        // Its chats did not answer, and it has just answered a browse: they
        // are read now, rather than left saying it is not answering until the
        // clock comes round.
        const listUnanswered = unanswered !== null || snapshot.rows.listFailure?.kind === 'unavailable'
        if (!wantList && !failed && listUnanswered) waiting.add('conversations')
        if (waiting.size > 0) readRows(waiting)
        else if (notAnswered) retrySoon()
      })
  }

  // ── Its last-known rows ─────────────────────────────────────────────────

  // Whether a read of its own has answered: from then on the cache is only
  // written, never drawn from.
  let readLive = false
  let cachedId: string | null = null
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let saved: EnvironmentRows | null = null
  const save = (): void => {
    saveTimer = null
    const id = current?.welcome?.environment?.id ?? cachedId
    const rows = snapshot.rows
    if (!cache || !id || !isEnvironmentId(id) || rows === saved) return
    const kept = cachedRowsOf(rows)
    if (!kept) return
    saved = rows
    void cache.save(id, kept).catch(() => undefined)
  }
  const keep = (): void => {
    if (cache && saveTimer === null && !closed) saveTimer = setTimeout(save, CACHE_SAVE_MS)
  }
  // Who waits for the environment's id (`whenEnvironmentId`).
  let idWaiters: ((id: string | null) => void)[] = []
  const knownId = (): string | null => current?.welcome?.environment?.id ?? cachedId
  function tellId(): void {
    const id = closed ? null : knownId()
    if (!closed && id === null) return
    const waiting = idWaiters
    idWaiters = []
    for (const resolve of waiting) resolve(id)
  }
  const whenEnvironmentId = (): Promise<string | null> => {
    const id = knownId()
    if (id !== null || closed) return Promise.resolve(closed ? null : id)
    return new Promise((resolve) => idWaiters.push(resolve))
  }
  const loadCached = (environmentId: string): void => {
    if (cachedId !== null || closed || !isEnvironmentId(environmentId)) return
    // Its id is known from here, kept or not: its chats' last-known conversations are kept by it.
    cachedId = environmentId
    tellId()
    if (!cache) return
    void cache.load(environmentId).then(
      (kept) => {
        if (!kept || readLive || closed) return
        // Drawn where nothing has been read yet; a read that answers replaces it.
        const { listAskedAt: _askedAt, ...known } = kept
        publishRows((rows) => ({ ...known, ...rows, browse: rows.browse ?? known.browse }))
      },
      () => undefined,
    )
  }

  // What its pushes and its reconnects said moved, waiting for the burst to
  // settle, or for the window to be seen again.
  const changed = new Set<RowsPart>()
  let changeTimer: ReturnType<typeof setTimeout> | null = null
  const flushChanges = (): void => {
    if (closed || changeTimer !== null || changed.size === 0 || !activity.get().visible) return
    changeTimer = setTimeout(() => {
      changeTimer = null
      if (closed || !activity.get().visible) return
      const parts = new Set(changed)
      changed.clear()
      readRows(parts)
    }, CHANGE_SETTLE_MS)
  }
  const noteChange = (...parts: RowsPart[]): void => {
    for (const part of parts) changed.add(part)
    flushChanges()
  }

  const reread = (trigger: 'clock' | 'focus'): void => {
    if (closed || rowsOut) return
    // Away is the connection's to notice: it reads again once it is back. A
    // connection let go or refused is asked again when a person comes back.
    const askable = state === 'open' || (trigger === 'focus' && hold === null)
    if (askable && readDue(history, trigger, Date.now())) readRows()
  }

  const follow = (): void => {
    if (following || closed) return
    const stopSessions = readsSessions
      ? services.sessions.onLifecycleEvent((event) => {
          if (movesSessionList(event)) schedule()
        })
      : () => undefined
    const stopChanges =
      services.followPush?.({
        topic: 'conversations.changed',
        params: {},
        capability: STUDIO_CONVERSATIONS_CAPABILITY,
        onPayload: (change) => noteChange(change.what === 'workspaces' ? 'browse' : 'conversations'),
      }) ?? (() => undefined)
    // Its projects, whole: once each time it is reached, and on every change.
    const stopProjects =
      services.followPush?.({
        topic: 'projects.changed',
        params: {},
        capability: STUDIO_PROJECTS_CAPABILITY,
        onPayload: ({ projects }) => {
          publishRows((rows) => ({ ...rows, projects, projectsHeard: true }))
          keep()
        },
      }) ?? (() => undefined)
    // The first open is the first read's, which waits on it; each one after is
    // the environment back, which may have missed a push.
    let opened = false
    const stopOpen = watchOpen(() => {
      if (opened || !reading) read()
      if (opened) noteChange(...EVERY_PART)
      opened = true
    })
    const clock = setInterval(() => {
      if (activity.get().visible) reread('clock')
    }, REREAD_TICK_MS)
    let front = activity.get().visible && activity.get().focused
    const stopActivity = activity.subscribe((now) => {
      const atFront = now.visible && now.focused
      if (atFront && !front) reread('focus')
      front = atFront
      if (now.visible) flushChanges()
      if (now.visible && sessionsMissed) schedule()
    })
    // With no connection to wake, because none was ever made or it closed for good, reading makes one.
    const stopWake = onEnvironmentStudioWake((route) => {
      if (hold !== null || (route !== null && route !== target.route)) return
      read()
      readRows()
    })
    following = () => {
      stopWake()
      stopSessions()
      stopChanges()
      stopProjects()
      stopOpen()
      clearInterval(clock)
      stopActivity()
    }
    snapshot = notingAway(snapshot)
    read()
    readRows()
  }
  const unfollow = (): void => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    if (changeTimer !== null) clearTimeout(changeTimer)
    changeTimer = null
    clearUnanswered()
    following?.()
    following = null
    snapshot = notingAway(snapshot)
  }

  return {
    route: target.route,
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      follow()
      return () => listeners.delete(listener)
    },
    watch(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    refresh() {
      read()
      readRows()
    },
    reread,
    loadCached,
    environmentId: knownId,
    whenEnvironmentId,
    client,
    welcome: () => current?.welcome ?? null,
    watchOpen,
    rest() {
      if (closed) return
      unfollow()
      release()
      markStale()
    },
    close() {
      if (closed) return
      closed = true
      tellId()
      unfollow()
      // What was read is kept for the next start, not lost with the source.
      if (saveTimer !== null) {
        clearTimeout(saveTimer)
        save()
      }
      listeners.clear()
      openListeners.clear()
      release()
    },
  }
}

// ── The environments this window follows ─────────────────────────────────────

/**
 * An environment this window follows, by its best route. A resting one is not
 * asked anything: its last-known rows are drawn, as not connected, until it
 * runs or a chat on it is opened (`environmentChatSourceFor`).
 */
export type FollowedEnvironment = EnvironmentTarget & { resting?: boolean }

/**
 * Whether an environment is followed only from its last-known rows: a WSL
 * distribution that is not running (owner ruling 2026-11-28). Reaching its
 * Studio would start the distribution, which costs memory and seconds on the
 * PCs that run it, just to list its chats. Whether it runs is main's reading
 * of `wsl.exe --list --verbose`, which starts nothing; once it runs, or a chat
 * there is opened or started, it is followed like any other.
 *
 * A paired desktop's chat container (`relay:`) rests too, unless its chat is
 * the one that this window shows (`awake`). Its socket is carried by that
 * desktop and counts against this device's sockets there, and opening it
 * starts the container. Its chats are drawn from the desktop's own list.
 */
function restsUntilRunning(entry: Pick<EnvironmentEntry, 'routes' | 'connection'>, awake: string | null): boolean {
  const best = entry.routes[0]
  if (best?.kind === 'relay') return formatEnvironmentRoute(best) !== awake
  return best?.kind === 'wsl' && entry.connection.state !== 'up'
}

/** The window's own Studio, as it is followed before the environment list has named it. */
export const WINDOW_STUDIO_TARGET: FollowedEnvironment = Object.freeze({
  route: WINDOW_STUDIO_ROUTE,
  name: copy.studio.environmentChats.thisComputer,
})

/**
 * Every environment the list holds, each once, by its best route: this
 * window's own Studio first, then every paired desktop, saved SSH machine and
 * WSL distribution, whether or not the window holds a chat of it. Its rows
 * are read in the background and drawn from its last-known list until it
 * answers, so one that does not answer slows nothing; a WSL distribution that
 * is not running rests (`restsUntilRunning`). The window's own Studio is
 * followed even before the list names it (a web tab has no list): its chats
 * are rows like any other environment's.
 */
export function environmentTargetsToFollow(
  entries: readonly Pick<EnvironmentEntry, 'routes' | 'displayName' | 'connection'>[],
  /** The `relay:` route of the chat that the window shows, which is followed live. */
  awake: string | null = null,
): FollowedEnvironment[] {
  const targets = new Map<string, FollowedEnvironment>([[WINDOW_STUDIO_ROUTE, WINDOW_STUDIO_TARGET]])
  for (const entry of entries) {
    const best = entry.routes[0]
    if (!best || !isEnvironmentRoute(best)) continue
    if (best.kind === 'local') {
      targets.set(WINDOW_STUDIO_ROUTE, { route: WINDOW_STUDIO_ROUTE, name: entry.displayName })
      continue
    }
    const formatted = formatEnvironmentRoute(best)
    if (targets.has(formatted)) continue
    targets.set(formatted, {
      route: formatted,
      name: entry.displayName,
      ...(restsUntilRunning(entry, awake) ? { resting: true } : {}),
    })
  }
  return [...targets.values()]
}

/**
 * The listed environments, then the routes the window's copies name that the
 * list does not follow by (a machine both paired and saved over SSH). A WSL
 * distribution's copy never starts it: one the list does not say is running
 * rests, as a listed one does.
 */
export function withRecordedTargets(
  listed: readonly FollowedEnvironment[],
  recorded: readonly EnvironmentTarget[],
): FollowedEnvironment[] {
  const routes = new Set(listed.map((target) => target.route))
  return [
    ...listed,
    ...recorded
      .filter((target) => !routes.has(target.route))
      .map((target) => (parseEnvironmentRoute(target.route)?.kind === 'wsl' ? { ...target, resting: true } : target)),
  ]
}

type Followed = {
  target: EnvironmentTarget
  source: EnvironmentChatSource
  stop: () => void
  /** Only its last-known rows are drawn; nothing is asked of it. */
  resting: boolean
  /** A chat view reads through it, so it is followed whatever the list says of it. */
  pinned: boolean
}

const followed = new Map<string, Followed>()
const followedListeners = new Set<() => void>()

const tellFollowed = (): void => {
  for (const listener of [...followedListeners]) listener()
}

/** Each route's environment id, as the window's environment list last said it. */
let directory: ReadonlyMap<string, string> = new Map()

/** Forget the routes the window's list named, as a window that has read none. */
export function resetEnvironmentDirectoryForTests(): void {
  directory = new Map()
}

/** A source followed from now draws its environment's last-known rows, when the list knows its id. */
function track(target: EnvironmentTarget, source: EnvironmentChatSource, resting: boolean): Followed {
  const stop = resting ? source.watch(tellFollowed) : source.subscribe(tellFollowed)
  const entry: Followed = { target, source, stop, resting, pinned: false }
  followed.set(target.route, entry)
  const id = directory.get(target.route)
  if (id) source.loadCached(id)
  return entry
}

/** A resting environment followed from now: its source starts reading it. */
function wake(entry: Followed): void {
  if (!entry.resting) return
  entry.stop()
  entry.stop = entry.source.subscribe(tellFollowed)
  entry.resting = false
}

/**
 * The environments this desktop knows, as the window's list says them (every
 * route of each, by its id): each followed source draws its environment's
 * last-known rows. Nothing is let go of here: the list can be partial (a
 * start before every machine has answered) or shrink for a while (a
 * distribution turned off), so what the window keeps of a machine goes only
 * when the person removes it (`environmentOwnedData.ts`).
 */
export function knowEnvironments(
  entries: readonly { environmentId: string | null; routes: readonly string[] }[],
): void {
  if (entries.length === 0) return
  const next = new Map<string, string>()
  for (const entry of entries)
    if (entry.environmentId) for (const route of entry.routes) next.set(route, entry.environmentId)
  directory = next
  for (const [route, entry] of followed) {
    const id = next.get(route)
    if (id) entry.source.loadCached(id)
  }
}

/** What was followed last, for the routes that a view stops keeping awake. */
let lastFollowed: {
  targets: readonly FollowedEnvironment[]
  make: (target: EnvironmentTarget) => EnvironmentChatSource
} | null = null
/** The routes that something drawn beside another chat reads through, and how many of them there are. */
const keptAwake = new Map<string, number>()

/**
 * Keep a route followed live, though it rests otherwise: a paired desktop's
 * chat container is followed only while the window shows its chat, and a
 * project's thread in one shows beside the project's chat. The returned call
 * lets it rest again.
 */
export function keepEnvironmentAwake(route: string): () => void {
  keptAwake.set(route, (keptAwake.get(route) ?? 0) + 1)
  if (environmentResting(route) && lastFollowed) followEnvironmentChats(lastFollowed.targets, lastFollowed.make)
  return () => {
    const left = keptAwake.get(route)! - 1
    if (left > 0) return void keptAwake.set(route, left)
    keptAwake.delete(route)
    if (lastFollowed) followEnvironmentChats(lastFollowed.targets, lastFollowed.make)
  }
}

/**
 * Follow exactly these environments' chats from this window: a route not
 * followed yet gets its source, and a route no longer named lets its source
 * and its connection go. One that rests is drawn from its last-known rows; one
 * that stops running goes back to resting, unless a chat view reads through it.
 */
export function followEnvironmentChats(
  targets: readonly FollowedEnvironment[],
  make: (target: EnvironmentTarget) => EnvironmentChatSource = (target) => createEnvironmentChatSource(target),
): void {
  lastFollowed = { targets, make }
  const wanted = new Map(
    targets.map((target) => [target.route, keptAwake.has(target.route) ? { ...target, resting: false } : target]),
  )
  let changed = false
  for (const [route, entry] of followed) {
    const want = wanted.get(route)
    // A chat container's chat that is no longer shown lets its socket go, opened by a chat view or not.
    const pinned = entry.pinned && !route.startsWith('relay:')
    if (want && (pinned || entry.resting || want.resting !== true)) continue
    // It rests as the same source, since a chat view that is kept for when it is shown again holds it.
    if (want && route.startsWith('relay:')) {
      entry.stop()
      entry.stop = entry.source.watch(tellFollowed)
      entry.resting = true
      entry.source.rest()
      changed = true
      continue
    }
    // Gone from the list, or a distribution that stopped: its connection goes,
    // and one still listed is drawn again from its last-known rows.
    entry.stop()
    entry.source.close()
    followed.delete(route)
    changed = true
  }
  for (const [route, target] of wanted) {
    const known = followed.get(route)
    if (known) {
      // A chat view that was restored before the list was read followed the
      // route by the route itself. The list says what its environment is called.
      if (known.target.name !== target.name) {
        known.target = { route, name: target.name }
        changed = true
      }
      if (known.resting && target.resting !== true) {
        wake(known)
        changed = true
      }
      continue
    }
    track({ route: target.route, name: target.name }, make(target), target.resting === true)
    changed = true
  }
  if (changed) tellFollowed()
}

/** Whether the window follows a route only from its last-known rows (`FollowedEnvironment.resting`). */
export function environmentResting(route: string): boolean {
  return followed.get(route)?.resting === true
}

/** The sources this window follows now. */
export function followedEnvironmentChats(): EnvironmentChatSource[] {
  return [...followed.values()].map((entry) => entry.source)
}

/** The environments this window follows now, each as it is asked: its route and its name. */
export function followedEnvironmentTargets(): EnvironmentTarget[] {
  return [...followed.values()].map((entry) => entry.target)
}

/** Hear the followed set change, or any followed source's list. Returns the unsubscriber. */
export function onFollowedEnvironmentChats(listener: () => void): () => void {
  followedListeners.add(listener)
  return () => followedListeners.delete(listener)
}

/**
 * The followed source of a route, followed from now if it was not, and woken
 * if it rested: what a chat view on it reads through. It stays followed while
 * the environment is listed, so a chat open on a distribution keeps it.
 */
export function environmentChatSourceFor(target: EnvironmentTarget): EnvironmentChatSource {
  const known = followed.get(target.route)
  if (known) {
    known.pinned = true
    if (known.resting) {
      wake(known)
      tellFollowed()
    }
    return known.source
  }
  const entry = track(target, createEnvironmentChatSource(target), false)
  entry.pinned = true
  tellFollowed()
  return entry.source
}
