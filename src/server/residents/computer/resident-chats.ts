import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { ConversationLaunchRequest, ConversationLaunchResult } from '../../../main/conversation-launch-service'
import type { AgentState } from '../../../shared/agent-state'
import type { CliPermissionPreset } from '../../../shared/cli-permission-preset'
import { copy } from '../../../shared/copy'
import { CONVERSATION_DEFAULT_MODEL_ID, cliForConversationProvider } from '../../../shared/conversation-harness'
import { dogDefaultModel } from '../../../shared/dog'
import {
  RESIDENT_FOLDERS,
  RESIDENT_NOTES_FILE,
  RESIDENT_NOTES_MAX_CHARS,
  residentInstruction,
} from '../../../shared/residents'
import type { ResidentAnswer } from '../../rpc/studio-residents'
import type { StudioResidentComputer } from '../../rpc/studio-resident-computer'

// The long-lived agents' chats, on the server in their container: one for
// each, that never ends. A chat is found by the mark on its agent's record
// (`AgentState.resident`), as Dog's is (core/studio-dog.ts), so it is the same
// chat after a restart and is made again only when it was deleted.
//
// A resident's name and job are kept in its folder, because the desktop, which
// holds its record, may not be connected when a session starts here.

/** What a resident is, in its folder. */
export const RESIDENT_FILE = 'agent.json'

type Chat = { workspaceId: string; agentId: string }
type ChatRecord = {
  id: string
  createdAt?: number
  settledAt?: number | null
  agents?: Record<string, Pick<AgentState, 'resident' | 'conversation' | 'cli'> | undefined>
}

export type ResidentChatsDeps = {
  /** The home folder, whose `agents` folder holds each one's own. */
  home: string
  /** Whether their computer has a browser, which their instructions say. */
  browser: boolean
  records(): readonly ChatRecord[]
  launch(request: ConversationLaunchRequest): Promise<ConversationLaunchResult>
  /** The preset that asks for no approval, held to the policy's cap. */
  permissionPreset(): CliPermissionPreset
  /** The agent CLIs that are installed here, by id. One that could not be checked is absent. */
  installedClis(): Promise<Readonly<Record<string, boolean | undefined>>>
  /** Switch a chat to another model of its own CLI, as its model picker does. Whether it was switched. */
  setModel(chat: Chat, modelId: string): Promise<boolean>
  /** Turn on the chat's own Auto compact switch. */
  setAutoCompact(workspaceId: string): void
  /** Bring a settled chat back. */
  unsettle(workspaceId: string): void
  /** End the chat's work and delete it with its history. */
  deleteChat(workspaceId: string): Promise<{ ok: true } | { ok: false; message: string }>
}

export type ResidentChats = Pick<StudioResidentComputer, 'chat' | 'forget'> & {
  known(id: string): boolean
  /** The resident that a chat belongs to: every agent in it, a sub-agent that it started included. */
  residentOf(chat: { workspaceId?: string }): string | null
  /** The standing instructions for a session of the resident's own agent; null for any other. */
  instructionFor(chat: Chat): Promise<string | null>
}

export function createResidentChats(deps: ResidentChatsDeps): ResidentChats {
  const words = copy.server.residentsComputer
  const folderOf = (id: string) => join(deps.home, RESIDENT_FOLDERS, id)
  const markOf = (record: ChatRecord): { id: string; agentId: string } | null => {
    for (const [agentId, agent] of Object.entries(record.agents ?? {}))
      if (agent?.resident) return { id: agent.resident, agentId }
    return null
  }
  const chatsOf = (id: string) => deps.records().filter((record) => markOf(record)?.id === id)

  type Kept = { name: string; job: string | null; model: string | null }
  const readKept = async (id: string): Promise<Kept | null> => {
    try {
      const kept = JSON.parse(await readFile(join(folderOf(id), RESIDENT_FILE), 'utf8')) as Record<string, unknown>
      return typeof kept.name === 'string'
        ? {
            name: kept.name,
            job: typeof kept.job === 'string' ? kept.job : null,
            model: typeof kept.model === 'string' ? kept.model : null,
          }
        : null
    } catch {
      return null
    }
  }
  const keep = async (id: string, said: { name?: string; job?: string; model?: string }): Promise<void> => {
    const folder = folderOf(id)
    await mkdir(folder, { recursive: true })
    const before = await readKept(id)
    const next: Kept = {
      name: said.name ?? before?.name ?? words.anAgent,
      job: said.job ?? before?.job ?? null,
      model: said.model ?? before?.model ?? null,
    }
    if (before && before.name === next.name && before.job === next.job && before.model === next.model) return
    const file = join(folder, RESIDENT_FILE)
    await writeFile(`${file}.new`, `${JSON.stringify(next, null, 2)}\n`)
    await rename(`${file}.new`, file)
  }

  type Said = Parameters<StudioResidentComputer['chat']>[0]
  const settingOf = (model: NonNullable<Said['model']>): string => `${model.cli}/${model.model}`

  /**
   * Take the model that the person chose in Settings, once for each choice, so
   * that one picked in the chat since then stays. A chat cannot move to
   * another CLI, and one that never ends is not made again for it.
   */
  const followModel = async (id: string, record: ChatRecord, model: NonNullable<Said['model']>): Promise<void> => {
    const { agentId } = markOf(record)!
    const agent = record.agents![agentId]
    const cli = cliForConversationProvider(agent?.conversation?.providerId) ?? agent?.cli ?? null
    const setting = settingOf(model)
    if (cli !== model.cli || (await readKept(id))?.model === setting) return
    // An empty model is the CLI's own default.
    const modelId = model.model || CONVERSATION_DEFAULT_MODEL_ID
    if (agent?.conversation?.modelId === modelId || (await deps.setModel({ workspaceId: record.id, agentId }, modelId)))
      await keep(id, { model: setting })
  }

  type Made = Awaited<ReturnType<StudioResidentComputer['chat']>>
  const open = async (said: Said): Promise<Made> => {
    try {
      await keep(said.id, { name: said.name, job: said.job })
    } catch (error) {
      return {
        ok: false,
        error: {
          code: 'unavailable',
          message: words.couldNotMakeItsFolder(error instanceof Error ? error.message : String(error)),
        },
      }
    }
    const existing = chatsOf(said.id)[0]
    if (existing) {
      if (existing.settledAt) deps.unsettle(existing.id)
      // The chat opens on the model that it has when it cannot be switched.
      if (said.model) await followModel(said.id, existing, said.model).catch(() => undefined)
      return {
        ok: true,
        result: { workspaceId: existing.id, agentId: markOf(existing)!.agentId, created: false },
      }
    }
    const model = said.model ?? dogDefaultModel(await deps.installedClis().catch(() => ({})))
    const launched = await deps.launch({
      newChatIn: { folderPath: folderOf(said.id) },
      cli: model.cli,
      // An empty model is the CLI's own default.
      ...(model.model ? { cliModel: model.model } : {}),
      permissionPreset: deps.permissionPreset(),
      name: said.name,
      chatName: said.name,
      resident: said.id,
      sendFirst: false,
      background: true,
      startedBy: { kind: 'person' },
    })
    if (!launched.ok) return { ok: false, error: { code: 'unavailable', message: launched.message } }
    if (said.model) await keep(said.id, { model: settingOf(said.model) }).catch(() => undefined)
    deps.setAutoCompact(launched.workspaceId)
    return { ok: true, result: { workspaceId: launched.workspaceId, agentId: launched.agentId, created: true } }
  }

  // What is done to one resident takes turns, so that two calls at once make one chat.
  const turns = new Map<string, Promise<unknown>>()
  const inTurn = <T>(id: string, work: () => Promise<T>): Promise<T> => {
    const next = (turns.get(id) ?? Promise.resolve()).then(work)
    const settled = next.then(
      () => undefined,
      () => undefined,
    )
    turns.set(id, settled)
    void settled.then(() => {
      if (turns.get(id) === settled) turns.delete(id)
    })
    return next
  }

  return {
    chat: (said) => inTurn(said.id, () => open(said)),
    forget: (id) =>
      inTurn(id, async (): Promise<ResidentAnswer<Record<string, never>>> => {
        // The id names a folder that is deleted, so it is held to what a resident's id may be.
        if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/u.test(id))
          return { ok: false, error: { code: 'not_found', message: words.noSuchAgent } }
        for (const record of chatsOf(id)) {
          const deleted = await deps.deleteChat(record.id)
          if (!deleted.ok) return { ok: false, error: { code: 'unavailable', message: deleted.message } }
        }
        try {
          await rm(folderOf(id), { recursive: true, force: true })
        } catch (error) {
          return {
            ok: false,
            error: {
              code: 'unavailable',
              message: words.couldNotDeleteItsFolder(error instanceof Error ? error.message : String(error)),
            },
          }
        }
        return { ok: true, result: {} }
      }),
    known: (id) => chatsOf(id).length > 0,
    residentOf({ workspaceId }) {
      const record = workspaceId ? deps.records().find((each) => each.id === workspaceId) : undefined
      return record ? (markOf(record)?.id ?? null) : null
    },
    async instructionFor({ workspaceId, agentId }) {
      const id = deps.records().find((record) => record.id === workspaceId)?.agents?.[agentId]?.resident
      if (!id) return null
      const folder = folderOf(id)
      const notesPath = join(folder, RESIDENT_NOTES_FILE)
      const [kept, notes] = await Promise.all([readKept(id), readFile(notesPath, 'utf8').catch(() => null)])
      return residentInstruction({
        name: kept?.name ?? words.anAgent,
        job: kept?.job ?? null,
        folder,
        notesPath,
        // A little past what the instructions carry, so that they say where they were cut.
        notes: notes?.slice(0, RESIDENT_NOTES_MAX_CHARS + 1) ?? null,
        browser: deps.browser,
      })
    },
  }
}
