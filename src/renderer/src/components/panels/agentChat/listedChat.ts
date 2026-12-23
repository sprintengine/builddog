import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import { cliForConversationProvider } from '../../../../../shared/conversation-harness'
import type { ConversationSessionSummary } from '../../../../../shared/conversation-runtime'
import { meshConversationSessionId } from '../../../../../shared/tailnet-mesh'
import type { BranchPullRequest } from '../../../../../shared/git/pull-request'
import {
  CONVERSATION_AGENT_MESSAGE_CAPABILITY,
  CONVERSATION_CLI_PERMISSION_MODES_CAPABILITY,
  CONVERSATION_CONTEXT_BREAKDOWN_CAPABILITY,
  CONVERSATION_FORK_CAPABILITY,
  CONVERSATION_HANDOFF_CAPABILITY,
  CONVERSATION_MCP_SERVER_ACTIONS_CAPABILITY,
  CONVERSATION_REASONING_EFFORT_CAPABILITY,
  CONVERSATION_REWIND_CAPABILITY,
  CONVERSATION_SEND_MODE_CAPABILITY,
  CONVERSATION_SEND_SKILLS_CAPABILITY,
  CONVERSATION_SIDE_QUESTIONS_CAPABILITY,
  CONVERSATION_STOP_SUBAGENT_CAPABILITY,
  STUDIO_CONVERSATIONS_CAPABILITY,
  type StudioCliRuntime,
  type StudioLocalServer,
  type StudioWelcomeFrame,
} from '../../../../../../packages/studio-protocol/src/public'
import { formatChatAddress, isEnvironmentId } from '../../../../../../packages/studio-protocol/src/environment'
import type {
  MeshConversation,
  MeshConversationAccess,
  MeshConversationKey,
  MeshSubagent,
} from '../../../../../shared/tailnet-mesh'
import type { CliRuntimeOption } from '../../ui/CliModelPicker'
import {
  publishRemoteConversationList,
  useRemoteConversationFactsOf,
} from '../../workspace/otherMachines/remoteConversationFacts'
import { remoteFileCountsOf } from '../../workspace/terminalLines'
import {
  environmentChatSourceFor,
  type EnvironmentChatSource,
  type EnvironmentChatsSnapshot,
} from '../../../studio/environmentChats'
import {
  pairedConnectionOf,
  withEnvironmentStudio,
  type EnvironmentRefusal,
  type EnvironmentTarget,
} from '../../../studio/environmentStudio'
import type { CliPickerModel } from '../../../../../shared/cli-model-families'
import { listEnvironmentChats } from '../../../studio/environmentChatRecords'
import { recordChatUserMessage } from '../../../studio/pendingChatChanges'
import { useStudioChatHeld } from './chatServerHeld'
import { publishRemoteChat } from './remoteChatRegistry'
import type { ChatBinding, ChatAgentFields } from './chatBinding'
import type { ChatReadiness } from './chatStates'
import type { ConversationTransport } from './conversationTransport'
import { pairedForkOpener } from './forkFromHere'
import type { PaneChat } from './paneChat'
import { createPairedChatTransport, pairedCommandsKey } from './pairedChat'
import { copy as appCopy } from '../../../../../shared/copy'
import { chatContainerOfRoute } from '../../../studio/chatContainers'
import { useEnvironments } from '../../../hooks/useEnvironments'
import { useLasting } from '../../../hooks/useLasting'

// A chat this window keeps no record of (a paired desktop's), as the one chat
// pane reads it (`AgentChatView`): what its environment lists of it.
//
// The transcript, pending requests and composer are the chat view's own; what
// this adds is the transport (this window's own client of that machine's
// Studio, `pairedChat.ts`, which follows the conversation by its cursor, so a
// reconnect resumes rather than replays) and the agent fields a chat this
// window keeps a record of reads off that record. The machine is named on the
// tab and on the strip under the composer, so a keystroke here is never
// mistaken for one on this machine.
//
// Readiness is the connection's and the grant's: connected and allowed to
// operate is ready; connected and read-only shows the conversation with the
// composer closed and says why; a machine that is away keeps the transcript
// on screen and says so.

const NO_PULL_REQUESTS: readonly BranchPullRequest[] = []
const NO_LOCAL_SERVERS: readonly StudioLocalServer[] = []
const NO_SUBAGENTS: MeshSubagent[] = []

export type ListedChatInput = {
  /** The workspace here that holds this pane. */
  workspaceId: string
  /** The chat's agent on its machine. */
  agentId: string
  /** The chat, by where it lives (`paneChatOfPairedTab`). */
  chat: PaneChat & { environment: NonNullable<PaneChat['environment']>; listed: NonNullable<PaneChat['listed']> }
  /**
   * Set for a sub-agent drawn in its parent's place: no list names one, so its
   * parent's `subagents` row stands in for its listed thread, and it is a layer
   * of its parent's stack rather than the chat at the bottom of one.
   */
  subagent?: {
    row: MeshSubagent
    parentAgentId: string
    parentName: string
    onGoToParent: () => void
  }
}

/** A sub-agent's row as the chat its pane reads: it names what a list would. */
function threadOfSubagent(row: MeshSubagent): MeshConversation {
  const { readOnly: _readOnly, status: _status, task: _task, startedAt, endedAt, error: _error, ...listed } = row
  return { ...listed, createdAt: startedAt, updatedAt: endedAt ?? startedAt } as MeshConversation
}

/** Whether the window is reaching that machine now: not yet, yes, or away with what it last said. */
type PairedLink = 'connecting' | 'live' | 'away'

function remoteConversationReadiness(
  link: PairedLink,
  access: MeshConversationAccess | null,
  machineName: string,
  refusal: EnvironmentRefusal | undefined,
  resting = false,
): ChatReadiness {
  // A chat's own container that rests is stopped, not away: a message sent
  // starts it, and goes once it answers (`chatContainers.ts`).
  if (link !== 'live' && resting && access === 'operate') return { kind: 'ready' }
  // A machine whose protocol version this app does not serve cannot be
  // followed from here, nor one this app is too old for, nor by a pairing it
  // no longer admits: said in their words, not as a connection that never comes.
  if (
    link !== 'live' &&
    refusal &&
    (refusal.kind === 'outdated' || refusal.kind === 'incompatible' || refusal.kind === 'unauthorized')
  )
    return {
      kind: 'error',
      message:
        refusal.kind === 'outdated'
          ? appCopy.panels.agentChat.listedChat.updateStudioOnToDrive(machineName)
          : refusal.message,
    }
  // Not answering yet, or not for a while: what is typed meanwhile waits in
  // the queue and goes once it answers, unless the pairing is known to be
  // view only, where nothing typed could ever go.
  const waits = access === null || access === 'operate' ? { waitsForMachine: true as const } : {}
  if (link === 'connecting')
    return { kind: 'error', message: appCopy.panels.agentChat.listedChat.connectingTo(machineName), ...waits }
  if (link === 'away')
    return {
      kind: 'error',
      message: appCopy.panels.agentChat.listedChat.isnTAnsweringShowingWhat(machineName),
      ...waits,
    }
  if (access !== 'operate')
    return {
      kind: 'error',
      message: appCopy.panels.agentChat.listedChat.viewOnlyThisPairingCan(machineName),
    }
  return { kind: 'ready' }
}

/** A chat's folder on its environment, as its list of what it holds says it; null before that list, or where it says none. */
function chatFolderOf(snapshot: EnvironmentChatsSnapshot, chatId: string): string | null {
  return snapshot.rows.browse?.workspaces.find((workspace) => workspace.id === chatId)?.folderPath ?? null
}

/** Whether its environment's list says the chat is Dog's own, by his mark. */
function chatIsDogOf(snapshot: EnvironmentChatsSnapshot, chatId: string): boolean {
  return snapshot.rows.browse?.workspaces.find((workspace) => workspace.id === chatId)?.dog !== undefined
}

/** The machine's welcome, its chat source's snapshot, and how the window reaches it: read as they change. */
function usePairedSource(source: EnvironmentChatSource): {
  welcome: StudioWelcomeFrame | null
  link: PairedLink
  refusal: EnvironmentRefusal | undefined
} {
  const welcome = useSyncExternalStore(
    (listener) => source.watchOpen(listener),
    () => source.welcome(),
    () => source.welcome(),
  )
  const snapshot = useSyncExternalStore(
    (listener) => source.subscribe(listener),
    () => source.snapshot(),
    () => source.snapshot(),
  )
  // A drop is not away until it has lasted: the client reconnects from most
  // drops in a second or two, and holds anything sent meanwhile until it has.
  const away = useLasting(snapshot.stale)
  return {
    welcome,
    link: !welcome ? 'connecting' : away ? 'away' : 'live',
    refusal: snapshot.refusal,
  }
}

/**
 * The chat's CLI row as the machine running it lists it: its name and the
 * models its own picker offers, which are the only ones it will switch to.
 * Null for a machine that does not offer model switching, or a chat whose
 * provider is not a CLI; the chip then shows the model it is on, locked.
 */
function remoteConversationEngine(thread: MeshConversation | null, modelSwitch: boolean): CliRuntimeOption | null {
  const models = modelSwitch ? thread?.models : undefined
  if (!models) return null
  return {
    value: models.cli,
    label: models.cliLabel,
    modelSelection: { options: models.options, allowCustomId: false },
    ...(models.defaultModel ? { defaultModel: models.defaultModel } : {}),
  }
}

const NO_ENGINES: readonly CliRuntimeOption[] = []

/** The other agents that a machine runs chats with, as its own picker offers them. */
export function otherEnginesOf(clis: readonly StudioCliRuntime[], current: string): readonly CliRuntimeOption[] {
  return clis.flatMap((cli): CliRuntimeOption[] => {
    if (cli.id === current || cli.catalog?.conversational !== true) return []
    const listed = Array.isArray(cli.catalog.models) && cli.catalog.chatNamesModels !== true
    const models = listed ? (cli.catalog.models as CliPickerModel[]) : []
    return [
      {
        value: cli.id,
        label: cli.displayName ?? cli.id,
        modelSelection: { options: models.map(({ id, label }) => ({ id, label })), allowCustomId: false },
      },
    ]
  })
}

/** `otherEnginesOf` a chat's machine, read as the chat opens; none where it cannot be read. */
function useOtherEngines(
  target: EnvironmentTarget,
  current: string | undefined,
  offered: boolean,
): readonly CliRuntimeOption[] {
  const [clis, setClis] = useState<readonly StudioCliRuntime[]>([])
  useEffect(() => {
    if (!offered) return
    let cancelled = false
    withEnvironmentStudio(target, (client) => client.request('cliRuntimes.list', {}))
      .then((listed) => {
        if (!cancelled) setClis(listed.clis)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [target, offered])
  return useMemo(() => (offered && current ? otherEnginesOf(clis, current) : NO_ENGINES), [clis, current, offered])
}

/** What the machine says it does for its chats beyond the turn: forks, side questions, the window's breakdown. */
type RemoteAgentReads = { fork: boolean; sideQuestions: boolean; contextBreakdown: boolean }

/** What the machine a chat runs on said it takes, each read from its welcome. */
type RemoteSessionFeatures = {
  modelSwitch: boolean
  stopSubagents: boolean
  messageSubagents: boolean
  handoff: boolean
  sendSkills: boolean
  rewind: boolean
  agentReads: RemoteAgentReads
  cliPermissionModes: boolean
  sendMode: boolean
  reasoningEffort: boolean
  mcpServerActions: boolean
}

/**
 * What the machine takes for its chats' sessions, from what its Studio's
 * welcome serves: each still needs the chat's provider to be able, which its
 * row says.
 */
function remoteSessionFeatures(welcome: StudioWelcomeFrame | null): Omit<RemoteSessionFeatures, 'modelSwitch'> {
  const conversation = welcome?.conversation.capabilities ?? []
  const has = (name: string) => conversation.includes(name)
  return {
    stopSubagents: has(CONVERSATION_STOP_SUBAGENT_CAPABILITY),
    messageSubagents: has(CONVERSATION_AGENT_MESSAGE_CAPABILITY),
    handoff: has(CONVERSATION_HANDOFF_CAPABILITY),
    // Its skills are listed by its workspaces' extensions, and a send carries them.
    sendSkills: has(CONVERSATION_SEND_SKILLS_CAPABILITY),
    rewind: has(CONVERSATION_REWIND_CAPABILITY),
    agentReads: {
      fork: has(CONVERSATION_FORK_CAPABILITY),
      sideQuestions: has(CONVERSATION_SIDE_QUESTIONS_CAPABILITY),
      contextBreakdown: has(CONVERSATION_CONTEXT_BREAKDOWN_CAPABILITY),
    },
    cliPermissionModes: has(CONVERSATION_CLI_PERMISSION_MODES_CAPABILITY),
    sendMode: has(CONVERSATION_SEND_MODE_CAPABILITY),
    reasoningEffort: has(CONVERSATION_REASONING_EFFORT_CAPABILITY),
    mcpServerActions: has(CONVERSATION_MCP_SERVER_ACTIONS_CAPABILITY),
  }
}

/** The session a remote row stands for, as the chat view reads one: what that machine said it can do. */
function remoteConversationSession(
  thread: MeshConversation | null,
  key: MeshConversationKey,
  features: RemoteSessionFeatures,
): ConversationSessionSummary {
  const {
    modelSwitch,
    stopSubagents,
    messageSubagents,
    handoff,
    sendSkills,
    rewind,
    agentReads,
    cliPermissionModes,
    sendMode,
    reasoningEffort,
    mcpServerActions,
  } = features
  const capabilities = thread?.capabilities
  return {
    // A session id, even for a conversation with none live over there: a
    // remote send resumes one, so the view never starts one here.
    sessionId: thread?.sessionId ?? `remote:${key.agentId}`,
    workspaceId: key.workspaceId,
    agentId: key.agentId,
    providerId: thread?.providerId ?? '',
    modelId: thread?.modelId ?? '',
    status: 'ready',
    // The preset the machine says the conversation is on. With it the chat
    // shows the same switcher a local chat does; without it (a desktop built
    // before the list named it) the switcher stays hidden.
    ...(thread?.permissionPreset ? { permissionPreset: thread.permissionPreset } : {}),
    // And the CLI's own mode at it (Claude Code's Accept edits), from a
    // machine that runs them; elsewhere the preset runs its own.
    ...(cliPermissionModes && thread?.permissionPreset && thread.permissionMode
      ? { permissionMode: thread.permissionMode }
      : {}),
    createdAt: thread?.createdAt ?? 0,
    updatedAt: thread?.updatedAt ?? 0,
    capabilities: {
      tools: true,
      approvals: capabilities?.approvals ?? true,
      questions: capabilities?.questions ?? true,
      // Whether its provider plans, where the machine takes the mode a turn
      // runs in; one that does not runs every turn in the default mode.
      planMode: sendMode && capabilities?.planMode === true,
      // The remote send carries images where the machine lists the chat as
      // taking them: main puts each in that machine's upload store, as the
      // phone does, and the send names them.
      images: capabilities?.images === true,
      // That machine's skills, where it takes them with a message: its runtime
      // resolves each against its own folder and delivers it, which is what
      // `context` stands for here. The "+" lists them, and that machine's MCP
      // servers beside them.
      skills: sendSkills ? 'context' : 'none',
      // The levels its provider runs, where the machine takes a change of
      // them: the effort control and `/effort` are offered as a local chat's
      // are, and a change is that machine's to keep.
      reasoningEfforts:
        reasoningEffort && capabilities?.reasoningEfforts?.length ? capabilities.reasoningEfforts : null,
      interrupt: capabilities?.interrupt ?? true,
      resume: false,
      subagents: true,
      cost: false,
      contextMeter: false,
      // Whether the machine will take a new model mid-conversation, as its
      // list says; a machine that does not offer model switching never will.
      liveModelSwitch: modelSwitch && thread?.models?.liveModelSwitch === true,
      checkpoints: capabilities?.checkpoints ?? false,
      // Whether its provider takes a message mid-turn, where the list says;
      // the transport offers it only for a machine that takes a steer.
      steer: capabilities?.steer === true,
      // Whether one agent the chat spawned can be stopped by itself: the
      // machine takes the command and lists the chat's provider as able.
      // The machine's turn Stop spares such a chat's agents, so this is the
      // only Stop an agent has from here.
      stopSubagent: stopSubagents && capabilities?.stopSubagent === true,
      // Whether the person's words can be passed to one agent the chat spawned:
      // the machine takes the command and lists the chat's provider as able.
      messageSubagent: messageSubagents && capabilities?.messageSubagent === true,
      // Whether the chat can be handed off to a fresh session over there: the
      // machine takes the command and lists the chat's provider as able.
      handoff: handoff && capabilities?.handoff === true,
      // Whether the chat can go back to before one of its messages over there
      // (Edit from here): the machine takes the command and lists the chat's
      // provider as able.
      rewind: rewind && capabilities?.rewind === true,
      // Fork from here, a side question, and what fills the window: each
      // where the machine takes it and lists the chat's provider as able. A
      // fork is made over there and opens here as a pane of its own.
      fork: agentReads.fork && capabilities?.fork === true,
      sideQuestion: agentReads.sideQuestions && capabilities?.sideQuestion === true,
      contextBreakdown: agentReads.contextBreakdown && capabilities?.contextBreakdown === true,
      // Whether its agent runs its own advertised commands, `/model` among
      // them, as the machine lists it: a `/model` of the agent's is sent there.
      agentCommands: capabilities?.agentCommands === true,
      // The presets the chat's provider over there can run, where its list names them.
      ...(capabilities?.permissionPresets ? { permissionPresets: capabilities.permissionPresets } : {}),
      // What the "+" menu's server rows may do to the chat's servers over
      // there while it runs, where the machine takes the command.
      ...(mcpServerActions && capabilities?.mcpServerActions?.length
        ? { mcpServerActions: capabilities.mcpServerActions }
        : {}),
      // The CLI's own modes it runs beside them, offered in the same picker a
      // local chat's are, where the machine takes a switch to one.
      ...(cliPermissionModes && capabilities?.permissionModes ? { permissionModes: capabilities.permissionModes } : {}),
    },
  }
}

/** What the pane draws a listed chat with: its transport and binding, and its sub-agents as its machine names them. */
export type ListedChat = {
  transport: ConversationTransport
  binding: ChatBinding
  displayTitle: string
  machineName: string
  subagents: readonly MeshSubagent[]
}

/** A chat this window keeps no record of, read off its environment's list and driven over its transport. */
export function useListedChat({ workspaceId, agentId: remoteAgentId, chat, subagent }: ListedChatInput): ListedChat {
  // Held by its route and name: a tab's chat is read afresh on every render.
  const { route, name: machineName } = chat.environment
  const target = useMemo(() => ({ route, name: machineName }), [route, machineName])
  const { title } = chat.listed
  // The pairing a paired desktop's chat is followed by; another machine's
  // chat is followed by its route. An identity for what this window keeps of
  // the chat (its list's facts, its `/` list), never something to dial: the
  // route is what is dialled.
  const connectionId = pairedConnectionOf(route) ?? route // chat-locality-allow: a paired chat's key names its pairing
  const remoteWorkspaceId = chat.chatId
  const key = useMemo<MeshConversationKey>(
    () => ({ connectionId, workspaceId: remoteWorkspaceId, agentId: remoteAgentId }),
    [connectionId, remoteWorkspaceId, remoteAgentId],
  )
  // This window's client of that machine, shared with the list of its chats.
  const source = useMemo(() => environmentChatSourceFor(target), [target])
  const { welcome, link, refusal } = usePairedSource(source)
  // Its folder over there, as that environment's list of what it holds says it.
  const folder = useSyncExternalStore(
    (listener) => source.subscribe(listener),
    () => chatFolderOf(source.snapshot(), remoteWorkspaceId),
    () => chatFolderOf(source.snapshot(), remoteWorkspaceId),
  )
  const dog = useSyncExternalStore(
    (listener) => source.subscribe(listener),
    () => chatIsDogOf(source.snapshot(), remoteWorkspaceId),
    () => chatIsDogOf(source.snapshot(), remoteWorkspaceId),
  )
  const seedThread = useMemo(() => (subagent ? threadOfSubagent(subagent.row) : null), [subagent])
  const [listedThread, setThread] = useState<MeshConversation | null>(null)
  const thread = listedThread ?? seedThread
  // Bumped after an accepted model switch, so the list is read again and the
  // chip names what the machine says the chat is now on.
  const [listVersion, setListVersion] = useState(0)
  const features = useMemo(() => remoteSessionFeatures(welcome), [welcome])
  // What the chat is called now, kept with its last-known conversation.
  const titleRef = useRef<string | undefined>(undefined)

  // One transport per conversation, never rebuilt on a grant change: a new
  // transport is a new subscription. Its capabilities read the welcome as it is now.
  const transport = useMemo(() => {
    const base = createPairedChatTransport({
      key,
      target,
      machineName,
      title: () => titleRef.current,
      // A pull request Create PR opened there is in the machine's list now:
      // read it again, so the strip says "Open PR #N" without waiting for the
      // sidebar's next read.
      onPullRequestRecorded: () => setListVersion((version) => version + 1),
    })
    const setModel = base.setModel
    const switchAgent = base.switchAgent
    const setEffort = base.setReasoningEffort
    const setFast = base.setFastMode
    const send = base.send
    const unwatchPullRequest = base.unwatchPullRequest
    // Spread with its own getters kept: `...base` would copy the capabilities
    // and the environment as they are now.
    return Object.defineProperties(
      {
        ...base,
        // A chat at rest over there is listed without a session, and so without
        // what it can do: its first message wakes one, and the list is read
        // again once that message is answered.
        send: async (turn: Parameters<typeof send>[0]) => {
          const result = await send(turn)
          if (result.ok) setListVersion((version) => version + 1)
          return result
        },
        setFastMode: async (change: Parameters<typeof setFast>[0]) => {
          const result = await setFast(change)
          if (result.ok) setListVersion((version) => version + 1)
          return result
        },
        // A watch ended there is off its list: read it again, so the strip
        // stops saying it is watched without waiting for the sidebar's read.
        ...(unwatchPullRequest
          ? {
              unwatchPullRequest: async (input: Parameters<typeof unwatchPullRequest>[0]) => {
                const result = await unwatchPullRequest(input)
                if (result.ok) setListVersion((version) => version + 1)
                return result
              },
            }
          : {}),
        ...(setModel
          ? {
              setModel: async (change: Parameters<typeof setModel>[0]) => {
                const result = await setModel(change)
                if (result.ok) setListVersion((version) => version + 1)
                return result
              },
            }
          : {}),
        ...(switchAgent
          ? {
              switchAgent: async (change: Parameters<typeof switchAgent>[0]) => {
                const result = await switchAgent(change)
                if (result.ok) setListVersion((version) => version + 1)
                return result
              },
            }
          : {}),
        // Read again once accepted, as a model switch is, so the control names
        // the level the machine says the chat now runs at.
        ...(setEffort
          ? {
              setReasoningEffort: async (change: Parameters<typeof setEffort>[0]) => {
                const result = await setEffort(change)
                if (result.ok) setListVersion((version) => version + 1)
                return result
              },
            }
          : {}),
      },
      {
        capabilities: Object.getOwnPropertyDescriptor(base, 'capabilities')!,
        environment: Object.getOwnPropertyDescriptor(base, 'environment')!,
      },
    ) as ConversationTransport
  }, [key, target, machineName])
  const capabilities = transport.capabilities
  // What this pairing may do there: its grant, as the machine's welcome says it.
  const access: MeshConversationAccess | null = welcome ? (capabilities.operate ? 'operate' : 'read') : null
  const modelSwitch = capabilities.modelSwitch && Boolean(thread?.models)

  // A sub-agent is a chat of its own over there, followed by its own ids: what
  // the panel reads of one, and the answer to what it asks, go through this.
  const subagentTransport = useMemo(() => {
    const made = new Map<string, ConversationTransport>()
    return (agentId: string): ConversationTransport => {
      const existing = made.get(agentId)
      if (existing) return existing
      const transport = createPairedChatTransport({ key: { ...key, agentId }, target, machineName })
      made.set(agentId, transport)
      return transport
    }
  }, [key, target, machineName])

  // The machine's list names the conversation's title, model and what its
  // provider can do. Read on open, whenever the window reaches the machine
  // again, and whenever its chats move there (the source's list is read
  // again then too). Not while it is away: it would only wait out its timeout.
  const listedAt = useSyncExternalStore(
    (listener) => source.subscribe(listener),
    () => source.snapshot(),
    () => source.snapshot(),
  )
  useEffect(() => {
    // A drop still inside its quiet time leaves the link live, but the list
    // waits for the connection all the same; it is read again once it is back.
    if (link !== 'live' || listedAt.stale) return
    let cancelled = false
    void listEnvironmentChats(target).then((result) => {
      if (cancelled || !result.ok) return
      // The pane's tab reads its mark, model and clock off this list too.
      publishRemoteConversationList(connectionId, result.conversations)
      setThread(
        result.conversations.find(
          (entry) => entry.workspaceId === remoteWorkspaceId && entry.agentId === remoteAgentId,
        ) ?? null,
      )
    })
    return () => {
      cancelled = true
    }
  }, [connectionId, target, remoteWorkspaceId, remoteAgentId, link, listVersion, listedAt])

  // The chat's live session there, as that machine's sessions list it: what it
  // can do now, from its own Studio. A chat at rest has none listed.
  const liveSession = useMemo(() => {
    const environmentId = listedAt.environmentId
    if (!environmentId || !isEnvironmentId(environmentId)) return null
    const sessions = listedAt.byAddress.get(formatChatAddress({ environmentId, chatId: remoteWorkspaceId })) ?? []
    return sessions.find((candidate) => candidate.agentId === remoteAgentId) ?? null
  }, [listedAt, remoteWorkspaceId, remoteAgentId])

  // What the machine holds for the chat beside its turn, and its sub-agents,
  // on the chat's own push topics there.
  const heldKey = useMemo(
    () => ({ workspaceId: remoteWorkspaceId, agentId: remoteAgentId }),
    [remoteWorkspaceId, remoteAgentId],
  )
  const held = useStudioChatHeld(heldKey, transport.services.followPush, machineName)
  const [hostSubagents, setHostSubagents] = useState<MeshSubagent[]>(NO_SUBAGENTS)
  useEffect(() => {
    setHostSubagents(NO_SUBAGENTS)
    const follow = transport.services.followPush
    if (!follow) return
    return follow({
      topic: 'conversation.subagents',
      params: { key: heldKey },
      capability: STUDIO_CONVERSATIONS_CAPABILITY,
      onPayload: (frame) => setHostSubagents(frame.subagents),
    })
  }, [transport, heldKey])

  const [fields, setFields] = useState<Omit<ChatAgentFields, 'conversation' | 'name'>>({})
  const update = useCallback((patch: Partial<ChatAgentFields>) => {
    const { conversation, name: _name, conversationReasoningEffort: _effort, conversationFast: _fast, ...rest } = patch
    setFields((current) => ({ ...current, ...rest }))
    // The chat view records a model only once the machine accepted the
    // switch; the chip moves now, and the list read that follows confirms it.
    // The CLI is the machine's to say, never this pane's.
    if (conversation?.modelId)
      setThread((current) => (current ? { ...current, modelId: conversation.modelId } : current))
    // The effort likewise: the machine keeps it, and the control reads it off
    // the list, moved now to the level it accepted.
    if ('conversationReasoningEffort' in patch)
      setThread((current) => {
        if (!current) return current
        const { reasoningEffort: _was, ...rest } = current
        return patch.conversationReasoningEffort
          ? { ...rest, reasoningEffort: patch.conversationReasoningEffort }
          : rest
      })
    if ('conversationFast' in patch)
      setThread((current) => {
        if (!current) return current
        const { fast: _was, ...rest } = current
        return patch.conversationFast ? { ...rest, fast: true as const } : rest
      })
  }, [])
  // The branch, changed files, pull requests and local servers the strip under the composer draws, from
  // the newest list either this pane or the sidebar read: the sidebar reads
  // the machine again whenever it says its chats changed, so a pull request
  // the agent opens mid-conversation reaches the strip without a reopen.
  const facts = useRemoteConversationFactsOf(connectionId, meshConversationSessionId(remoteWorkspaceId, remoteAgentId))
  const listed = useMemo(() => {
    const pullRequests = facts?.pullRequests ?? NO_PULL_REQUESTS
    return {
      branch: facts?.branch ?? null,
      worktree: facts?.worktree ?? false,
      files: remoteFileCountsOf(facts?.changes ?? null, pullRequests)?.files ?? null,
      pullRequests,
      localServers: facts?.localServers ?? NO_LOCAL_SERVERS,
      folder,
      backgroundAgents: facts?.backgroundAgents ?? 0,
    }
  }, [facts, folder])
  // An agent goes by the title that its machine lists it by (`chatAgentTitle`),
  // else its chat's title, else the title that the machine lists.
  // A sub-agent goes by the title its parent gave it.
  const displayTitle =
    (subagent ? null : thread?.agentTitle?.trim() || thread?.chatTitle?.trim()) ||
    thread?.title ||
    title ||
    appCopy.panels.agentChat.listedChat.conversation
  useEffect(() => {
    titleRef.current = displayTitle
  }, [displayTitle])
  // Its live session as that machine lists it, where it has one; else what
  // its list row says it can do, as a session a send there wakes.
  const session = useMemo(
    () => liveSession ?? remoteConversationSession(thread, key, { ...features, modelSwitch }),
    [liveSession, thread, key, features, modelSwitch],
  )
  const engine = useMemo(() => remoteConversationEngine(thread, modelSwitch), [thread, modelSwitch])
  const otherEngines = useOtherEngines(target, engine?.value, capabilities.agentSwitch && !subagent && !dog)
  // A message sent from here moves the chat's row at once, as one sent to a
  // chat this window keeps a record of moves that record: its machine stamps
  // the chat's clock only once its agent has the message.
  const recordUserMessage = useCallback(
    (at: number) => recordChatUserMessage(route, remoteWorkspaceId, at),
    [route, remoteWorkspaceId],
  )
  const environments = useEnvironments()
  const resting = chatContainerOfRoute(route, environments)?.stopped === true
  const readiness = useMemo(
    () => remoteConversationReadiness(link, access, machineName, refusal, resting),
    [link, access, machineName, refusal, resting],
  )
  const binding = useMemo<ChatBinding>(
    () => ({
      agent: {
        ...fields,
        name: displayTitle,
        conversation: { providerId: thread?.providerId ?? '', modelId: thread?.modelId ?? '' },
        // The effort the machine says the chat runs at, which each turn there runs at.
        ...(thread?.reasoningEffort ? { conversationReasoningEffort: thread.reasoningEffort } : {}),
        ...(thread?.fast ? { conversationFast: true as const } : {}),
      },
      update,
      workspace: null,
      workspaceRoot: null,
      ...(dog ? { dog: true } : {}),
      // No folder of this disk: the chat itself, which its `/` list is kept under here.
      sessionRoot: pairedCommandsKey(route, key),
      readiness,
      session,
      recordUserMessage,
      // No header of its own (owner, 2026-10-08): the tab names the agent and
      // wears the machine's mark, and the strip under the composer marks the
      // machine again; a third line saying both was the same fact once more.
      ...(engine ? { engine } : {}),
      ...(otherEngines.length ? { otherEngines } : {}),
      // A fork is made over there and opens as a pane onto that machine.
      openFork: pairedForkOpener({ route, machineName }),
      hostQueue: held.hostQueue,
      ...(capabilities.hostSchedule ? { hostSchedule: held.hostSchedule } : {}),
      ...(capabilities.hostUsageLimits && held.hostUsageLimits ? { hostUsageLimits: held.hostUsageLimits } : {}),
      listed,
      ...(subagent
        ? {
            subagent: {
              parentAgentId: subagent.parentAgentId,
              parentName: subagent.parentName,
              onGoToParent: subagent.onGoToParent,
              ...(subagent.row.failure?.kind === 'auth_expired'
                ? {
                    signedOut: {
                      cli: cliForConversationProvider(subagent.row.providerId),
                      failure: subagent.row.failure,
                      error: subagent.row.error ?? null,
                    },
                  }
                : {}),
              ...(access !== null && access !== 'operate'
                ? { blocked: appCopy.panels.agentChat.listedChat.pairingReadOnlySubagent(machineName) }
                : {}),
            },
          }
        : {}),
    }),
    [
      subagent,
      access,
      fields,
      displayTitle,
      thread,
      update,
      key,
      readiness,
      session,
      engine,
      otherEngines,
      machineName,
      route,
      held,
      capabilities.hostSchedule,
      capabilities.hostUsageLimits,
      listed,
      dog,
      recordUserMessage,
    ],
  )

  // The panel beside it reads the chat through this transport, as it reads a
  // local chat through its record.
  const subagentOf = subagent?.parentAgentId
  useEffect(
    () =>
      publishRemoteChat(workspaceId, {
        agentId: remoteAgentId,
        ...(subagentOf ? { subagentOf } : {}),
        key,
        route,
        machineName,
        // Changes read from the machine open in a Diff tab that follows its route.
        hostChanges: capabilities.hostChanges,
        transport,
        binding,
        subagents: hostSubagents,
        subagentTransport,
      }),
    [
      workspaceId,
      remoteAgentId,
      subagentOf,
      key,
      route,
      machineName,
      capabilities.hostChanges,
      transport,
      binding,
      hostSubagents,
      subagentTransport,
    ],
  )

  return useMemo(
    () => ({ transport, binding, displayTitle, machineName, subagents: hostSubagents }),
    [transport, binding, displayTitle, machineName, hostSubagents],
  )
}
