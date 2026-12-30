import type { StudioClient } from '../../../packages/client-runtime/src/public'
import type { EnvironmentClients } from '../../shared/environment-clients'
import type { ConversationEvent, ConversationSessionSummary } from '../../shared/conversation-runtime'
import type { ElsewhereReach } from './elsewhere-threads'

// A stand-in for another machine's BuildDog, as far as a project's thread
// there needs one: its chats with their transcripts, the lists and the streams
// of them, and a connection that can go and come back. Its clock is an hour
// ahead, as a machine's may be.

export const HOUR = 3_600_000

export type FarChat = {
  id: string
  name: string
  agentId: string
  launchId: string
  prompt: string
  events: ConversationEvent[]
  session: Partial<ConversationSessionSummary> | null
  request: Record<string, unknown>
}

export function farMachine(environmentId = 'env-build-box', name = 'build-box') {
  const chats = new Map<string, FarChat>()
  const asked: { method: string; params: Record<string, unknown> }[] = []
  const followers = new Set<{ chatId: string; frame(frame: unknown): void }>()
  const subscribed = new Set<{ method: string; onPayload(payload: unknown): void }>()
  const onConnected = new Set<() => void>()
  const holds = new Set<{ route: string; heard(up: boolean): void }>()
  let live: { client: StudioClient; end(): void } | null = null
  const far = {
    environmentId,
    name,
    route: `tailnet:${environmentId}`,
    up: true,
    generation: 'one',
    /** How many events a page of a transcript holds. */
    pageSize: 50,
    chats,
    asked,
    connections: 0,
    holds,
    /** Answers a request in place of the machine, or throws. */
    answers: {} as Record<string, (params: Record<string, unknown>) => unknown>,
    /** What a create does after the chat is made, and before its answer is out. */
    afterCreate: null as null | (() => void),
    only: () => [...chats.values()][0]!,
    calls: (method: string) => asked.filter((each) => each.method === method),
    push(chat: FarChat, type: ConversationEvent['type'], payload: Record<string, unknown> = {}, tell = true) {
      const seq = (chat.events.at(-1)?.seq ?? 0) + 1
      const event = {
        id: `event-${far.generation}-${seq}`,
        seq,
        sessionId: `conv-${chat.id}`,
        workspaceId: chat.id,
        agentId: chat.agentId,
        providerId: 'claude-agent',
        modelId: 'opus',
        createdAt: Date.now() + HOUR,
        type,
        payload,
      } as unknown as ConversationEvent
      chat.events.push(event)
      if (tell) far.emit(chat, event)
      return event
    },
    emit(chat: FarChat, event: ConversationEvent) {
      for (const follower of followers)
        if (follower.chatId === chat.id) follower.frame({ type: 'event', event: structuredClone(event) })
    },
    /** One whole turn: the message, its start, and its end with a reply. */
    turn(chat: FarChat, message: string, reply: string, origin?: object) {
      far.push(chat, 'user_message', { text: message, ...(origin ? { origin } : {}) })
      far.push(chat, 'turn_started', { turnId: `t-${chat.events.length}` })
      far.end(chat, reply)
    },
    end(chat: FarChat, reply: string) {
      far.push(chat, 'turn_completed', { turnId: 't', stopReason: 'end_turn', text: reply })
    },
    stands(chat: FarChat, session: Partial<ConversationSessionSummary> | null) {
      chat.session = session && { ...chat.session, ...session }
      far.changed()
    },
    /** One of its lists changed, or something did that it does not name. */
    changed(what?: 'conversations' | 'workspaces') {
      for (const each of subscribed) if (each.method === 'conversations.changed') each.onPayload(what ? { what } : {})
    },
    artifacts(chat: FarChat, artifacts: { id: string; title: string }[]) {
      void chat
      for (const each of subscribed) if (each.method === 'artifacts.list') each.onPayload({ artifacts })
    },
    snapshot(chat: FarChat) {
      for (const follower of followers) if (follower.chatId === chat.id) follower.frame(snapshotOf(chat))
    },
    /** Its machine ends the stream of a chat, on a connection that stays. */
    breakStream(chat: FarChat) {
      for (const follower of [...followers]) {
        if (follower.chatId !== chat.id) continue
        followers.delete(follower)
        follower.frame({ type: 'error', message: 'It ended.' })
      }
    },
    down() {
      far.up = false
      const was = live
      live = null
      followers.clear()
      subscribed.clear()
      was?.end()
      for (const hold of holds) hold.heard(false)
    },
    back() {
      far.up = true
      for (const listener of onConnected) listener()
    },
  }

  const pageOf = (chat: FarChat, before: number) => {
    const older = chat.events.filter((event) => event.seq! < before)
    const events = structuredClone(older.slice(-far.pageSize))
    return { events, hasMore: older.length > events.length, beforeCursor: events[0]?.seq ?? null }
  }
  const snapshotOf = (chat: FarChat) => ({
    type: 'snapshot',
    page: pageOf(chat, Number.MAX_SAFE_INTEGER),
    generation: far.generation,
  })
  const summaryOf = (chat: FarChat) => ({
    sessionId: `conv-${chat.id}`,
    workspaceId: chat.id,
    agentId: chat.agentId,
    providerId: 'claude-agent',
    modelId: 'opus',
    status: 'active',
    phase: 'running',
    createdAt: Date.now() + HOUR,
    updatedAt: Date.now() + HOUR,
    capabilities: { resume: true },
    ...chat.session,
  })

  const table: Record<string, (params: Record<string, any>) => unknown> = {
    'session.list': ({ workspaceId }) => {
      const chat = chats.get(workspaceId)
      return { ok: true, sessions: chat?.session ? [summaryOf(chat)] : [] }
    },
    'conversation.list': () => ({
      conversations: [...chats.values()].map(({ id, agentId }) => ({
        workspaceId: id,
        agentId,
        branch: `agent/${id}`,
      })),
    }),
    'workspaces.list': () => ({
      workspaces: [...chats.values()].map(({ id, name: called, agentId }) => ({
        id,
        name: called,
        agentIds: [agentId],
      })),
    }),
    'projects.list': () => ({ projects: [] }),
    'files.defaultWorkspaceParent': () => ({ path: '/home/dev' }),
    'github.clone': ({ input }) => ({ ok: true, path: `/home/dev/${input.folderName}` }),
    'conversation.interrupt': () => ({}),
    'conversation.stop': () => ({}),
    'conversation.settle': () => ({}),
    'conversation.delete': ({ workspaceId }) => (chats.delete(workspaceId), {}),
    'conversation.send': () => ({}),
  }

  const connect = (): StudioClient => {
    let end = () => {}
    const closed = new Promise<void>((resolve) => (end = resolve))
    far.connections += 1
    const gone = () => Object.assign(new Error('The connection was lost.'), { kind: 'connection' })
    const client = {
      closed,
      clockOffset: () => HOUR,
      async request(method: string, params: Record<string, unknown>) {
        if (live?.client !== client) throw gone()
        asked.push({ method, params })
        const answer = (far.answers[method] ?? table[method])?.(params)
        if (answer === undefined) throw new Error(`The stand-in does not answer ${method}.`)
        return answer
      },
      subscribe(method: string, _params: unknown, { onPayload }: { onPayload(payload: unknown): void }) {
        const each = { method, onPayload }
        subscribed.add(each)
        return () => void subscribed.delete(each)
      },
      conversations: {
        async loadEarlier({ workspaceId }: { workspaceId: string }, before: number) {
          if (live?.client !== client) throw gone()
          const chat = chats.get(workspaceId)
          return chat ? { ok: true, page: pageOf(chat, before) } : { ok: false, message: 'No such chat.' }
        },
        follow({ workspaceId }: { workspaceId: string }, _options: unknown, frame: (frame: unknown) => void) {
          const each = { chatId: workspaceId, frame }
          followers.add(each)
          const chat = chats.get(workspaceId)
          queueMicrotask(() => {
            if (followers.has(each)) frame(chat ? snapshotOf(chat) : { type: 'error', message: 'No such chat.' })
          })
          return () => void followers.delete(each)
        },
      },
    } as unknown as StudioClient
    live = { client, end }
    return client
  }

  const clients: EnvironmentClients = {
    async clientFor(route: string) {
      if (route !== far.route || !far.up)
        return { ok: false as const, code: 'unavailable' as const, message: `${name} cannot be reached.` }
      return { ok: true as const, name, client: live?.client ?? connect() }
    },
    onConnected(listener: () => void) {
      onConnected.add(listener)
      return () => void onConnected.delete(listener)
    },
    hold(route: string, heard: (up: boolean) => void) {
      const each = { route, heard }
      holds.add(each)
      return () => void holds.delete(each)
    },
  } as unknown as EnvironmentClients

  const reach: ElsewhereReach = {
    clients,
    place: async (id) =>
      id === far.environmentId
        ? { ok: true, route: far.route }
        : { ok: false, code: 'unknown_environment', message: 'This computer does not know that machine.' },
    wake: async () => ({ ok: true }),
    async launch(_route, request) {
      const lost = { ok: false as const, code: 'unavailable', message: 'The connection was lost.', lost: true as const }
      if (!far.up) return lost as Awaited<ReturnType<ElsewhereReach['launch']>>
      asked.push({ method: 'launch', params: request as unknown as Record<string, unknown> })
      const refused = far.answers.launch?.(request as unknown as Record<string, unknown>)
      if (refused) return refused as Awaited<ReturnType<ElsewhereReach['launch']>>
      let chat = [...chats.values()].find((each) => each.launchId === request.launchCommandId)
      if (!chat) {
        chat = {
          id: `far-${chats.size + 1}`,
          name: request.name ?? '',
          agentId: request.agentId!,
          launchId: request.launchCommandId!,
          prompt: request.prompt ?? '',
          events: [],
          session: {},
          request: request as unknown as Record<string, unknown>,
        }
        chats.set(chat.id, chat)
        far.push(chat, 'user_message', { text: chat.prompt })
        far.push(chat, 'turn_started', { turnId: 't' })
      }
      far.afterCreate?.()
      if (!far.up) return lost as Awaited<ReturnType<ElsewhereReach['launch']>>
      return {
        ok: true,
        workspaceId: chat.id,
        agentId: chat.agentId,
        name: chat.name,
        cli: 'claude',
        providerId: 'claude-agent',
        modelId: 'opus',
        sessionId: `conv-${chat.id}`,
        worktree: { path: `/home/dev/.worktrees/${chat.id}`, branch: `agent/${chat.id}` },
      } as Awaited<ReturnType<ElsewhereReach['launch']>>
    },
    repositoryOf: async (folder) =>
      folder.endsWith('no-remote')
        ? null
        : {
            canonicalKey: 'github.com/acme/storefront',
            remoteUrl: 'https://github.com/acme/storefront.git',
            name: 'storefront',
          },
  }
  return Object.assign(far, { reach })
}

export type FarMachine = ReturnType<typeof farMachine>
