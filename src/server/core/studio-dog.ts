import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { AgentState } from '../../shared/agent-state'
import type { CliPermissionPreset } from '../../shared/cli-permission-preset'
import {
  DOG_NOTES_FILE,
  DOG_NOTES_MAX_CHARS,
  dogDefaultModel,
  dogInstruction,
  type EffectiveDogSettings,
} from '../../shared/dog'
import type { ConversationLaunchRequest, ConversationLaunchResult } from '../../main/conversation-launch-service'
import { copy } from '../../shared/copy'

// Dog's chat on this Studio (shared/dog.ts says what Dog is).
//
// The chat is found by the mark on its agent's record (`AgentState.dog`), so
// it needs no record of its own: it reopens after a restart wherever a window
// asks for it, and a chat that was deleted is simply made again. It is made
// through the same launch every chat takes, as a chat of its own in Dog's
// folder, named "Dog", on the model his settings name, in the mode that never
// asks: he has full permissions (owner ruling 2026-12-11). A chat of his from
// before that ruling is moved to the same mode when the Studio starts.

/** Who a model change from his settings is sent as, where a paired device's is sent as the device. */
export const DOG_SETTINGS_CLIENT_ID = 'studio-dog-settings'

/** The preset his chat runs at: the one with no approval cards. */
export const DOG_PERMISSION_PRESET: CliPermissionPreset = 'bypass'

type DogRecord = {
  folderPath?: string | null
  createdAt?: number
  agents: Record<string, Pick<AgentState, 'dog' | 'cliPermissionPreset' | 'cliPermissionMode'> | undefined>
}

export type StudioDogDeps = {
  records: () => Array<DogRecord & { id: string }>
  record: (workspaceId: string) => DogRecord | null | undefined
  launch: (request: ConversationLaunchRequest) => Promise<ConversationLaunchResult>
  settings: () => EffectiveDogSettings
  /** Whether Claude holds a sign-in here; unknown counts as signed in. */
  claudeSignedIn: () => boolean
  /** Turn on his chat's own Auto compact switch, so every window shows what the Studio does. */
  setAutoCompact: (workspaceId: string) => void
  /** Write the mode his chat runs in on its agent's record, which the chat's next session starts from. */
  setPermissionPreset: (chat: { workspaceId: string; agentId: string }, preset: CliPermissionPreset) => void
  /** His folder on this machine (`~/.builddog/dog`). */
  folder: () => string
  makeFolder?: (path: string) => Promise<unknown>
  readNotes?: (path: string) => Promise<string | null>
}

export type DogChatAnswer =
  { ok: true; workspaceId: string; agentId: string; created: boolean } | { ok: false; code: string; message: string }

export type StudioDog = {
  /** His chat, when there is one. */
  chat(): { workspaceId: string; agentId: string } | null
  /** His chat, made the first time. Two calls at once make one chat. */
  ensure(): Promise<DogChatAnswer>
  /** Move a chat of his that was made in another mode to full access. */
  holdFullAccess(): void
  /** Whether an agent is Dog's own. */
  isDogChat(agent: { workspaceId?: string; agentId: string }): boolean
  /** His standing instructions, for a session starting in his chat; null for any other chat. */
  instructionFor(chat: { workspaceId: string; agentId: string }): Promise<string | null>
  settings(): EffectiveDogSettings
}

async function readNotesFile(path: string): Promise<string | null> {
  try {
    // Read a little past the prompt's share, which dogInstruction cuts.
    const text = await readFile(path, 'utf8')
    return text.slice(0, DOG_NOTES_MAX_CHARS + 1)
  } catch {
    return null
  }
}

export function createStudioDog(deps: StudioDogDeps): StudioDog {
  const makeFolder = deps.makeFolder ?? ((path: string) => mkdir(path, { recursive: true }))
  const readNotes = deps.readNotes ?? readNotesFile

  const dogAgentOf = (record: DogRecord | null | undefined): string | null => {
    if (!record) return null
    for (const [agentId, agent] of Object.entries(record.agents ?? {})) if (agent?.dog === true) return agentId
    return null
  }

  const chat = (): { workspaceId: string; agentId: string } | null => {
    let found: { workspaceId: string; agentId: string; createdAt: number } | null = null
    for (const record of deps.records()) {
      const agentId = dogAgentOf(record)
      if (!agentId) continue
      const createdAt = record.createdAt ?? 0
      // The newest, should two have been made (two machines' records merged).
      if (!found || createdAt > found.createdAt) found = { workspaceId: record.id, agentId, createdAt }
    }
    return found ? { workspaceId: found.workspaceId, agentId: found.agentId } : null
  }

  let making: Promise<DogChatAnswer> | null = null

  const make = async (): Promise<DogChatAnswer> => {
    const folder = deps.folder()
    try {
      await makeFolder(folder)
    } catch (error) {
      return {
        ok: false,
        code: 'unavailable',
        message: copy.server.core.studioDog.couldNotMakeHisFolder(
          error instanceof Error ? error.message : String(error),
        ),
      }
    }
    const model = deps.settings().model ?? dogDefaultModel(deps.claudeSignedIn())
    const launched = await deps.launch({
      newChatIn: { folderPath: folder },
      cli: model.cli,
      // An empty model is the CLI's own default.
      ...(model.model ? { cliModel: model.model } : {}),
      permissionPreset: DOG_PERMISSION_PRESET,
      name: copy.server.core.studioDog.dog,
      chatName: copy.server.core.studioDog.dog,
      dog: true,
      sendFirst: false,
      // Whoever asked opens it: a window focuses it, and `dog.message` sends to it.
      background: true,
      startedBy: { kind: 'person' },
    })
    if (!launched.ok) return { ok: false, code: launched.code, message: launched.message }
    deps.setAutoCompact(launched.workspaceId)
    return { ok: true, workspaceId: launched.workspaceId, agentId: launched.agentId, created: true }
  }

  return {
    chat,
    async ensure() {
      const existing = chat()
      if (existing) return { ok: true, ...existing, created: false }
      making ??= make().finally(() => {
        making = null
      })
      return making
    },
    holdFullAccess() {
      const existing = chat()
      if (!existing) return
      const agent = deps.record(existing.workspaceId)?.agents?.[existing.agentId]
      if (agent?.cliPermissionPreset !== DOG_PERMISSION_PRESET || agent.cliPermissionMode)
        deps.setPermissionPreset(existing, DOG_PERMISSION_PRESET)
    },
    isDogChat({ workspaceId, agentId }) {
      if (workspaceId) return deps.record(workspaceId)?.agents?.[agentId]?.dog === true
      return deps.records().some((record) => record.agents?.[agentId]?.dog === true)
    },
    async instructionFor({ workspaceId, agentId }) {
      // His own agent alone: a sub-agent that he starts runs in his chat's
      // workspace, and it is not Dog.
      if (deps.record(workspaceId)?.agents?.[agentId]?.dog !== true) return null
      // Always his own folder, wherever his chat's folder is now.
      const notesPath = join(deps.folder(), DOG_NOTES_FILE)
      return dogInstruction({ notesPath, notes: await readNotes(notesPath) })
    },
    settings: deps.settings,
  }
}
