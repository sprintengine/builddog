import type { StudioClient } from '../../../packages/client-runtime/src/public'
import {
  STUDIO_CONVERSATIONS_CAPABILITY,
  STUDIO_RESIDENT_COMPUTER_CAPABILITY,
  STUDIO_SESSION_CONTROLS_CAPABILITY,
  type ConversationThread,
} from '../../../packages/studio-protocol/src/public'
import { machineChatMovesList, machineChatPhase } from '../desktop/machine-chat-attention'
import { errorMessage } from '../../shared/errors'

// How the long-lived agents are doing, read from the server in their container
// while it runs: each one's chat, as that server lists it, and what it asked
// the person to do on the computer. One of these lasts as long as one
// connection to that server does.

/** How long a burst of changes in the container is folded into one read. */
const READ_SETTLE_MS = 300

export type ResidentsFollower = {
  /** The agents whose browser is followed, by id. */
  setResidents(ids: readonly string[]): void
  /** The reason that one gave for needing the person, or null. */
  helpOf(id: string): string | null
  readSoon(): void
  stop(): void
}

export function followResidents(
  client: StudioClient,
  heard: {
    /** Every chat on the server, each time that one may have changed. */
    chats(threads: ConversationThread[]): void
    /** One of them asked for help, or no longer needs it. */
    help(): void
    /** A chat's agent took a step of its work: it thinks, or uses a tool. */
    working(chat: { workspaceId: string | null; agentId: string }): void
    log(message: string): void
  },
): ResidentsFollower {
  const help = new Map<string, string>()
  const views = new Map<string, () => void>()
  const stops: Array<() => void> = []
  const environmentId = client.welcome?.environment?.id ?? ''
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let reading = false
  let again = false

  // One read at a time, so that an older list never lands on a newer one.
  const read = async (): Promise<void> => {
    if (reading) {
      again = true
      return
    }
    reading = true
    try {
      do {
        again = false
        const { conversations } = await client.request('conversation.list', {})
        if (stopped) return
        heard.chats(conversations)
      } while (again)
    } catch (error) {
      if (!stopped) heard.log(`The agents' chats were not read: ${errorMessage(error)}`)
    } finally {
      reading = false
    }
  }
  const readSoon = (): void => {
    if (stopped) return
    timer ??= setTimeout(() => {
      timer = null
      void read()
    }, READ_SETTLE_MS)
  }

  if (client.supports(STUDIO_CONVERSATIONS_CAPABILITY)) {
    stops.push(client.subscribe('conversations.changed', {}, { onPayload: readSoon }))
    if (client.supports(STUDIO_SESSION_CONTROLS_CAPABILITY))
      stops.push(
        client.subscribe(
          'conversation.attention',
          {},
          {
            onPayload: (payload) => {
              const event = machineChatPhase(payload, environmentId)
              if (!event) return
              if (event.phase === 'thinking' || event.phase === 'tool_use') heard.working(event)
              if (machineChatMovesList(event)) readSoon()
            },
          },
        ),
      )
    void read()
  }

  return {
    setResidents(ids) {
      if (stopped || !client.supports(STUDIO_RESIDENT_COMPUTER_CAPABILITY)) return
      const wanted = new Set(ids)
      for (const [id, stop] of [...views])
        if (!wanted.has(id)) {
          stop()
          views.delete(id)
          help.delete(id)
        }
      for (const id of wanted) {
        if (views.has(id)) continue
        views.set(
          id,
          client.subscribe(
            'computer.changed',
            { resident: id },
            {
              onPayload: (view) => {
                const reason = view.help?.reason ?? null
                if (stopped || reason === (help.get(id) ?? null)) return
                if (reason === null) help.delete(id)
                else help.set(id, reason)
                heard.help()
              },
            },
          ),
        )
      }
    },
    helpOf: (id) => help.get(id) ?? null,
    readSoon,
    stop() {
      stopped = true
      if (timer) clearTimeout(timer)
      for (const stop of [...stops, ...views.values()]) stop()
      views.clear()
    },
  }
}
