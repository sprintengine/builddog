import { customAgentNameFromId, isCustomAgentCli } from '../../../shared/custom-agents'
import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import {
  STUDIO_AGENT_SETTINGS_CAPABILITY,
  STUDIO_CHAT_CONTAINERS_CAPABILITY,
  STUDIO_CHAT_CONTAINER_SETUP_CAPABILITY,
  STUDIO_CHAT_LIFECYCLE_CAPABILITY,
  STUDIO_CHAT_MOVE_CAPABILITY,
  STUDIO_CHAT_REGENERATE_TITLE_CAPABILITY,
  STUDIO_CHAT_TRANSFER_CAPABILITY,
  STUDIO_FILES_CAPABILITY,
  STUDIO_NEW_CHAT_FOLDER_BROWSE_CAPABILITY,
  STUDIO_PULL_REQUEST_WATCH_CAPABILITY,
  STUDIO_SESSION_FILE_UPLOADS_CAPABILITY,
  STUDIO_WORKSPACES_CAPABILITY,
  parseStudioChatLayout,
  type StudioContainerPlace,
  type StudioScope,
} from '../../../../packages/studio-protocol/src/public'
import type { AgentCliAvailabilityMap, ChatLayoutRow } from '../../../shared/workspace'
import type { ConversationImageAttachment } from '../../../shared/conversation-runtime'
import type { WorkspaceSkill } from '../../../shared/ipc/skills'
import { asRecord } from '../../../shared/records'
import {
  CONVERSATION_FAST_MODE_CAPABILITY,
  parseConversationWireHighlight,
  readConversationSkillArtwork,
} from '../../../../packages/conversation-protocol/src/public'
import { readMcpTools } from '../../../../packages/conversation-timeline/src/chatMcp'
import { TAILNET_SCOPE_STUDIO_SCOPES, TAILNET_SCOPES, type TailnetScope } from '../../../shared/tailnet'
import type {
  MeshCreateConversationResult,
  MeshGap,
  MeshNewChatWorktree,
  MeshWorkspace,
  MeshWorkspaceCheckoutResult,
  MeshWorkspaceRow,
  MeshWorkspaceExtensionsResult,
} from '../../../shared/tailnet-mesh'
import type { WorkspaceExtensions } from '../../../shared/workspace-extensions'
import { createStudioChatServices, createStudioConversationParts } from '../components/panels/agentChat/studioChat'
import {
  askEnvironment,
  environmentCommandId,
  environmentRefusal,
  environmentStudioOutdated,
  withEnvironmentStudio,
  type EnvironmentAsk,
  type EnvironmentTarget,
} from './environmentStudio'
import { copy } from '../../../shared/copy'
import { errorMessage } from '../../../shared/errors'
import { machineSpellingOf } from '../../../shared/machine-spelling'

// What this window reads of another environment before it starts a chat
// there, and the start itself, asked of that environment's Studio on the
// window's own connection to it, whatever its route:
// its projects (`workspaces.list`), a project's checkout and what a chat
// there can use (`workspaces.checkout`, `workspaces.extensions`), whether a
// folder there is a repository, which agent CLIs it has, and
// `conversation.create`. A Studio from before the protocol is told to update.

const discoveryUnsupported = (machineName: string) => ({
  code: 'outdated',
  message: environmentStudioOutdated(machineName),
})

/**
 * The tailnet scopes a grant's Studio scopes carry: each scope the pairing
 * names whose Studio scopes the grant holds, all of them. What a pairing may
 * do there, as that machine reads it now.
 */
export function tailnetScopesOfGrant(scopes: readonly StudioScope[]): TailnetScope[] {
  const held = new Set<string>(scopes)
  return TAILNET_SCOPES.filter((scope) => {
    const carried = TAILNET_SCOPE_STUDIO_SCOPES[scope]
    return carried.length > 0 && carried.every((studio) => held.has(studio))
  })
}

/** One workspace as that machine's `workspaces.list` serves it, read member by member. */
const EPOCH_FACTS = [
  'createdAt',
  'recencyAt',
  'lastUserMessageAt',
  'activityAt',
  'lastTurnEndedAt',
  'lastVisitedAt',
  'visitRewoundAt',
  'snoozedUntil',
] as const

/** A listed workspace's row facts (`chat-rows`), each kept only when it reads as what it says. */
function meshWorkspaceRowOf(record: Record<string, unknown>): MeshWorkspaceRow {
  const row: MeshWorkspaceRow = {}
  for (const fact of EPOCH_FACTS) {
    const value = record[fact]
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) row[fact] = Math.trunc(value)
  }
  if (typeof record.scheduledAgentId === 'string' && record.scheduledAgentId.trim())
    row.scheduledAgentId = record.scheduledAgentId.trim()
  const openLayout = record.openLayout === undefined ? null : parseStudioChatLayout(record.openLayout)
  if (openLayout) row.openLayout = openLayout
  const highlight = parseConversationWireHighlight(record.highlight)
  if (highlight) row.highlight = highlight
  if (record.autoSettle === true) row.autoSettle = true
  const worktree = asRecord(record.worktree)
  if (worktree)
    row.worktree = {
      branch: typeof worktree.branch === 'string' && worktree.branch ? worktree.branch : null,
      ...(typeof worktree.projectFolder === 'string' && worktree.projectFolder
        ? { projectFolder: worktree.projectFolder }
        : {}),
    }
  return row
}

/** A listed workspace, as a browse holds it; none for an entry that is not one. */
export function meshWorkspaceOf(entry: unknown): MeshWorkspace[] {
  const record = asRecord(entry)
  if (!record || typeof record.id !== 'string') return []
  const repository = asRecord(record.repository)
  const folderPath = typeof record.folderPath === 'string' ? record.folderPath : null
  return [
    {
      id: record.id,
      name: typeof record.name === 'string' ? record.name : record.id,
      mode: typeof record.mode === 'string' ? record.mode : null,
      folderPath,
      repository:
        repository && typeof repository.canonicalKey === 'string' && repository.canonicalKey
          ? {
              canonicalKey: repository.canonicalKey,
              remoteUrl: typeof repository.remoteUrl === 'string' ? repository.remoteUrl : '',
              name: typeof repository.name === 'string' ? repository.name : repository.canonicalKey,
            }
          : null,
      settledAt: typeof record.settledAt === 'number' && Number.isFinite(record.settledAt) ? record.settledAt : null,
      row: meshWorkspaceRowOf(record),
      ...(record.resident === true ? { resident: true as const } : {}),
      ...(typeof record.projectId === 'string' ? { projectId: record.projectId } : {}),
      ...(Array.isArray(record.agentIds)
        ? { agentIds: record.agentIds.filter((id): id is string => typeof id === 'string') }
        : {}),
    },
  ]
}

/** One environment's contents, as the window reads them of its Studio (`browseEnvironment`). */
export type EnvironmentBrowse = {
  /** The route it was asked by (`formatEnvironmentRoute`). */
  route: string
  /** False when it did not answer at all; everything below is then empty. */
  reachable: boolean
  /** Why it did not answer, in a sentence. Null when it did. */
  unreachableReason: string | null
  /** True when it refused this desktop: a pairing revoked there, a sign-in needed. */
  unauthorized: boolean
  workspaces: MeshWorkspace[]
  gaps: MeshGap[]
  /**
   * What of its chats' records its Studio keeps for this one, as its welcome
   * says: `lifecycle` (`chat-lifecycle`), `unwatchPullRequest`
   * (`pull-request-watch`), `move` (`chat-move`),
   * `transfer` (`chat-transfer`). Absent from a browse that did not reach it.
   */
  chatRecord?: {
    lifecycle: boolean
    unwatchPullRequest: boolean
    move?: boolean
    regenerateTitle?: boolean
    transfer?: boolean
  }
  /** It starts a chat in a folder no workspace there names yet (`new-chat-folder`). */
  takesFolder: boolean
  /**
   * Whether it lists the folders inside a folder for New chat's field
   * (`new-chat-folder-browse`), and where: `anywhere` on its disk for a
   * connection that names any folder there, `known-folders` for one held to
   * the folders its Studio knows. Absent where it lists none: a Studio from
   * before it, or a grant that starts no chat.
   */
  folderBrowse?: 'anywhere' | 'known-folders'
  /** What this desktop may do there, as its grant says now; empty from one not reached. */
  grantScopes: StudioScope[]
}

/**
 * What another environment holds, and what this desktop may do there: its
 * projects, whether it starts a chat in a folder named here, and what of its
 * chats' records its Studio keeps for this one (its welcome). One that does
 * not answer keeps nothing here; one that refuses this desktop says so.
 */
export async function browseEnvironment(
  target: EnvironmentTarget,
  /** How it is asked: `environmentChats.ts` asks on the client that it holds. */
  ask: EnvironmentAsk = (work) => withEnvironmentStudio(target, work),
): Promise<EnvironmentBrowse> {
  const unanswered = { workspaces: [], takesFolder: false, grantScopes: [] }
  try {
    return await ask(async (client) => {
      const gaps: MeshGap[] = []
      let workspaces: MeshWorkspace[] = []
      // Asked for only when the grant allows it. A refusal is a real answer and is
      // reported as one: an empty list would say "that machine has no workspaces".
      if (!client.grant.scopes.includes('workspaces:read'))
        gaps.push({
          part: 'workspaces',
          code: 'scope_required',
          message: copy.studio.environmentDiscovery.thisPairingMayNotRead,
        })
      else
        try {
          const listed = await client.rpc['workspaces.list']({})
          workspaces = (Array.isArray(listed.workspaces) ? listed.workspaces : []).flatMap(meshWorkspaceOf)
        } catch (error) {
          const refused = environmentRefusal(target, error)
          gaps.push({ part: 'workspaces', code: refused.code, message: refused.message })
        }
      return {
        route: target.route,
        reachable: true,
        unreachableReason: null,
        unauthorized: false,
        workspaces,
        gaps,
        chatRecord: chatRecordOf(client),
        takesFolder: true,
        ...(client.supports(STUDIO_NEW_CHAT_FOLDER_BROWSE_CAPABILITY) &&
        client.grant.scopes.includes('conversation:create')
          ? { folderBrowse: client.grant.owner ? ('anywhere' as const) : ('known-folders' as const) }
          : {}),
        grantScopes: [...client.grant.scopes],
      }
    })
  } catch (error) {
    const refused = environmentRefusal(target, error)
    // Reached, but the two do not share a protocol: said as a gap, with which side to update.
    if (refused.kind === 'outdated' || refused.kind === 'incompatible')
      return {
        ...unanswered,
        route: target.route,
        reachable: true,
        unreachableReason: null,
        unauthorized: false,
        gaps: [{ part: 'workspaces', code: refused.code, message: refused.message }],
      }
    return {
      ...unanswered,
      route: target.route,
      reachable: false,
      unreachableReason: refused.message,
      unauthorized: refused.kind === 'unauthorized' && refused.code !== 'scope_required',
      gaps: [],
    }
  }
}

/** What of its chats' records a machine's Studio keeps for this one, from its welcome. */
function chatRecordOf(client: StudioClient): NonNullable<EnvironmentBrowse['chatRecord']> {
  return {
    lifecycle: client.supports(STUDIO_CHAT_LIFECYCLE_CAPABILITY),
    unwatchPullRequest: client.supports(STUDIO_PULL_REQUEST_WATCH_CAPABILITY),
    move: client.supports(STUDIO_CHAT_LIFECYCLE_CAPABILITY) && client.supports(STUDIO_CHAT_MOVE_CAPABILITY),
    regenerateTitle:
      client.supports(STUDIO_CHAT_LIFECYCLE_CAPABILITY) && client.supports(STUDIO_CHAT_REGENERATE_TITLE_CAPABILITY),
    transfer: client.supports(STUDIO_CHAT_TRANSFER_CAPABILITY) && client.grant.owner !== false,
  }
}

/**
 * One of that machine's projects' checkout facts: branch, trunk, branches,
 * worktrees. A pairing that may not read them gets the refusal as its
 * answer, never an empty list dressed as "no branches".
 */
export async function environmentWorkspaceCheckout(
  target: EnvironmentTarget,
  workspaceId: string,
): Promise<MeshWorkspaceCheckoutResult> {
  if (!workspaceId)
    return {
      ok: false,
      code: 'invalid_arguments',
      message: copy.studio.environmentDiscovery.nameTheWorkspaceWhoseCheckout,
    }
  const answer = await askEnvironment(target, STUDIO_WORKSPACES_CAPABILITY, discoveryUnsupported, (client) =>
    client.rpc['workspaces.checkout']({ workspaceId }),
  )
  if (!answer.ok) return answer
  const value = answer.value as Record<string, unknown>
  const branches: unknown[] = Array.isArray(value.branches) ? value.branches : []
  const worktrees: unknown[] = Array.isArray(value.worktrees) ? value.worktrees : []
  return {
    ok: true,
    checkout: {
      workspaceId,
      git: value.git === true,
      branch: typeof value.branch === 'string' ? value.branch : null,
      defaultBranch: typeof value.defaultBranch === 'string' ? value.defaultBranch : null,
      branches: branches.flatMap((entry) => {
        if (typeof entry === 'string') return entry ? [{ name: entry, current: entry === value.branch }] : []
        const record = asRecord(entry)
        if (!record || typeof record.name !== 'string') return []
        return [{ name: record.name, current: record.current === true }]
      }),
      worktrees: worktrees.flatMap((entry) => {
        const record = asRecord(entry)
        if (!record || typeof record.path !== 'string') return []
        return [
          {
            path: record.path,
            branch: typeof record.branch === 'string' ? record.branch : null,
            isMain: record.isMain === true,
          },
        ]
      }),
    },
  }
}

/**
 * The skills, and with a CLI that CLI's MCP servers, a chat in one of that
 * machine's projects can use. With `agentId`, that machine reads them where
 * that chat runs, its worktree when it has one; a machine from before that
 * reads the project's folder.
 */
export async function environmentWorkspaceExtensions(
  target: EnvironmentTarget,
  /** One of its projects, or a folder there that no project names yet (as this computer spells it). */
  workspace: string | { folder: string },
  cli?: string,
  agentId?: string,
): Promise<MeshWorkspaceExtensionsResult> {
  const workspaceId = typeof workspace === 'string' ? workspace : ''
  const folder = typeof workspace === 'string' ? '' : workspace.folder
  if (!workspaceId && !folder)
    return {
      ok: false,
      code: 'invalid_arguments',
      message: copy.studio.environmentDiscovery.nameTheWorkspaceWhoseSkills,
    }
  const answer = await askEnvironment(
    target,
    STUDIO_WORKSPACES_CAPABILITY,
    (machineName) => ({
      code: 'skills_unsupported',
      message: copy.studio.environmentDiscovery.canTTakeSkillsFrom(machineName),
    }),
    (client) =>
      folder
        ? client.rpc['workspaces.extensions']({ workspaceRoot: folder, ...(cli ? { cli } : {}) })
        : client.rpc['workspaces.extensions']({
            workspaceId,
            ...(cli ? { cli } : {}),
            ...(agentId ? { agentId } : {}),
          }),
  )
  if (!answer.ok) return answer
  return { ok: true, extensions: readWorkspaceExtensions(answer.value as Record<string, unknown>) }
}

/** What New chat asks of another environment. */
export type EnvironmentChatLaunch = {
  /**
   * The create's command id, made by the caller when it names the chat by it
   * before the machine answers (a row and a pane drawn at once). Absent, one
   * is made here.
   */
  commandId?: string
  /** A project there; absent with `noProject` or `folder`. */
  workspaceId?: string
  /**
   * `workspaceId` names a chat there that the new agent joins ("+" ▸ New
   * agent beside it), rather than the project that a chat of its own starts in.
   */
  joinsChat?: true
  noProject?: boolean
  /**
   * The project this is the first message of. Its server names the folder, the
   * first of its repositories. In place of `workspaceId`, `folder` and `noProject`.
   */
  projectId?: string
  /** A folder there no workspace names yet, as that machine spells it (`new-chat-folder`). */
  folder?: string
  cli?: string
  prompt?: string
  cliModel?: string
  permissionPreset?: string
  effort?: string
  /** At its model's faster speed; a machine that does not take it starts the chat at the standard one. */
  fast?: true
  worktree?: MeshNewChatWorktree
  /** Pictures that go with the first message, staged there once the chat exists. */
  images?: ConversationImageAttachment[]
  /**
   * Files on this computer, by path, that go with the first message: read
   * here and sent up once the chat exists, and kept by that machine.
   */
  files?: string[]
  /** That machine's skills, installed into the chat's folder there and run with its first message. */
  skills?: string[]
  /** A fresh container of the chat's own, made at this place by that machine, with the chat started in it. */
  container?: { place: StudioContainerPlace }
  /** The layout the chat opens with, which that machine keeps and lists with the chat (`Workspace.openLayout`). */
  openLayout?: ChatLayoutRow
  /**
   * Told every step that the container's making has taken so far, in words,
   * each time that one starts, where its machine says them
   * (`chat-container-setup`). Never called by a machine that does not.
   */
  onContainerSetup?: (steps: string[]) => void
}

/** How long starting a chat there may take: it starts its CLI, a healthy slow start is not a failure. */
const CREATE_TIMEOUT_MS = 60_000
/**
 * How long a chat in a fresh container may take: the first one on a place
 * builds BuildDog's image there, then the container is made and the project
 * cloned. Just past the server's own wait for its shell.
 */
const CONTAINER_CREATE_TIMEOUT_MS = 51 * 60_000

/**
 * A chat started there: where it is (`environmentId`, null for a Studio that
 * did not say) and what it is. `container` names the machine of the container
 * made for it, at whose route it runs, when one was asked for.
 */
export type EnvironmentChatCreated = MeshCreateConversationResult & {
  environmentId?: string | null
  container?: { machine: string; environmentId: string | null }
  /**
   * Why its first message was not sent, for an agent that joined a chat or a
   * project's chat: the agent is there without it. A new chat whose first message did not go is
   * refused instead.
   */
  firstMessageFailed?: string
}

/**
 * Resolves once a new chat's feed shows a message from the person, which
 * means that its first message was taken and its turn has begun.
 */
function firstMessageTaken(
  client: StudioClient,
  chat: { workspaceId: string; agentId: string },
): { promise: Promise<void>; stop: () => void } {
  let stop: () => void = () => undefined
  const promise = new Promise<void>((resolve) => {
    const isFromPerson = (event: { type: string }) => event.type === 'user_message'
    stop = client.conversations.follow(chat, undefined, (frame) => {
      if (
        frame.type === 'event'
          ? isFromPerson(frame.event)
          : frame.type === 'snapshot' && frame.page.events.some(isFromPerson)
      )
        resolve()
    })
  })
  return { promise, stop: () => stop() }
}

/**
 * Start a chat agent on another environment, the one way New chat starts one
 * anywhere but this computer. It runs there, in that machine's conversation
 * runtime; a pane here follows it by the address this answers. With
 * pictures or files, the chat is started without its prompt, and the prompt
 * is then sent with them under its session, as a message to a chat on that
 * machine is; a chat whose first message did not go is put to rest there,
 * and refused here. An agent that joins a chat leaves that chat as it is: when
 * its first message did not go, it is answered as started, with the reason. So
 * is a project's chat, which is the project's one chat with or without it.
 */
export async function createEnvironmentChat(
  target: EnvironmentTarget,
  launch: EnvironmentChatLaunch,
): Promise<EnvironmentChatCreated> {
  const folder = launch.folder?.trim() ?? ''
  if (!launch.projectId && !launch.noProject && !launch.workspaceId && !folder)
    return { ok: false, code: 'invalid_arguments', message: copy.studio.environmentDiscovery.nameTheRemoteWorkspaceTo }
  if (launch.worktree?.kind === 'existing' && !launch.worktree.path.trim())
    return { ok: false, code: 'invalid_arguments', message: copy.studio.environmentDiscovery.nameTheWorktreeToStart }
  const images = launch.images ?? []
  const files = launch.files ?? []
  // Pictures and files go with the first message, sent once the chat exists.
  const carries = images.length > 0 || files.length > 0
  const skills = launch.skills ?? []
  const worktreeName = launch.worktree?.kind === 'new' ? launch.worktree.name.trim() : ''
  // A folder named as this computer spells it (a WSL distribution's `D:\…`
  // or `\\wsl.localhost\<distro>\…`) is handed over as that machine spells
  // it by this window's client of its Studio, which respells at its edge
  // (`environmentStudio.ts`), under the mount root the distribution itself
  // says. One it can never reach (a share of another distribution, a network
  // share) is refused in words here, before anything is asked.
  const worktreePath = launch.worktree?.kind === 'existing' ? launch.worktree.path.trim() : ''
  const unreached = machineSpellingOf(target.route)
  const refused = [folder, worktreePath].map((path) => (path && unreached?.refusal(path)) || null).find(Boolean)
  if (refused) return { ok: false, code: 'folder_missing', message: refused }
  const create = {
    commandId: launch.commandId ?? environmentCommandId(),
    // The workspace names the project the picker chose, unless it names a chat
    // to join, so the chat is asked for as a new one; under no project it is
    // new by what it is.
    ...(launch.projectId
      ? { projectId: launch.projectId }
      : launch.noProject
        ? { noProject: true as const }
        : folder
          ? { folder }
          : { workspaceId: launch.workspaceId!, ...(launch.joinsChat ? {} : { newChat: true }) }),
    ...(launch.cli ? { cli: launch.cli } : {}),
    // With pictures or files the prompt is the first message's words, sent once they are up.
    ...(launch.prompt && !carries ? { prompt: launch.prompt } : {}),
    ...(launch.cliModel ? { model: launch.cliModel } : {}),
    ...(launch.permissionPreset ? { permissionPreset: launch.permissionPreset } : {}),
    ...(launch.effort ? { effort: launch.effort } : {}),
    ...(launch.worktree?.kind === 'new' ? { worktree: true, ...(worktreeName ? { worktreeName } : {}) } : {}),
    ...(worktreePath ? { inWorktree: worktreePath } : {}),
    ...(skills.length > 0 && !carries ? { skills } : {}),
    ...(launch.container ? { container: launch.container } : {}),
    ...(launch.openLayout ? { openLayout: launch.openLayout } : {}),
  }
  const start = async (client: StudioClient) => {
    // A server that does not make chats' containers would start the chat where it is.
    if (launch.container && !client.supports(STUDIO_CHAT_CONTAINERS_CAPABILITY))
      throw new Error(copy.studio.environmentDiscovery.makesNoChatContainers(target.name))
    // Asked before the chat is made, so that no empty chat is left there.
    if (files.length > 0 && !client.supports(STUDIO_SESSION_FILE_UPLOADS_CAPABILITY))
      throw new Error(copy.panels.agentChat.studioChat.buildDogOnThatMachineCannot)
    const environmentId = client.welcome.environment?.id ?? null
    // Heard before the create is sent, so that its first step is not missed.
    const onSetup = launch.container ? launch.onContainerSetup : undefined
    const stopSetup =
      onSetup && client.supports(STUDIO_CHAT_CONTAINER_SETUP_CAPABILITY)
        ? client.subscribe(
            'conversation.containerSetup',
            { commandId: create.commandId },
            { onPayload: (setup) => onSetup(setup.steps) },
          )
        : null
    // A server that keeps no faster speed starts the chat at the standard one.
    const fast =
      launch.fast && client.welcome.conversation.capabilities.includes(CONVERSATION_FAST_MODE_CAPABILITY)
        ? { fast: true }
        : {}
    const created = await client.rpc['conversation.create']({ ...create, ...fast } as Parameters<
      StudioClient['rpc']['conversation.create']
    >[0]).finally(() => stopSetup?.())
    if (!carries) return { created, first: null, environmentId }
    // The first message, with its pictures and files, the way a chat there is sent one.
    const sessionId = created.conversation.sessionId
    if (!sessionId) return { created, first: copy.studio.environmentDiscovery.theChatDidNotStart, environmentId }
    const sent = createStudioConversationParts(async () => client, { filesFromThisDisk: true })
      .send({
        sessionId,
        message: launch.prompt ?? '',
        ...(images.length > 0 ? { attachments: images } : {}),
        ...(files.length > 0 ? { files: files.map((path) => ({ path })) } : {}),
        ...(skills.length > 0 ? { skills: skills.map((id) => ({ id })) } : {}),
      })
      .then((answer) => (answer.ok ? null : answer.message), errorMessage)
    // A send is answered only when its turn ends, which can be many minutes
    // later. The chat has started once its feed shows the person's message,
    // so the window opens it then. A send that is refused before that, such
    // as a picture that is too large, still says why.
    const taken = firstMessageTaken(client, created.conversation)
    const first = await Promise.race([sent, taken.promise.then(() => null)]).finally(taken.stop)
    return { created, first, environmentId }
  }
  const ask = (options: { timeoutMs: number; fresh?: boolean }) =>
    askEnvironment(
      target,
      STUDIO_WORKSPACES_CAPABILITY,
      (machineName) => ({
        code: 'outdated',
        message: copy.studio.environmentDiscovery.canTStartChatAgents(machineName),
      }),
      start,
      options,
    )
  let answer = await ask({ timeoutMs: launch.container ? CONTAINER_CREATE_TIMEOUT_MS : CREATE_TIMEOUT_MS })
  // Not answered in time, the chat may have started there all the same. The
  // same create, under the same command id, is answered with the chat that it
  // made, or starts it now. It is asked on a connection of its own, because
  // the one that did not answer may still be stuck. A chat with pictures or
  // files is not asked again, because its first message would go a second time.
  if (!answer.ok && answer.unanswered && !launch.container && !carries)
    answer = await ask({ timeoutMs: CREATE_TIMEOUT_MS, fresh: true })
  if (!answer.ok) return answer
  const { created, first, environmentId } = answer.value
  const conversation = created.conversation
  if (first !== null && !launch.joinsChat && !launch.projectId) {
    // An empty chat nobody asked for is put to rest there, so it does not sit in its list.
    void askEnvironment(target, STUDIO_CHAT_LIFECYCLE_CAPABILITY, discoveryUnsupported, (client) =>
      client.rpc['conversation.settle']({ workspaceId: conversation.workspaceId, commandId: environmentCommandId() }),
    ).catch(() => undefined)
    return {
      ok: false,
      code: 'first_message_failed',
      message: copy.studio.environmentDiscovery.itsFirstMessageDidNot(first),
    }
  }
  return {
    ok: true,
    environmentId,
    workspaceId: conversation.workspaceId,
    agentId: conversation.agentId,
    title: conversation.name || copy.studio.environmentDiscovery.chat,
    providerId: conversation.providerId,
    modelId: conversation.modelId,
    worktree: conversation.worktree ?? null,
    ...(conversation.container ? { container: conversation.container } : {}),
    ...(first !== null ? { firstMessageFailed: first } : {}),
  }
}

/**
 * Whether a folder on another environment, as that machine spells it, is in a
 * git repository there: New chat offers Worktree only inside one. False for
 * one it cannot read.
 */
export async function environmentFolderIsRepository(target: EnvironmentTarget, folder: string): Promise<boolean> {
  const answer = await askEnvironment(target, STUDIO_FILES_CAPABILITY, discoveryUnsupported, (client) =>
    client.rpc['files.repoRoot']({ folderPath: folder }),
  )
  return answer.ok && typeof answer.value.repoRoot === 'string' && answer.value.repoRoot.length > 0
}

/** The folders inside a folder on another environment, as its Studio lists them for New chat's field. */
export type EnvironmentFolders = {
  /** The folder's full path there, which is how a path from `~` is read. */
  path: string
  folders: Array<{ name: string; repository: boolean }>
  /** The folder holds more than one answer carries. */
  truncated: boolean
}

/**
 * The folders inside `path` on another environment (`files.listFolders`), with
 * `~` read as its home folder. Null for a folder that is not there or cannot
 * be read, and for a machine that does not answer: the field then lists
 * nothing and still takes a typed path.
 */
export async function listEnvironmentFolders(
  target: EnvironmentTarget,
  path: string,
): Promise<EnvironmentFolders | null> {
  const answer = await askEnvironment(
    target,
    STUDIO_NEW_CHAT_FOLDER_BROWSE_CAPABILITY,
    discoveryUnsupported,
    (client) => client.rpc['files.listFolders']({ path }),
  )
  if (!answer.ok || typeof answer.value.path !== 'string' || !Array.isArray(answer.value.folders)) return null
  return {
    path: answer.value.path,
    folders: answer.value.folders.flatMap((folder) =>
      typeof folder?.name === 'string' && folder.name
        ? [{ name: folder.name, repository: folder.repository === true }]
        : [],
    ),
    truncated: answer.value.truncated === true,
  }
}

/**
 * Which of these agent CLIs another environment has installed, asked of that
 * machine's own Studio (`cliRuntimes.detect`, one probe per CLI there): the
 * agent picker for a chat there lists that machine's CLIs, not this
 * computer's. The agents that the person added on that machine are found in
 * its own list and carry their names, and the ones added here are not asked
 * about. Null when it cannot say (not reached, not allowed).
 */
export async function environmentAgentAvailability(
  target: EnvironmentTarget,
  clis: readonly string[],
): Promise<AgentCliAvailabilityMap | null> {
  const answer = await askEnvironment(target, STUDIO_AGENT_SETTINGS_CAPABILITY, discoveryUnsupported, (client) =>
    client.rpc['cliRuntimes.list']({})
      .then(({ clis: there }) =>
        there.flatMap(({ id, displayName }) =>
          isCustomAgentCli(id)
            ? [{ cli: id, name: displayName?.trim().slice(0, 100) || customAgentNameFromId(id) }]
            : [],
        ),
      )
      .catch(() => [])
      .then((added) =>
        Promise.all(
          [...clis.filter((cli) => !isCustomAgentCli(cli)).map((cli) => ({ cli, name: undefined })), ...added].map(
            async ({ cli, name }) => {
              const found = await client.rpc['cliRuntimes.detect']({ cli }).catch(() => null)
              return [cli, found, name] as const
            },
          ),
        ),
      ),
  )
  if (!answer.ok) return null
  // A CLI it would not probe (not allowed, not served) is left out; a
  // machine that probed none says nothing.
  const map: AgentCliAvailabilityMap = {}
  for (const [cli, found, name] of answer.value)
    if (found)
      map[cli] = {
        cli,
        installed: found.installed === true,
        version: found.version ?? null,
        resolvedPath: found.resolvedPath ?? null,
        ...(name ? { name } : {}),
      }
  return Object.keys(map).length > 0 ? map : null
}

const SKILL_ID = /^[\w.-]{1,200}(?::[\w.-]{1,200})?$/
const SKILL_SOURCES = new Set(['builtin', 'custom', 'plugin'])
const SKILL_STATES = new Set(['installed', 'available', 'update-available'])
const SERVER_STATUSES = new Set(['connected', 'pending', 'needs-auth', 'failed', 'disabled'])
const SERVER_SCOPES = new Set(['workspace', 'user', 'session'])
const shortText = (value: unknown, max = 500) =>
  typeof value === 'string' && value.length > 0 ? value.slice(0, max) : undefined

/**
 * `workspace.extensions`' answer, read member by member: another machine's
 * words are not trusted to be the shape they claim.
 */
function readWorkspaceExtensions(value: Record<string, unknown>): WorkspaceExtensions {
  const skills = (Array.isArray(value.skills) ? value.skills : []).flatMap((entry): WorkspaceSkill[] => {
    const record = asRecord(entry)
    const id = typeof record?.id === 'string' && SKILL_ID.test(record.id) ? record.id : null
    if (!record || !id) return []
    const description = shortText(record.description)
    const sourceRepo = shortText(record.sourceRepo, 200)
    // Its plugin's glyph or https picture, which that machine found for it.
    const pluginArtwork = readConversationSkillArtwork(record.pluginArtwork)
    return [
      {
        id,
        name: shortText(record.name, 200) ?? id,
        ...(description ? { description } : {}),
        source: (SKILL_SOURCES.has(record.source as string) ? record.source : 'custom') as WorkspaceSkill['source'],
        harnesses: [],
        installState: (SKILL_STATES.has(record.installState as string)
          ? record.installState
          : 'installed') as WorkspaceSkill['installState'],
        ...(sourceRepo && /^[\w.-]+\/[\w.-]+$/.test(sourceRepo) ? { sourceRepo } : {}),
        ...(pluginArtwork ? { pluginArtwork } : {}),
      },
    ]
  })
  const servers = (Array.isArray(value.servers) ? value.servers : []).flatMap(
    (entry): WorkspaceExtensions['servers'] => {
      const record = asRecord(entry)
      const id = shortText(record?.id, 200)
      if (!record || !id) return []
      const error = shortText(record.error)
      // Its tools are that server's words passed on by that machine: read
      // again here, cut to one line each, and absent when it sent none.
      const tools = readMcpTools(record.tools)
      const plugin = shortText(record.plugin, 200)
      return [
        {
          id,
          transport: shortText(record.transport, 40) ?? '',
          scope: (SERVER_SCOPES.has(record.scope as string) ? record.scope : 'session') as
            'workspace' | 'user' | 'session',
          ...(SERVER_STATUSES.has(record.status as string)
            ? { status: record.status as NonNullable<WorkspaceExtensions['servers'][number]['status']> }
            : {}),
          ...(error ? { error } : {}),
          ...(typeof record.toolCount === 'number' && Number.isSafeInteger(record.toolCount) && record.toolCount >= 0
            ? { toolCount: record.toolCount }
            : {}),
          ...(tools ? { tools } : {}),
          ...(plugin ? { plugin } : {}),
        },
      ]
    },
  )
  return { skills, servers }
}

/**
 * Another environment's provider list and model asks, for a chat New chat
 * would start there: each over that machine's own Studio, so an agent's
 * models are the ones it reports over there, in the folder there.
 */
export function environmentProviderSource(
  target: EnvironmentTarget,
): Pick<ReturnType<typeof createStudioChatServices>['providers'], 'list' | 'models'> {
  const providers = <T>(work: (source: ReturnType<typeof createStudioChatServices>['providers']) => Promise<T>) =>
    withEnvironmentStudio(target, (client) => work(createStudioChatServices(async () => client).providers), {
      // Asking an agent opens a bare session of its own over there.
      timeoutMs: 60_000,
    })
  return {
    list: (input) => providers((source) => source.list(input)),
    models: (input) => providers((source) => source.models(input)),
  }
}
