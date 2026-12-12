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
import { CONVERSATION_DEFAULT_MODEL_ID, cliForConversationProvider } from '../../shared/conversation-harness'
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
//
// His chat follows his model setting. A model on the CLI that his chat runs
// on is switched to as a chat's own model picker switches it, from its next
// turn (`followModel`). A setting that names another CLI, or a CLI that is no
// longer installed here, cannot be switched to inside a chat, so the next ask
// for his chat makes a new one, and the old one loses his mark and stays in
// the list as an ordinary chat.

/** The preset his chat runs at: the one with no approval cards. */
export const DOG_PERMISSION_PRESET: CliPermissionPreset = 'bypass'

type DogRecord = {
  folderPath?: string | null
  createdAt?: number
  settledAt?: number | null
  agents: Record<
    string,
    Pick<AgentState, 'dog' | 'conversation' | 'cli' | 'cliPermissionPreset' | 'cliPermissionMode'> | undefined
  >
}

export type StudioDogDeps = {
  records: () => Array<DogRecord & { id: string }>
  record: (workspaceId: string) => DogRecord | null | undefined
  launch: (request: ConversationLaunchRequest) => Promise<ConversationLaunchResult>
  settings: () => EffectiveDogSettings
  /**
   * The agent CLIs on this machine, by id: whether each one's command is
   * installed. A CLI that could not be checked is absent.
   */
  installedClis: () => Promise<Readonly<Record<string, boolean | undefined>>>
  /** Switch a chat to another model of its own CLI, as its model picker does. */
  setModel: (chat: { workspaceId: string; agentId: string }, modelId: string) => Promise<void>
  /** Take his mark off a chat, which then stays as an ordinary chat. */
  release: (chat: { workspaceId: string; agentId: string }) => void
  /** Bring his chat back when it was settled, since whoever asks for it is about to open it. */
  unsettle?: (workspaceId: string) => void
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
  /**
   * His chat, made the first time, and made again on the CLI that his model
   * setting names when his chat runs on another one or on a CLI that is no
   * longer installed. Two calls at once make one chat.
   */
  ensure(): Promise<DogChatAnswer>
  /** Move a chat of his that was made in another mode to full access. */
  holdFullAccess(): void
  /** Switch his chat to the model that his setting names, when it is on his chat's own CLI. */
  followModel(): Promise<void>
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

  const agentOf = (chat: { workspaceId: string; agentId: string }) =>
    deps.record(chat.workspaceId)?.agents?.[chat.agentId]

  /** The CLI that a chat runs on, from its record. */
  const cliOf = (chat: { workspaceId: string; agentId: string }): string | null => {
    const agent = agentOf(chat)
    return cliForConversationProvider(agent?.conversation?.providerId) ?? agent?.cli ?? null
  }

  /** Whether his chat has to be made again to follow his settings: another CLI, or his CLI gone from here. */
  const mustMove = async (chat: { workspaceId: string; agentId: string }): Promise<boolean> => {
    const runsOn = cliOf(chat)
    if (!runsOn) return false
    const wanted = deps.settings().model
    if (wanted) return wanted.cli !== runsOn
    const installed = await deps.installedClis().catch(() => ({}) as Record<string, boolean | undefined>)
    if (installed[runsOn] !== false) return false
    // Only to a CLI that is not missing too. With none of his CLIs installed
    // the default is one that is not there either, and a new chat on it would
    // be made again at every press.
    const target = dogDefaultModel(installed).cli
    return target !== runsOn && installed[target] !== false
  }

  let making: Promise<DogChatAnswer> | null = null

  const make = async (replacing: { workspaceId: string; agentId: string } | null): Promise<DogChatAnswer> => {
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
    const model =
      deps.settings().model ??
      dogDefaultModel(await deps.installedClis().catch(() => ({}) as Record<string, boolean | undefined>))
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
    // Only once the new chat is there, so that a launch that fails leaves him
    // the chat that he had.
    if (replacing) deps.release(replacing)
    return { ok: true, workspaceId: launched.workspaceId, agentId: launched.agentId, created: true }
  }

  return {
    chat,
    async ensure() {
      const existing = chat()
      if (existing && !(await mustMove(existing))) {
        // A settled chat is in no client's list of chats, and the phone opens him from that list.
        if (deps.record(existing.workspaceId)?.settledAt) deps.unsettle?.(existing.workspaceId)
        return { ok: true, ...existing, created: false }
      }
      making ??= make(existing).finally(() => {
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
    async followModel() {
      const existing = chat()
      const wanted = deps.settings().model
      if (!existing || !wanted || cliOf(existing) !== wanted.cli) return
      // An empty model is the CLI's own default.
      const modelId = wanted.model || CONVERSATION_DEFAULT_MODEL_ID
      if (agentOf(existing)?.conversation?.modelId === modelId) return
      await deps.setModel(existing, modelId)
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
