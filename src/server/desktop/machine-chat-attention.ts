import type { StudioClient } from '../../../packages/client-runtime/src/public'
import {
  STUDIO_SESSION_CONTROLS_CAPABILITY,
  type AgentPhase,
  type StudioChatAttention,
} from '../../../packages/studio-protocol/src/public'
import type { AgentPhaseEvent } from '../../shared/agent-runtime'

// The chats on the servers that this desktop holds (each of its WSL
// distributions, SSH machines and containers) raise the desktop's banners,
// its dock badge, its taskbar flash and its keep-awake, as its own chats do.
// Those chats run on their own servers, so the desktop's runtime never sees
// their events. Each of those servers works out its chats' phases itself
// (`conversation.attention`, `rpc/studio-chat-attention.ts`), and this desktop
// follows that topic on the owner connection that it already holds to the
// server, while the connection lasts. Each move goes to the shell on the same
// channel as a chat of its own, marked with the environment that holds the
// chat, so that a banner's click opens it by its address.
//
// The same moves tell this desktop's paired devices that its chat list may
// read differently (`conversations.changed`), when they change what a row
// shows: a turn that ends, or a chat that starts working, waits on a person
// or stops. A phone lists these chats from each server, and has no other way
// to hear of them between its polls. A step from thinking to a tool and back
// is still working, so it tells nothing.
//
// A paired desktop is never followed here: its chats raise banners on its own
// machine. Nothing that a phase says is kept: when a connection ends, an agent
// that was working is let go by keep-awake's own cap on an agent that reports
// nothing, as for any chat on a server of its own.

/** What following a server's chats needs of this desktop's owner client of it. */
export type AttentionClient = Pick<StudioClient, 'supports' | 'subscribe' | 'closed' | 'welcome'>

export type MachineChatAttention = {
  /**
   * A server of this desktop's connected: follow its chats on this client
   * until the client closes. The same client given again is followed once,
   * and a new client for the route replaces the old one.
   */
  follow(route: string, client: AttentionClient): void
  /** How many servers are followed. Exposed for tests. */
  followedCount(): number
  close(): void
}

const PHASES: ReadonlySet<string> = new Set<AgentPhase>([
  'starting',
  'thinking',
  'tool_use',
  'awaiting_input',
  'idle',
  'exited',
  'failed',
  'stalled',
])

const isPhase = (value: unknown): value is AgentPhase => typeof value === 'string' && PHASES.has(value)

/** The phases that a chat's row shows as one: at work. */
const WORKING: ReadonlySet<AgentPhase> = new Set<AgentPhase>(['starting', 'thinking', 'tool_use'])
const rowPhase = (phase: AgentPhase | null): string | null => (phase && WORKING.has(phase) ? 'working' : phase)

/** Whether a move changes what a chat's row in a list shows: a turn's end, or a change between working, waiting and stopped. */
export function machineChatMovesList(
  event: Pick<AgentPhaseEvent, 'phase' | 'previousPhase' | 'turnEnd' | 'turnFailure'>,
): boolean {
  return event.turnEnd || event.turnFailure || rowPhase(event.phase) !== rowPhase(event.previousPhase)
}

/**
 * A push as the shell's phase event, marked with the environment that holds
 * the chat; null for anything that is not a whole one.
 */
export function machineChatPhase(payload: unknown, environmentId: string): AgentPhaseEvent | null {
  if (!payload || typeof payload !== 'object') return null
  const said = payload as Partial<Record<keyof StudioChatAttention, unknown>>
  if (typeof said.workspaceId !== 'string' || !said.workspaceId) return null
  if (typeof said.agentId !== 'string' || !said.agentId) return null
  if (!isPhase(said.phase)) return null
  if (said.previousPhase !== null && !isPhase(said.previousPhase)) return null
  return {
    workspaceId: said.workspaceId,
    agentId: said.agentId,
    executionId: typeof said.executionId === 'string' ? said.executionId : null,
    phase: said.phase,
    previousPhase: said.previousPhase ?? null,
    event: typeof said.event === 'string' ? said.event : null,
    turnEnd: said.turnEnd === true,
    turnFailure: said.turnFailure === true,
    ts: typeof said.ts === 'number' && Number.isFinite(said.ts) ? said.ts : Date.now(),
    pendingWakeupAt: null,
    ...(said.backgroundWork === true ? { backgroundWork: true } : {}),
    machineChat: { environmentId, title: typeof said.title === 'string' ? said.title : null },
  }
}

export function createMachineChatAttention(deps: {
  /** Hand a move to the shell (`SERVER_EVENTS.attentionPhase`). */
  emit(event: AgentPhaseEvent): void
  /** Say that the chat list may read differently now (`machineChatMovesList`). */
  onListMoved?(): void
  log?(message: string): void
}): MachineChatAttention {
  const followed = new Map<string, { client: AttentionClient; stop(): void }>()
  let closed = false

  function follow(route: string, client: AttentionClient): void {
    if (closed) return
    const known = followed.get(route)
    if (known?.client === client) return
    known?.stop()
    const environmentId = client.welcome?.environment?.id
    if (!environmentId || !client.supports(STUDIO_SESSION_CONTROLS_CAPABILITY)) return
    const unsubscribe = client.subscribe(
      'conversation.attention',
      {},
      {
        onPayload: (payload) => {
          const event = machineChatPhase(payload, environmentId)
          if (!event) return
          deps.emit(event)
          if (machineChatMovesList(event)) deps.onListMoved?.()
        },
        onEnd: (error) => {
          if (error) deps.log?.(`The chats on ${route} stopped saying how they are doing: ${error.message}`)
        },
      },
    )
    const entry = {
      client,
      stop: () => {
        unsubscribe()
        if (followed.get(route) === entry) followed.delete(route)
      },
    }
    followed.set(route, entry)
    client.closed.then(entry.stop, entry.stop)
  }

  return {
    follow,
    followedCount: () => followed.size,
    close() {
      closed = true
      for (const entry of [...followed.values()]) entry.stop()
    },
  }
}
