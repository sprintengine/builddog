import { mkdirSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'

import type { DistributionTerminalHost } from './wsl/distribution-terminal-host'
import type { DistributionMachine } from './wsl/distribution-machine'
import { STUDIO_MCP_SERVER_ID, STUDIO_MCP_SERVER_NAME } from '../shared/product-identity'
import type { McpToolRegistration } from '../shared/modules/mcp-tools'
import { resolveSocketPath } from '../main/automation/automation-service'
import {
  createStudioCore,
  StudioDataDirBusyError,
  StudioDataDirUnusableError,
  type StudioCore,
} from './core/studio-core'
import { studioBridgeScriptPath } from './platform/studio-paths'
import { createStudioGateway, type StudioGateway } from './core/studio-gateway'
import { createStudioRpc } from './core/studio-rpc'
import { serverPlaceOf, type ServerPlace } from './core/server-place'
import { createStudioChatBackend } from '../main/studio-rpc/studio-chat-backend'
import { conversationSessionReader } from '../main/conversation-attention'
import { createChatAttentionFeed, listedChatTitle } from './rpc/studio-chat-attention'
import { createConversationService } from '../main/conversation-service'
import { knownFolders, workspaceFolders } from './files/known-folders'
import type { StudioRpcService } from '../main/studio-rpc/studio-rpc-service'
import { readDataDirSecrets, restrictDataDir } from './core/data-dir'
import { createNodeStudioPlatform, type NodeStudioPlatform } from './platform/platform'
import { createUnavailableSecretCipher } from './platform/secret-cipher'
import { SERVER_EXIT } from './bootstrap/envelope'
import { runShutdownLegs, type ShutdownLegProgress } from './bootstrap/serve'
import { readStudioEnvironmentId } from './environment/environment-id'
import { copy } from '../shared/copy'
import { RESIDENT_TOOL_TIMEOUT_MS } from './residents/computer/resident-screens'
import { isSelfContainedBuild, runsAsInstalledBuild } from './installed-build'
import { loadMachinePolicy, recordLoadedPolicy } from './policy/machine-policy'
import type { WebFrontDoor, WebFrontDoorOptions } from './web/web-front-door'
import type { StudioUpdates } from './update/studio-updates'
import type { SignIns } from './machine/machine-sign-in'
import { errorMessage } from '../shared/errors'

// A Studio server under plain Node: the core and its gateway, with nothing of
// Electron. The `studio-server` entry (main.ts) runs it from a shell; a later
// phase's desktop spawns it with the same options handed over on stdin.
//
// At startup the data directory is made, and it is settled whose cipher seals
// it. Then the platform is built and installed, and the core takes the run
// lock and builds its stores. The module kernel loads the extensions installed
// here. The gateway binds its socket and writes its discovery files, the
// Studio RPC binds the owner socket, and the server is ready. Shutdown goes
// the other way. The extensions are told first, then the RPC stops (it audits
// into the gateway's log), then the gateway, so that no call starts on a core
// that is closing. Then the extensions' workers stop, and the core last.
//
// Every kind of server runs it: one started from a shell, a WSL
// distribution's and an SSH machine's. Each hosts its own extensions, kept in
// its own data directory (`EXTENSIONS_FOLDER`) and approved by its owner over
// the owner-only lifecycle methods, and offers its agents the app's own
// `extension.*` tools over them.

export type StudioServerOptions = {
  dataDir: string
  logsDir: string
  version: string
  /**
   * Whether this is an installed build. Required: an installed build trusts
   * only what it shipped, so a guess of "source checkout" would fail open.
   */
  packaged: boolean
  resourcesDir?: string | null
  appRoot?: string | null
  /**
   * The managed policy that the desktop delivered in the bootstrap envelope,
   * which is used in place of this machine's own (`machine-policy.ts`).
   */
  deliveredPolicy?: unknown
  /**
   * Run against a data directory the desktop's keychain sealed, with the
   * server's own secrets off: provider keys and tokens saved there read as not
   * set, and a key set here lasts until the server stops. Without it such a
   * directory is refused. Such a server hosts no extensions: everything an
   * extension keeps there (its approval, its switch, its settings and its
   * storage) is the desktop's.
   */
  shareDesktopDataDir?: boolean
  /**
   * The data directory's lock was taken from this server: the desktop app
   * opened the directory, and wins it. The server stops itself; this says so.
   */
  onDataDirLost?: () => void
  /** Where a warning that does not stop the server goes (the entry: stderr). */
  log?: (message: string) => void
  /**
   * Open the gateway's socket and the owner socket. Off for a server started
   * only to be driven over its control channel (the seam tests); default on.
   */
  listen?: boolean
  /**
   * Serve the web client on a loopback port (phase 9). Off unless given: a
   * server nobody opened a browser to answers no HTTP.
   */
  web?: WebFrontDoorOptions | null
  /**
   * Where this Studio runs, as its owner socket's welcome says: a server in a
   * WSL distribution, or one an SSH machine runs detached. `local` when not said.
   */
  hostKind?: 'local' | 'wsl' | 'ssh'
  /**
   * The name of the machine that this server runs on, as an extension's
   * approval names it: the WSL distribution, for a server in one. The host
   * name when not said. A WSL distribution's host name is usually the Windows
   * computer's, which would name the wrong machine.
   */
  machineName?: string
  /**
   * The WSL distribution that this server runs in, as the desktop that
   * started it named it: what the agents' tools say this server is.
   */
  wslDistro?: string
  /**
   * Bind the tailnet listener (when its settings turn it on) here rather than
   * on this machine's Tailscale interface: loopback, for a test that drives
   * the real listener with a paired desktop and the phone's own client
   * (scripts/cross-client-gate.mjs). A library option only: the `serve` entry
   * and the bootstrap envelope never set it.
   */
  tailnetBindAddress?: string
  /** How this server is updated, as `update.status` tells clients; by hand when not said. */
  updates?: StudioUpdates
  /**
   * A CLI's login on this machine with no terminal (`providers.signIn*`): a
   * server a desktop reaches over its front door, where the person has no
   * terminal of their own. Not served when not said.
   */
  signIns?: () => Promise<SignIns>
  /** A WSL distribution's Studio: what it does for the desktop's WSL terminals (`distribution-terminal-host.ts`). */
  terminalHost?: DistributionTerminalHost
  /** A WSL distribution's Studio: what it does on its machine for the desktop (`distribution-machine.ts`). */
  machine?: DistributionMachine
}

export type StudioServerReady = {
  pid: number
  version: string
  dataDir: string
  /** The gateway's socket (a named pipe on Windows), or null when it could not start. */
  gatewaySocket: string | null
  /** The Studio RPC's owner socket, or null when it could not start (its status says why). */
  rpcSocket: string | null
  /** False when the data directory's secrets cannot be opened here (a shared desktop directory). */
  secrets: boolean
  /** The web listener's loopback URL, when it was asked for and started. */
  web: string | null
}

export type StudioServer = {
  core: StudioCore
  gateway: StudioGateway
  rpc: StudioRpcService
  platform: NodeStudioPlatform
  /** The web listener, when `web` was given. */
  web: WebFrontDoor | null
  ready: StudioServerReady
  /**
   * Stop the RPC, the gateway, then the core, saying each leg as it ends.
   * Safe to call more than once; later calls wait on the first.
   */
  stop(onLeg?: (progress: ShutdownLegProgress) => void): Promise<void>
}

/** Why a server could not start, and the process exit code that says so (sysexits, as the supervisor reads them). */
export class StudioServerStartError extends Error {
  constructor(
    message: string,
    readonly exitCode: number,
  ) {
    super(message)
    this.name = 'StudioServerStartError'
  }
}

// The codes the bootstrap envelope documents (bootstrap/envelope.ts), under
// the names this file and the entry have always used.
export const EXIT_USAGE = SERVER_EXIT.usage
export const EXIT_DATA_DIR_UNUSABLE = SERVER_EXIT.dataDirUnusable
export const EXIT_DATA_DIR_BUSY = SERVER_EXIT.dataDirBusy
export const EXIT_FAILED = SERVER_EXIT.failed

// How often a server checks that the data directory's lock is still its own.
// The desktop that took it waits for this server to exit, so this is most of
// how long the app's gateway waits at its start.
const LOCK_WATCH_MS = 500

/**
 * Where a server that is not the desktop app's own keeps the extensions
 * installed on it: inside its data directory, so that a server on the same
 * computer as the desktop never lists the desktop's extensions. An extension
 * belongs to the server that it is installed on.
 */
export const EXTENSIONS_FOLDER = 'installed-extensions'

// What the bundle loads from node_modules after the start rather than as it
// is read (build:server leaves dependencies out of it): Claude Code's chats
// and every ACP agent's, on the first chat, and the extension host's, which
// reads an extension's source with them and is loaded as the server starts.
// Looked for at start, so a bundle copied away from the checkout or app it was
// built in fails there, by name, and not at a chat.
const RUNTIME_PACKAGES = ['@anthropic-ai/claude-agent-sdk', '@agentclientprotocol/sdk', 'es-module-lexer', 'sucrase']

/** The runtime packages this process cannot resolve from where its code is. */
export function missingRuntimePackages(resolve: (name: string) => unknown = require.resolve): string[] {
  // The WSL tree inlines every dependency, so there is nothing to look for beside it.
  if (isSelfContainedBuild()) return []
  return RUNTIME_PACKAGES.filter((name) => {
    try {
      resolve(name)
      return false
    } catch {
      return true
    }
  })
}

export async function startStudioServer(options: StudioServerOptions): Promise<StudioServer> {
  // This machine's managed policy comes first, so that nothing it governs
  // starts before it is known. One that cannot be applied stops the server.
  try {
    await loadMachinePolicy({
      // `--packaged` says where the resources are. Whether a development policy
      // may be read is the build's own to say, and never the caller's.
      packaged: options.packaged || runsAsInstalledBuild(),
      ...(options.deliveredPolicy !== undefined ? { delivered: options.deliveredPolicy } : {}),
    })
  } catch (error) {
    throw new StudioServerStartError(errorMessage(error), EXIT_FAILED)
  }
  const missing = missingRuntimePackages()
  if (missing.length > 0) {
    throw new StudioServerStartError(copy.server.studioServer.cannotBeFoundFrom(missing, __dirname), EXIT_FAILED)
  }
  // The extension host, loaded once the packages it needs were found
  // (`RUNTIME_PACKAGES`): a bundle copied away from them says so, rather than
  // failing as it is read.
  const { createServerModules } = await import('./extensions/server-modules')
  try {
    mkdirSync(options.dataDir, { recursive: true, mode: 0o700 })
    mkdirSync(options.logsDir, { recursive: true, mode: 0o700 })
  } catch (error) {
    throw new StudioServerStartError(
      copy.server.studioServer.theDataDirectoryCannotBe(options.dataDir, errorMessage(error)),
      EXIT_DATA_DIR_UNUSABLE,
    )
  }
  // Created owner-only, but a directory that was already there keeps its
  // mode; it holds sealed secrets and the owner socket's parent, so it is
  // narrowed, and said out loud where it cannot be.
  if (!restrictDataDir(options.dataDir)) {
    options.log?.(`${options.dataDir} could not be made readable by its owner only; check who else can open it.`)
  }

  const desktopSealed = readDataDirSecrets(options.dataDir) === 'desktop-keychain'
  if (desktopSealed && !options.shareDesktopDataDir) {
    throw new StudioServerStartError(
      copy.server.studioServer.isTheDesktopAppsDataDirectory(options.dataDir),
      EXIT_DATA_DIR_UNUSABLE,
    )
  }

  // A server that shares the desktop's data directory would share every
  // extension's approval, switch, settings and storage with the desktop, and
  // run the desktop's approved extensions as its own. It hosts none.
  const hostsExtensions = !desktopSealed
  if (!hostsExtensions) options.log?.(copy.server.extensions.sharedDataDir)

  const platform = createNodeStudioPlatform({
    dataDir: options.dataDir,
    logsDir: options.logsDir,
    version: options.version,
    packaged: options.packaged,
    resourcesDir: options.resourcesDir ?? null,
    appRoot: options.appRoot ?? null,
    ...(hostsExtensions ? {} : { hostsExtensions: false }),
    ...(desktopSealed
      ? {
          secrets: createUnavailableSecretCipher(copy.server.studioServer.thisDataDirectorysSecretsAre),
        }
      : {}),
  })

  let gateway: StudioGateway | null = null
  let core: StudioCore
  try {
    core = createStudioCore(platform, {
      role: 'server',
      ...(options.hostKind ? { hostKind: options.hostKind } : {}),
      // The person's Scheduled agents switch is held by the module kernel, as
      // in the desktop: one switch, which an extension's schedules depend on.
      // A server that hosts no extensions runs its schedules from the start.
      scheduledAgentsSwitch: hostsExtensions ? 'modules' : 'core',
      // A chat's agent (Claude Code, Codex, an ACP agent) is handed this
      // server's gateway: the stdio bridge, run by the Node this server runs
      // on, the machine its CLI runs on.
      resolveStudioMcpServer: async () => {
        await gateway?.whenGatewayReady()
        return {
          id: STUDIO_MCP_SERVER_ID,
          name: STUDIO_MCP_SERVER_NAME,
          transport: 'stdio',
          command: process.execPath,
          args: [studioBridgeScriptPath(platform.paths)],
          // Only the agents' computer has a tool that waits for as long as a person may take.
          ...(core.residentsComputer ? { toolTimeoutMs: RESIDENT_TOOL_TIMEOUT_MS } : {}),
          env: {
            BUILDDOG_USER_DATA_DIR: platform.paths.dataDir(),
            ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
          },
        }
      },
    })
  } catch (error) {
    if (error instanceof StudioDataDirBusyError) {
      throw new StudioServerStartError(error.message, EXIT_DATA_DIR_BUSY)
    }
    // `run/` that cannot be made, a lock or record that cannot be written:
    // the directory, not the server, is what has to change.
    if (error instanceof StudioDataDirUnusableError) {
      throw new StudioServerStartError(error.message, EXIT_DATA_DIR_UNUSABLE)
    }
    throw error
  }
  // The core holds the directory now: say which policy this server runs
  // under, for `policy show`.
  void recordLoadedPolicy(options.dataDir)

  // The extensions installed on this machine: their workers, their storage
  // and the tools that they hand this server's agents. No window of this
  // server's reports a registry, and an extension's panels are drawn by the
  // clients that reach this server. Built inside the guard with the gateway
  // and the RPC, so that a throw in any of them lets go of the core's run lock.
  let modules: ReturnType<typeof createServerModules> | null = null
  let started: StudioGateway
  let rpc: StudioRpcService
  let status: Awaited<ReturnType<StudioGateway['initialize']>>
  // Where this server runs, as the desktop that started it said.
  const place = (): ServerPlace =>
    serverPlaceOf({
      ...(options.hostKind ? { hostKind: options.hostKind } : {}),
      machine: options.machineName?.trim() || hostname().trim(),
      ...(options.wslDistro ? { wslDistro: options.wslDistro } : {}),
      env: process.env,
    })
  try {
    const hosted = hostsExtensions
      ? createServerModules({
          platform,
          core,
          log: (message) => options.log?.(message),
          moduleRoot: () => join(options.dataDir, EXTENSIONS_FOLDER),
          place,
        })
      : null
    modules = hosted
    started = createStudioGateway(core, {
      place,
      // An agent that starts another hears back from it here as on the desktop.
      ...(core.agentTerminals
        ? {
            linkLaunchedAgent: core.agentTerminals.launchNotices.link,
            dismissLaunchNotice: core.agentTerminals.launchNotices.dismiss,
          }
        : {}),
      ...(options.tailnetBindAddress === undefined ? {} : { tailnetBindAddress: options.tailnetBindAddress }),
      ...(hosted
        ? {
            resolveModuleTools: () => hosted.mcpTools(),
            isModuleEnabled: (moduleId: string) => hosted.isEnabled(moduleId),
            // The app's own `extension.*` tools, over the extensions and the
            // development folders of this server's machine.
            appTools: (coreTools: McpToolRegistration[]) => [...coreTools, ...hosted.agentTools],
          }
        : {}),
    })
    gateway = started
    rpc = createStudioRpc(core, started, {
      ...(hosted ? { modules: hosted.hub } : {}),
      ...(options.hostKind ? { hostKind: options.hostKind } : {}),
      ...(options.updates ? { updates: options.updates } : {}),
      ...(options.signIns ? { signIns: options.signIns } : {}),
      ...(options.terminalHost ? { terminalHost: options.terminalHost } : {}),
      ...(options.machine ? { machine: options.machine } : {}),
    })
    // The chat surface over this core's chats (`session.*`): what a window that
    // follows and drives a chat here reaches it by, the desktop's window over
    // its loopback route to an SSH machine included.
    // No terminal handoff: this server has no Resume in terminal of its own,
    // so it offers none.
    const conversationCommands = core.conversationCommands()
    const gatewayStarted = started
    rpc.provideChat(
      createStudioChatBackend({
        conversation: createConversationService(core.conversations),
        commandReceipt: (sessionId, commandId) => core.conversations.commandReceipt(sessionId, commandId),
        onStop: (sessionId) => core.holdQueueOf(sessionId),
        readableRoots: () => knownFolders(core.workspaceRegistry, options.dataDir),
        writableRoots: () => workspaceFolders(core.workspaceRegistry),
        commands: (input) => conversationCommands.list(input),
        onCommandsChanged: (listener) => conversationCommands.onChanged(listener),
        onListChanged: (listener) => gatewayStarted.onListChanged(listener),
        // The desktop that holds this server raises its banners and badge for these chats from it.
        onAttention: createChatAttentionFeed({
          onEvent: (listener) => core.conversations.onEvent(listener),
          sessionOf: conversationSessionReader(core.conversations),
          titleOf: (workspaceId) =>
            listedChatTitle(core.workspaceSyncService.getSnapshot().state.workspaces, workspaceId),
        }),
      }),
    )
    // Every installed extension's server half, its tools among the gateway's
    // before an agent's first list.
    hosted?.load(started)
    if (options.listen === false) {
      status = started.getStatus()
    } else {
      status = await started.initialize()
      // Not fatal when it cannot bind, as in the desktop: its status says why,
      // and the gateway and chats do not depend on it.
      await rpc.start().catch(() => undefined)
    }
  } catch (error) {
    await abandon()
    throw error
  }

  /** Let go of what was started, the core's run lock last, after a start that failed. */
  async function abandon(): Promise<void> {
    await rpc?.stop().catch(() => undefined)
    await gateway?.shutdown().catch(() => undefined)
    await modules?.shutdown().catch(() => undefined)
    await core.shutdown()
  }

  let web: WebFrontDoor | null = null
  if (options.web && options.listen !== false) {
    try {
      // Loaded only when asked for: a server with no web listener loads none of it.
      const { startWebFrontDoor } = await import('./web/web-front-door')
      web = await startWebFrontDoor({
        core,
        gateway: started,
        rpc,
        environmentId: readStudioEnvironmentId(options.dataDir),
        version: options.version,
        options: options.web,
        log: options.log,
      })
    } catch (error) {
      await abandon()
      throw new StudioServerStartError(copy.server.studioServer.theWebListenerDidNot(errorMessage(error)), EXIT_FAILED)
    }
  }

  // The extensions' startup hooks, and a watch on the folder they are
  // installed in, so that one copied in by hand is listed at once.
  modules?.startup()

  let stopping: Promise<void> | null = null
  const stop = (onLeg?: (progress: ShutdownLegProgress) => void): Promise<void> => {
    clearInterval(lockWatch)
    stopping ??= runShutdownLegs(
      [
        // First, while every chat still works: the chats and sub-agents that
        // the stop cuts short are written down, to be sent on at the next start.
        // not-copy: A shutdown leg's name, which the leg table reports by and only the log shows.
        ['stopped work', () => core.usageLimitResumes.recordRestart()],
        ['modules (begin)', () => modules?.shutdownBegin()],
        ...(web ? ([['web', () => web?.stop()]] as const) : []),
        ['studio-rpc', () => rpc.stop()],
        ['gateway', () => started.shutdown()],
        ['modules', () => modules?.shutdown()],
        ['core', () => core.shutdown()],
      ],
      onLeg,
    )
    return stopping
  }
  // The desktop wins a data directory it opens: it takes the lock over, then
  // waits for this process to exit before opening its own sockets. So a lock
  // this server no longer holds means stop now, and not linger as a second
  // writer of every store.
  const lockWatch = setInterval(() => {
    if (core.dataDirLock?.isHeld() !== false) return
    clearInterval(lockWatch)
    options.onDataDirLost?.()
    void stop()
  }, LOCK_WATCH_MS)
  lockWatch.unref()

  return {
    core,
    gateway: started,
    rpc,
    platform,
    web,
    ready: {
      pid: process.pid,
      version: options.version,
      dataDir: options.dataDir,
      gatewaySocket: status.running ? (status.socketPath ?? resolveSocketPath(options.dataDir)) : null,
      rpcSocket: rpc.getStatus().running ? rpc.getStatus().socketPath : null,
      secrets: platform.secrets.available(),
      web: web?.url ?? null,
    },
    stop,
  }
}
