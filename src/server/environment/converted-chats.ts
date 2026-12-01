import { randomUUID } from 'node:crypto'

import { parseEnvironmentRoute } from '../../../packages/studio-protocol/src/environment'
import { STUDIO_WORKSPACE_SYNC_CAPABILITY } from '../../../packages/studio-protocol/src/handshake'
import type { StudioWorkspaceSyncCommandResult } from '../../../packages/studio-protocol/src/public'
import type { EnvironmentClients } from '../../shared/environment-clients'
import type { ConvertedChat, ConvertedRelease } from '../../shared/workspace-sync'
import type { StudioDatabase } from '../db/database'

// The records that stood here for another machine's chat, as format 10 left
// them (`db/converted-chats-step.ts`): where each chat is now, the record a
// hand-over has yet to deliver, and what its machine is yet to let go of. The
// hand-over reads the records from here and lets each go once it is planned
// (environment-migration-stores.ts); a window reads where each chat went, to
// move what it filed under the old record (its drafts, a link) and to leave
// out a machine's row of a chat that is this computer's now.

export type ConvertedChatsStore = {
  /** Every row, as it stands. */
  list(): ConvertedChat[]
  /** The records still waiting to be handed over, with the route each goes to. */
  waitingBodies(): Array<{ oldId: string; route: string; body: Record<string, unknown> }>
  /** A record now planned for its hand-over: its body is the hand-over's from here on. */
  letGo(oldId: string): Promise<void>
  /** Its machine has let go of what it was to. */
  released(oldId: string): Promise<void>
}

type Row = {
  old_id: string
  route: string
  chat_id: string
  address: string | null
  here: number
  body: string | null
  release: string | null
}

const parseRelease = (text: string | null): ConvertedRelease | null => {
  if (!text) return null
  try {
    const parsed = JSON.parse(text) as { chat?: unknown; agents?: unknown }
    if (parsed.chat === true) return { chat: true }
    if (Array.isArray(parsed.agents))
      return { agents: parsed.agents.filter((id): id is string => typeof id === 'string') }
  } catch {
    // A release that does not read is none.
  }
  return null
}

export function createConvertedChatsStore(database: Pick<StudioDatabase, 'readNow' | 'run'>): ConvertedChatsStore {
  const rows = database
    .readNow<Row>('SELECT old_id, route, chat_id, address, here, body, release FROM converted_chats ORDER BY old_id')
    .map((row) => ({
      chat: {
        oldId: row.old_id,
        route: row.route,
        chatId: row.chat_id,
        address: row.address,
        here: row.here === 1,
        release: parseRelease(row.release),
      } satisfies ConvertedChat,
      body: row.body,
    }))
  const byId = new Map(rows.map((row) => [row.chat.oldId, row]))
  return {
    list: () => rows.map((row) => ({ ...row.chat })),
    waitingBodies: () =>
      rows.flatMap((row) => {
        if (row.chat.here || row.body === null) return []
        try {
          const body = JSON.parse(row.body) as unknown
          return typeof body === 'object' && body !== null && !Array.isArray(body)
            ? [{ oldId: row.chat.oldId, route: row.chat.route, body: body as Record<string, unknown> }]
            : []
        } catch {
          return []
        }
      }),
    async letGo(oldId) {
      const row = byId.get(oldId)
      if (!row || row.body === null) return
      await database.run('UPDATE converted_chats SET body = NULL WHERE old_id = ?', [oldId])
      row.body = null
    },
    async released(oldId) {
      const row = byId.get(oldId)
      if (!row || row.chat.release === null) return
      await database.run('UPDATE converted_chats SET release = NULL WHERE old_id = ?', [oldId])
      row.chat = { ...row.chat, release: null }
    },
  }
}

/**
 * Ask a machine to let go of its own record of the chats converted here, on
 * its connect: a WSL distribution's record of a terminal chat that is this
 * computer's now, or the terminal agents a split chat moved here. Record only
 * (`recordOnly`): nothing of the chat's folder, worktree or sessions there is
 * touched. Only once nothing of the route still waits for its hand-over, so
 * a record delivered after it cannot bring one back. Safe twice: a record or
 * agent the machine no longer has is let go of already. Until then a window
 * leaves out the machine's row of such a chat (`ConvertedChat.here`).
 */
export function createConvertedChatRelease(deps: {
  chats: ConvertedChatsStore
  clients: EnvironmentClients
  /** The routes with records still waiting for their machine (`EnvironmentMigration.waiting`). */
  waiting: () => readonly string[]
  log?: (message: string) => void
}): (route: string) => Promise<void> {
  const running = new Map<string, Promise<void>>()
  const run = async (route: string) => {
    const due = deps.chats.list().filter((chat) => chat.route === route && chat.release !== null)
    if (due.length === 0 || deps.waiting().includes(route)) return
    if (parseEnvironmentRoute(route)?.kind !== 'wsl') return
    const reached = await deps.clients.clientFor(route, STUDIO_WORKSPACE_SYNC_CAPABILITY)
    if (!reached.ok) return
    const snapshot = await reached.client.request('workspaceSync.snapshot', {})
    const windowId = String(snapshot.state.primaryWorkspaceWindowId ?? '')
    const send = async (command: Record<string, unknown>): Promise<boolean> => {
      const answer = (await reached.client.request('workspaceSync.dispatch', {
        commandId: `release-${randomUUID()}`,
        windowId,
        command,
      })) as StudioWorkspaceSyncCommandResult
      // One it no longer has is let go of already.
      if (answer.ok || answer.reason === 'unknown_workspace') return true
      deps.log?.(`${reached.name} did not let go of a chat that is this computer's now: ${answer.message}`)
      return false
    }
    for (const chat of due) {
      try {
        let done = true
        if (chat.release && 'chat' in chat.release)
          done = await send({ type: 'workspace.remove', payload: { workspaceId: chat.chatId, recordOnly: true } })
        else
          for (const agentId of chat.release?.agents ?? [])
            done =
              (await send({
                type: 'workspace.update_agent',
                payload: {
                  workspaceId: chat.chatId,
                  agentId,
                  patch: null,
                  configEditedAt: Date.now(),
                  recordOnly: true,
                },
              })) && done
        if (done) await deps.chats.released(chat.oldId)
      } catch (error) {
        deps.log?.(
          `${reached.name} could not be asked to let go of chat ${chat.chatId}: ${error instanceof Error ? error.message : String(error)}`,
        )
        return
      }
    }
  }
  return (route) => {
    const known = running.get(route)
    if (known) return known
    const work = run(route).finally(() => running.delete(route))
    running.set(route, work)
    return work
  }
}
