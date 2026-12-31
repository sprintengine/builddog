import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type {
  StudioContainerPlace,
  StudioConversationCreate,
  StudioCreatedConversation,
} from '../../../packages/studio-protocol/src/public'
import type { AgentState } from '../../shared/agent-state'
import { cliForConversationProvider } from '../../shared/conversation-harness'
import type {
  ConversationListSessionsInput,
  ConversationListSessionsResult,
  ConversationSessionActionResult,
  ConversationStopSessionInput,
} from '../../shared/conversation-runtime'
import type {
  StudioConversationBackend,
  StudioFollowedBackend,
  StudioStagedUpload,
} from '../../server/rpc/studio-rpc-types'
import { ATTACHABLE_IMAGE_TYPES, MAX_ATTACHMENT_BYTES } from '../../shared/conversation-attachments'
import type { ConversationGatewayHost } from '../../server/core/conversation-host'
import { openConversationImage } from '../automation/tailnet/tailnet-conversation-images'
import type { TailnetFileUploads } from '../automation/tailnet/tailnet-file-uploads'
import { redactConversationValue } from '../conversation-tool-details'
import type { ConversationLaunchRequest, ConversationLaunchResult } from '../conversation-launch-service'
import { createProjectlessChatFolder } from '../projectless-chat-folders'
import type { ConversationLifecycle } from '../automation/conversation-lifecycle'
import { copy } from '../../shared/copy'
import { policyAllows } from '../../shared/policy/policy-limits'
import { machinePolicy } from '../../server/policy/machine-policy'

// The conversations the Studio RPC serves, in main: the conversation host the
// tailnet lane wraps (list, follow, reads and commands, with its session
// resume and catalog checks), the launch service a module's and a paired
// machine's New chat go through, and the runtime for stop. One chat behaves
// the same whichever door it is reached by.

export type StudioConversationBackendDeps = {
  host: ConversationGatewayHost
  launch: (request: ConversationLaunchRequest) => Promise<ConversationLaunchResult>
  listSessions: (input?: ConversationListSessionsInput) => ConversationListSessionsResult
  stopSession: (input: ConversationStopSessionInput) => Promise<ConversationSessionActionResult>
  /** Every workspace with its agent records, read fresh on each call. */
  getWorkspaceAgents: () => ReadonlyArray<{
    id: string
    agents: Record<string, AgentState>
    folderPath?: string | null
  }>
  /**
   * A chat in a fresh container of its own (`chat-containers`), made by the
   * shell around this Studio: the chat lives on the server inside it. Absent
   * where the shell makes none.
   */
  chatContainers?: {
    create(input: {
      place: StudioContainerPlace
      /** The project's folder on this machine, whose remote is cloned in; null for a chat under no project. */
      folder: string | null
      request: StudioConversationCreate
      launchCommandId: string
    }): Promise<{ ok: true; conversation: StudioCreatedConversation } | { ok: false; code: string; message: string }>
    /** The steps that the making of a create's container has taken, by its runtime command id. */
    watchSetup?(launchCommandId: string, deliver: (setup: { steps: string[] }) => void): () => void
  }
  /**
   * A chat's rest and visit clock, written to Studio's own record as the
   * gateway's `conversation.settle` and `conversation.visit` write it: an
   * owner's write as the gateway's, a paired client's as a paired device's.
   */
  lifecycle?: Pick<ConversationLifecycle, 'settle' | 'visit'>
  /** The folder a chat under no project starts in; Studio's own "No folder" folders unless a test gives one. */
  makeProjectlessFolder?: (prompt: string | null) => Promise<string>
  /**
   * Where a client's files sent with a message are kept (`tailnet-file-uploads.ts`):
   * absent, a keyed send carries pictures only.
   */
  fileUploads?: TailnetFileUploads
}

/**
 * A file a client sent up with a session's message, kept where Studio keeps a
 * device's files (pruned with them), and attached by its path there.
 */
function fileKeeper(fileUploads: TailnetFileUploads | undefined): StudioFollowedBackend['keepFile'] {
  if (!fileUploads) return undefined
  return async (clientId, file) => {
    const spot = fileUploads.place(clientId, file.name)
    await writeFile(spot.path, file.bytes)
    return {
      path: spot.path,
      discard: () => {
        try {
          spot.remove()
        } catch {
          // Pruned with the week's others instead.
        }
      },
    }
  }
}

/**
 * A client's finished uploads made one chat's, as the tailnet's upload route
 * makes a device's: a picture written where the host reads it into the turn
 * and removed once spent, a file kept where Studio keeps a device's files and
 * attached by its path. Each is registered with the host under the client's
 * id, for the chat, so only that client's send to that chat spends it. A chat
 * at rest takes them as a live one does: it is listed with no session, but the
 * send they go with resumes it, or starts its first session.
 */
function uploadStager(
  host: ConversationGatewayHost,
  fileUploads: TailnetFileUploads | undefined,
): StudioFollowedBackend['stageUploads'] {
  const register = host.registerUpload?.bind(host)
  if (!register) return undefined
  // Made once and shared; a failed creation is tried again next time.
  let pictures: Promise<string> | null = null
  const pictureFolder = () => {
    const making = (pictures ??= mkdtemp(join(tmpdir(), 'studio-conversation-images-')))
    making.catch(() => {
      if (pictures === making) pictures = null
    })
    return making
  }
  const refused = (message: string) => ({ ok: false as const, code: 'invalid_params' as const, message })
  return async (key, clientId, uploads) => {
    const takes =
      (await host.list()).find(
        (candidate) => candidate.workspaceId === key.workspaceId && candidate.agentId === key.agentId,
      ) ?? host.subagentCapabilities?.(key)
    if (!takes)
      return {
        ok: false,
        code: 'not_found',
        message: copy.main.studioRpc.studioConversationBackend.noEligibleConversationOnThis,
      }
    const chat = { workspaceId: key.workspaceId, agentId: key.agentId }
    const made: Array<{ id: string; dispose: () => void }> = []
    const undo = () => {
      for (const entry of made) entry.dispose()
    }
    for (const upload of uploads) {
      const placed = await place(upload).catch((error: unknown) =>
        refused(error instanceof Error ? error.message : String(error)),
      )
      if ('ok' in placed) {
        undo()
        return placed
      }
      made.push({ id: register({ deviceId: clientId, ...chat, ...placed }), dispose: placed.dispose })
    }
    return { ok: true, ids: made.map((entry) => entry.id) }

    async function place(upload: StudioStagedUpload) {
      if (upload.purpose === 'attachment') {
        if (!fileUploads) return refused(copy.main.studioRpc.studioConversationBackend.thisBuildDogTakesPicturesOnly)
        const spot = fileUploads.place(clientId, upload.name ?? 'file')
        await writeFile(spot.path, upload.bytes)
        return {
          path: spot.path,
          name: spot.name,
          mediaType: upload.mediaType,
          bytes: upload.bytes.length,
          kind: 'file' as const,
          dispose: () => {
            try {
              spot.remove()
            } catch {
              // Pruned with the week's others instead.
            }
          },
        }
      }
      if (!ATTACHABLE_IMAGE_TYPES.includes(upload.mediaType as (typeof ATTACHABLE_IMAGE_TYPES)[number]))
        return refused(copy.main.studioRpc.studioConversationBackend.onlyPNGJPEGWebPAnd)
      if (upload.bytes.length > MAX_ATTACHMENT_BYTES)
        return refused(
          copy.main.studioRpc.studioConversationBackend.aPictureMayBeAt(
            Math.floor(MAX_ATTACHMENT_BYTES / (1024 * 1024)),
          ),
        )
      if (takes!.capabilities?.images !== true)
        return refused(copy.main.studioRpc.studioConversationBackend.thisConversationCannotAcceptImages)
      const path = join(await pictureFolder(), randomUUID())
      await writeFile(path, upload.bytes)
      return {
        path,
        name: upload.name ?? 'picture',
        mediaType: upload.mediaType,
        bytes: upload.bytes.length,
        dispose: () => {
          void rm(path, { force: true }).catch(() => {})
        },
      }
    }
  }
}

/** One picture of a chat, read as the tailnet's picture route reads it. */
function pictureReader(host: ConversationGatewayHost): StudioFollowedBackend['picture'] {
  if (!host.toolImagePath && !host.sentImage) return undefined
  const gone = {
    ok: false as const,
    code: 'not_found' as const,
    message: copy.main.studioRpc.studioConversationBackend.thatPictureIsNotIn,
  }
  return async (key, ref) => {
    if ('attachment' in ref) {
      const sent = host.sentImage ? await host.sentImage(key, ref.attachment) : null
      return sent?.ok ? { ok: true, mediaType: sent.mediaType, bytes: sent.bytes } : gone
    }
    const found = host.toolImagePath ? await host.toolImagePath(key, ref.toolUseId, ref.image) : null
    if (!found?.ok) return gone
    const opened = await openConversationImage(found.path)
    if (!opened.ok)
      return {
        ok: false,
        code: opened.refusal.code === 'image_too_large' ? 'too_large' : 'not_found',
        message: opened.refusal.message,
      }
    const { file, size, mediaType } = opened.image
    try {
      const bytes = Buffer.alloc(size)
      const { bytesRead } = await file.read(bytes, 0, size, 0)
      return { ok: true, mediaType, bytes: bytes.subarray(0, bytesRead) }
    } catch {
      return gone
    } finally {
      await file.close().catch(() => undefined)
    }
  }
}

/**
 * The client that started a conversation, read off its record: a chat a
 * client starts is launched under its namespaced command id (`owner:<id>`, or
 * `client:<clientId>:<id>` for a paired app), which the record keeps. Null for
 * a chat started in Studio itself.
 */
export function conversationStartedBy(
  workspaces: ReadonlyArray<{ id: string; agents: Record<string, AgentState> }>,
  key: { workspaceId: string; agentId: string },
): string | null {
  const launched = workspaces.find((workspace) => workspace.id === key.workspaceId)?.agents[key.agentId]
    ?.launchCommandId
  if (typeof launched !== 'string') return null
  if (launched.startsWith('owner:')) return 'owner'
  const client = /^client:([^:]+):/.exec(launched)
  return client ? client[1] : null
}

export function createStudioConversationBackend(deps: StudioConversationBackendDeps): StudioConversationBackend {
  const { host } = deps
  const liveSessions = (key: { workspaceId: string; agentId: string }) => {
    const listed = deps.listSessions({ workspaceId: key.workspaceId, agentId: key.agentId })
    return listed.ok ? listed.sessions.filter((session) => session.status !== 'stopped') : []
  }
  return {
    list: () => host.list(),
    ...(host.dispose ? { dispose: () => host.dispose!() } : {}),
    resolveKey: (workspaceId, agentId) => host.resolveKey(workspaceId, agentId),
    follow: (key, cursor, listener) => host.subscribe(key, cursor, listener),
    loadEarlier: (key, beforeCursor, turnLimit) => host.loadEarlier(key, beforeCursor, turnLimit),
    toolDetail: (key, toolUseId) => host.getToolDetail(key, toolUseId),
    event: (key, seq, id) => host.getEvent(key, seq, id),
    turnDiff: (key, turnSeq, path) => host.getTurnDiff(key, turnSeq, path),
    conversationDiff: (key, path) => host.getConversationDiff(key, path),
    command: (key, clientId, commandId, command, fingerprint, limit, strictLimit) =>
      host.command(
        key,
        clientId,
        commandId,
        command,
        fingerprint,
        limit ? { limit, ...(strictLimit ? { strictLimit } : {}) } : undefined,
      ),
    // The newest live session, as a send reaches it, through the receipts.
    async stop(key, commandId, fingerprint) {
      const live = liveSessions(key).sort((a, b) => b.createdAt - a.createdAt)[0]
      if (!live) return { ok: true }
      const stopped = await deps.stopSession({
        sessionId: live.sessionId,
        commandId,
        ...(fingerprint ? { commandFingerprint: fingerprint } : {}),
      })
      return stopped.ok
        ? { ok: true }
        : { ok: false, message: stopped.message, ...(stopped.code ? { code: stopped.code } : {}) }
    },
    findCreated(launchCommandId) {
      for (const workspace of deps.getWorkspaceAgents()) {
        for (const agent of Object.values(workspace.agents)) {
          if (agent?.launchCommandId !== launchCommandId || agent.runtimeKind !== 'conversation') continue
          const live = liveSessions({ workspaceId: workspace.id, agentId: agent.id }).sort(
            (a, b) => b.createdAt - a.createdAt,
          )[0]
          const providerId = live?.providerId ?? agent.conversation?.providerId ?? ''
          const preset = live?.permissionPreset ?? agent.cliPermissionPreset
          return {
            workspaceId: workspace.id,
            agentId: agent.id,
            sessionId: live?.sessionId ?? null,
            name: agent.name,
            cli: cliForConversationProvider(providerId) ?? providerId,
            providerId,
            modelId: live?.modelId ?? agent.conversation?.modelId ?? '',
            ...(preset ? { permissionPreset: preset } : {}),
          } satisfies StudioCreatedConversation
        }
      }
      return null
    },
    // Offered only where the managed policy allows it, so that a phone leaves the choice out before anyone presses it.
    ...(deps.chatContainers && policyAllows(machinePolicy(), 'containers') ? { chatContainers: true } : {}),
    ...(deps.chatContainers?.watchSetup ? { watchContainerSetup: deps.chatContainers.watchSetup } : {}),
    async create(request, launchCommandId, startedBy, limit, project) {
      // An agent's id is its own in every chat, so one that is taken is refused, whoever names it.
      if (request.agentId && deps.getWorkspaceAgents().some(({ agents }) => agents[request.agentId!]))
        return {
          ok: false,
          code: 'conversation_start_failed',
          message: copy.main.studioRpc.studioConversationBackend.thatAgentIsThere,
        }
      if (request.container) {
        if (!deps.chatContainers)
          return {
            ok: false,
            code: 'conversation_start_failed',
            message: copy.main.studioRpc.studioConversationBackend.thisComputerMakesNoContainers,
          }
        const folder = request.noProject
          ? null
          : request.folder !== undefined
            ? request.folder
            : (deps.getWorkspaceAgents().find((workspace) => workspace.id === request.workspaceId)?.folderPath ?? null)
        if (!request.noProject && !folder)
          return {
            ok: false,
            code: 'conversation_start_failed',
            message: copy.main.studioRpc.studioConversationBackend.thatProjectHasNoFolder,
          }
        return deps.chatContainers.create({ place: request.container.place, folder, request, launchCommandId })
      }
      // Made last before the launch, so a create refused above leaves no empty folder.
      let projectlessFolder: string | null = null
      if (request.noProject) {
        try {
          projectlessFolder = await (deps.makeProjectlessFolder ?? createProjectlessChatFolder)(request.prompt ?? null)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          return {
            ok: false,
            code: 'launch_failed',
            message: copy.main.studioRpc.studioConversationBackend.theChatsFolderCouldNot(message),
          }
        }
      }
      // A folder no workspace names yet must be one on this machine: said
      // here, before a launch would start a CLI in nothing.
      if (request.folder !== undefined) {
        const found = await stat(request.folder).catch(() => null)
        if (!found?.isDirectory())
          return {
            ok: false,
            code: 'folder_missing',
            message: copy.main.studioRpc.studioConversationBackend.thereIsNoFolderOn(request.folder),
          }
      }
      const launched = await deps.launch({
        startedBy,
        ...(projectlessFolder
          ? { newChatIn: { folderPath: projectlessFolder } }
          : request.folder !== undefined
            ? { newChatIn: { folderPath: request.folder }, newChat: true }
            : { workspaceId: request.workspaceId, ...(request.newChat ? { newChat: true } : {}) }),
        ...(request.worktree ? { newWorktree: true } : {}),
        ...(request.worktreeName ? { worktreeName: request.worktreeName } : {}),
        ...(request.inWorktree ? { existingWorktreePath: request.inWorktree } : {}),
        ...(request.effort ? { reasoningEffort: request.effort } : {}),
        ...(request.fast ? { fast: true as const } : {}),
        // Held on the chat for every turn, as the launch keeps it for any caller.
        ...(request.mode ? { mode: request.mode } : {}),
        ...(request.cli ? { cli: request.cli } : {}),
        ...(request.model ? { cliModel: request.model } : {}),
        ...(request.prompt ? { prompt: request.prompt } : {}),
        ...(request.name ? { name: request.name } : {}),
        ...(request.skills?.length ? { skills: request.skills } : {}),
        ...(request.permissionPreset ? { permissionPreset: request.permissionPreset } : {}),
        ...(request.permissionPreset && request.permissionMode ? { permissionMode: request.permissionMode } : {}),
        ...(request.allowedTools?.length ? { allowedTools: request.allowedTools } : {}),
        ...(limit ? { limit } : {}),
        ...(request.openLayout ? { openLayout: request.openLayout } : {}),
        // A caller that lists the chat before it is made lists it by its name too, so the
        // chat is called that there, and not by its first message. It is a piece of work
        // that nobody at this computer asked for, so it takes over no window here either.
        ...(request.agentId
          ? { agentId: request.agentId, background: true, ...(request.name ? { chatName: request.name } : {}) }
          : {}),
        // Whoever made it opens it: a project started on a phone does not take
        // over the window of the computer that keeps it.
        ...(project ? { projectId: project.id, chatName: project.name, background: true } : {}),
        launchCommandId,
      })
      if (!launched.ok) {
        // A launch refused leaves no empty "No folder" folder behind; one it
        // already wrote into is kept (rmdir takes only an empty folder).
        if (projectlessFolder) await rmdir(projectlessFolder).catch(() => undefined)
        return { ok: false, code: launched.code, message: launched.message }
      }
      const record = deps.getWorkspaceAgents().find((workspace) => workspace.id === launched.workspaceId)?.agents[
        launched.agentId
      ]
      const preset = record?.cliPermissionPreset ?? request.permissionPreset
      return {
        ok: true,
        conversation: {
          workspaceId: launched.workspaceId,
          agentId: launched.agentId,
          sessionId: launched.sessionId,
          name: launched.name,
          cli: launched.cli,
          providerId: launched.providerId,
          modelId: launched.modelId,
          ...(preset ? { permissionPreset: preset } : {}),
          ...(preset && record?.cliPermissionMode ? { permissionMode: record.cliPermissionMode } : {}),
          // Where it runs, when that is a worktree: a paired desktop names its branch.
          ...(launched.worktree ? { worktree: launched.worktree } : {}),
        },
      }
    },
    // Hides the values of members whose names look like secrets, in events,
    // pages, tool details and diffs alike. Paths go to every client as they are
    // on this machine, a paired one included.
    redact: (value) => redactConversationValue(value),
    // The same host's per-chat reads and watches the tailnet lane serves, and
    // the record's lifecycle the gateway's tools write.
    followed: {
      ...withDefined('picture', pictureReader(host)),
      ...withDefined('stageUploads', uploadStager(host, deps.fileUploads)),
      ...withDefined('keepFile', fileKeeper(deps.fileUploads)),
      sentBefore: (key, clientId, commandId) => host.sentBefore(key, clientId, commandId),
      ...(host.watchQueued ? { watchQueued: (chat, listener) => host.watchQueued!(chat, listener) } : {}),
      ...(host.watchScheduled ? { watchScheduled: (chat, listener) => host.watchScheduled!(chat, listener) } : {}),
      ...(host.watchUsageLimits
        ? { watchUsageLimits: (chat, listener) => host.watchUsageLimits!(chat, listener) }
        : {}),
      ...(host.watchSubagents ? { watchSubagents: (chat, listener) => host.watchSubagents!(chat, listener) } : {}),
      ...(host.glance ? { glance: (chat) => host.glance!(chat) } : {}),
      ...(host.watchChanges ? { watchChanges: (chat, listener) => host.watchChanges!(chat, listener) } : {}),
      ...(host.changesDiff ? { changesDiff: (chat, selection) => host.changesDiff!(chat, selection) } : {}),
      ...(host.changedFile ? { changedFile: (chat, selection, path) => host.changedFile!(chat, selection, path) } : {}),
      ...(host.askSideQuestion
        ? {
            askSideQuestion: (key, clientId, questionId, question, history) =>
              host.askSideQuestion!(key, clientId, questionId, question, history),
          }
        : {}),
      ...(host.cancelSideQuestion
        ? { cancelSideQuestion: (clientId, questionId) => host.cancelSideQuestion!(clientId, questionId) }
        : {}),
      ...(host.contextBreakdown ? { contextBreakdown: (key) => host.contextBreakdown!(key) } : {}),
      ...(host.searchFiles
        ? { searchFiles: (key, clientId, query, limit) => host.searchFiles!(key, clientId, query, limit) }
        : {}),
      ...(host.listCommands ? { listCommands: (key, refresh) => host.listCommands!(key, refresh) } : {}),
      ...(deps.lifecycle
        ? {
            settle: (workspaceId, settled, byOwner, asked) => {
              const done = deps.lifecycle!.settle(workspaceId, settled, byOwner ? 'gateway' : 'mobile', null, asked)
              return done.ok ? { ok: true, settledAt: done.settledAt } : done
            },
            visit: (workspaceId, visitedAt, byOwner) => {
              const done = deps.lifecycle!.visit(workspaceId, visitedAt, byOwner ? 'gateway' : 'mobile')
              return done.ok ? { ok: true, lastVisitedAt: done.lastVisitedAt } : done
            },
          }
        : {}),
    },
  }
}

/** `{ [name]: value }` when there is a value, else nothing: a member the router reads as served only when present. */
function withDefined<K extends keyof StudioFollowedBackend>(
  name: K,
  value: StudioFollowedBackend[K] | undefined,
): Partial<StudioFollowedBackend> {
  return value ? ({ [name]: value } as Partial<StudioFollowedBackend>) : {}
}
