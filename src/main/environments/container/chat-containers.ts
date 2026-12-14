import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import { STUDIO_CONVERSATION_CREATE_CAPABILITY } from '../../../../packages/studio-protocol/src/handshake'
import type {
  ChatContainerAnswer,
  ChatContainerRequest,
  ContainerCreateRequest,
  ContainerCreateResult,
  ContainerHost,
} from '../../../shared/containers'
import type { SavedSshEnvironment } from '../../../shared/ssh-environments'
import { copy } from '../../../shared/copy'
import { DEFAULT_AGENT_LAUNCH_CLI } from '../../../shared/launch-settings'

// A chat's own container (docs/design/container-chats.md): made for one chat
// when the server asks the shell for it (`SHELL_METHODS.chatContainerCreate`),
// so a chat started from any client can have one. The container is made by
// `ContainerMachines.create`, with the project cloned in through the place's
// repository cache; the chat is then started on the server inside it, and
// the container's record names the chat. It is stopped while its chat rests
// and started again when the chat is used (chat-container-rest.ts), and it is
// removed with the chat.

/** What git says when a clone needs a sign-in that the host does not have. */
const SIGNED_OUT =
  /could not read Username|Authentication failed|terminal prompts disabled|Permission denied \(publickey\)/iu

export type ChatContainersDeps = {
  containers: {
    create(request: ContainerCreateRequest, options?: { onStep?(words: string): void }): Promise<ContainerCreateResult>
  }
  machines: {
    get(id: string): SavedSshEnvironment | null
    updateContainer(id: string, patch: Partial<NonNullable<SavedSshEnvironment['container']>>): void
    ownerClient(
      id: string,
      capability: typeof STUDIO_CONVERSATION_CREATE_CAPABILITY,
    ): Promise<{ ok: true; client: StudioClient; label: string } | { ok: false; code: string; message: string }>
    connection(id: string): { environmentId: string | null } | null
    forget(id: string): Promise<{ ok: boolean }>
    /** What a container being made is doing now, in words; null once it is done. */
    setPreparing?(id: string, words: string | null): void
  }
  /** "this Mac", or an SSH machine's label. */
  hostLabel(host: ContainerHost): string
  /** The desktop's extensions, carried into a container before its chat starts (container-extensions.ts). */
  extensions?: { carry(id: string): Promise<void> }
  /** The desktop's agents' setups, sent into a container before its chat starts (container-agent-setups.ts). */
  agentSetups?: { carry(id: string): Promise<void> }
  log?(message: string): void
}

export class ChatContainers {
  private readonly log: (message: string) => void

  constructor(private readonly deps: ChatContainersDeps) {
    this.log = deps.log ?? (() => undefined)
  }

  /**
   * Make a container for a chat and start the chat in it. Anything that fails
   * once the container exists removes it again, so a chat that did not start
   * leaves nothing behind. `onSteps` is told every step taken so far, in
   * words, each time that one starts, and a chat that started lists them.
   */
  async create(request: ChatContainerRequest, onSteps?: (steps: string[]) => void): Promise<ChatContainerAnswer> {
    const where = this.deps.hostLabel(request.place)
    const steps: string[] = []
    const step = (words: string) => {
      if (steps.at(-1) === words) return
      steps.push(words)
      onSteps?.([...steps])
    }
    const made = await this.deps.containers.create(
      {
        host: request.place,
        label: copy.main.environments.container.chatContainers.containerOn(where),
        clone: request.repository,
        forChat: true,
        // The agent that the chat starts on, which the server there defaults to Claude Code when none is named.
        agent: request.chat.cli ?? DEFAULT_AGENT_LAUNCH_CLI,
      },
      { onStep: step },
    )
    if (!made.ok) return { ok: false, code: 'conversation_start_failed', message: made.message }
    const id = made.id
    // Still being made until its chat is its owner: never listed meanwhile as a container that no chat owns.
    this.deps.machines.setPreparing?.(id, copy.main.environments.container.chatContainers.startingTheChat)
    step(copy.main.environments.container.chatContainers.startingTheChat)
    try {
      const answer = await this.startChat(request, id, made, where)
      return answer.ok ? { ...answer, setup: steps } : answer
    } finally {
      this.deps.machines.setPreparing?.(id, null)
    }
  }

  private async startChat(
    request: ChatContainerRequest,
    id: string,
    made: { folder: string | null; cloneFailed?: string },
    where: string,
  ): Promise<ChatContainerAnswer> {
    const fail = async (message: string): Promise<ChatContainerAnswer> => {
      const removed = await this.deps.machines.forget(id).catch(() => ({ ok: false }))
      if (!removed.ok) this.log(`The container made for a chat that did not start was not removed: ${id}`)
      return { ok: false, code: 'conversation_start_failed', message }
    }
    if (made.cloneFailed)
      return fail(
        SIGNED_OUT.test(made.cloneFailed)
          ? copy.main.environments.container.chatContainers.theCloneNeedsGitHubSignIn(where)
          : made.cloneFailed,
      )
    const owner = await this.deps.machines.ownerClient(id, STUDIO_CONVERSATION_CREATE_CAPABILITY)
    if (!owner.ok) return fail(owner.message)
    // The chat starts with the desktop's extensions there; one that could not be carried does not stop it.
    await this.deps.extensions?.carry(id)
    // And with the desktop's agents' setups, so that its first agent reads them.
    await this.deps.agentSetups?.carry(id)
    let created: Awaited<ReturnType<StudioClient['rpc']['conversation.create']>>
    try {
      created = await owner.client.rpc['conversation.create']({
        commandId: request.commandId,
        ...(made.folder ? { folder: made.folder } : { noProject: true as const }),
        ...request.chat,
      } as Parameters<StudioClient['rpc']['conversation.create']>[0])
    } catch (error) {
      return fail(
        copy.main.environments.container.chatContainers.theChatDidNotStartIn(
          where,
          error instanceof Error ? error.message : String(error),
        ),
      )
    }
    const conversation = created.conversation
    // The server that the chat was started on is written down with it: only that one can say that it is gone.
    const environmentId = this.deps.machines.connection(id)?.environmentId ?? null
    this.deps.machines.updateContainer(id, {
      chat: { workspaceId: conversation.workspaceId, ...(environmentId ? { environmentId } : {}) },
    })
    return {
      ok: true,
      conversation: {
        workspaceId: conversation.workspaceId,
        agentId: conversation.agentId,
        sessionId: conversation.sessionId,
        name: conversation.name,
        cli: conversation.cli,
        providerId: conversation.providerId,
        modelId: conversation.modelId,
        ...(conversation.permissionPreset ? { permissionPreset: conversation.permissionPreset } : {}),
        ...(conversation.permissionMode ? { permissionMode: conversation.permissionMode } : {}),
      },
      container: { machine: id, environmentId: this.deps.machines.connection(id)?.environmentId ?? null },
    }
  }
}
