import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'

import type {
  StudioContainerPlace,
  StudioConversationCreate,
  StudioCreatedConversation,
} from '../../../packages/studio-protocol/src/public'
import type { ChatContainerAnswer, ChatContainerChat, ChatContainerRequest } from '../../shared/containers'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'

// A chat that asked for a fresh container (`conversation.create`'s
// `container`), as the desktop's server hands it to its shell
// (`SHELL_METHODS.chatContainerCreate`): the server, not a window, asks, so a
// chat started from any client of this desktop can have one. What the shell
// is given is the project's remote, never a path on this disk, and how the
// chat starts, already held to the caller's ceiling.

export type ChatContainerCreateInput = {
  place: StudioContainerPlace
  /** The project's folder on this computer; null for a chat under no project. */
  folder: string | null
  request: StudioConversationCreate
  launchCommandId: string
}

export type ChatContainerOutcome =
  | {
      ok: true
      conversation: StudioCreatedConversation
      /** The steps that the container's making took, in words, for a caller that lists them. */
      setup?: string[]
    }
  | { ok: false; code: string; message: string }

/** A create's id as the shell is given it: one that the server in the container takes, so a retry is the same chat there. */
export function shellCommandId(launchCommandId: string): string {
  return createHash('sha256').update(launchCommandId).digest('hex').slice(0, 32)
}

/** The address that a folder's `origin` remote names, or null when it has none (or is no repository). */
export function originOf(folder: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-C', folder, 'remote', 'get-url', 'origin'],
      { timeout: 10_000, windowsHide: true },
      (error, stdout) => resolve(error ? null : String(stdout).trim() || null),
    )
  })
}

/**
 * The address a container clones a project from. A GitHub SSH address
 * (`git@github.com:owner/repo.git`, `ssh://git@github.com/owner/repo`) is
 * cloned over HTTPS: a container holds no SSH key, and the GitHub sign-in on
 * its Docker host answers HTTPS. The project's own remote is not changed.
 * Any other address is kept as it is.
 */
export function containerCloneAddress(remote: string): string {
  const scp = /^[A-Za-z0-9_.-]+@github\.com:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/u.exec(remote)
  const url =
    /^ssh:\/\/(?:[A-Za-z0-9_.-]+@)?(?:ssh\.)?github\.com(?::\d+)?\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/u.exec(
      remote,
    )
  const path = scp?.[1] ?? url?.[1]
  return path ? `https://github.com/${path}.git` : remote
}

/** How the chat starts in the container: the members that mean something inside a fresh one. */
export function chatOfCreate(request: StudioConversationCreate): ChatContainerChat {
  return {
    ...(request.cli ? { cli: request.cli } : {}),
    ...(request.model ? { model: request.model } : {}),
    ...(request.prompt ? { prompt: request.prompt } : {}),
    ...(request.name ? { name: request.name } : {}),
    ...(request.permissionPreset ? { permissionPreset: request.permissionPreset } : {}),
    ...(request.permissionPreset && request.permissionMode ? { permissionMode: request.permissionMode } : {}),
    ...(request.effort ? { effort: request.effort } : {}),
    ...(request.fast ? { fast: true as const } : {}),
    ...(request.mode ? { mode: request.mode } : {}),
    ...(request.agentId ? { agentId: request.agentId } : {}),
    ...(request.openLayout ? { openLayout: request.openLayout } : {}),
  }
}

export function createChatContainerRequests(deps: {
  /** Ask the shell; answers its `ChatContainerAnswer`. */
  ask(request: ChatContainerRequest): Promise<ChatContainerAnswer>
  remoteOf?(folder: string): Promise<string | null>
}): {
  create(input: ChatContainerCreateInput): Promise<ChatContainerOutcome>
  /** The steps of a create's making, by its runtime command id: those taken already at once, then each change. */
  watchSetup(launchCommandId: string, deliver: (setup: { steps: string[] }) => void): () => void
  /** What the shell said of a making (`SERVER_EVENTS.chatContainerSetup`): `{ commandId, steps }`. */
  setupSaid(payload: unknown): void
} {
  const remoteOf = deps.remoteOf ?? originOf
  // By the id that the shell is given: the steps of the creates under way, and who hears them.
  const steps = new Map<string, string[]>()
  const listeners = new Map<string, Set<(setup: { steps: string[] }) => void>>()
  const tell = (commandId: string) => {
    const taken = steps.get(commandId)
    if (taken) for (const deliver of listeners.get(commandId) ?? []) deliver({ steps: [...taken] })
  }
  return {
    watchSetup(launchCommandId, deliver) {
      const commandId = shellCommandId(launchCommandId)
      const heard = listeners.get(commandId) ?? new Set()
      listeners.set(commandId, heard)
      heard.add(deliver)
      const taken = steps.get(commandId)
      if (taken) deliver({ steps: [...taken] })
      return () => {
        heard.delete(deliver)
        if (heard.size === 0 && listeners.get(commandId) === heard) listeners.delete(commandId)
      }
    },
    setupSaid(payload) {
      if (typeof payload !== 'object' || payload === null) return
      const { commandId, steps: said } = payload as { commandId?: unknown; steps?: unknown }
      // Only a create under way here is told of, so nothing is kept for one that is not.
      if (typeof commandId !== 'string' || !steps.has(commandId)) return
      if (!Array.isArray(said) || said.length > 20 || !said.every((step) => typeof step === 'string')) return
      steps.set(
        commandId,
        (said as string[]).map((step) => step.slice(0, 500)),
      )
      tell(commandId)
    },
    async create({ place, folder, request, launchCommandId }) {
      const remote = folder ? await remoteOf(folder) : null
      const repository = remote ? containerCloneAddress(remote) : null
      if (folder && !repository)
        return {
          ok: false,
          code: 'conversation_start_failed',
          message: copy.server.desktop.chatContainerRequests.thatProjectHasNoRemote,
        }
      const commandId = shellCommandId(launchCommandId)
      let answer: ChatContainerAnswer
      // A retry of a create under way keeps the steps that its first ask has taken.
      const first = !steps.has(commandId)
      if (first) steps.set(commandId, [])
      try {
        answer = await deps.ask({ place, repository, chat: chatOfCreate(request), commandId })
      } catch (error) {
        return {
          ok: false,
          code: 'conversation_start_failed',
          message: copy.server.desktop.chatContainerRequests.theContainerWasNotMade(errorMessage(error)),
        }
      } finally {
        if (first) steps.delete(commandId)
      }
      if (!answer.ok) return answer
      return {
        ok: true,
        conversation: {
          ...answer.conversation,
          permissionPreset: answer.conversation.permissionPreset as StudioCreatedConversation['permissionPreset'],
          container: answer.container,
        },
        ...(answer.setup ? { setup: answer.setup } : {}),
      }
    },
  }
}
