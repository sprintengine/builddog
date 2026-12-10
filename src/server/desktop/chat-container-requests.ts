import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'

import type {
  StudioContainerPlace,
  StudioConversationCreate,
  StudioCreatedConversation,
} from '../../../packages/studio-protocol/src/public'
import type { ChatContainerAnswer, ChatContainerChat, ChatContainerRequest } from '../../shared/containers'
import { copy } from '../../shared/copy'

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
  { ok: true; conversation: StudioCreatedConversation } | { ok: false; code: string; message: string }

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
    ...(request.mode ? { mode: request.mode } : {}),
  }
}

export function createChatContainerRequests(deps: {
  /** Ask the shell; answers its `ChatContainerAnswer`. */
  ask(request: ChatContainerRequest): Promise<ChatContainerAnswer>
  remoteOf?(folder: string): Promise<string | null>
}): { create(input: ChatContainerCreateInput): Promise<ChatContainerOutcome> } {
  const remoteOf = deps.remoteOf ?? originOf
  return {
    async create({ place, folder, request, launchCommandId }) {
      const remote = folder ? await remoteOf(folder) : null
      const repository = remote ? containerCloneAddress(remote) : null
      if (folder && !repository)
        return {
          ok: false,
          code: 'conversation_start_failed',
          message: copy.server.desktop.chatContainerRequests.thatProjectHasNoRemote,
        }
      // The create's own id, as one the server in the container takes: a retry is the same chat there.
      const commandId = createHash('sha256').update(launchCommandId).digest('hex').slice(0, 32)
      let answer: ChatContainerAnswer
      try {
        answer = await deps.ask({ place, repository, chat: chatOfCreate(request), commandId })
      } catch (error) {
        return {
          ok: false,
          code: 'conversation_start_failed',
          message: copy.server.desktop.chatContainerRequests.theContainerWasNotMade(
            error instanceof Error ? error.message : String(error),
          ),
        }
      }
      if (!answer.ok) return answer
      return {
        ok: true,
        conversation: {
          ...answer.conversation,
          permissionPreset: answer.conversation.permissionPreset as StudioCreatedConversation['permissionPreset'],
          container: answer.container,
        },
      }
    },
  }
}
