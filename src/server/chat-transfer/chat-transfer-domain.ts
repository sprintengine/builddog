import { randomUUID } from 'node:crypto'
import { mkdir, open, realpath, rm, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

import type { ConversationTransferPayload } from '../../../packages/conversation-protocol/src/events'
import {
  STUDIO_CHAT_TRANSFER_CHUNK_BYTES,
  STUDIO_CHAT_TRANSFER_MAX_BYTES,
  type StudioChatTransferArrival,
  type StudioChatTransferPlace,
} from '../../../packages/studio-protocol/src/public'
import { agentPolicyRefusal } from '../../main/agent-policy'
import { TAILNET_UPLOADS_DIRNAME } from '../../main/automation/tailnet/tailnet-file-uploads'
import { runGitCommand } from '../../main/git-run'
import { deepRedactLocalPaths } from '../../main/mobile/control/path-safety'
import type { WorkspaceCreateRequest } from '../../main/workspace-registry-service'
import { newAgentIdSuffix } from '../../shared/agent-ids'
import { conversationWorkingRoot, defaultAgent, isSubagentRecord, type AgentState } from '../../shared/agent-state'
import { parseCliPermissionModeId } from '../../shared/cli-permission-mode'
import { parseCliPermissionPreset } from '../../shared/cli-permission-preset'
import { cliForConversationProvider, conversationPermissionModes } from '../../shared/conversation-harness'
import type { ConversationEvent, ConversationKey } from '../../shared/conversation-runtime'
import { copy } from '../../shared/copy'
import type { BranchPullRequest } from '../../shared/git/pull-request'
import { SOLO_CHAT_TEMPLATE_AGENT_ID, SOLO_CHAT_TEMPLATE_ID } from '../../shared/layouts/templates'
import type { Workspace, WorkspaceWorktree } from '../../shared/workspace'
import type { WorkspaceFieldsPatch } from '../../shared/workspace-sync'
import { slugifyWorktreeName, worktreeContainerPath, workspaceProjectRootOf } from '../../shared/worktree-paths'
import type { StudioDatabase } from '../db/database'
import { withArtifactsOf } from '../artifacts/artifact-links'
import type { MovedArtifact } from '../artifacts/artifacts'
import type { MovedSurface } from '../agent-surfaces/agent-surfaces'
import type { MovedPullRequest } from '../pull-requests/pull-request-record'
import { machinePolicy } from '../policy/machine-policy'
import {
  canPackWork,
  ChatTransferError,
  packWork,
  unpackWork,
  type HoldFolder,
  type LeftWorktree,
} from './transfer-git'
import { packFiles, placeFiles } from './transfer-files'
import { readTransferPackage, writeTransferPackage } from './transfer-package'
import { errorMessage } from '../../shared/errors'

// A chat that goes on on another of the owner's machines, seen from either
// one (`chatTransfer.*`, packages/studio-protocol/src/chat-transfer.ts). The
// client carries it between the two.
//
// A machine keeps a row for each transfer (`chat_transfers`): `out` for a chat
// that left, `in` for one that came. The `out` row is what stops the chat from
// taking messages here (`away`), across a restart too. It also remembers the
// worktree that the chat left and what it held, so that a chat that comes
// back can take it up again. The `in` row is what makes `arrive` safe to ask
// twice: it answers with the chat that the first one made. An `arriving` row
// stands from before anything is made for a chat until its `in` row is written.
// One that is there when the server starts is a move that a stop cut short, and
// it names the agent whose half-made chat is taken away again.
//
// The transcript says the same to everyone who draws the chat
// (`chat_transferred`), and the settled record keeps it out of the way.

const words = () => copy.server.chatTransfer

export type ChatTransferChatRecord = {
  id: string
  name: string
  folderPath: string | null
  worktree?: WorkspaceWorktree | null
  agents: Record<string, AgentState>
} & Pick<Workspace, 'autoCompactEnabled' | 'autoSettleEnabled' | 'highlight'>

export type ChatTransferDeps = {
  database: StudioDatabase
  dataDir: () => string
  record(workspaceId: string): ChatTransferChatRecord | null
  records(): readonly ChatTransferChatRecord[]
  runtime: {
    readTranscript(
      key: ConversationKey,
      options: { all: true; closeOpenTurns: false },
    ): Promise<{ ok: true; events: ConversationEvent[] } | { ok: false; message: string }>
    departChat(
      key: ConversationKey,
      transfer: ConversationTransferPayload,
      hold: () => Promise<void>,
    ): Promise<{ ok: true; events: ConversationEvent[] } | { ok: false; busy?: true; message: string }>
    markTransfer(key: ConversationKey, transfer: ConversationTransferPayload): Promise<void>
    receiveTranscript(input: {
      key: ConversationKey
      providerId: string
      modelId: string
      events: ConversationEvent[]
      attachments: Record<string, { mediaType: string; dataBase64: string }>
      fromMachine: string
    }): Promise<{ ok: true } | { ok: false; message: string }>
    usableSkills(input: { providerId: string; workspaceRoot: string; skills: readonly string[] }): Promise<string[]>
  }
  /** The pictures that a chat's messages carried, by their references. */
  readPictures(events: readonly ConversationEvent[]): Promise<Record<string, { mediaType: string; dataBase64: string }>>
  /** This machine's id, as links to its chats' artifacts name it. */
  environmentId(): string
  /**
   * What the chat's agent saved under a name, to go with it, with the titles of
   * what is too large to go, and the way to keep what came.
   */
  packArtifacts(chat: Chat): Promise<{ packed: MovedArtifact[]; missing: string[] }>
  keepArtifacts(chat: Chat, moved: readonly MovedArtifact[]): Promise<void>
  /** What the chat's agent drew in it, to go with it, with the ids of what is too large to go. */
  packSurfaces(chat: Chat): Promise<{ packed: MovedSurface[]; missing: string[] }>
  keepSurfaces(chat: Chat, moved: readonly MovedSurface[]): Promise<void>
  /** The pull requests that the chat opened, with the watches on them, to go with it. */
  packPullRequests(chat: Chat): Promise<MovedPullRequest[]>
  /**
   * Give them to the chat that arrived. One that another chat here has stays
   * with that one, unless `left` says that it went away. Answers those.
   */
  keepPullRequests(
    chat: Chat,
    moved: readonly MovedPullRequest[],
    left: (owner: Chat) => Promise<boolean>,
  ): Promise<BranchPullRequest[]>
  /** Whether a message is held for the chat, to go in when its turn ends. */
  messageWaiting(workspaceId: string): boolean
  /** Whether the person has a message that goes to the chat later, at a time or when a usage limit resets. */
  messageScheduled(chat: { workspaceId: string; agentId: string }): boolean
  /** Whether the chat is a project's one chat: the project is kept here, and its chat with it. */
  ofProject(workspaceId: string): boolean
  createWorkspace(request: WorkspaceCreateRequest): { ok: true; workspaceId: string } | { ok: false; message: string }
  /** Give the chat that arrived the settings that the person chose for it. */
  setChoices(
    workspaceId: string,
    choices: Pick<WorkspaceFieldsPatch, 'autoCompactEnabled' | 'autoSettleEnabled' | 'highlight'>,
  ): void
  removeWorkspace(workspaceId: string): void
  /** Keep everyone else out of a folder that no chat, agent or terminal uses, or null when one does. */
  holdFolder: HoldFolder
  /** Settle the chat that left, or bring back one that stays. */
  settle(workspaceId: string, settled: boolean): void
  /** Send the first message of a chat that arrived, as BuildDog's own. */
  send(chat: { workspaceId: string; agentId: string }, message: string, commandId: string): Promise<void>
  /** What this machine is called. */
  name(): string
  /** False when the CLI is known not to be installed here. */
  installed(cli: string): boolean
  log(message: string): void
}

type Refusal<C extends string> = { ok: false; code: C; message: string }
type Answer<R, C extends string> = Promise<{ ok: true; value: R } | Refusal<C>>
type Chat = { workspaceId: string; agentId: string }

export type ChatTransferDomain = {
  begin(
    chat: Chat,
    to: StudioChatTransferPlace,
  ): Answer<
    { transferId: string; bytes: number; cli: string; name: string; again: boolean },
    'busy' | 'not_found' | 'conflict'
  >
  read(transferId: string, offset: number): Answer<{ dataBase64: string }, 'not_found'>
  finish(transferId: string, to: StudioChatTransferPlace): Answer<Record<string, never>, 'not_found'>
  cancel(chat: Chat): Answer<Record<string, never>, 'not_found' | 'conflict'>
  check(
    transferId: string,
    cli?: string,
  ): Promise<{ arrived: StudioChatTransferArrival | null; refused?: string; name: string }>
  receive(transferId: string, offset: number, bytes: Buffer): Answer<{ received: number }, 'too_large'>
  arrive(input: {
    transferId: string
    bytes: number
    workspaceId: string
    from: StudioChatTransferPlace
  }): Answer<StudioChatTransferArrival, 'not_found' | 'conflict'>
  /** Why a chat takes no messages here, in words, or null. */
  away(chat: Chat): Promise<string | null>
}

type OutBody = {
  to: StudioChatTransferPlace
  /** Unset until the work is packed. */
  left?: LeftWorktree & { folder: string; worktree: WorkspaceWorktree | null }
}
type Row<B> = { id: string; workspaceId: string; agentId: string; state: string; body: B }

type Direction = 'out' | 'in' | 'arriving'

const chatKey = (chat: Chat) => `chat:${chat.workspaceId}:${chat.agentId}`

function refused<C extends string>(code: C, message: string): Refusal<C> {
  return { ok: false, code, message: deepRedactLocalPaths(message) }
}

/** Why this machine cannot run a chat's agent, as the machine that sends the chat says it, or null. */
function agentRefusal(cli: string, installed: (cli: string) => boolean): string | null {
  // The chat would arrive, lock the one that it came from, and never answer.
  const policy = machinePolicy()
  if (policy && agentPolicyRefusal(cli)) return words().cliNotAllowed(policy.organization, cli)
  return installed(cli) ? null : words().cliMissing(cli)
}

export function createChatTransferDomain(deps: ChatTransferDeps): ChatTransferDomain {
  const { database, runtime } = deps
  /** The work under way on each transfer or chat: a second ask of the same waits for the first. */
  const underWay = new Map<string, Promise<unknown>>()
  function once<T>(key: string, work: () => Promise<T>): Promise<T> {
    const running = underWay.get(key) as Promise<T> | undefined
    if (running) return running
    const started = work().finally(() => underWay.delete(key))
    underWay.set(key, started)
    return started
  }

  // What a stop left half done goes: a client asks for the package again, and sends its bytes from the start.
  const folder = join(deps.dataDir(), 'chat-transfers')
  const cleared = rm(folder, { recursive: true, force: true }).catch(() => undefined)
  const fileOf = async (direction: 'out' | 'in', transferId: string, kind: 'package' | 'bundle' | 'files') => {
    await cleared
    await mkdir(folder, { recursive: true, mode: 0o700 })
    return join(folder, `${transferId}.${direction}.${kind}`)
  }
  const dropFiles = async (direction: 'out' | 'in', transferId: string) => {
    for (const kind of ['package', 'bundle', 'files'] as const)
      await rm(await fileOf(direction, transferId, kind), { force: true }).catch(() => undefined)
  }

  type Stored = { id: string; workspace_id: string; agent_id: string; state: string; body: string }
  const read = <B>(row: Stored | undefined): Row<B> | null =>
    row
      ? {
          id: row.id,
          workspaceId: row.workspace_id,
          agentId: row.agent_id,
          state: row.state,
          body: JSON.parse(row.body) as B,
        }
      : null
  const byId = async <B>(id: string, direction: Direction) =>
    read<B>(await database.get<Stored>('SELECT * FROM chat_transfers WHERE id = ? AND direction = ?', [id, direction]))
  const byChat = async <B>(chat: Chat, direction: 'out' | 'in') =>
    read<B>(
      await database.get<Stored>(
        'SELECT * FROM chat_transfers WHERE workspace_id = ? AND agent_id = ? AND direction = ?',
        [chat.workspaceId, chat.agentId, direction],
      ),
    )
  const written = (direction: Direction, row: Row<unknown>) => ({
    sql: `INSERT INTO chat_transfers (id, direction, workspace_id, agent_id, state, body) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (id, direction) DO UPDATE SET state = excluded.state, body = excluded.body`,
    params: [row.id, direction, row.workspaceId, row.agentId, row.state, JSON.stringify(row.body)],
  })
  const write = (direction: Direction, row: Row<unknown>) => database.batch([written(direction, row)])
  const dropped = (direction: Direction, id: string) => ({
    sql: 'DELETE FROM chat_transfers WHERE id = ? AND direction = ?',
    params: [id, direction],
  })

  /** The agents of the chats that are arriving now. They take no messages until all of the chat is here. */
  const arriving = new Set<string>()

  /** Whether a half-made chat holds nothing but what its move put there. What cannot be read counts as used. */
  async function unused(record: ChatTransferChatRecord, agentId: string): Promise<boolean> {
    const agent = record.agents[agentId]
    const workspaceRoot = agent && conversationWorkingRoot(agent, record.folderPath)
    if (!workspaceRoot || Object.keys(record.agents).length > 1) return false
    const chat = { workspaceId: record.id, agentId }
    if (deps.messageWaiting(record.id) || deps.messageScheduled(chat)) return false
    const read = await runtime.readTranscript({ ...chat, workspaceRoot }, { all: true, closeOpenTurns: false })
    if (!read.ok) return false
    // A transcript arrives whole or not at all, and ends with the note that the chat came here.
    const last = read.events.at(-1)
    return !last || (last.type === 'context_handed_off' && last.sessionId === 'transferred')
  }

  /**
   * Take away the chat that a stop of this server left half made. One that
   * somebody has written in stays, as a chat of its own. Its worktree and its
   * branch stay in either case: trying the move again decides about them.
   */
  async function takeBack(row: Row<unknown>): Promise<void> {
    // Found by its agent, because the row is older than the workspace.
    const record = deps.records().find((each) => Object.hasOwn(each.agents, row.agentId))
    if (record && (await unused(record, row.agentId))) deps.removeWorkspace(record.id)
    await database.batch([dropped('arriving', row.id)])
  }

  /**
   * Forget a move that "Keep it here" called off, when a stop came after the
   * chat was told so and before the row went. Only the last word of the chat
   * on this very move counts: a move that was begun again, or that went
   * through, has written `moving` or `moved` after it.
   */
  async function forgetCalledOff(row: Row<OutBody>): Promise<void> {
    const chat = chatOf(row)
    const read = chat && (await runtime.readTranscript(chat.key, { all: true, closeOpenTurns: false }))
    if (!read?.ok) return
    const last = read.events.findLast((event) => event.type === 'chat_transferred')?.payload
    if (last?.state === 'stayed' && last.transferId === row.id) await database.batch([dropped('out', row.id)])
  }

  // Every step that asks where a chat stands waits for this.
  const tidied = (async () => {
    const half = await database.all<Stored>("SELECT * FROM chat_transfers WHERE direction = 'arriving'")
    for (const row of half) await takeBack(read(row)!)
    const leaving = await database.all<Stored>(
      "SELECT * FROM chat_transfers WHERE direction = 'out' AND state = 'moving'",
    )
    for (const row of leaving) await forgetCalledOff(read<OutBody>(row)!)
  })().catch((error: unknown) => deps.log(`A move that was cut short was not cleared away: ${errorMessage(error)}`))

  function chatOf(chat: Chat) {
    const record = deps.record(chat.workspaceId)
    const agent = record?.agents[chat.agentId]
    const folder = record && agent ? conversationWorkingRoot(agent, record.folderPath) : null
    if (!record || !agent || !folder || agent.runtimeKind !== 'conversation' || !agent.conversation) return null
    return { record, agent, folder, conversation: agent.conversation, key: { ...chat, workspaceRoot: folder } }
  }

  async function stay(row: Row<OutBody>): Promise<void> {
    const chat = chatOf(row)
    // The row last, as in `finish`: a stop before the mark is asked again, and one after it is settled at the next start.
    if (chat) await runtime.markTransfer(chat.key, { state: 'stayed', transferId: row.id, to: row.body.to })
    await database.batch([dropped('out', row.id)])
    await dropFiles('out', row.id)
  }

  async function begin(chat: Chat, to: StudioChatTransferPlace): ReturnType<ChatTransferDomain['begin']> {
    const found = chatOf(chat)
    if (!found) return refused('not_found', words().noSuchChat)
    const { record, agent, folder, conversation, key } = found
    await tidied
    if (arriving.has(chat.agentId)) return refused('busy', words().stillArriving)
    const cli = cliForConversationProvider(conversation.providerId)
    if (!cli || agent.subagentOf || agent.resident || deps.ofProject(chat.workspaceId))
      return refused('conflict', words().staysHere)
    // Its workspace is settled when it goes, and another agent's chat in it would go out of sight too.
    const own = Object.values(record.agents ?? {}).filter(
      (other) => other?.runtimeKind === 'conversation' && !isSubagentRecord(other),
    )
    if (own.length > 1) return refused('conflict', words().severalAgents)
    if (!(await canPackWork(folder))) return refused('conflict', words().needsGit)
    const earlier = await byChat<OutBody>(chat, 'out')
    if (earlier?.state === 'moved') return refused('conflict', words().wentTo(earlier.body.to.name))
    if (earlier && earlier.body.to.environmentId !== to.environmentId)
      return refused('conflict', words().onItsWayTo(earlier.body.to.name))
    // It would stay behind and fail there, unseen. Not `busy`, which a client waits on: this may be days away.
    if (deps.messageScheduled(chat)) return refused('conflict', words().messageScheduled)
    if (deps.messageWaiting(chat.workspaceId)) return refused('busy', words().messageWaits)
    // A move that was cut short goes on under the id it had, so the other
    // machine knows it when it has arrived there already.
    const row: Row<OutBody> = { id: earlier?.id ?? randomUUID(), ...chat, state: 'moving', body: { to } }
    const left = await runtime.departChat(key, { state: 'moving', transferId: row.id, to }, async () => {
      await write('out', row)
    })
    if (!left.ok) return refused(left.busy ? 'busy' : 'conflict', left.message)
    try {
      const bundle = await fileOf('out', row.id, 'bundle')
      const { root, ...work } = await packWork({ folder, id: row.id, outFile: bundle })
      const inside = relative(await realpath(root), await realpath(folder))
      const cameBy = (await byChat(chat, 'in'))?.id
      const attached = await fileOf('out', row.id, 'files')
      const files = await packFiles({ events: left.events, root, tree: work.tree, outFile: attached })
      const artifacts = await deps.packArtifacts(chat)
      const surfaces = await deps.packSurfaces(chat)
      const bytes = await writeTransferPackage(
        await fileOf('out', row.id, 'package'),
        {
          version: 1,
          chat: {
            title: record.name,
            providerId: conversation.providerId,
            modelId: conversation.modelId,
            ...(agent.cliPermissionPreset ? { permissionPreset: agent.cliPermissionPreset } : {}),
            ...(agent.cliPermissionMode ? { permissionMode: agent.cliPermissionMode } : {}),
            ...(agent.conversationReasoningEffort ? { reasoningEffort: agent.conversationReasoningEffort } : {}),
            ...(agent.conversationMode && agent.conversationMode !== 'default' ? { mode: agent.conversationMode } : {}),
            ...(agent.conversationFast ? { fast: true as const } : {}),
            ...(typeof record.autoCompactEnabled === 'boolean' ? { autoCompact: record.autoCompactEnabled } : {}),
            ...(typeof record.autoSettleEnabled === 'boolean' ? { autoSettle: record.autoSettleEnabled } : {}),
            ...(record.highlight ? { highlight: record.highlight } : {}),
            ...(agent.conversationSkills?.length ? { skills: agent.conversationSkills } : {}),
          },
          work,
          subfolder: inside.startsWith('..') ? '' : inside.split(sep).join('/'),
          ...(cameBy ? { cameBy } : {}),
          events: left.events,
          attachments: await deps.readPictures(left.events),
          artifacts: artifacts.packed,
          ...(artifacts.missing.length ? { missingArtifacts: artifacts.missing } : {}),
          surfaces: surfaces.packed,
          ...(surfaces.missing.length ? { missingSurfaces: surfaces.missing } : {}),
          pullRequests: await deps.packPullRequests(chat),
          ...files,
        },
        attached,
        bundle,
      )
      await rm(bundle, { force: true })
      await rm(attached, { force: true })
      row.body.left = {
        path: root,
        folder,
        branch: work.branch,
        tip: work.tip,
        tree: work.tree,
        worktree: record.worktree ?? null,
      }
      await write('out', row)
      return { ok: true, value: { transferId: row.id, bytes, cli, name: deps.name(), again: Boolean(earlier) } }
    } catch (error) {
      // A move that was begun before may have arrived: the chat stays locked until the other machine is asked.
      if (!earlier) await stay(row)
      if (error instanceof ChatTransferError) return refused('conflict', error.message)
      throw error
    }
  }

  /**
   * Link the pull requests that came with a chat. The names of those that could
   * not be linked: the chat goes on without them, and is told.
   */
  async function keepPullRequests(chat: Chat, moved: readonly MovedPullRequest[]): Promise<string[]> {
    // A chat that went from here still has what it opened here, and it is this chat when this one comes back.
    const left = async (owner: Chat) =>
      !deps.record(owner.workspaceId)?.agents[owner.agentId] || (await byChat(owner, 'out'))?.state === 'moved'
    const kept = await deps.keepPullRequests(chat, moved, left).catch((error: unknown) => {
      deps.log(`A chat that moved here has not got its pull requests: ${errorMessage(error)}`)
      return moved.map(({ entry }) => entry)
    })
    return kept.map(({ repoKey, number }) => `${repoKey.replace(/^github\.com\//u, '')}#${number}`)
  }

  async function arrive(input: Parameters<ChatTransferDomain['arrive']>[0]): ReturnType<ChatTransferDomain['arrive']> {
    const { transferId, from } = input
    await tidied
    const arrived = await byId<StudioChatTransferArrival>(transferId, 'in')
    if (arrived) return { ok: true, value: arrived.body }
    const project = deps.record(input.workspaceId)
    const projectFolder = project && (workspaceProjectRootOf(project) ?? project.folderPath)
    if (!projectFolder) return refused('not_found', words().noProject)
    const file = await fileOf('in', transferId, 'package')
    const held = await stat(file).catch(() => null)
    if (held?.size !== input.bytes) return refused('conflict', words().unreadable)
    const bundle = await fileOf('in', transferId, 'bundle')
    let undo: (() => Promise<void>) | null = null
    let arrivingAs: string | null = null
    let workspaceId: string | null = null
    let discardFiles: (() => void) | null = null
    try {
      const { manifest, filesAt } = await readTransferPackage(file, bundle)
      const { chat, work } = manifest
      const cli = cliForConversationProvider(chat.providerId)
      if (!cli) return refused('conflict', words().cliMissing(chat.providerId))
      const refusal = agentRefusal(cli, deps.installed)
      if (refusal) return refused('conflict', refusal)
      const agentId = `agent-${cli}-${newAgentIdSuffix()}`
      const main = (await runGitCommand(projectFolder, ['worktree', 'list', '--porcelain'])).stdout
        .split(/\r?\n/)[0]
        ?.replace(/^worktree /u, '')
      if (!main) return refused('conflict', words().needsGit)
      const slug = slugifyWorktreeName((work.branch ?? 'chat').replaceAll('/', '-')) || 'chat'
      const worktreePath = join(worktreeContainerPath(main), `${slug}-${transferId.slice(0, 8)}`)
      const before = manifest.cameBy ? await byId<OutBody>(manifest.cameBy, 'out') : null
      const left = before?.state === 'moved' ? before.body.left : undefined
      const half = await byId(transferId, 'arriving')
      if (half) await takeBack(half)
      arriving.add(agentId)
      arrivingAs = agentId
      await write('arriving', { id: transferId, workspaceId: '', agentId, state: 'arriving', body: {} })
      const unpacked = await unpackWork({
        projectFolder,
        id: transferId,
        bundle,
        work,
        worktreePath,
        left: left ? [left] : [],
        owner: agentId,
        holdFolder: deps.holdFolder,
      })
      undo = unpacked.undo
      const folderPath =
        unpacked.reused && left
          ? left.folder
          : manifest.subfolder
            ? join(unpacked.path, manifest.subfolder)
            : unpacked.path
      const worktree = unpacked.reused
        ? (left?.worktree ?? null)
        : { ...(unpacked.branch ? { branch: unpacked.branch } : {}), repoRoot: projectFolder }
      const preset = parseCliPermissionPreset(chat.permissionPreset)
      const mode = parseCliPermissionModeId(chat.permissionMode)
      // One that this machine lacks is left out, since it would have every message here refused.
      const skills = chat.skills?.length
        ? await runtime.usableSkills({ providerId: chat.providerId, workspaceRoot: folderPath, skills: chat.skills })
        : []
      const agent: AgentState = {
        ...defaultAgent(agentId, chat.title),
        runtimeKind: 'conversation',
        conversation: { providerId: chat.providerId, modelId: chat.modelId },
        ...(preset ? { cliPermissionPreset: preset } : {}),
        ...(preset && mode && conversationPermissionModes(cli).includes(mode) ? { cliPermissionMode: mode } : {}),
        ...(chat.mode ? { conversationMode: chat.mode, conversationModeHeld: true as const } : {}),
        ...(chat.reasoningEffort ? { conversationReasoningEffort: chat.reasoningEffort } : {}),
        ...(chat.fast ? { conversationFast: true as const } : {}),
        ...(skills.length ? { conversationSkills: skills } : {}),
      }
      const created = deps.createWorkspace({
        name: chat.title,
        folderPath,
        templateId: SOLO_CHAT_TEMPLATE_ID,
        templateAgentIds: { [SOLO_CHAT_TEMPLATE_AGENT_ID]: agentId },
        agents: { [agentId]: agent },
        background: true,
        ...(worktree ? { worktree } : {}),
      })
      if (!created.ok) throw new ChatTransferError(created.message)
      workspaceId = created.workspaceId
      const choices = {
        ...(chat.autoCompact === undefined ? {} : { autoCompactEnabled: chat.autoCompact }),
        ...(chat.autoSettle === undefined ? {} : { autoSettleEnabled: chat.autoSettle }),
        ...(chat.highlight ? { highlight: chat.highlight } : {}),
      }
      if (Object.keys(choices).length > 0) deps.setChoices(workspaceId, choices)
      const placed = await placeFiles({
        packageFile: file,
        filesAt,
        manifest,
        checkout: unpacked.path,
        uploadsRoot: join(deps.dataDir(), TAILNET_UPLOADS_DIRNAME),
      })
      discardFiles = placed.discard
      const here = { workspaceId, agentId }
      await deps.keepArtifacts(here, manifest.artifacts ?? [])
      await deps.keepSurfaces(here, manifest.surfaces)
      const [first] = placed.events
      const cameAlong = new Set(manifest.artifacts?.map(({ id }) => id))
      const received = await runtime.receiveTranscript({
        key: { workspaceRoot: folderPath, workspaceId, agentId },
        providerId: chat.providerId,
        modelId: chat.modelId,
        events: first
          ? withArtifactsOf(
              placed.events,
              { environmentId: from.environmentId, workspaceId: first.workspaceId, agentId: first.agentId },
              { environmentId: deps.environmentId(), ...here },
              (artifactId) => cameAlong.has(artifactId),
            )
          : [],
        attachments: manifest.attachments,
        fromMachine: from.name,
      })
      if (!received.ok) throw new ChatTransferError(received.message)
      const unlinked = await keepPullRequests(here, manifest.pullRequests)
      const value: StudioChatTransferArrival = {
        workspaceId,
        agentId,
        branch: unpacked.branch,
        ...(placed.missing.length ? { missingFiles: placed.missing } : {}),
        ...(manifest.missingArtifacts ? { missingArtifacts: manifest.missingArtifacts } : {}),
        ...(manifest.missingSurfaces ? { missingSurfaces: manifest.missingSurfaces } : {}),
        ...(unlinked.length ? { missingPullRequests: unlinked } : {}),
      }
      await database.batch([
        written('in', { id: transferId, workspaceId, agentId, state: 'arrived', body: value }),
        dropped('arriving', transferId),
      ])
      arriving.delete(agentId)
      arrivingAs = null
      undo = null
      workspaceId = null
      discardFiles = null
      await dropFiles('in', transferId)
      // The answer does not wait for the turn that this starts.
      void deps
        .send({ workspaceId: value.workspaceId, agentId }, carryOnMessage(from.name, value), `transfer:${transferId}`)
        .catch((error: unknown) => deps.log(`A chat that moved here was not told to carry on: ${errorMessage(error)}`))
      return { ok: true, value }
    } catch (error) {
      if (error instanceof ChatTransferError) return refused('conflict', error.message)
      throw error
    } finally {
      discardFiles?.()
      if (workspaceId) deps.removeWorkspace(workspaceId)
      if (undo) await undo().catch((error: unknown) => deps.log(`A move was not taken back whole: ${String(error)}`))
      if (arrivingAs) {
        // The row last: a stop before this is cleared away at the next start.
        await database
          .batch([dropped('arriving', transferId)])
          .catch((error: unknown) => deps.log(`A move that failed is still noted: ${errorMessage(error)}`))
        arriving.delete(arrivingAs)
      }
      await rm(bundle, { force: true }).catch(() => undefined)
    }
  }

  return {
    begin: (chat, to) => once(chatKey(chat), () => begin(chat, to)),
    async read(transferId, offset) {
      const handle = await open(await fileOf('out', transferId, 'package'), 'r').catch(() => null)
      if (!handle) return refused('not_found', words().startAgain)
      try {
        const chunk = Buffer.alloc(STUDIO_CHAT_TRANSFER_CHUNK_BYTES)
        const { bytesRead } = await handle.read(chunk, 0, chunk.length, offset)
        return { ok: true, value: { dataBase64: chunk.subarray(0, bytesRead).toString('base64') } }
      } finally {
        await handle.close()
      }
    },
    async finish(transferId, to) {
      await tidied
      const row = await byId<OutBody>(transferId, 'out')
      if (!row) return refused('not_found', words().noSuchChat)
      if (row.state !== 'moved') {
        const chat = chatOf(row)
        // The row last: a finish that a stop cut short is asked again, and does all of it again.
        if (chat) {
          await runtime.markTransfer(chat.key, { state: 'moved', transferId, to })
          deps.settle(row.workspaceId, true)
        }
        await write('out', { ...row, state: 'moved', body: { ...row.body, to } })
        await dropFiles('out', transferId)
      }
      return { ok: true, value: {} }
    },
    async cancel(chat) {
      await tidied
      // One that is still being packed is let finish first, so that its files and its row both go.
      await underWay.get(chatKey(chat))?.catch(() => undefined)
      const row = await byChat<OutBody>(chat, 'out')
      if (!row) return { ok: true, value: {} }
      if (row.state === 'moved') return refused('conflict', words().wentTo(row.body.to.name))
      await stay(row)
      return { ok: true, value: {} }
    },
    async check(transferId, cli) {
      // One that is arriving is neither there nor not: whoever asks may give the chat back.
      await underWay.get(`arrive:${transferId}`)?.catch(() => undefined)
      const arrived = await byId<StudioChatTransferArrival>(transferId, 'in')
      const refusal = cli ? agentRefusal(cli, deps.installed) : null
      return {
        arrived: arrived?.body ?? null,
        name: deps.name(),
        ...(refusal ? { refused: refusal } : {}),
      }
    },
    receive: (transferId, offset, bytes) =>
      once(`in:${transferId}:${offset}`, async () => {
        const file = await fileOf('in', transferId, 'package')
        const held = offset === 0 ? 0 : ((await stat(file).catch(() => null))?.size ?? 0)
        if (held !== offset) return { ok: true, value: { received: held } }
        if (offset + bytes.length > STUDIO_CHAT_TRANSFER_MAX_BYTES) return refused('too_large', words().tooLarge)
        const handle = await open(file, offset === 0 ? 'w' : 'a', 0o600)
        try {
          await handle.writeFile(bytes)
        } finally {
          await handle.close()
        }
        return { ok: true, value: { received: offset + bytes.length } }
      }),
    arrive: (input) => once(`arrive:${input.transferId}`, () => arrive(input)),
    async away(chat) {
      await tidied
      if (arriving.has(chat.agentId)) return words().stillArriving
      const row = await byChat<OutBody>(chat, 'out')
      if (!row) return null
      return row.state === 'moved' ? words().wentTo(row.body.to.name) : words().onItsWayTo(row.body.to.name)
    },
  }
}

/** What a chat's agent is told when the chat has come to its machine. */
function carryOnMessage(
  machine: string,
  {
    branch,
    missingFiles = [],
    missingArtifacts = [],
    missingSurfaces = [],
    missingPullRequests = [],
  }: StudioChatTransferArrival,
): string {
  const listed = (names: readonly string[]) => {
    const more = names.length - 20
    const shown = names.slice(0, 20).map((name) => JSON.stringify(name))
    return `${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`
  }
  const left: string[] = []
  // not-copy: the agent reads this as its input.
  if (missingFiles.length)
    left.push(`These attached files did not come along, so nothing is at their paths: ${listed(missingFiles)}.`)
  // not-copy: the agent reads this as its input.
  if (missingArtifacts.length)
    left.push(
      `These artifacts were too large to come along, so artifact.read does not find them here: ${listed(missingArtifacts)}. Save one again if it is still needed.`,
    )
  // not-copy: the agent reads this as its input.
  if (missingSurfaces.length)
    left.push(
      `These surfaces that you drew were too large to come along, so nobody sees or answers them here: ${listed(missingSurfaces)}. Show one again if it is still needed.`,
    )
  // not-copy: the agent reads this as its input.
  if (missingPullRequests.length)
    left.push(
      `These pull requests are not linked to this chat here, and BuildDog does not watch them for you: ${listed(missingPullRequests)}. Read them yourself if you need to know how they stand.`,
    )
  // not-copy: the agent reads this as its input, and the chat draws it as BuildDog's own message.
  return `This chat was just moved here from another machine (${machine}), with its conversation and its uncommitted work. ${
    branch
      ? `The work is on the branch ${branch}`
      : 'The work is on a detached HEAD, because its branch is checked out elsewhere here'
  }, in the folder you are in now. Paths from before the move are the other machine's, files that git ignores did not come along, and nothing that ran there runs here. The files that the person attached are the exception: the conversation names each one by its path on this machine.${
    left.length ? ` ${left.join(' ')}` : ''
  } A password or key that the person saved for you there did not come along: ask for it again if you need it. Continue where it left off. If nothing was left to do, say so in one line and wait.`
}
