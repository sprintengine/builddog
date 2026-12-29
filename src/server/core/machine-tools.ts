import { errorMessage } from '../../shared/errors'
import { basename } from 'node:path'

import { environmentStatus } from '../../../packages/client-runtime/src/environments/environmentStatus'
import {
  formatChatAddress,
  formatEnvironmentRoute,
  isChatAddress,
  type EnvironmentRoute,
} from '../../../packages/studio-protocol/src/environment'
import type { StudioContainerChat } from '../../../packages/studio-protocol/src/environment-access'
import type { StudioWorkspace } from '../../../packages/studio-protocol/src/workspaces'
import type { EnvironmentClients } from '../../shared/environment-clients'
import type { EnvironmentEntry } from '../../shared/environments'
import {
  isGuestDevice,
  toolError,
  toolSuccess,
  type McpConnectionContext,
  type McpToolRegistration,
} from '../../shared/modules/mcp-tools'
import { chatLinkFor } from '../../../packages/studio-protocol/src/chat-link'
import { copy } from '../../shared/copy'
import { agentRouteOf, refusalOf, refusalThere } from './environment-chat-calls'
import type { ServerPlace } from './server-place'

// The agents' `machine.list`: the other machines this computer reaches (its
// paired desktops, SSH machines, WSL distributions and chat containers), and
// the chats on each, by the address that the conversation tools take.
//
// It is a tool of its own and not a part of `workspace.list`, because the two
// read different things. `workspace.list` is this Studio's own registry,
// which every Studio serves, a paired device reads and nothing can slow down.
// This one asks other machines over the network, so it can be slow or partly
// unanswered, and it is for an agent on this computer alone.
//
// It only asks. A machine is asked for its chats over a connection that is
// already up, or over the mesh's own connection to a paired desktop, which
// starts nothing. An SSH machine that is not connected is not connected for
// this, and a chat container that rests is not started: it is listed from the
// rows that this desktop already keeps of it.

/** How long one machine has to answer before it is listed as not answering. */
const MACHINE_ANSWER_MS = 8_000
/** The most chats listed for one machine, newest first. The rest are counted. */
const MAX_CHATS_PER_MACHINE = 60

export type MachineToolsDeps = {
  /** The machines this computer knows, from the shell's environment registry; absent on a server with no shell. */
  machines?: () => Promise<EnvironmentEntry[]>
  /**
   * Where this server runs, when it has no shell: a WSL distribution's, an
   * SSH machine's or a chat container's server reaches no other machine, but
   * the desktop reaches it, and its answer says so.
   */
  place?: () => ServerPlace
  /** This computer's clients of the other machines' Studios. */
  clients: EnvironmentClients | null
  /** The chats in the containers this desktop made, as it last read them. */
  containerChats?: () => StudioContainerChat[]
  /** Whether a caller is an agent in a chat that a paired device or a paired app started here. */
  startedByAnother?: (caller: McpConnectionContext | undefined) => boolean
  /** Stood in by tests, which cannot wait eight seconds. */
  answerMs?: number
}

type MachineKind =
  'paired desktop' | 'SSH machine' | 'WSL distribution' | 'chat container' | 'chat container on a paired desktop'

/** One chat on another machine, as `machine.list` lists it. */
type MachineChat = {
  /** Its address, `<environmentId>:<chatId>`. */
  chat: string
  /** The link that opens it, for the agent to write in a reply. */
  link: string | null
  name: string | null
  /** The name of its project's folder; null for a chat under no project. */
  project: string | null
  state: 'working' | 'waiting on the person' | 'failed' | 'idle' | 'unknown'
  agentIds: string[]
}

type MachineView = {
  environmentId: string | null
  name: string
  kind: MachineKind
  reachable: boolean
  /** How it stands, in a sentence. */
  words: string
  chats: MachineChat[]
  /** How many more chats it holds than are listed. */
  omittedChats?: number
}

/** A listed chat's thread, as far as its state is read. */
type Thread = { workspaceId: string; agentId: string; title?: string; phase?: string; backgroundWork?: unknown }

function kindOf(entry: EnvironmentEntry, route: EnvironmentRoute): MachineKind {
  // not-copy: A value of the tool's `kind` member, which its description names and an agent compares.
  if (route.kind === 'relay') return 'chat container on a paired desktop'
  // not-copy: A value of the tool's `kind` member, which its description names and an agent compares.
  if (entry.chatContainer) return 'chat container'
  // not-copy: A value of the tool's `kind` member, which its description names and an agent compares.
  if (route.kind === 'tailnet') return 'paired desktop'
  // not-copy: A value of the tool's `kind` member, which its description names and an agent compares.
  return route.kind === 'wsl' ? 'WSL distribution' : 'SSH machine'
}

function stateOf(threads: readonly Thread[]): MachineChat['state'] {
  if (threads.length === 0) return 'unknown'
  const phases = threads.map((thread) => thread.phase)
  const waiting = phases.some((phase) => phase === 'waiting_for_approval' || phase === 'waiting_for_input')
  // not-copy: A value of the tool's `state` member, which its description names and an agent compares.
  if (waiting) return 'waiting on the person'
  // A chat whose turn ended with agents or monitors still running is still at work.
  if (threads.some((thread) => thread.phase === 'running' || thread.phase === 'starting' || thread.backgroundWork))
    return 'working'
  return phases.some((phase) => phase === 'failed') ? 'failed' : 'idle'
}

function projectOf(workspace: StudioWorkspace | undefined): string | null {
  const folder = workspace?.worktree?.projectFolder ?? workspace?.folderPath ?? null
  // The last part of the folder, whichever way that machine writes its paths.
  return folder ? basename(folder.replace(/\\/gu, '/').replace(/\/+$/u, '')) || null : null
}

/** The chats one machine holds, from its workspaces and its listed threads, newest first. */
function chatsOf(
  environmentId: string,
  workspaces: readonly StudioWorkspace[] | null,
  threads: readonly Thread[],
): { chats: MachineChat[]; omitted: number } {
  const byChat = new Map<string, Thread[]>()
  for (const thread of threads) byChat.set(thread.workspaceId, [...(byChat.get(thread.workspaceId) ?? []), thread])
  // A machine that lists its workspaces names each chat; one whose grant
  // reads only chats is listed from their threads alone.
  const rows: Array<{ id: string; workspace?: StudioWorkspace }> = workspaces
    ? workspaces
        .filter(
          (workspace) => !workspace.settledAt && (byChat.has(workspace.id) || (workspace.agentIds?.length ?? 0) > 0),
        )
        .sort((a, b) => (b.recencyAt ?? 0) - (a.recencyAt ?? 0))
        .map((workspace) => ({ id: workspace.id, workspace }))
    : [...byChat.keys()].map((id) => ({ id }))
  const chats = rows.flatMap(({ id, workspace }): MachineChat[] => {
    const address = { environmentId, chatId: id }
    if (!isChatAddress(address)) return []
    const own = byChat.get(id) ?? []
    return [
      {
        chat: formatChatAddress(address),
        link: chatLinkFor(address),
        name: workspace?.name || own[0]?.title || null,
        project: projectOf(workspace),
        state: stateOf(own),
        agentIds: workspace?.agentIds?.length ? [...workspace.agentIds] : own.map((thread) => thread.agentId),
      },
    ]
  })
  return { chats: chats.slice(0, MAX_CHATS_PER_MACHINE), omitted: Math.max(0, chats.length - MAX_CHATS_PER_MACHINE) }
}

/**
 * What an empty list says. A server that a desktop reaches says where it
 * runs, so that an agent there does not read the empty list as there being
 * no such server: it is talking to one.
 */
export function noOtherMachines(place: ServerPlace | undefined): string {
  const words = copy.server.core.machineTools
  if (place?.kind === 'wsl') return words.thisBuildDogRunsInWsl(place.distro)
  if (place?.kind === 'ssh') return words.thisBuildDogRunsOnAnSshMachine(place.machine)
  if (place?.kind === 'container') return words.thisBuildDogRunsInAChatContainer(place.machine)
  return words.reachesNoOtherMachines
}

export function createMachineTools(deps: MachineToolsDeps): McpToolRegistration[] {
  const words = copy.server.core.machineTools
  const answerMs = deps.answerMs ?? MACHINE_ANSWER_MS

  /** One machine's chats, asked of its Studio; a refusal or a silence is said in words. */
  async function ask(
    route: string,
    environmentId: string,
    name: string,
  ): Promise<{ ok: true; chats: MachineChat[]; omitted: number } | { ok: false; message: string }> {
    const reached = await deps.clients?.clientFor(route)
    if (!reached) return { ok: false, message: words.cannotBeReachedFromHere(name) }
    if (!reached.ok) return { ok: false, message: reached.message }
    const said = (error: unknown) => ({ ok: false as const, ...refusalOf(error) })
    const [workspaces, threads] = await Promise.all([
      reached.client
        .request('workspaces.list', {})
        .then((answer) => ({ ok: true as const, rows: answer.workspaces }), said),
      reached.client
        .request('conversation.list', {})
        .then((answer) => ({ ok: true as const, rows: answer.conversations as Thread[] }), said),
    ])
    if (!workspaces.ok && !threads.ok) return { ok: false, message: refusalThere(route, reached.name, workspaces) }
    return {
      ok: true,
      ...chatsOf(environmentId, workspaces.ok ? workspaces.rows : null, threads.ok ? threads.rows : []),
    }
  }

  async function view(entry: EnvironmentEntry): Promise<MachineView | null> {
    const best = entry.routes[0]
    if (!best || entry.routes.some((route) => route.kind === 'local')) return null
    // The long-lived agents' container is no machine of the person's.
    if (entry.chatContainer?.residents) return null
    const route = agentRouteOf(entry.routes)
    const machine = {
      environmentId: entry.environmentId,
      name: entry.displayName,
      kind: kindOf(entry, route ?? best),
    }
    const away = (said: string): MachineView => ({ ...machine, reachable: false, words: said, chats: [] })
    // A container that a paired desktop made is reached through that desktop's
    // window connection, which this computer's agents do not have.
    if (!route) return away(words.aPairedDesktopsContainer)
    // A chat's own container is listed from the rows this desktop keeps of it, so one that rests stays at rest.
    if (entry.chatContainer) {
      const row = deps.containerChats?.().find((each) => each.environmentId === entry.environmentId)
      const listed =
        row && entry.environmentId
          ? chatsOf(entry.environmentId, row.workspace ? [row.workspace] : null, row.conversations as Thread[]).chats
          : []
      return {
        ...machine,
        reachable: true,
        words: entry.chatContainer.stopped ? words.itsContainerRests : words.connected,
        chats: listed,
      }
    }
    const status = environmentStatus(entry)
    // An SSH machine or a distribution that is not up is not connected for a
    // list. A paired desktop is asked unless it has refused this pairing,
    // since asking it starts nothing and its last check may be minutes old.
    const worthAsking =
      status.kind === 'ready' ||
      (route.kind === 'tailnet' && status.kind !== 'signed-out' && status.kind !== 'incompatible')
    if (!worthAsking) return away(status.words)
    if (!entry.environmentId) return away(words.hasNotSaidWhichItIs(entry.displayName))
    let timer: ReturnType<typeof setTimeout> | undefined
    const answer = await Promise.race([
      ask(formatEnvironmentRoute(route), entry.environmentId, entry.displayName).catch((error: unknown) => ({
        ok: false as const,
        message: errorMessage(error),
      })),
      new Promise<{ ok: false; message: string }>((resolve) => {
        timer = setTimeout(() => resolve({ ok: false, message: words.didNotAnswerInTime(entry.displayName) }), answerMs)
      }),
    ])
    clearTimeout(timer)
    if (!answer.ok) return away(answer.message)
    return {
      ...machine,
      reachable: true,
      words: words.connected,
      chats: answer.chats,
      ...(answer.omitted > 0 ? { omittedChats: answer.omitted } : {}),
    }
  }

  return [
    {
      name: 'machine.list',
      description:
        'List the other machines that this computer reaches, and the chats on each: its paired desktops, SSH ' +
        'machines, WSL distributions and the containers that chats run in. workspace.list lists only the chats ' +
        'on this machine, so call this to see the agents working anywhere else. Each machine has `name`, `kind`, ' +
        '`reachable` (whether it answered just now) and `words`, a sentence on how it stands. A machine that ' +
        'cannot be reached is still listed, with the reason in `words` and no chats. Each chat has `chat`, its ' +
        'address `<environmentId>:<chatId>`, which conversation.read, send, wait, interrupt and the other ' +
        'conversation tools take as `chat`; its `link`, to write as `[name](link)` wherever you name the chat to ' +
        'the person; its `name`; its `project`; and `state`: "working", "waiting on the ' +
        'person" (stopped on an approval or a question), "idle", "failed" or "unknown". Settled chats are left ' +
        'out, and the newest 60 chats of a machine are listed, with the rest counted in `omittedChats`. Pass a ' +
        "machine's `environmentId` as conversation.create's `environment` to start a chat there. This only asks: " +
        'it connects no SSH machine and starts no container. On the BuildDog server in a WSL distribution, on an ' +
        "SSH machine or in a chat container, the list is empty, because that server does not reach the desktop's " +
        'machines, and `words` says where this server runs and which desktop reaches it.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: async (_args, context) => {
        // A paired device reaches another machine itself, never through this computer.
        // Nor is an agent in a chat that a paired device or app started here, which would read through it.
        if (isGuestDevice(context) || deps.startedByAnother?.(context))
          return toolError('tailnet_local_only', words.aPairedDeviceIsNotRelayed)
        if (!deps.machines) return toolSuccess({ machines: [], words: noOtherMachines(deps.place?.()) })
        let entries: EnvironmentEntry[]
        try {
          entries = await deps.machines()
        } catch (error) {
          return toolError('unavailable', words.theMachinesCouldNotBeRead(errorMessage(error)))
        }
        // Every machine is asked at once, each inside its own wait, so a slow one holds up only itself.
        const machines = (await Promise.all(entries.map((entry) => view(entry)))).filter(
          (machine): machine is MachineView => machine !== null,
        )
        return toolSuccess(machines.length > 0 ? { machines } : { machines, words: noOtherMachines(deps.place?.()) })
      },
    },
  ]
}
