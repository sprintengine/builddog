import { errorMessage } from '../../shared/errors'
import { randomUUID } from 'node:crypto'

import { presentStudioFailure, StudioError } from '../../../packages/client-runtime/src/public'
import {
  formatEnvironmentRoute,
  parseEnvironmentRoute,
  type EnvironmentRoute,
  STUDIO_CALLER_LIMIT_CAPABILITY,
  STUDIO_STRICT_CALLER_LIMIT_CAPABILITY,
  STUDIO_CHAT_LIFECYCLE_CAPABILITY,
  STUDIO_COMMAND_METHODS,
  STUDIO_CONVERSATION_CREATE_CAPABILITY,
  type StudioCapability,
  type StudioCommandMethod,
  type StudioMethod,
  type StudioMethodParams,
  type StudioMethodResult,
} from '../../../packages/studio-protocol/src/public'
import type { ConversationCommand } from '../../../packages/conversation-protocol/src/public'
import type {
  ConversationEvent,
  ConversationKey,
  ConversationPermissionPreset,
} from '../../shared/conversation-runtime'
import type { EnvironmentClients } from '../../shared/environment-clients'
import type { ConversationGatewayCommandResult } from './conversation-host'
import type { ConversationLaunchResult } from '../../main/conversation-launch-service'
import { isGuestDevice, type McpConnectionContext } from '../../shared/modules/mcp-tools'
import type {
  ChatLifecycleCalls,
  ChatPlace,
  ConversationEnvironments,
  EnvironmentLaunchRequest,
} from '../../main/automation/conversation-tools'
import { copy } from '../../shared/copy'

// A chat another environment holds, acted on from this desktop's own callers
// (the gateway's conversation tools, modules): the same protocol method a
// window sends, on this desktop's own client of that environment's Studio
// (`EnvironmentClients`), never through this core's runtime (orchestrator
// ruling 1). No server-to-server call, no routing table: the route is the
// chat's address's. A machine that cannot be reached is said so in words.
//
// An SSH machine's and a WSL distribution's client is this computer's owner
// connection to it. A paired desktop's is the connection that the mesh holds
// with this computer's pairing (`paired-desktop-clients.ts`), so every call
// on it is held there to what that desktop granted this computer, its scopes
// and its permission ceiling, beside the calling agent's own limit.

/**
 * The route an agent's call takes to an environment: an SSH machine's or a
 * WSL distribution's owner connection before a paired desktop's pairing,
 * since the owner connection is held to nothing but the caller's own limit.
 * Null when it has neither (a container that a paired desktop made).
 */
export function agentRouteOf(routes: readonly EnvironmentRoute[]): EnvironmentRoute | null {
  return (
    routes.find((route) => route.kind === 'ssh' || route.kind === 'wsl') ??
    routes.find((route) => route.kind === 'tailnet') ??
    null
  )
}

const isPairedRoute = (route: string): boolean => parseEnvironmentRoute(route)?.kind === 'tailnet'

/**
 * A chat's key as the machine a route reaches takes it. A paired desktop is
 * told the chat and the agent alone: its Studio lets only its own owner name
 * a chat by its folder, and finds the folder itself. So does any other, for a
 * caller that does not know the folder.
 */
function keyThere(
  route: string,
  key: ConversationKey,
): { workspaceId: string; agentId: string; workspaceRoot?: string } {
  return isPairedRoute(route) || !key.workspaceRoot
    ? { workspaceId: key.workspaceId, agentId: key.agentId }
    : { workspaceId: key.workspaceId, agentId: key.agentId, workspaceRoot: key.workspaceRoot }
}

/**
 * What a machine said when it refused, under its name. A paired desktop that
 * refuses for want of a grant is said to have granted this computer less,
 * with where its owner widens it.
 */
export function refusalThere(route: string, name: string, refusal: { code?: string; message: string }): string {
  return refusal.code === 'scope_required' && isPairedRoute(route)
    ? copy.server.core.environmentChatCalls.hasNotGrantedThisComputer(name, refusal.message)
    : `${name}: ${refusal.message}`
}

/** A thrown refusal's code and words. */
export const refusalOf = (error: unknown): { code?: string; message: string } => ({
  ...(error instanceof StudioError ? { code: error.code } : {}),
  message: errorMessage(error),
})

/**
 * Whether a call failed because the connection went, and not because the
 * machine refused it. What it asked for may have been done all the same, so a
 * caller that must not do it twice asks again under the same command id.
 */
const lostOf = (error: unknown): { lost?: true } =>
  presentStudioFailure(error).kind === 'connection' ? { lost: true } : {}

/** This computer's client of the Studio at a route, or why there is none. */
async function reach(clients: EnvironmentClients | null, route: string, capability: StudioCapability | null = null) {
  const reached = await clients?.clientFor(route, capability)
  if (reached?.ok) return reached
  return {
    ok: false as const,
    code: 'unavailable' as const,
    message: reached?.message ?? copy.server.core.environmentChatCalls.thatMachineCannotBeReached,
  }
}

/** The method a conversation command is on a Studio, by its kind. */
const COMMAND_METHOD_OF = new Map<string, StudioCommandMethod>(
  Object.entries(STUDIO_COMMAND_METHODS).map(([method, kind]): [string, StudioCommandMethod] => [
    kind,
    method as StudioCommandMethod,
  ]),
)

/** What a machine has to say before a call with a caller's limit is sent to it. */
const limitCapability = (strict: true | undefined) =>
  strict ? STUDIO_STRICT_CALLER_LIMIT_CAPABILITY : STUDIO_CALLER_LIMIT_CAPABILITY

/**
 * One command carried out on the environment that holds the chat, answered as
 * this core's host answers it. `limit` (the calling agent's ceiling) goes
 * with it, and that Studio holds the command to it; one too old to
 * (`caller-limit`) is not sent it at all, which the client runtime refuses.
 */
export async function environmentCommand(
  clients: EnvironmentClients | null,
  route: string,
  key: ConversationKey,
  commandId: string,
  command: ConversationCommand,
  limit?: ConversationPermissionPreset,
  strictLimit?: true,
): Promise<ConversationGatewayCommandResult & { lost?: true }> {
  const method = COMMAND_METHOD_OF.get(command.kind)
  if (!method)
    return {
      ok: false,
      code: 'invalid_frame',
      message: copy.server.core.environmentChatCalls.aChatOnAnotherMachine(command.kind),
    }
  // A machine too old to hold the limit is said so as it is, as an update
  // to make, never as a chat running looser than the caller.
  const reached = await reach(clients, route, limit ? limitCapability(strictLimit) : null)
  if (!reached.ok) return reached
  const { kind: _kind, ...members } = command
  try {
    const answer = (await (reached.client.request as (method: string, params: unknown) => Promise<unknown>)(method, {
      key: keyThere(route, key),
      commandId,
      ...members,
      ...(limit ? { limit, ...(strictLimit ? { strictLimit } : {}) } : {}),
    })) as { notice?: string } | null
    return { ok: true, ...(answer?.notice ? { notice: answer.notice } : {}) }
  } catch (error) {
    return {
      ok: false,
      ...(error instanceof StudioError ? { code: error.code as ConversationGatewayCommandResult['code'] } : {}),
      message: refusalThere(route, reached.name, refusalOf(error)),
      ...lostOf(error),
    }
  }
}

/**
 * Pictures put on the environment that holds a chat, for its next send, as a
 * window's are (`uploads.begin` and `uploads.append` on this desktop's client
 * of it): the upload ids that a `send` there names. Each piece is cut on whole
 * base64 quanta, so it is base64 on its own. Any upload begun before a failure
 * is given back.
 */
export async function environmentImageUploads(
  clients: EnvironmentClients | null,
  route: string,
  images: ReadonlyArray<{ mediaType: string; dataBase64: string; byteLength: number; name?: string }>,
): Promise<{ ok: true; uploadIds: string[] } | { ok: false; code: string; message: string }> {
  const reached = await reach(clients, route)
  if (!reached.ok) return reached
  const { client } = reached
  const uploadIds: string[] = []
  try {
    for (const image of images) {
      const begun = await client.request('uploads.begin', {
        mediaType: image.mediaType,
        byteLength: image.byteLength,
        ...(image.name === undefined ? {} : { name: image.name }),
      })
      uploadIds.push(begun.uploadId)
      const quanta = Math.max(1, Math.floor(begun.chunkBytes / 3))
      for (let at = 0, offset = 0; at < image.dataBase64.length; at += quanta * 4, offset += quanta * 3)
        await client.request('uploads.append', {
          uploadId: begun.uploadId,
          offset,
          dataBase64: image.dataBase64.slice(at, at + quanta * 4),
        })
    }
  } catch (error) {
    if (uploadIds.length) void client.request('uploads.discard', { uploadIds }).catch(() => undefined)
    return {
      ok: false,
      code: error instanceof StudioError ? error.code : 'unavailable',
      message: refusalThere(route, reached.name, refusalOf(error)),
    }
  }
  return { ok: true, uploadIds }
}

/** A page of a chat's transcript, read on the environment that holds it. */
export async function environmentPage(
  clients: EnvironmentClients | null,
  route: string,
  key: ConversationKey,
  page: { before?: number; turns: number },
): Promise<
  { ok: true; events: ConversationEvent[]; hasMore: boolean; before: number | null } | { ok: false; message: string }
> {
  const reached = await reach(clients, route)
  if (!reached.ok) return { ok: false, message: reached.message }
  const read = await reached.client.conversations
    .loadEarlier(keyThere(route, key), page.before ?? Number.MAX_SAFE_INTEGER, page.turns)
    .catch((error: unknown) => ({ ok: false as const, ...refusalOf(error) }))
  if (!read.ok) return { ok: false, message: refusalThere(route, reached.name, read) }
  return {
    ok: true,
    events: read.page.events as ConversationEvent[],
    hasMore: read.page.hasMore,
    before: read.page.beforeCursor,
  }
}

const PAIRED_CONTAINER = copy.server.core.environmentChatCalls.thatChatIsInA
const DEVICE_RELAY = copy.server.core.environmentChatCalls.thatChatIsOnAnother

/**
 * The other environments this computer reaches, as the agents' conversation
 * tools ask them: where a chat lives (`place`, the one lookup every chat tool
 * goes through), and the calls a chat's lifecycle and a new chat make on the
 * Studio there, with the same protocol methods a window sends.
 *
 * A chat is named by its address: this Studio's own id is this core; another
 * environment's id is routed by the shell's environment registry (`routesOf`).
 * An SSH machine's, a WSL distribution's and a paired desktop's Studio have a
 * client here (`agentRouteOf`); a container that a paired desktop made has
 * none, and its chat is refused in words.
 *
 * Only for this machine's own callers: a call goes out on this desktop's own
 * connection to that machine (its owner connection, or its pairing), so a
 * paired device asking for it would be driving that machine through the
 * desktop, the relay the protocol does not offer devices. A device's call
 * naming another machine is refused before any connection is chosen.
 */
export function chatEnvironments(deps: {
  clients: EnvironmentClients | null
  /** This Studio's own environment id. */
  ownEnvironmentId: () => string
  /** The routes this computer reaches an environment by, best first; none for one it does not know. */
  routesOf: ((environmentId: string) => Promise<readonly string[]>) | null
  /**
   * The chats' own containers this desktop made, reached by `ssh:` routes:
   * one that rests is started before a call that has to reach its chat, and
   * none takes a second chat. Absent where this computer makes none.
   */
  containers?: {
    wake(route: string): Promise<{ ok: true } | { ok: false; code: string; message: string }>
    isChatContainer(route: string): boolean
  }
  /**
   * Whether a caller is an agent in a chat that a paired device or a paired
   * app started here. Such an agent is not carried to a paired desktop: that
   * desktop granted this computer's owner, not whoever asked the agent.
   */
  startedByAnother?: (caller: McpConnectionContext | undefined) => boolean
}): ConversationEnvironments {
  const place = async (
    where: { environmentId: string | null; chatId: string | null },
    caller?: McpConnectionContext,
  ): Promise<ChatPlace> => {
    const { environmentId, chatId } = where
    let route: string | null
    if (environmentId === null || environmentId === deps.ownEnvironmentId()) {
      route = null
    } else {
      let routes: readonly string[]
      try {
        routes = (await deps.routesOf?.(environmentId)) ?? []
      } catch {
        // Whoever knows the machines did not say: that is not the same as there being no such machine.
        return { ok: false, code: 'unavailable', message: copy.server.core.studioGateway.thatMachineCannotBeReached }
      }
      if (routes.length === 0)
        return {
          ok: false,
          code: 'unknown_environment',
          message: copy.server.core.environmentChatCalls.thisComputerKnowsNoMachine(environmentId),
        }
      const taken = agentRouteOf(
        routes.flatMap((each) => {
          const parsed = parseEnvironmentRoute(each)
          return parsed ? [parsed] : []
        }),
      )
      if (!taken) return { ok: false, code: 'unavailable', message: PAIRED_CONTAINER }
      if (taken.kind === 'tailnet' && deps.startedByAnother?.(caller))
        return { ok: false, code: 'tailnet_local_only', message: DEVICE_RELAY }
      route = formatEnvironmentRoute(taken)
    }
    // The owner's own device reaches them through this computer, as its window does.
    if (route && isGuestDevice(caller)) return { ok: false, code: 'tailnet_local_only', message: DEVICE_RELAY }
    return { ok: true, route, workspaceId: chatId }
  }

  // One method on the Studio a route reaches, its refusal in that machine's words.
  const ask = async <M extends StudioMethod>(
    route: string,
    capability: StudioCapability | null,
    method: M,
    params: StudioMethodParams<M>,
  ): Promise<
    { ok: true; answer: StudioMethodResult<M> } | { ok: false; code: string; message: string; lost?: true }
  > => {
    const woken = (await deps.containers?.wake(route)) ?? { ok: true }
    if (!woken.ok) return woken
    const reached = await reach(deps.clients, route, capability)
    if (!reached.ok) return reached
    try {
      return { ok: true, answer: await reached.client.request(method, params) }
    } catch (error) {
      const code = error instanceof StudioError ? error.code : 'unavailable'
      return {
        ok: false,
        // A chat that machine does not hold is named as one this machine does not.
        code: code === 'not_found' ? 'unknown_workspace' : code,
        message: refusalThere(route, reached.name, refusalOf(error)),
        ...lostOf(error),
      }
    }
  }

  const lifecycle = (route: string): ChatLifecycleCalls => ({
    settle: async (workspaceId, settled) => {
      const done = await ask(route, null, 'conversation.settle', {
        workspaceId,
        commandId: randomUUID(),
        settled,
      })
      return done.ok ? { ok: true, workspaceId, settledAt: done.answer.settledAt } : done
    },
    visit: async (workspaceId, visitedAt) => {
      const done = await ask(route, null, 'conversation.visit', {
        workspaceId,
        ...(visitedAt === undefined ? {} : { visitedAt }),
      })
      return done.ok ? { ok: true, workspaceId, lastVisitedAt: done.answer.lastVisitedAt } : done
    },
    markUnread: async (workspaceId) => {
      const done = await ask(route, STUDIO_CHAT_LIFECYCLE_CAPABILITY, 'conversation.markUnread', {
        workspaceId,
        commandId: randomUUID(),
      })
      return done.ok ? { ok: true, workspaceId, lastVisitedAt: done.answer.lastVisitedAt } : done
    },
    snooze: async (workspaceId, until) => {
      const done = await ask(route, STUDIO_CHAT_LIFECYCLE_CAPABILITY, 'conversation.snooze', {
        workspaceId,
        commandId: randomUUID(),
        until,
      })
      return done.ok ? { ok: true, workspaceId, snoozedUntil: done.answer.snoozedUntil } : done
    },
    highlight: async (workspaceId, change) => {
      const done = await ask(route, STUDIO_CHAT_LIFECYCLE_CAPABILITY, 'conversation.highlight', {
        workspaceId,
        commandId: randomUUID(),
        ...change,
      })
      return done.ok ? { ok: true, workspaceId, starred: done.answer.starred, color: done.answer.color } : done
    },
    setAutoSettle: async (workspaceId, enabled) => {
      const done = await ask(route, STUDIO_CHAT_LIFECYCLE_CAPABILITY, 'conversation.setAutoSettle', {
        workspaceId,
        commandId: randomUUID(),
        enabled,
      })
      return done.ok ? { ok: true, workspaceId, autoSettle: done.answer.enabled } : done
    },
  })

  const launch = async (
    route: string,
    request: EnvironmentLaunchRequest,
  ): Promise<ConversationLaunchResult & { lost?: true }> => {
    // A chat's container belongs to that chat alone: its rest and its removal follow that chat.
    if (deps.containers?.isChatContainer(route))
      return {
        ok: false,
        code: 'invalid_arguments',
        message: copy.server.core.environmentChatCalls.thatIsAChatsOwnContainer,
      }
    // A machine too old to hold the caller's limit is told to update first.
    if (request.limit) {
      const reached = await reach(deps.clients, route, limitCapability(request.strictLimit))
      if (!reached.ok) return reached
    }
    const created = await ask(route, STUDIO_CONVERSATION_CREATE_CAPABILITY, 'conversation.create', {
      commandId: request.launchCommandId ?? randomUUID(),
      ...(request.noProject
        ? { noProject: true as const }
        : request.folder !== undefined
          ? { folder: request.folder }
          : { workspaceId: request.workspaceId }),
      ...(request.newChat ? { newChat: true } : {}),
      ...(request.agentId ? { agentId: request.agentId } : {}),
      ...(request.newWorktree ? { worktree: true } : {}),
      ...(request.worktreeName ? { worktreeName: request.worktreeName } : {}),
      ...(request.existingWorktreePath ? { inWorktree: request.existingWorktreePath } : {}),
      ...(request.reasoningEffort ? { effort: request.reasoningEffort } : {}),
      // Judged there as its own creates are; a Studio there too old to take
      // it is refused by the client before anything is sent (`new-chat-mode`).
      ...(request.mode === 'plan' || request.mode === 'ask' ? { mode: request.mode } : {}),
      ...(request.cli ? { cli: request.cli } : {}),
      ...(request.cliModel ? { model: request.cliModel } : {}),
      ...(request.prompt ? { prompt: request.prompt } : {}),
      ...(request.name ? { name: request.name } : {}),
      ...(request.skills?.length ? { skills: request.skills } : {}),
      ...(request.permissionPreset ? { permissionPreset: request.permissionPreset } : {}),
      ...(request.permissionMode ? { permissionMode: request.permissionMode } : {}),
      ...(request.allowedTools?.length ? { allowedTools: request.allowedTools } : {}),
      // The calling agent's ceiling, which that Studio holds the chat to; a
      // Studio too old to (`caller-limit`) is refused it by the client runtime.
      ...(request.limit ? { limit: request.limit } : {}),
    })
    if (!created.ok) return created
    const chat = created.answer.conversation
    return {
      ok: true,
      workspaceId: chat.workspaceId,
      agentId: chat.agentId,
      name: chat.name,
      cli: chat.cli,
      providerId: chat.providerId,
      modelId: chat.modelId,
      sessionId: chat.sessionId ?? '',
      ...(chat.worktree ? { worktree: chat.worktree } : {}),
    }
  }

  return { place, lifecycle, launch }
}
