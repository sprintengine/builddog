import { hasBackgroundWork, type BackgroundWork } from '../../../server/core/background-work'
import type { SavedSshEnvironment } from '../../../shared/ssh-environments'
import { errorMessage } from '../../../shared/errors'

// When a chat's own container is stopped (docs/design/container-chats.md): it
// is stopped, never removed, while its chat rests, since the chat's history
// is kept by the server inside it. Settled, it is stopped once nothing runs
// in it; idle, once nothing has happened in the chat for a while. Its files
// stay, and the chat's next message starts it again.
//
// The design gives no times, so these are chosen here:
//
// - idle: 30 minutes with no turn running and nothing new in the chat, twice
//   the 15 minutes after which an idle chat's agent process is already ended
//   (`terminalIdleSuspendMinutes`), so a person reading a reply is not cut off;
// - settled: 2 minutes after it was settled, so a settle undone at once does
//   not stop and start the container;
// - either counts from the later of that and the moment the container was
//   last connected here or last used, so a container started again to be
//   used (or to be checked before it is deleted) is not stopped under the
//   person. A window with the chat open says so every minute, which counts as
//   use: a person reading the chat keeps its container running.
//
// A chat that waits on the person (an approval, a question) counts as
// running: stopping its container would lose what it asked. So does all the
// work that its server does on its own (`hasBackgroundWork`): a schedule with a
// run to come, a pull request watch, a message kept to send later, a resume set
// for when a usage limit resets, a compaction that is due, and a shell open in
// one of the chat's terminals. The server in the container holds them, and
// stopping it would end them.
//
// A chat can be deleted through its container's own server, from a paired
// desktop or the phone, which leaves the container behind. When that server
// answers and no longer lists the chat, no chat owns the container: its
// record forgets the chat, so that Settings lists it with Delete, and it is
// stopped. Nothing is removed. A server that does not answer, or a list that
// could not be read, changes nothing.
//
// A container that Docker did not stop, because it was slow or not running, is
// asked for again on its own, since its server is not connected any more and
// cannot be asked how its chat stands. That ends once it stops or is used.
//
// A managed policy that turns containers off stops them all when BuildDog
// starts, whatever their chats do (docs/managed-policy.md). Their servers
// outlive the app, so they would otherwise go on with their agents and
// schedules, and the policy lets nothing connect to them to ask. Docker is
// asked about each one, whatever its record says, because an earlier version
// could mark one stopped that still ran. It covers the containers made by hand
// too. The dog bots' own container is stopped by residents-computer.ts, unless
// its record says that it does not run.

export const CHAT_CONTAINER_REST = {
  idleMs: 30 * 60_000,
  settledMs: 2 * 60_000,
  /** How often each connected chat's container is asked how its chat stands. */
  checkEveryMs: 60_000,
}

/** A chat in a container, as its own server lists it. */
export type RestingChat = {
  /** When it was settled; null while it is in the list. */
  settledAt: number | null
  /** When anything last happened in it; null when its server does not say. */
  activityAt: number | null
  /** A turn runs, or the chat waits on the person. */
  working: boolean
}

/**
 * Whether a chat's container is stopped now, from how its chat stands and
 * when it was last connected here. `chat` is null when its server answered
 * and does not list it: the chat is gone, and no chat owns the container.
 */
export function restDecision(
  chat: RestingChat | null,
  upSince: number,
  now: number,
  timing: Pick<typeof CHAT_CONTAINER_REST, 'idleMs' | 'settledMs'> = CHAT_CONTAINER_REST,
): 'stop' | 'keep' | 'gone' {
  if (!chat) return 'gone'
  if (chat.working) return 'keep'
  if (chat.settledAt !== null) return now - Math.max(chat.settledAt, upSince) >= timing.settledMs ? 'stop' : 'keep'
  return now - Math.max(chat.activityAt ?? 0, upSince) >= timing.idleMs ? 'stop' : 'keep'
}

/** The phases in which a chat is working or waits on the person. */
const WORKING = new Set(['starting', 'running', 'waiting_for_approval', 'waiting_for_input'])

type Listed = {
  workspaces: Array<{ id: string; settledAt?: number | null; activityAt?: number; recencyAt?: number }>
  conversations: Array<{ workspaceId: string; phase: string; workingSince?: number }>
}

/** How a chat stands, from its server's two lists; null when it lists no such chat. */
export function restingChatOf(workspaceId: string, listed: Listed): RestingChat | null {
  const workspace = listed.workspaces.find((each) => each.id === workspaceId)
  if (!workspace) return null
  return {
    settledAt: typeof workspace.settledAt === 'number' ? workspace.settledAt : null,
    activityAt: workspace.activityAt ?? workspace.recencyAt ?? null,
    working: listed.conversations.some(
      (each) => each.workspaceId === workspaceId && (WORKING.has(each.phase) || each.workingSince !== undefined),
    ),
  }
}

export type ChatContainerRestDeps = {
  list(): SavedSshEnvironment[]
  /** The container's server, through main's own connection to it; null when it is not connected. */
  connection(id: string): {
    /** The environment id that the server answered as. */
    environmentId: string | null
    owner: {
      request(method: 'workspaces.list', params: Record<string, never>): Promise<{ workspaces: Listed['workspaces'] }>
      request(
        method: 'conversation.list',
        params: Record<string, never>,
      ): Promise<{ conversations: Listed['conversations'] }>
      request(method: 'environment.work', params: Record<string, never>): Promise<BackgroundWork>
    }
  } | null
  /** Hear each connection made: the container counts as just used from then. */
  onConnected(listener: (connection: { id: string }) => void): void
  /** Hear each use that a window reports (the chat is open there): it counts as just used. */
  onUsed?(listener: (id: string) => void): void
  stop(id: string): Promise<{ ok: boolean }>
  /** The managed policy: whether it turned containers off, and how one is stopped for it. */
  policy?: { off(): boolean; stop(id: string): Promise<{ ok: boolean }> }
  /** Write down that no chat owns the container any more: its chat is gone from its server. */
  disown(id: string): void
  now?(): number
  log?(message: string): void
  timing?: Partial<typeof CHAT_CONTAINER_REST>
}

/** The longest wait before a container that did not stop is tried again. Each wait is twice the one before. */
const STOP_RETRY_MAX_MS = 60 * 60_000

/** The check that stops each chat's container while its chat rests, on a clock. Returns the stopper. */
export function startChatContainerRest(deps: ChatContainerRestDeps): { check(): Promise<void>; stop(): void } {
  const timing = { ...CHAT_CONTAINER_REST, ...deps.timing }
  const now = deps.now ?? Date.now
  const upSince = new Map<string, number>()
  /** The containers that did not stop, and when each is tried again. */
  const retries = new Map<string, { at: number; waitMs: number }>()
  const used = (id: string): void => {
    upSince.set(id, now())
    retries.delete(id)
  }
  deps.onConnected((connection) => used(connection.id))
  deps.onUsed?.(used)
  let checking: Promise<void> | null = null
  const stopOrRetry = async (id: string, stop: (id: string) => Promise<{ ok: boolean }>): Promise<boolean> => {
    const before = retries.get(id)
    const { ok } = await stop(id)
    if (ok) retries.delete(id)
    else {
      const waitMs = before ? Math.min(before.waitMs * 2, STOP_RETRY_MAX_MS) : timing.checkEveryMs
      retries.set(id, { at: now() + waitMs, waitMs })
    }
    return ok
  }
  /** The containers that Docker has said do not run, since the policy turned them off. */
  const stoppedForPolicy = new Set<string>()
  const stopForPolicy = async (policy: NonNullable<ChatContainerRestDeps['policy']>): Promise<void> => {
    const hosts = new Map<string, SavedSshEnvironment[]>()
    for (const saved of deps.list()) {
      const container = saved.container
      if (!container || stoppedForPolicy.has(saved.id) || now() < (retries.get(saved.id)?.at ?? 0)) continue
      if (container.residents && !container.stopped && !container.provisioning) continue
      const host = JSON.stringify(container.host)
      hosts.set(host, [...(hosts.get(host) ?? []), saved])
    }
    // One at a time on each host, because a person may have many that do not run.
    const stopEach = async (each: SavedSshEnvironment[]): Promise<void> => {
      for (const saved of each) {
        const stopped = await stopOrRetry(saved.id, (id) =>
          policy.stop(id).catch((error: unknown) => {
            deps.log?.(`${saved.container!.name} was not stopped for the managed policy: ${errorMessage(error)}`)
            return { ok: false }
          }),
        )
        if (stopped) stoppedForPolicy.add(saved.id)
      }
    }
    await Promise.all([...hosts.values()].map(stopEach))
  }
  const checkOne = async (saved: SavedSshEnvironment): Promise<void> => {
    const retry = retries.get(saved.id)
    if (retry) {
      if (now() >= retry.at && (await stopOrRetry(saved.id, deps.stop))) upSince.delete(saved.id)
      return
    }
    // A container whose chat is still being started names no chat yet, so it is never asked about one.
    const workspaceId = saved.container?.chat?.workspaceId
    if (!workspaceId || saved.container?.stopped || saved.container?.provisioning) return
    const connection = deps.connection(saved.id)
    if (!connection) return
    if (!upSince.has(saved.id)) upSince.set(saved.id, now())
    // All three must be read for an answer: a request that fails throws, and nothing changes.
    const [workspaces, conversations, work] = await Promise.all([
      connection.owner.request('workspaces.list', {}),
      connection.owner.request('conversation.list', {}),
      connection.owner.request('environment.work', {}),
    ])
    const listed = restingChatOf(workspaceId, {
      workspaces: workspaces.workspaces,
      conversations: conversations.conversations,
    })
    const chat = listed && hasBackgroundWork(work) ? { ...listed, working: true } : listed
    const decision = restDecision(chat, upSince.get(saved.id)!, now(), timing)
    if (decision === 'keep') return
    if (decision === 'gone') {
      // Only the server that the chat was started on can say that it is gone.
      // Another one answering in the container (a data folder named for
      // another release of the app) has never held the chat.
      // A record that kept no id cannot tell the two apart, so its
      // container is left as it is.
      const startedOn = saved.container?.chat?.environmentId
      if (!startedOn || connection.environmentId !== startedOn) return
      deps.log?.(`Stopping ${saved.container!.name}: its chat is no longer on its server, so no chat owns it.`)
      deps.disown(saved.id)
    } else
      deps.log?.(`Stopping ${saved.container!.name}: its chat is ${chat?.settledAt !== null ? 'settled' : 'idle'}.`)
    if (await stopOrRetry(saved.id, deps.stop)) upSince.delete(saved.id)
  }
  const checkEach = (): Promise<unknown> =>
    Promise.all(
      deps
        .list()
        .map((saved) =>
          checkOne(saved).catch((error: unknown) =>
            deps.log?.(`Could not tell whether ${saved.container?.name ?? saved.id} rests: ${errorMessage(error)}`),
          ),
        ),
    )
  const check = (): Promise<void> => {
    checking ??= (deps.policy?.off() ? stopForPolicy(deps.policy) : checkEach())
      .then(() => undefined)
      .finally(() => {
        checking = null
      })
    return checking
  }
  const timer = setInterval(() => void check(), timing.checkEveryMs)
  timer.unref?.()
  if (deps.policy?.off()) void check()
  return { check, stop: () => clearInterval(timer) }
}
