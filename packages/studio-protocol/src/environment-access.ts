import {
  studioNoParams,
  studioParams,
  studioParamsRefused,
  type StudioMethodTable,
  type StudioTopicTable,
} from './contract.js'
import type { ConversationThread } from './conversation.js'
import { isEnvironmentId } from './environment.js'
import { STUDIO_SCOPES, type StudioScope } from './scopes.js'
import type { StudioWorkspace } from './workspaces.js'
import {
  STUDIO_CONTAINER_CHAT_LIST_CAPABILITY,
  STUDIO_DEVICE_TICKETS_CAPABILITY,
  STUDIO_ENVIRONMENT_LAUNCH_TOKENS_CAPABILITY,
  STUDIO_ENVIRONMENT_MACHINE_CAPABILITY,
  STUDIO_ENVIRONMENT_TERMINAL_HOST_CAPABILITY,
  STUDIO_ENVIRONMENT_WORK_CAPABILITY,
  STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY,
  STUDIO_WINDOW_TICKETS_CAPABILITY,
} from './handshake.js'

// What the desktop that holds a machine's Studio asks of it for the people
// using that desktop: a ticket for one of its windows to connect, and a CLI's
// sign-in on that machine with no terminal.
//
// A WSL distribution's or an SSH machine's Studio is reached by the desktop's
// windows directly: each window's socket goes to a
// loopback route the desktop's shell keeps, which carries it to the machine's
// own window listener. That listener admits a socket only with a ticket it
// minted itself, so the shell asks for one here, over its own connection,
// for each connection of each window. Only that connection may ask: a ticket
// admits a window of Studio's own, which is shown what an owner is shown.
//
// A paired device (the phone, another desktop's window) reaches a machine that
// a desktop holds only through that desktop, which carries its socket there.
// A chat's own container carries any device that may read chats: the desktop
// lists those chats among its own (`containerChats.list`). A container made
// by hand, a WSL distribution and an SSH machine carry only the owner's own
// device (owner rulings 2026-12-13 and 2026-12-18), and none of them is
// started for a device. When a device opens one, the desktop asks the server
// there for a ticket for that device (`environment.deviceTicket`) and carries
// the device's socket there. The device never names the machine, only the
// environment id of its server, and the desktop finds the machine by that id
// among its own places.
//
// Signing a chat's CLI in on the machine (decision R34) runs the CLI's own
// login there as a plain child and reads its link, its one-time code and
// whether it waits for a code pasted back. The client shows them, opens the
// link in its own browser, sends the pasted code back, and waits for the end.

/** A ticket for one connection of a window to this Studio's window listener. */
export type StudioWindowTicketGrant = {
  /** The credential the socket's hello presents: good once, for thirty seconds, from the origin it was asked for. */
  token: string
  /** Where on the window listener the socket goes, with the ticket in its query: `/ws?ticket=…`. */
  path: string
}

/**
 * What a Studio is doing that stopping it would end: a chat working (starting,
 * mid-turn, waiting on a person, or running background agents, shells or
 * monitors), and the work it does on its own with no client and no chat
 * working: schedules with a run to come, pull request watches, messages kept
 * to send later, resumes after a usage limit, compactions due before a chat's
 * prompt cache expires, and shells open in its terminals.
 */
export type StudioEnvironmentWork = {
  working: boolean
  schedules: Array<{ id: string; title: string; nextRunAt: number }>
  watches: Array<{ url: string; title: string }>
  /** Messages kept to send into a chat later (scheduled, or held for a turn's end). */
  messages: number
  /** Chats a usage limit stopped, with a resume set for when it resets. */
  resumes: number
  /** Idle chats that Auto compact is set to compact before their prompt cache expires. */
  compactions: number
  /** Shells open in its terminals, whose processes stopping it would end. */
  terminals: number
}

/** Who a launch token proves an agent to be: the terminal agent the desktop launched. */
export type StudioLaunchIdentity = { workspaceId: string; agentId: string; agentName?: string; cliId?: string }

/** A launch token issued (with its identity) or revoked (`identity` null), by its SHA-256 alone. */
export type StudioLaunchTokenChange = { digest: string; identity: StudioLaunchIdentity | null }

/** The most token changes one call carries: a desktop's live WSL terminal agents, with room. */
export const MAX_LAUNCH_TOKEN_CHANGES = 256

/** A launch file, by its path under the terminal launch directory, and its bytes. */
export type StudioLaunchFile = { path: string; b64: string }

/** What a WSL terminal's launch files may total in one call: a startup script and its host-context file. */
export const MAX_LAUNCH_FILE_BYTES = 512 * 1024

/** Why a session is still working, as the processes it left say (the idle reaper's reasons). */
export type StudioSubtreeLiveReason = 'listening_port' | 'busy_cpu' | 'tool_shell'

/** What is asked of a WSL terminal's processes inside the distribution. */
export type StudioTerminalProcessesAsk =
  /** Whether each session (by its pid file key) still works: a key absent from the answer is undetermined. */
  | { op: 'snapshot'; keys: string[] }
  /** End what a closed session left: its CLI by `--session-id`, and its shell's tree while it runs its script. */
  | { op: 'kill'; cliSessionId: string; key: string }
  /** End every session this desktop's profile launched there (the desktop quit, or one before it did not). */
  | { op: 'endAll' }

/**
 * Where a WSL distribution's Studio wrote the app's Claude plugin copy for the
 * desktop's WSL terminals, as paths in the distribution: what a launch passes
 * as `--plugin-dir`, the one-skill plugins by skill id, and the status line.
 * All empty when its build shipped no plugin.
 */
export type StudioTerminalPluginCopy = {
  pluginDirs: string[]
  skillPluginDirs: Record<string, string>
  statusLineScriptPath: string | null
}

/** A git command for `environment.git`: its folder and arguments as the distribution spells them. */
export type StudioEnvironmentGitAsk = {
  /** An absolute path in the distribution. */
  cwd: string
  args: string[]
  /** Null for no deadline: a git write runs the repository's hooks, and ending one part-way leaves a lock. */
  timeoutMs: number | null
  /** Variables laid over the server's own environment. */
  env?: Record<string, string>
  /** Bytes for git's stdin, in base64, so a patch's CRLFs and a pathspec list's NULs cross unchanged. */
  stdinB64?: string
}

/** How a command run in the distribution ended. Each stream is capped; `truncated` when one was cut. */
export type StudioEnvironmentRunOutcome = {
  code: number
  stdout: string
  stderr: string
  timedOut: boolean
  spawnFailed?: boolean
  truncated?: boolean
}

/** The distribution's home, and the config-home variables its login shell sets, as Linux paths. */
export type StudioEnvironmentHome = {
  home: string
  env: { CLAUDE_CONFIG_DIR?: string; CODEX_HOME?: string; XDG_CONFIG_HOME?: string }
}

/** A CLI to find on the distribution's login PATH (`binary`: a name, or a path), and how to ask its version. */
export type StudioCliProbeAsk = { binary: string; versionArgs?: string[] }

/** What finding a CLI there said: not found, found with what its version printed, or why it could not be checked. */
export type StudioCliProbeAnswer =
  { found: false } | { found: true; path: string; output: string; timedOut: boolean } | { error: string }

/** A program for `environment.run`: an argv, never a shell string, always with a deadline. */
export type StudioEnvironmentRunAsk = {
  argv: string[]
  /** An absolute path in the distribution; its home when absent. */
  cwd?: string
  timeoutMs: number
  env?: Record<string, string>
}

/** The most bytes of git stdin `environment.git` carries: it rides in one client frame. */
export const MAX_ENVIRONMENT_GIT_STDIN_BYTES = 768 * 1024

/** A sign-in that started: its link, the code to type there, and whether a code is pasted back. */
export type StudioSignInStarted =
  { ok: true; id: string; url: string; code: string | null; paste: boolean } | { ok: false; message: string }

/** How a sign-in ended. */
export type StudioSignInDone = { ok: true } | { ok: false; message: string }

/**
 * The most a paired device may do on a server that its desktop carries it to
 * (a container that the desktop made, or one of its WSL distributions or SSH
 * machines): what that device may do on the desktop itself, and nothing
 * that it may not. A device that is the owner's own there (`machine:operate`)
 * is the owner's own here too, with every scope that it holds there. The one
 * scope that no device holds on its desktop, deciding who else reaches it, is
 * left out here as well. A ticket asked for anything beyond this list is
 * refused.
 */
export const STUDIO_CARRIED_DEVICE_SCOPES: readonly Exclude<StudioScope, 'access:manage'>[] = STUDIO_SCOPES.filter(
  (scope): scope is Exclude<StudioScope, 'access:manage'> => scope !== 'access:manage',
)

export type StudioCarriedDeviceScope = (typeof STUDIO_CARRIED_DEVICE_SCOPES)[number]

/**
 * One chat of a chat container that this desktop made (`containerChats.list`),
 * as the server in that container last listed it. A device opens it through
 * this desktop by `environmentId`, the id of the server in the container.
 */
export type StudioContainerChat = {
  /** The environment id of the server in the container: the chat's address there, and what a device opens. */
  environmentId: string
  /** The SSH machine the container runs on, by the name this desktop gives it; null for this desktop itself. */
  place: string | null
  /** The container is stopped while its chat rests; opening the chat starts it. */
  stopped: boolean
  /** The chat's workspace as that server's `workspaces.list` gave it; absent for a grant that may not read workspaces. */
  workspace?: StudioWorkspace
  /** The chat's agents as that server's `conversation.list` gave them. */
  conversations: ConversationThread[]
  /** When this desktop last read them, ms epoch. */
  readAt: number
}

/**
 * A desktop's `containerChats.list` answer as a client may use it: each chat
 * whose environment id is one, with only the rows of its own workspace.
 * Anything else is dropped rather than refused, so that one bad entry does not
 * hide the rest.
 */
export function containerChatsOf(value: unknown): StudioContainerChat[] {
  const list = value && typeof value === 'object' ? (value as { chats?: unknown }).chats : undefined
  if (!Array.isArray(list)) return []
  const seen = new Set<string>()
  const read: StudioContainerChat[] = []
  for (const entry of list as unknown[]) {
    if (!entry || typeof entry !== 'object') continue
    const chat = entry as Record<string, unknown>
    if (!isEnvironmentId(chat.environmentId) || seen.has(chat.environmentId)) continue
    const workspace =
      chat.workspace &&
      typeof chat.workspace === 'object' &&
      typeof (chat.workspace as { id?: unknown }).id === 'string'
        ? (chat.workspace as StudioWorkspace)
        : undefined
    const conversations = (Array.isArray(chat.conversations) ? chat.conversations : []).filter(
      (thread): thread is ConversationThread =>
        Boolean(thread) &&
        typeof thread === 'object' &&
        typeof (thread as { workspaceId?: unknown }).workspaceId === 'string' &&
        (!workspace || (thread as { workspaceId: string }).workspaceId === workspace.id),
    )
    if (!workspace && conversations.length === 0) continue
    seen.add(chat.environmentId)
    read.push({
      environmentId: chat.environmentId,
      place: typeof chat.place === 'string' && chat.place.trim() ? chat.place.slice(0, 200) : null,
      stopped: chat.stopped === true,
      ...(workspace ? { workspace } : {}),
      conversations,
      readAt: typeof chat.readAt === 'number' && Number.isFinite(chat.readAt) ? chat.readAt : 0,
    })
  }
  return read
}

export type StudioEnvironmentAccessMethodMap = {
  /**
   * The chats of the chat containers that this desktop made, from the last
   * time each container ran, so that a device lists them without any
   * container being started. Listed to whoever may read chats here; opening
   * one still takes a ticket that its server mints, held to that device's
   * grant.
   */
  'containerChats.list': { params: Record<string, never>; result: { chats: StudioContainerChat[] } }
  /**
   * A ticket for one connection of a paired device that the desktop's shell
   * carries here, with exactly the scopes named, each one of
   * `STUDIO_CARRIED_DEVICE_SCOPES`, and as the owner's own only when `owner`
   * says that the device is the owner's own on that desktop (absent, it is
   * not). `environmentId` is the id of the Studio that
   * the device asked the desktop for, and a Studio of any other id refuses, so
   * a container made again, or another server on the same route, never takes
   * a ticket meant for the one before. The
   * device's connections end with the shell connection that asked. The
   * desktop's shell alone asks.
   */
  'environment.deviceTicket': {
    params: {
      deviceId: string
      name: string
      scopes: StudioCarriedDeviceScope[]
      owner?: boolean
      environmentId: string
    }
    result: StudioWindowTicketGrant
    errors: 'not_found'
  }
  /**
   * What stopping this Studio would end, asked by the desktop that holds it:
   * before it stops a WSL distribution's server for being idle, and for the
   * quit question that names what stops with it.
   */
  'environment.work': { params: Record<string, never>; result: StudioEnvironmentWork }
  /**
   * A ticket for one connection of one of the shell's windows. Only the
   * desktop's own shell connection may ask (the method is the shell's, not
   * merely an owner's): an owner's web tab and a paired app are refused.
   */
  'environment.windowTicket': {
    params: { windowKey: string; origin: string }
    result: StudioWindowTicketGrant
  }
  /**
   * The window has gone (closed, reloaded, crashed): its unspent tickets are
   * void and its connections end. The desktop's shell alone asks.
   */
  'environment.revokeWindow': { params: { windowKey: string }; result: { revoked: true } }
  /**
   * The launch tokens of the desktop's terminal agents that run inside this
   * machine (a WSL terminal is the desktop's pty, its agent runs here), by
   * digest: an agent whose MCP bridge presents one to this Studio's gateway
   * is that agent, as on the desktop. The token itself never crosses.
   * `replace` drops every token the desktop told before and did not name
   * again (a reconnect, which may have missed a revoke); tokens this Studio
   * issued to its own chats are not the desktop's to drop. A revoked token
   * ends the gateway connections it proved. The desktop's shell alone asks.
   */
  'environment.launchTokens': {
    params: { tokens: StudioLaunchTokenChange[]; replace?: boolean }
    result: { held: number }
  }
  /**
   * Write (`write`, under the terminal launch directory, each file private) or
   * remove (`remove`, by top-level name) a WSL terminal's launch files: its
   * startup script, which holds the launch's secrets, and its host-context
   * file. The desktop's shell alone asks: the terminal is its pty.
   */
  'environment.launchFiles': {
    params: { write?: StudioLaunchFile[]; remove?: string[] }
    result: { paths: string[] }
  }
  /** Read or end the processes the desktop's WSL terminals left. The desktop's shell alone asks. */
  'environment.terminalProcesses': {
    params: StudioTerminalProcessesAsk
    result: { verdicts?: Record<string, StudioSubtreeLiveReason | null>; killed?: number[] }
  }
  /**
   * Build the app's Claude plugin copy for the desktop's WSL terminals from
   * this Studio's own resources, and say where it is. The desktop's shell
   * alone asks. `enabledSkills` named the area skills the copy carried until
   * they were retired (2026-12-06): a Studio now reads nothing from it, and a
   * desktop sends an empty list, which an older Studio still requires.
   */
  'environment.pluginCopy': { params: { enabledSkills?: string[] }; result: StudioTerminalPluginCopy }
  /**
   * Run git in a folder of this distribution for the desktop that holds it
   * (`git -C <cwd> <args>`), with this Studio's login environment. The
   * desktop's shell alone asks.
   */
  'environment.git': { params: StudioEnvironmentGitAsk; result: StudioEnvironmentRunOutcome }
  /** This distribution's home and config-home variables. The desktop's shell alone asks. */
  'environment.home': { params: Record<string, never>; result: StudioEnvironmentHome }
  /**
   * Find CLIs on this distribution's login PATH and ask each its version, a
   * changed file asked again (`force`: every one). The desktop's shell alone asks.
   */
  'environment.detectClis': {
    params: { requests: StudioCliProbeAsk[]; force?: boolean }
    result: { results: StudioCliProbeAnswer[] }
  }
  /** Run a program here for the desktop (its `gh` checks, a CLI's install, MCP sync). The desktop's shell alone asks. */
  'environment.run': { params: StudioEnvironmentRunAsk; result: StudioEnvironmentRunOutcome }
  /**
   * Start the CLI's own login on this machine, for a provider whose CLI has
   * one that needs no terminal. Naming a chat (`workspaceId` and `agentId`)
   * signs in to the config folder that the chat's agent runs with, which is
   * the setup that the chat started in. Without one, or on a server from
   * before the chat could be named, it is this machine's setup now.
   */
  'providers.signInStart': {
    params: { commandId: string; providerId: string; workspaceId?: string; agentId?: string }
    result: StudioSignInStarted
  }
  /** Send the code the browser showed back to a sign-in that asked for one. */
  'providers.signInPaste': { params: { commandId: string; id: string; code: string }; result: { ok: boolean } }
  /** Answered when the sign-in ends, however long the person takes (the login's own limit is fifteen minutes). */
  'providers.signInWait': { params: { commandId: string; id: string }; result: StudioSignInDone }
  /** Stop a sign-in. */
  'providers.signInCancel': { params: { commandId: string; id: string }; result: { ok: boolean } }
}

const COMMAND_ID = '"commandId" names this request: 1 to 200 characters.'
const SIGN_IN_ID = '"id" is the sign-in this answers, as its start named it.'

const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max
const commandId = (value: Record<string, unknown>) => text(value.commandId, 200)
const signInId = (value: Record<string, unknown>) => text(value.id, 200)

const CARRIES = 'It admits a device that the desktop holding this BuildDog carries here, so only that desktop asks.'
const OWN_WINDOW =
  'It admits a window of BuildDog’s own, shown what an owner is shown, so only the desktop that holds this BuildDog asks.'
const WINDOW_KEY = '"windowKey" names the window: 1 to 200 characters.'
const HOLDS =
  'It names this BuildDog’s schedules and watched pull requests, for the desktop that holds it to decide whether to stop it.'
const SIGNS_IN = 'It runs a CLI’s login on this machine and keeps its credential here.'
const PROVES =
  'It says which agent a launch token proves, for the terminal agents the desktop that holds this BuildDog launched, so only that desktop asks.'
const TOKEN_ID = /^[A-Za-z0-9_.:-]{1,200}$/u
const LAUNCHES =
  'It writes, reads and ends what the desktop that holds this BuildDog launched here in its own terminals, so only that desktop asks.'
const LAUNCH_ENTRY = /^[A-Za-z0-9._-]{1,200}$/u
const PID_KEY = /^[A-Za-z0-9._-]{1,200}$/u
const MACHINE =
  'It runs git and reads the home on this machine for the desktop that holds this BuildDog, so only that desktop asks.'
const machine = {
  scope: null,
  mutation: false,
  capability: STUDIO_ENVIRONMENT_MACHINE_CAPABILITY,
  owner: MACHINE,
  shell: MACHINE,
} as const
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/u
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/u
/** A day: past it, a deadline is a mistake rather than a wait. */
const MAX_GIT_TIMEOUT_MS = 24 * 60 * 60 * 1000

function plainEnv(value: unknown): Record<string, string> | null | undefined {
  if (value === undefined) return undefined
  const entries = value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : null
  if (
    !entries ||
    entries.length > 64 ||
    !entries.every(([name, text]) => ENV_NAME.test(name) && typeof text === 'string')
  )
    return null
  return Object.fromEntries(entries) as Record<string, string>
}

function argList(value: unknown, max: number): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= max &&
    value.every((arg) => typeof arg === 'string' && arg.length <= 65_536 && !arg.includes('\0'))
  )
}

/** An absolute path in the distribution, as git takes it. */
function linuxPath(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('/') && value.length <= 4096 && !value.includes('\0')
}
const terminalHost = {
  scope: null,
  mutation: false,
  capability: STUDIO_ENVIRONMENT_TERMINAL_HOST_CAPABILITY,
  owner: LAUNCHES,
  shell: LAUNCHES,
} as const

/** A launch file's path: plain segments under the launch directory, its first a plain name. */
function launchPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 400 || value.includes('\\') || value.includes('\0')) return false
  const segments = value.split('/')
  return LAUNCH_ENTRY.test(segments[0]) && segments.every((part) => part !== '' && part !== '.' && part !== '..')
}

function launchIdentity(value: unknown): StudioLaunchIdentity | null | undefined {
  if (value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const entry = value as Record<string, unknown>
  if (typeof entry.workspaceId !== 'string' || !TOKEN_ID.test(entry.workspaceId)) return undefined
  if (typeof entry.agentId !== 'string' || !TOKEN_ID.test(entry.agentId)) return undefined
  for (const key of ['agentName', 'cliId'] as const)
    if (entry[key] !== undefined && !text(entry[key], 200)) return undefined
  return {
    workspaceId: entry.workspaceId,
    agentId: entry.agentId,
    ...(typeof entry.agentName === 'string' ? { agentName: entry.agentName } : {}),
    ...(typeof entry.cliId === 'string' ? { cliId: entry.cliId } : {}),
  }
}

const signIn = {
  scope: 'settings:write',
  mutation: true,
  capability: STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY,
  owner: SIGNS_IN,
} as const

export const STUDIO_ENVIRONMENT_ACCESS_METHODS: StudioMethodTable<StudioEnvironmentAccessMethodMap> = {
  'containerChats.list': {
    scope: 'conversation:read',
    mutation: false,
    capability: STUDIO_CONTAINER_CHAT_LIST_CAPABILITY,
    params: () => studioParams({}),
  },
  'environment.deviceTicket': {
    scope: null,
    mutation: false,
    capability: STUDIO_DEVICE_TICKETS_CAPABILITY,
    owner: CARRIES,
    shell: CARRIES,
    params: (value) => {
      if (!(typeof value.deviceId === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value.deviceId)))
        return studioParamsRefused('"deviceId" is the paired device\'s id on the desktop that carries it.')
      if (!text(value.name, 200)) return studioParamsRefused('"name" is the device\'s name: 1 to 200 characters.')
      if (!isEnvironmentId(value.environmentId))
        return studioParamsRefused('"environmentId" is the id of the BuildDog that the device was paired with.')
      const scopes = value.scopes
      if (!Array.isArray(scopes) || scopes.length === 0)
        return studioParamsRefused('"scopes" lists what the device may do here: at least one.')
      const allowed: readonly string[] = STUDIO_CARRIED_DEVICE_SCOPES
      for (const scope of scopes)
        if (typeof scope !== 'string' || !allowed.includes(scope))
          return studioParamsRefused(`A carried device holds at most ${STUDIO_CARRIED_DEVICE_SCOPES.join(', ')}.`)
      if (value.owner !== undefined && typeof value.owner !== 'boolean')
        return studioParamsRefused(
          '"owner" says whether the device is the owner\'s own on the desktop that carries it.',
        )
      return studioParams({
        deviceId: value.deviceId,
        name: value.name,
        scopes: STUDIO_CARRIED_DEVICE_SCOPES.filter((scope) => scopes.includes(scope)),
        ...(value.owner === true ? { owner: true } : {}),
        environmentId: value.environmentId,
      })
    },
  },
  'environment.work': {
    scope: null,
    mutation: false,
    capability: STUDIO_ENVIRONMENT_WORK_CAPABILITY,
    owner: HOLDS,
    shell: HOLDS,
    params: () => studioParams({}),
  },
  'environment.windowTicket': {
    scope: null,
    mutation: false,
    capability: STUDIO_WINDOW_TICKETS_CAPABILITY,
    owner: OWN_WINDOW,
    shell: OWN_WINDOW,
    params: (value) => {
      if (!text(value.windowKey, 200)) return studioParamsRefused(WINDOW_KEY)
      if (!text(value.origin, 200)) return studioParamsRefused('"origin" is the origin the window’s socket says.')
      return studioParams({ windowKey: value.windowKey, origin: value.origin })
    },
  },
  'environment.revokeWindow': {
    scope: null,
    mutation: false,
    capability: STUDIO_WINDOW_TICKETS_CAPABILITY,
    owner: OWN_WINDOW,
    shell: OWN_WINDOW,
    params: (value) =>
      text(value.windowKey, 200) ? studioParams({ windowKey: value.windowKey }) : studioParamsRefused(WINDOW_KEY),
  },
  'environment.launchTokens': {
    scope: null,
    mutation: false,
    capability: STUDIO_ENVIRONMENT_LAUNCH_TOKENS_CAPABILITY,
    owner: PROVES,
    shell: PROVES,
    params: (value) => {
      const given = value.tokens
      if (!Array.isArray(given) || given.length > MAX_LAUNCH_TOKEN_CHANGES)
        return studioParamsRefused(`"tokens" lists at most ${MAX_LAUNCH_TOKEN_CHANGES} { digest, identity }.`)
      const tokens: StudioLaunchTokenChange[] = []
      for (const entry of given) {
        const change = entry as Record<string, unknown> | null
        const identity = change && typeof change === 'object' ? launchIdentity(change.identity) : undefined
        if (
          !change ||
          typeof change.digest !== 'string' ||
          !/^[0-9a-f]{64}$/u.test(change.digest) ||
          identity === undefined
        )
          return studioParamsRefused(
            'Each token is { digest, identity }: the sha-256 of the token, and { workspaceId, agentId } it proves, or null when it is revoked.',
          )
        tokens.push({ digest: change.digest, identity })
      }
      if (value.replace !== undefined && typeof value.replace !== 'boolean')
        return studioParamsRefused('"replace" is true or false, when given.')
      return studioParams({ tokens, ...(value.replace === true ? { replace: true } : {}) })
    },
  },
  'environment.launchFiles': {
    ...terminalHost,
    params: (value) => {
      const write = value.write
      const remove = value.remove
      if (write === undefined && remove === undefined)
        return studioParamsRefused('Say what to "write", what to "remove", or both.')
      let bytes = 0
      const files: StudioLaunchFile[] = []
      if (write !== undefined) {
        if (!Array.isArray(write) || write.length === 0 || write.length > 16)
          return studioParamsRefused('"write" lists 1 to 16 { path, b64 }.')
        for (const entry of write) {
          const file = entry as Record<string, unknown> | null
          if (!file || typeof file !== 'object' || !launchPath(file.path) || typeof file.b64 !== 'string')
            return studioParamsRefused(
              'Each file is { path, b64 }: a path of plain names under the launch directory, and its bytes in base64.',
            )
          bytes += file.b64.length
          files.push({ path: file.path, b64: file.b64 })
        }
        if (bytes > (MAX_LAUNCH_FILE_BYTES * 4) / 3 + 64)
          return studioParamsRefused(`A terminal's launch files total at most ${MAX_LAUNCH_FILE_BYTES} bytes.`)
      }
      if (
        remove !== undefined &&
        !(
          Array.isArray(remove) &&
          remove.length <= 64 &&
          remove.every((name) => typeof name === 'string' && LAUNCH_ENTRY.test(name))
        )
      )
        return studioParamsRefused('"remove" lists at most 64 plain names in the launch directory.')
      return studioParams({
        ...(files.length > 0 ? { write: files } : {}),
        ...(remove !== undefined ? { remove: remove as string[] } : {}),
      })
    },
  },
  'environment.terminalProcesses': {
    ...terminalHost,
    params: (value) => {
      if (value.op === 'endAll') return studioParams({ op: 'endAll' as const })
      if (value.op === 'snapshot') {
        const keys = value.keys
        if (
          !Array.isArray(keys) ||
          keys.length > 256 ||
          !keys.every((key) => typeof key === 'string' && PID_KEY.test(key))
        )
          return studioParamsRefused('"keys" lists at most 256 sessions\' pid file keys.')
        return studioParams({ op: 'snapshot' as const, keys: keys as string[] })
      }
      if (value.op === 'kill') {
        const cliSessionId = value.cliSessionId
        const key = value.key
        if (
          typeof cliSessionId !== 'string' ||
          (cliSessionId !== '' && !/^[A-Za-z0-9._:-]{1,128}$/u.test(cliSessionId))
        )
          return studioParamsRefused('"cliSessionId" is the CLI\'s session id, or empty.')
        if (typeof key !== 'string' || (key !== '' && !PID_KEY.test(key)))
          return studioParamsRefused('"key" is the session\'s pid file key, or empty.')
        if (!cliSessionId && !key) return studioParamsRefused('Name the CLI session, the pid file key, or both.')
        return studioParams({ op: 'kill' as const, cliSessionId, key })
      }
      return studioParamsRefused('"op" is snapshot, kill or endAll.')
    },
  },
  'environment.pluginCopy': {
    ...terminalHost,
    // An older desktop's list of area skills is accepted and read no further.
    params: () => studioParams({}),
  },
  'environment.git': {
    ...machine,
    params: (value) => {
      if (!linuxPath(value.cwd)) return studioParamsRefused('"cwd" is an absolute path in the distribution.')
      const args = value.args
      if (
        !Array.isArray(args) ||
        args.length > 4096 ||
        !args.every((arg) => typeof arg === 'string' && arg.length <= 65_536 && !arg.includes('\0'))
      )
        return studioParamsRefused('"args" lists git\'s arguments, as strings without NUL.')
      const timeoutMs = value.timeoutMs
      if (
        timeoutMs !== null &&
        !(
          typeof timeoutMs === 'number' &&
          Number.isInteger(timeoutMs) &&
          timeoutMs > 0 &&
          timeoutMs <= MAX_GIT_TIMEOUT_MS
        )
      )
        return studioParamsRefused('"timeoutMs" is a positive number of milliseconds, or null for no deadline.')
      const env = plainEnv(value.env)
      if (env === null) return studioParamsRefused('"env" holds at most 64 plain variables.')
      const stdinB64 = value.stdinB64
      if (
        stdinB64 !== undefined &&
        !(
          typeof stdinB64 === 'string' &&
          BASE64.test(stdinB64) &&
          stdinB64.length <= (MAX_ENVIRONMENT_GIT_STDIN_BYTES * 4) / 3 + 4
        )
      )
        return studioParamsRefused(`"stdinB64" is base64, of at most ${MAX_ENVIRONMENT_GIT_STDIN_BYTES} bytes.`)
      return studioParams({
        cwd: value.cwd,
        args: args as string[],
        timeoutMs: timeoutMs as number | null,
        ...(env ? { env } : {}),
        ...(stdinB64 !== undefined ? { stdinB64: stdinB64 as string } : {}),
      })
    },
  },
  'environment.home': { ...machine, params: studioNoParams },
  'environment.detectClis': {
    ...machine,
    params: (value) => {
      const requests = value.requests
      if (
        !Array.isArray(requests) ||
        requests.length > 32 ||
        !requests.every((request) => {
          const ask = request as Record<string, unknown> | null
          return (
            !!ask &&
            typeof ask === 'object' &&
            typeof ask.binary === 'string' &&
            ask.binary.length > 0 &&
            ask.binary.length <= 4096 &&
            !ask.binary.includes('\0') &&
            (ask.versionArgs === undefined || argList(ask.versionArgs, 16))
          )
        })
      )
        return studioParamsRefused('"requests" lists at most 32 { binary, versionArgs? }.')
      if (value.force !== undefined && typeof value.force !== 'boolean')
        return studioParamsRefused('"force" is true or false.')
      return studioParams({
        requests: (requests as Array<Record<string, unknown>>).map((ask) => ({
          binary: ask.binary as string,
          ...(ask.versionArgs !== undefined ? { versionArgs: ask.versionArgs as string[] } : {}),
        })),
        ...(value.force === true ? { force: true } : {}),
      })
    },
  },
  'environment.run': {
    ...machine,
    params: (value) => {
      if (!argList(value.argv, 4096) || value.argv.length === 0)
        return studioParamsRefused('"argv" lists the program and its arguments, as strings without NUL.')
      if (value.cwd !== undefined && !linuxPath(value.cwd))
        return studioParamsRefused('"cwd" is an absolute path in the distribution.')
      const timeoutMs = value.timeoutMs
      if (!(
        typeof timeoutMs === 'number' &&
        Number.isInteger(timeoutMs) &&
        timeoutMs > 0 &&
        timeoutMs <= MAX_GIT_TIMEOUT_MS
      ))
        return studioParamsRefused('"timeoutMs" is a positive number of milliseconds: a run always has a deadline.')
      const env = plainEnv(value.env)
      if (env === null) return studioParamsRefused('"env" holds at most 64 plain variables.')
      return studioParams({
        argv: value.argv,
        timeoutMs,
        ...(value.cwd !== undefined ? { cwd: value.cwd as string } : {}),
        ...(env ? { env } : {}),
      })
    },
  },
  'providers.signInStart': {
    ...signIn,
    params: (value) => {
      if (!commandId(value)) return studioParamsRefused(COMMAND_ID)
      if (!text(value.providerId, 100)) return studioParamsRefused('"providerId" names the provider to sign in.')
      // A chat named in a way that this server cannot read is left out, so the
      // sign-in still runs, in this machine's setup.
      const chat =
        typeof value.workspaceId === 'string' &&
        TOKEN_ID.test(value.workspaceId) &&
        typeof value.agentId === 'string' &&
        TOKEN_ID.test(value.agentId)
          ? { workspaceId: value.workspaceId, agentId: value.agentId }
          : {}
      return studioParams({ commandId: value.commandId as string, providerId: value.providerId, ...chat })
    },
  },
  'providers.signInPaste': {
    ...signIn,
    params: (value) => {
      if (!commandId(value)) return studioParamsRefused(COMMAND_ID)
      if (!signInId(value)) return studioParamsRefused(SIGN_IN_ID)
      if (!text(value.code, 4_096)) return studioParamsRefused('"code" is the code the browser showed.')
      return studioParams({ commandId: value.commandId as string, id: value.id as string, code: value.code })
    },
  },
  'providers.signInWait': {
    ...signIn,
    params: (value) => {
      if (!commandId(value)) return studioParamsRefused(COMMAND_ID)
      if (!signInId(value)) return studioParamsRefused(SIGN_IN_ID)
      return studioParams({ commandId: value.commandId as string, id: value.id as string })
    },
  },
  'providers.signInCancel': {
    ...signIn,
    params: (value) => {
      if (!commandId(value)) return studioParamsRefused(COMMAND_ID)
      if (!signInId(value)) return studioParamsRefused(SIGN_IN_ID)
      return studioParams({ commandId: value.commandId as string, id: value.id as string })
    },
  },
}

export type StudioEnvironmentAccessTopicMap = {
  /** A CLI may have been installed or removed on this distribution's PATH: detect again. */
  'environment.cliPathsChanged': { params: Record<string, never>; payload: Record<string, never>; stream: 'push' }
}

export const STUDIO_ENVIRONMENT_ACCESS_TOPICS: StudioTopicTable<StudioEnvironmentAccessTopicMap> = {
  // Topics have no shell-only gate; it says nothing but "look again", so an owner's.
  'environment.cliPathsChanged': {
    scope: null,
    capability: STUDIO_ENVIRONMENT_MACHINE_CAPABILITY,
    owner: MACHINE,
    push: true,
    params: studioNoParams,
  },
}
