import { spawn } from 'node:child_process'
import { containerPolicyRefusal } from '../container/container-policy'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'

import { wslServerTreeDir } from '../../../server/wsl/desktop-wsl-servers'
import {
  DEFAULT_SSH_ENVIRONMENT_SETTINGS,
  SSH_ENV_CHANNELS,
  type SavedSshEnvironment,
  type SshEnvironmentResult,
  type SshEnvironmentSettings,
  type SshEnvironmentSummary,
  type SshPromptRequest,
  type SshResolveResult,
} from '../../../shared/ssh-environments'
import { wslProfileId } from '../../hosts/wsl-tree-install'
import { SIGN_IN_FLOWS, signInCli } from '../../../server/machine/machine-sign-in'
import {
  STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY,
  STUDIO_WINDOW_TICKETS_CAPABILITY,
} from '../../../../packages/studio-protocol/src/handshake'
import type { StudioCapability } from '../../../../packages/studio-protocol/src/handshake'
import { isEnvironmentId } from '../../../../packages/studio-protocol/src/environment'
import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import { createLoopbackRoute, type LoopbackRoute } from '../environment-route'
import {
  ASKPASS_TIMEOUT_MS,
  createAskpassBroker,
  marksRemotePrompts,
  type AskpassBroker,
  type AskpassRequest,
} from './askpass'
import {
  configHostNames,
  findSshBinary,
  parseDestination,
  resolveDestination,
  spawnSshSession,
  type SshDestination,
} from './ssh-command'
import { SshEnvironment, type SshServerConnection } from './ssh-environment'
import { sshMachinesRefusal } from './ssh-policy'
import { isResidentsContainer, type ContainerHost } from '../../../shared/containers'
import { dockerCommand, removalOutcome } from '../container/container-scripts'
import {
  holdStdinUntil,
  localHostRunner,
  sshScriptBody,
  wslHostRunner,
  type HostProcess,
  type HostRunner,
} from '../container/docker-host'
import { shellDocker, type DockerDriver, type DockerEngine } from '../container/docker-driver'
import { windowsDocker } from '../container/windows-docker-driver'
import { findDockerExe, openDockerDesktop } from '../container/windows-docker'
import { ensureNodeBinary, serverTreeDigest, type NodeBinary } from './ssh-install'
import { SERVER_BASE } from '../container/container-image'
import type { RemoteNodeTarget } from '../../hosts/wsl-node-runtime'
import type { SessionProcess } from './ssh-session'
import { copy } from '../../../shared/copy'
import { errorMessage } from '../../../shared/errors'

// The desktop's SSH machines (phase 8): what the person saved, one state
// machine each, and the askpass broker their sessions ask through. Main owns
// them (decision R65): the prompts are dialogs, and the pane's forward is a
// session proxy, both of which only main can show or set.
//
// Saved machines are client-owned (userData/ssh-environments.json) and hold
// no credential: a route, a label and settings. Forgetting one deletes that
// and, only when asked, stops the server on the machine.

const STORE_FILE = 'ssh-environments.json'

export type SshEnvironmentsDeps = {
  userDataDir: string
  app: { version: string; channel: 'latest' | 'nightly' }
  packaged: boolean
  resourcesDir: string | null
  appRoot: string | null
  /** The installed app's own profile (`data`); any other gets `data-<id>` on the remote. */
  isDefaultProfile: boolean
  /** "Studio on <this computer>", written in the remote's record. */
  startedBy: string
  /** The network stack that honours the system proxy: Electron's `net.fetch`. */
  fetch?: (url: string, init?: { signal?: AbortSignal }) => Promise<Response>
  /** Every workspace window: prompts and changes go to all of them. */
  broadcast(channel: string, payload: unknown): void
  /** A `-F` ssh config for every session (the integration suites); null for the person's own. */
  configFile?: string | null
  sshBinary?: string | null
  /** How a script runs on this computer for a container here; `/bin/sh -c` unless a suite says otherwise. */
  localRunner?: HostRunner
  /** How a script runs in a WSL distribution on Windows, for Docker there; `wsl.exe` unless a suite says otherwise. */
  wslRunner?: (distro: string) => HostRunner
  /** The steps for Docker on Windows, with `docker.exe`; the real one unless a suite says otherwise. */
  windowsDocker?: () => DockerDriver
  /** A machine was forgotten (its pane forward closes; its browsing data goes when asked). */
  onForget?(saved: SavedSshEnvironment, options: { clearBrowsingData: boolean }): Promise<void> | void
  /**
   * A machine's record is gone, whichever way: forgotten, a container deleted
   * or only its record dropped, or a container's record dropped with the
   * machine it ran on. `saved` is the record as it stood, which names the
   * Studio it reached.
   */
  onRemoved?(saved: SavedSshEnvironment): void
  log?(message: string): void
}

type Prompt = { request: SshPromptRequest; resolve(answer: string | null): void }

function readStore(path: string): SavedSshEnvironment[] {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { v?: unknown; environments?: unknown }
    if (parsed.v !== 1 || !Array.isArray(parsed.environments)) return []
    return parsed.environments.filter(
      (entry): entry is SavedSshEnvironment =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as SavedSshEnvironment).id === 'string' &&
        typeof (entry as SavedSshEnvironment).destination === 'string' &&
        parseDestination((entry as SavedSshEnvironment).destination).ok,
    )
  } catch {
    return []
  }
}

/** `ssh -V`'s line (OpenSSH writes it to stderr), or '' when it does not answer within five seconds. */
function sshVersion(ssh: string): Promise<string> {
  return new Promise((resolve) => {
    let text = ''
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(ssh, ['-V'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch {
      resolve('')
      return
    }
    const timer = setTimeout(() => child.kill(), 5_000)
    const take = (chunk: Buffer) => (text = (text + chunk.toString('utf8')).slice(0, 400))
    child.stdout?.on('data', take)
    child.stderr?.on('data', take)
    child.once('error', () => {
      clearTimeout(timer)
      resolve('')
    })
    child.once('close', () => {
      clearTimeout(timer)
      resolve(text.trim().split('\n')[0] ?? '')
    })
  })
}

/** Words for Settings › Diagnostics, with the remote user's name and SSH addresses taken out (spec 6.5). */
export function redactDiagnostics(text: string, user: string | null): string {
  let out = text
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/gu, '<address>')
    .replace(/\b[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}\b/giu, '<address>')
  out = out.replace(/seown_[A-Za-z0-9_-]+|[A-Za-z0-9_-]{43}(?=\s|$)/gu, '<token>')
  if (user && user.length > 1) out = out.split(user).join('<user>')
  return out
}

/** Each CLI's own login, as a person types it in a terminal on the machine. */
// not-copy: The table holds the commands that a person types to sign each CLI in, which are commands rather than words.
const LOGIN_COMMANDS: Readonly<Record<string, string>> = {
  'claude-code': 'claude auth login',
  codex: 'codex login --device-auth',
  cursor: 'cursor-agent login',
  opencode: 'opencode auth login',
  gemini: 'gemini',
  'kimi-code': 'kimi login',
  grok: 'grok login --device-auth',
  muse: 'muse login',
  antigravity: 'agy acp --login',
  github: 'gh auth login --web',
}

/** The words for a CLI Studio cannot sign in without a terminal: the exact command, over the person's own SSH. */
export function signInOverSsh(
  cli: string,
  saved: Pick<SavedSshEnvironment, 'destination' | 'label' | 'container'>,
): string {
  if (saved.container) {
    const login = LOGIN_COMMANDS[cli]
    return login
      ? copy.main.environments.ssh.sshEnvironments.signInOnceInsideThe(
          cli,
          saved.container.host.kind === 'local',
          // On Windows with Docker in a distribution, the person types it in Windows's own terminal.
          `${saved.container.wslDistro ? `wsl.exe -d ${saved.container.wslDistro} ` : ''}${dockerCommand(saved.container.context)} exec -it ${saved.container.name} ${login}`,
        )
      : copy.main.environments.ssh.sshEnvironments.signsInWithAnAPIKey(cli)
  }
  const parsed = parseDestination(saved.destination)
  const destination = parsed.ok ? parsed.destination.argv : saved.destination
  const login = LOGIN_COMMANDS[cli]
  if (!login)
    return `${cli} signs in with an API key: set it for the chat, or sign it in on ${saved.label} as its own documentation says.`
  return copy.main.environments.ssh.sshEnvironments.signInOnceOnOver(cli, saved.label, destination, login)
}

export class SshEnvironments {
  private saved: SavedSshEnvironment[]
  private readonly machines = new Map<string, SshEnvironment>()
  /** Each machine's loopback route for the windows' sockets, made on the first ticket and kept for the run. */
  private readonly routes = new Map<string, LoopbackRoute>()
  /** The machines each window document was given a ticket for, by its key: told when it goes. */
  private readonly windowMachines = new Map<string, Set<string>>()
  private broker: Promise<AskpassBroker> | null = null
  /** The broker once it is listening; an interactive spawn waits for it (`askpass()`). */
  private brokerReady: AskpassBroker | null = null
  private readonly prompts = new Map<string, Prompt>()
  private readonly connectedListeners: Array<(connection: SshServerConnection) => void> = []
  private readonly usedListeners: Array<(id: string) => void> = []
  private readonly changedListeners = new Set<() => void>()
  /** What a container being made is doing now, by its id: its row's state until it is done. */
  private readonly preparing = new Map<string, string>()
  /** The chats' containers being started again now, by id. */
  private readonly starting = new Set<string>()
  /** The containers that Docker is being asked to stop now, by id, each with its answer to come. */
  private readonly stopping = new Map<string, Promise<SshEnvironmentResult>>()
  private tree: { dir: string; digest: string } | null | undefined
  private readonly path: string
  private readonly log: (message: string) => void

  constructor(private readonly deps: SshEnvironmentsDeps) {
    this.path = join(deps.userDataDir, STORE_FILE)
    this.saved = readStore(this.path)
    this.log = deps.log ?? (() => undefined)
  }

  onConnected(listener: (connection: SshServerConnection) => void): void {
    this.connectedListeners.push(listener)
  }

  /** Hear each use of a chat's container that a window reports: its chat is open there. */
  onChatContainerUsed(listener: (id: string) => void): void {
    this.usedListeners.push(listener)
  }

  /** A window has a chat in a chat's container, or in the long-lived agents', open: counted as use while the container runs. */
  markChatContainerUsed(id: string): void {
    const container = this.get(id)?.container
    if (!(container?.chat || container?.residents) || this.stopped(id) || !this.connection(id)) return
    for (const listener of this.usedListeners) listener(id)
  }

  private machineFor(key: string): SshEnvironment {
    const id = key.startsWith('ssh:') ? key.slice(4) : key
    const machine = this.machine(id)
    if (!machine) throw new Error(copy.main.environments.ssh.sshEnvironments.thatSSHMachineIsNo)
    return machine
  }

  // ── Saved machines ─────────────────────────────────────────────────────────

  private persist(): void {
    mkdirSync(this.deps.userDataDir, { recursive: true })
    const staged = `${this.path}.${process.pid}`
    writeFileSync(staged, `${JSON.stringify({ v: 1, environments: this.saved }, null, 2)}\n`, { mode: 0o600 })
    renameSync(staged, this.path)
    this.changed()
  }

  private changed(): void {
    this.deps.broadcast(SSH_ENV_CHANNELS.changed, null)
    for (const listener of [...this.changedListeners]) {
      try {
        listener()
      } catch (error) {
        this.log(`An SSH machines listener threw: ${errorMessage(error)}`)
      }
    }
  }

  /** Called whenever the list or a machine's state changes, as the windows are told. */
  onChanged(listener: () => void): () => void {
    this.changedListeners.add(listener)
    return () => this.changedListeners.delete(listener)
  }

  get(id: string): SavedSshEnvironment | null {
    return this.saved.find((each) => each.id === id) ?? null
  }

  /**
   * How a script runs on a container's host (container/docker-host.ts): this
   * computer's shell, the WSL distribution named by `wslDistro` on Windows,
   * where that distribution's Docker is used, or the saved SSH machine's over
   * the person's own ssh, asking through Studio's dialogs when `interactive`.
   */
  hostRunner(host: ContainerHost, wslDistro?: string | null): HostRunner {
    if (host.kind === 'local' && wslDistro) return (this.deps.wslRunner ?? wslHostRunner)(wslDistro)
    if (host.kind === 'local') return this.deps.localRunner ?? localHostRunner()
    return (script, options = {}) => {
      const entry = this.get(host.machine)
      if (!entry || entry.container) throw new Error(copy.main.environments.ssh.sshEnvironments.thatSSHMachineIsNo)
      // `sh -s`, the script on stdin (sshScriptBody); what the caller writes after it waits for `holdUntil`.
      const child = spawnSshSession({
        ssh: this.ssh(),
        destination: this.destinationOf(host.machine),
        label: entry.label,
        interactive: options.interactive === true,
        askpass: options.interactive ? this.brokerReady : null,
        configFile: this.deps.configFile ?? null,
      }) as unknown as HostProcess
      child.stdin.write(sshScriptBody(script))
      return options.holdUntil ? holdStdinUntil(child, options.holdUntil) : child
    }
  }

  /**
   * The steps that a container's host takes (container/docker-driver.ts).
   * On Windows, `engine` names the Docker that they use: Docker on Windows,
   * with direct calls to `docker.exe`, or a WSL distribution's. Everywhere
   * else they are today's scripts, run as `hostRunner` runs them.
   * `interactive` lets an SSH machine ask through Studio's dialogs.
   */
  docker(host: ContainerHost, engine?: DockerEngine | null, options: { interactive?: boolean } = {}): DockerDriver {
    if (host.kind === 'local' && engine?.dockerOnWindows)
      return (
        this.deps.windowsDocker?.() ??
        windowsDocker({ file: () => findDockerExe(process.env), openDockerDesktop: () => openDockerDesktop() })
      )
    return shellDocker(this.hostRunner(host, engine?.wslDistro), options)
  }

  /** Make sure the dialogs ssh asks through are listening before an interactive host script runs. */
  async readyToAsk(): Promise<void> {
    await this.askpass()
  }

  /** Save a container Studio has just started as a machine, under the id its labels carry. */
  addContainer(entry: SavedSshEnvironment & { container: NonNullable<SavedSshEnvironment['container']> }): void {
    this.saved = this.saved.filter((each) => each.id !== entry.id)
    this.saved.push(entry)
    this.persist()
  }

  /** What a container being made is doing now, in words; null once it is done. */
  setPreparing(id: string, words: string | null): void {
    if (words === null) this.preparing.delete(id)
    else this.preparing.set(id, words)
    this.changed()
  }

  /** Change a saved container's record. */
  updateContainer(id: string, patch: Partial<NonNullable<SavedSshEnvironment['container']>>): void {
    const entry = this.get(id)
    if (!entry?.container) return
    entry.container = { ...entry.container, ...patch }
    this.persist()
  }

  /**
   * Why the managed policy refuses a session with a machine or a container,
   * in words, or null when it allows one. A container on an SSH machine is
   * reached over ssh, so it needs both.
   */
  private policyRefusal(id: string): string | null {
    const saved = this.get(id)
    if (!saved) return null
    return (saved.container ? containerPolicyRefusal() : null) ?? this.sshRefusal(saved)
  }

  /** The same for ssh alone: null for a container on this computer, which is reached without it. */
  private sshRefusal(saved: SavedSshEnvironment): string | null {
    return saved.container?.host.kind === 'local' ? null : sshMachinesRefusal()
  }

  /** Where ssh goes for a machine. Every session asks here first, so none starts while the policy refuses. */
  private destinationOf(id: string): SshDestination {
    const refused = sshMachinesRefusal()
    if (refused) throw new Error(refused)
    const saved = this.get(id)
    const parsed = saved ? parseDestination(saved.destination) : null
    if (!parsed?.ok) throw new Error(copy.main.environments.ssh.sshEnvironments.thatSSHMachineIsNo)
    return parsed.destination
  }

  private ssh(): string {
    return findSshBinary({ override: this.deps.sshBinary ?? null })
  }

  /** Whether this build has the server that other machines and containers run. */
  hasServer(): boolean {
    return this.serverTree() !== null
  }

  /**
   * What a container image's server layer is built from: the pinned Node for
   * a Linux target, from the same cache an SSH machine's install uses, and
   * this build's server tree.
   */
  async serverPayload(
    target: RemoteNodeTarget,
    /** Who it is for, in a download's messages: where the image is built. */
    subject: string,
  ): Promise<{ node: NodeBinary; tree: { dir: string; digest: string } } | null> {
    const tree = this.serverTree()
    if (!tree) return null
    const node = await ensureNodeBinary(target, {
      cacheDir: join(this.deps.userDataDir, 'ssh-runtime'),
      subject,
      ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}),
    })
    return { node, tree }
  }

  /** This build's server tree and its payload digest, or null in a checkout that skipped the server build. */
  serverTree(): { dir: string; digest: string } | null {
    if (this.tree !== undefined) return this.tree
    const dir = wslServerTreeDir(this.deps)
    this.tree = dir ? { dir, digest: serverTreeDigest(dir) } : null
    return this.tree
  }

  private dataName(): string {
    return this.deps.isDefaultProfile && this.deps.app.channel === 'latest'
      ? 'data'
      : `data-${wslProfileId(this.deps.userDataDir)}`
  }

  private askpass(): Promise<AskpassBroker> {
    if (this.broker) return this.broker
    const broker = sshVersion(this.ssh()).then((version) => {
      // Before OpenSSH 8.4 a remote's question is not marked as the remote's.
      const remoteMarked = marksRemotePrompts(version)
      if (!remoteMarked)
        this.log(
          `${version || 'This ssh'} does not mark the questions a machine asks, so its passphrase and password questions are shown as ones BuildDog cannot vouch for.`,
        )
      return createAskpassBroker({
        ask: (request, signal) => this.ask(request, signal),
        remoteMarked: () => remoteMarked,
        log: this.log,
      }).then((ready) => (this.brokerReady = ready))
    })
    // A broker that could not start (no ssh found, its socket refused) is
    // tried again by the next connect, not refused for the rest of the run.
    broker.catch(() => {
      if (this.broker === broker) this.broker = null
    })
    this.broker = broker
    return broker
  }

  /** Show ssh's question in every window; the first answer wins, the others close. */
  private ask(
    request: AskpassRequest & { signIn?: SshPromptRequest['signIn'] },
    signal: AbortSignal,
  ): Promise<string | null> {
    const id = randomUUID()
    const shown: SshPromptRequest = {
      id,
      label: request.label,
      kind: request.kind,
      text: request.text,
      ...(request.hostKey ? { hostKey: request.hostKey } : {}),
      ...(request.unverified ? { unverified: true } : {}),
      ...(request.signIn ? { signIn: request.signIn } : {}),
      // A login waits on a person in a browser: as long as its code lasts.
      expiresAt: Date.now() + (request.signIn ? 15 * 60_000 : ASKPASS_TIMEOUT_MS),
    }
    return new Promise((resolve) => {
      const finish = (answer: string | null) => {
        if (!this.prompts.delete(id)) return
        this.deps.broadcast(SSH_ENV_CHANNELS.promptClosed, { id })
        resolve(answer)
      }
      this.prompts.set(id, { request: shown, resolve: finish })
      signal.addEventListener('abort', () => finish(null), { once: true })
      this.deps.broadcast(SSH_ENV_CHANNELS.prompt, shown)
    })
  }

  /** A window's answer to a prompt it was shown. Unknown ids (answered elsewhere, expired) are ignored. */
  answer(id: string, answer: string | null): void {
    this.prompts.get(id)?.resolve(typeof answer === 'string' ? answer : null)
  }

  private machine(id: string): SshEnvironment | null {
    const existing = this.machines.get(id)
    if (existing) return existing
    const saved = this.get(id)
    if (!saved) return null
    const machine: SshEnvironment = new SshEnvironment({
      id,
      label: () => this.get(id)?.label ?? saved.label,
      settings: () => {
        const entry = this.get(id)
        const settings = entry?.settings ?? DEFAULT_SSH_ENVIRONMENT_SETTINGS
        // A container whose image carries the server runs it from the image's folder.
        return entry?.container?.serverInImage ? { ...settings, installDir: SERVER_BASE } : settings
      },
      spawn: ({ interactive }) => {
        const entry = this.get(id) ?? saved
        // A container's exec channel is a step on its host: `docker exec -i … sh -s`.
        if (entry.container) {
          return this.docker(entry.container.host, entry.container, { interactive }).execChannel(
            entry.container.name,
            entry.container.context ?? null,
          )
        }
        return spawnSshSession({
          ssh: this.ssh(),
          destination: this.destinationOf(id),
          label: entry.label,
          interactive,
          askpass: this.brokerReady,
          configFile: this.deps.configFile ?? null,
        }) as unknown as SessionProcess
      },
      app: this.deps.app,
      dataName: this.dataName(),
      startedBy: this.deps.startedBy,
      serverTree: () => this.serverTree(),
      nodeBinary: (target) =>
        ensureNodeBinary(target, {
          cacheDir: join(this.deps.userDataDir, 'ssh-runtime'),
          subject: this.get(id)?.label ?? saved.label,
          ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}),
        }),
      onChange: () => this.changed(),
      onConnected: (connection) => {
        for (const listener of this.connectedListeners) {
          try {
            listener(connection)
          } catch (error) {
            this.log(`An SSH connection listener threw: ${errorMessage(error)}`)
          }
        }
      },
      onEnvironmentId: (environmentId) => {
        const entry = this.get(id)
        // Only an id a route can carry is written down: the record names the
        // Studio a removal of this machine takes with it.
        if (!entry || entry.environmentId === environmentId || !isEnvironmentId(environmentId)) return
        entry.environmentId = environmentId
        this.persist()
      },
      log: this.log,
    })
    this.machines.set(id, machine)
    return machine
  }

  list(): SshEnvironmentSummary[] {
    return this.saved.map((each) => {
      // One that is being stopped is shown as stopped at once, though its record waits for Docker.
      const saved =
        each.container && this.stopping.has(each.id)
          ? { ...each, container: { ...each.container, stopped: true } }
          : each
      const refused = this.sshRefusal(saved)
      if (refused)
        return {
          ...saved,
          state: 'idle',
          stateText: refused,
          working: false,
          action: null,
          server: null,
          protocol: null,
          notes: [],
          gh: null,
          notAllowed: true,
        }
      const view = this.machines.get(saved.id)?.summary()
      const preparing = this.preparing.get(saved.id)
      // A container being made says what it is doing; one whose making was cut short says so.
      if (preparing || (saved.container?.provisioning && !view))
        return {
          ...saved,
          state: preparing ? 'starting' : 'failed',
          stateText: preparing ?? copy.main.environments.ssh.sshEnvironments.itsMakingWasCutShort,
          working: Boolean(preparing),
          action: null,
          server: null,
          protocol: null,
          notes: [],
          gh: null,
        }
      return {
        ...saved,
        state: view?.state ?? 'idle',
        stateText: view?.stateText ?? copy.main.environments.ssh.sshEnvironments.notConnected,
        working: view?.working ?? false,
        action: view ? view.action : 'connect',
        server: view?.server ?? null,
        protocol: view?.protocol ?? null,
        notes: view?.notes ?? [],
        gh: view?.gh ?? null,
      }
    })
  }

  async suggestions(): Promise<string[]> {
    try {
      return configHostNames(await readFile(join(homedir(), '.ssh', 'config'), 'utf8'))
    } catch {
      return []
    }
  }

  async resolve(destination: string): Promise<SshResolveResult> {
    const parsed = parseDestination(destination)
    if (!parsed.ok) return parsed
    const resolved = await resolveDestination(this.ssh(), parsed.destination, {
      configFile: this.deps.configFile ?? null,
    })
    if (!resolved.ok) return resolved
    const notes: string[] = []
    if (resolved.resolved.strictHostKeyChecking === 'no' || resolved.resolved.strictHostKeyChecking === 'false')
      notes.push(copy.main.environments.ssh.sshEnvironments.yourSSHConfigTurnsHost)
    if (resolved.resolved.forwardAgent === 'yes')
      notes.push(copy.main.environments.ssh.sshEnvironments.yourSSHConfigForwardsYour)
    return {
      ok: true,
      destination: parsed.destination.display,
      resolved: {
        hostname: resolved.resolved.hostname,
        user: resolved.resolved.user,
        port: resolved.resolved.port,
        proxyJump: resolved.resolved.proxyJump,
        notes,
      },
    }
  }

  async add(input: { destination: string; label?: string }): Promise<SshEnvironmentResult & { id?: string }> {
    const refused = sshMachinesRefusal()
    if (refused) return { ok: false, message: refused }
    const resolved = await this.resolve(input.destination)
    if (!resolved.ok) return resolved
    if (this.saved.some((entry) => entry.destination === resolved.destination))
      return { ok: false, message: copy.main.environments.ssh.sshEnvironments.isAlreadyOneOfYour(resolved.destination) }
    const label = (input.label?.trim() || resolved.destination).slice(0, 80)
    const entry: SavedSshEnvironment = {
      id: randomBytes(8).toString('hex'),
      label,
      destination: resolved.destination,
      resolved: {
        hostname: resolved.resolved.hostname,
        user: resolved.resolved.user,
        port: resolved.resolved.port,
        proxyJump: resolved.resolved.proxyJump,
      },
      environmentId: null,
      settings: { ...DEFAULT_SSH_ENVIRONMENT_SETTINGS },
      addedAt: Date.now(),
    }
    this.saved.push(entry)
    this.persist()
    return { ok: true, id: entry.id }
  }

  update(id: string, patch: Partial<SshEnvironmentSettings> & { label?: string }): SshEnvironmentResult {
    const entry = this.get(id)
    if (!entry) return { ok: false, message: copy.main.environments.ssh.sshEnvironments.thatSSHMachineIsNo2 }
    if (patch.installDir !== undefined && patch.installDir !== null && !/^\/[A-Za-z0-9._/-]+$/u.test(patch.installDir))
      return {
        ok: false,
        message: copy.main.environments.ssh.sshEnvironments.theInstallDirectoryMustBe,
      }
    if (patch.label !== undefined) entry.label = patch.label.trim().slice(0, 80) || entry.label
    const { label: _label, ...settings } = patch
    entry.settings = { ...entry.settings, ...settings }
    this.persist()
    return { ok: true }
  }

  async connect(id: string): Promise<SshEnvironmentResult> {
    const machine = this.machine(id)
    if (!machine) return { ok: false, message: copy.main.environments.ssh.sshEnvironments.thatSSHMachineIsNo2 }
    const refused = this.policyRefusal(id)
    if (refused) return { ok: false, message: refused }
    // The long-lived agents' container is woken by their computer alone, which checks the switch and the image first.
    if (this.stopped(id) && isResidentsContainer(this.get(id)))
      return { ok: false, message: copy.main.environments.container.residentsComputer.asleep }
    await this.stopping.get(id)
    // The person asked for it: a chat's container that was stopped is started again.
    if (this.stopped(id)) this.updateContainer(id, { stopped: false })
    return this.asked(() => machine.connect({ interactive: true }))
  }

  /** What the person asked of a machine: ssh may ask them things, so the broker listens first. */
  private async asked(act: () => Promise<unknown>): Promise<SshEnvironmentResult> {
    try {
      await this.askpass()
      await act()
      return { ok: true }
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
  }

  disconnect(id: string): SshEnvironmentResult {
    this.machines.get(id)?.disconnect()
    return { ok: true }
  }

  /** Let a machine's session go, as `disconnect` does, but leave it free to be connected again in the background. */
  rest(id: string): void {
    this.machines.get(id)?.rest()
  }

  async stopServer(id: string): Promise<SshEnvironmentResult> {
    const machine = this.machine(id)
    if (!machine) return { ok: false, message: copy.main.environments.ssh.sshEnvironments.thatSSHMachineIsNo2 }
    const refused = this.policyRefusal(id)
    if (refused) return { ok: false, message: refused }
    return this.asked(() => machine.stopServer())
  }

  /** The person said yes to updating an older server started outside this app (decision R31). */
  async upgradeServer(id: string): Promise<SshEnvironmentResult> {
    const machine = this.machine(id)
    if (!machine) return { ok: false, message: copy.main.environments.ssh.sshEnvironments.thatSSHMachineIsNo2 }
    const refused = this.policyRefusal(id)
    if (refused) return { ok: false, message: refused }
    return this.asked(() => machine.upgradeOnce())
  }

  /**
   * A stream on a machine's relay for the desktop's server out of process
   * (`purpose` as the front door names it), connecting in the background
   * first when it must.
   */
  async openStream(key: string, purpose: 'studio' | 'ws'): Promise<{ stream: Duplex; label: string }> {
    const machine = this.machineFor(key)
    const id = key.startsWith('ssh:') ? key.slice(4) : key
    const refused = this.policyRefusal(id)
    if (refused) throw new Error(refused)
    if (this.stopped(id)) throw new Error(copy.main.environments.ssh.sshEnvironments.thisChatsContainerIsStopped)
    const connection = await machine.connect({ interactive: false })
    return { stream: await connection.open(purpose), label: connection.label }
  }

  /**
   * Main's owner connection to a machine, connected in the background (never
   * a prompt) when it must, holding a capability its server must serve; or
   * why not, in the client runtime's codes.
   */
  private async ownerOf(
    id: string,
    capability: StudioCapability | null,
  ): Promise<
    | { ok: true; saved: SavedSshEnvironment; connection: SshServerConnection }
    | { ok: false; code: string; message: string }
  > {
    const words = copy.main.environments.ssh.sshEnvironments
    const refused = (code: string, message: string) => ({ ok: false as const, code, message })
    const saved = this.get(id)
    if (!saved) return refused('unknown_route', words.thatSSHMachineIsNo)
    const notAllowed = this.policyRefusal(id)
    if (notAllowed) return refused('unavailable', notAllowed)
    if (this.stopped(id)) return refused('unavailable', words.thisChatsContainerIsStopped)
    if (!this.connection(id) && !(await this.connectQuietly(id, 20_000)))
      return refused('unavailable', words.isNotConnectedConnectIt(saved.label))
    const connection = this.connection(id)
    if (!connection) return refused('unavailable', words.isNotConnected(saved.label))
    if (capability && !connection.owner.supports(capability))
      return refused('outdated', words.theBuildDogServerOnIs(saved.label))
    return { ok: true, saved, connection }
  }

  /**
   * Main's own client of a machine's Studio (its owner connection), for the
   * desktop's callers that act on a chat there as a client of that machine:
   * the gateway's tools and modules. Connected in the background
   * when it must; refused in words when it cannot be, or when its server does
   * not serve `capability`.
   */
  async ownerClient(
    id: string,
    capability: StudioCapability | null = null,
  ): Promise<{ ok: true; client: StudioClient; label: string } | { ok: false; code: string; message: string }> {
    const owner = await this.ownerOf(id, capability)
    return owner.ok ? { ok: true, client: owner.connection.owner, label: owner.saved.label } : owner
  }

  /**
   * A ticket for one connection of a window to the machine's Studio:
   * minted by that server's own window listener,
   * asked for over main's owner connection, and answered with this computer's
   * loopback route to it in place of the machine's own port. The window's key
   * is kept, so the machine is told when that document goes (`revokeWindow`).
   */
  async windowTicket(
    id: string,
    request: { windowKey: string; origin: string },
  ): Promise<{ ok: true; url: string; token: string } | { ok: false; code: string; message: string }> {
    const owner = await this.ownerOf(id, STUDIO_WINDOW_TICKETS_CAPABILITY)
    if (!owner.ok) return owner
    try {
      const minted = await owner.connection.owner.request('environment.windowTicket', request)
      const port = await this.routeFor(id).port()
      let machines = this.windowMachines.get(request.windowKey)
      if (!machines) this.windowMachines.set(request.windowKey, (machines = new Set()))
      machines.add(id)
      return { ok: true, url: `ws://127.0.0.1:${port}${minted.path}`, token: minted.token }
    } catch (error) {
      return {
        ok: false,
        code: 'unavailable',
        message: copy.main.environments.ssh.sshEnvironments.didNotGiveThisWindow(
          owner.saved.label,
          errorMessage(error),
        ),
      }
    }
  }

  /**
   * A window's document has gone (closed, reloaded, crashed): every machine
   * it was given a ticket for voids its unspent tickets and ends its
   * connections. Best effort: a machine not connected now holds none of its
   * connections, and its tickets lapse in thirty seconds.
   */
  revokeWindow(windowKey: string): void {
    const machines = this.windowMachines.get(windowKey)
    this.windowMachines.delete(windowKey)
    for (const id of machines ?? []) {
      const connection = this.connection(id)
      if (!connection?.owner.supports(STUDIO_WINDOW_TICKETS_CAPABILITY)) continue
      void connection.owner
        .request('environment.revokeWindow', { windowKey })
        .catch((error: unknown) =>
          this.log(`A closed window's connections to ${connection.label} were not ended there: ${errorMessage(error)}`),
        )
    }
  }

  /** The machine's loopback route: each socket onto a fresh `ws` stream of the session up now. */
  private routeFor(id: string): LoopbackRoute {
    let route = this.routes.get(id)
    if (!route) {
      route = createLoopbackRoute({
        open: async () => {
          const connection = this.connection(id)
          if (!connection)
            throw new Error(copy.main.environments.ssh.sshEnvironments.machineIsNotConnected(this.get(id)?.label))
          return connection.open('ws')
        },
        log: this.log,
      })
      this.routes.set(id, route)
    }
    return route
  }

  /**
   * Sign a chat's CLI in on the machine, with no terminal (decision R34):
   * the login runs on the machine, its link and code are shown in a dialog,
   * a pasted code goes back. A CLI with no such flow is answered with the
   * command to run once over the person's own SSH session.
   */
  async signIn(id: string, providerId: string): Promise<SshEnvironmentResult> {
    const saved = this.get(id)
    if (!saved) return { ok: false, message: copy.main.environments.ssh.sshEnvironments.thatSSHMachineIsNo }
    const cli = signInCli(providerId)
    if (!cli) return { ok: false, message: copy.main.environments.ssh.sshEnvironments.thisChatHasNoCLI }
    const over = signInOverSsh(cli, saved)
    if (!SIGN_IN_FLOWS[cli]) return { ok: false, message: over }
    // A chat's container that rests is started for the sign-in: it is not listed in Settings to connect there.
    if (this.stopped(id)) {
      const started = await this.startChatContainer(id)
      if (!started.ok) return started
    }
    const reached = await this.ownerOf(id, null)
    if (!reached.ok) return { ok: false, message: reached.message }
    try {
      await this.askpass()
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
    const owner = reached.connection.owner
    if (!owner.supports(STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY))
      return {
        ok: false,
        message: copy.main.environments.ssh.sshEnvironments.theBuildDogServerOnCannot(saved.label, over),
      }
    // Each step under its own command id, so a step is carried out once.
    const step = (): string => randomUUID()
    const started = await owner.request('providers.signInStart', { commandId: step(), providerId })
    if (!started.ok) return { ok: false, message: `${started.message} ${over}` }
    const cancel = () =>
      owner.request('providers.signInCancel', { commandId: step(), id: started.id }).catch(() => undefined)
    const finished = new AbortController()
    const waiting = owner
      .request('providers.signInWait', { commandId: step(), id: started.id })
      .then(
        (done) => done,
        (error: unknown) => ({
          ok: false as const,
          message: copy.main.environments.ssh.sshEnvironments.theConnectionToWasLost(
            saved.label,
            error instanceof Error ? error.message : '',
          ),
        }),
      )
      .finally(() => finished.abort())
    const answer = await this.ask(
      {
        kind: 'sign-in',
        label: saved.label,
        text: copy.main.environments.ssh.sshEnvironments.signInToOn(SIGN_IN_FLOWS[cli]!.name, saved.label),
        signIn: { cli, url: started.url, code: started.code, paste: started.paste },
      },
      finished.signal,
    )
    if (finished.signal.aborted) return waiting
    if (answer === null || (started.paste && !answer.trim())) {
      await cancel()
      return {
        ok: false,
        message:
          answer === null
            ? copy.main.environments.ssh.sshEnvironments.signInCancelled
            : copy.main.environments.ssh.sshEnvironments.noCodeWasPastedSo,
      }
    }
    if (started.paste) {
      const pasted = await owner
        .request('providers.signInPaste', { commandId: step(), id: started.id, code: answer })
        .catch(() => ({ ok: false }))
      if (!pasted.ok) {
        await cancel()
        return { ok: false, message: copy.main.environments.ssh.sshEnvironments.thatCodeCouldNotBe }
      }
    }
    return waiting
  }

  /** The keys of the machines connected now. */
  connectedKeys(): string[] {
    return [...this.machines.values()].filter((machine) => machine.current()).map((machine) => machine.key)
  }

  /** A machine's live connection, or null; never connects. */
  connection(id: string): SshServerConnection | null {
    return this.machines.get(id)?.current() ?? null
  }

  /** Bring a machine up in the background (no prompt); true once it is, false after `ms` or on failure. */
  async connectQuietly(id: string, ms: number): Promise<boolean> {
    const machine = this.machine(id)
    if (!machine) return false
    // A chat's container stopped while its chat rests: nothing in the background starts it.
    if (this.stopped(id)) return false
    if (this.policyRefusal(id)) return false
    // The agents' computer is listed before Docker has made it, and a window asks for each machine that is listed.
    if (isResidentsContainer(this.get(id)) && this.get(id)?.container?.provisioning) return false
    if (machine.current()) return true
    const timer = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms).unref?.())
    return Promise.race([
      machine.connect({ interactive: false }).then(
        () => true,
        () => false,
      ),
      timer,
    ])
  }

  async forget(
    id: string,
    options: {
      stopServer?: boolean
      clearBrowsingData?: boolean
      /**
       * The containers Studio made on this machine: by default the machine is
       * not forgotten while it has any (they would be stranded: each is
       * deleted first, as a container is, after its unpushed work is shown);
       * `forget-records` drops only their records here (for a machine that is
       * gone), leaving them on it.
       */
      containers?: 'refuse' | 'forget-records'
      /**
       * A container: drop only its record, leaving whatever Docker has (Docker
       * gone, or the machine it ran on gone). Nothing on its host is touched.
       */
      recordOnly?: boolean
      /** Asked by the long-lived agents' own computer, which alone may drop its container's record. */
      residents?: boolean
    } = {},
  ): Promise<SshEnvironmentResult & { containers?: string[] }> {
    const machine = this.machines.get(id)
    const saved = this.get(id)
    // What every long-lived agent has is in it, so no other way to forget a machine reaches it.
    if (isResidentsContainer(saved) && !options.residents)
      return { ok: false, message: copy.main.environments.container.residentsComputer.notDeletedHere }
    if (saved?.container && options.recordOnly) {
      this.dropRecord(id)
      await this.deps.onForget?.(saved, { clearBrowsingData: options.clearBrowsingData === true })
      return { ok: true }
    }
    const hosted = saved && !saved.container ? this.containersOn(id) : []
    if (hosted.length > 0) {
      if (options.containers !== 'forget-records')
        return {
          ok: false,
          containers: hosted.map((entry) => entry.id),
          message: copy.main.environments.ssh.sshEnvironments.hasContainersBuildDogMade(
            saved!.label,
            hosted.map((entry) => entry.label),
          ),
        }
      for (const entry of hosted) this.dropRecord(entry.id)
    }
    if (saved?.container) {
      // Docker is asked over ssh for one on an SSH machine. Its record alone can still go (`recordOnly`).
      const refused = this.sshRefusal(saved)
      if (refused) return { ok: false, message: refused }
      // A container Studio made goes with its record: Docker removes it, and
      // only when it carries Studio's label (container-scripts.ts). Docker
      // not answering keeps the record, so the container is not lost track of.
      machine?.disconnect()
      if (saved.container.host.kind === 'ssh') await this.askpass().catch(() => undefined)
      const where = this.hostWords(saved.container.host)
      const removed = await this.docker(saved.container.host, saved.container, {
        interactive: saved.container.host.kind === 'ssh',
      })
        .remove(saved.container.name, saved.container.context ?? null, { timeoutMs: 120_000 })
        .catch((error: unknown) => ({
          removed: null,
          timedOut: false,
          said: errorMessage(error),
        }))
      const outcome = removalOutcome(removed, saved.container.name, where)
      if (!outcome.ok) return outcome
    } else if (options.stopServer) {
      const stopped = await this.stopServer(id)
      if (!stopped.ok) return stopped
    }
    this.dropRecord(id)
    if (saved) await this.deps.onForget?.(saved, { clearBrowsingData: options.clearBrowsingData === true })
    return { ok: true }
  }

  /** Whether a chat's container is stopped while its chat rests, or being stopped now. */
  private stopped(id: string): boolean {
    return this.get(id)?.container?.stopped === true || this.stopping.has(id)
  }

  /**
   * Stop a chat's container while its chat is idle or settled: its session is
   * let go and Docker stops it. Nothing in the background starts it again
   * meanwhile, and it is marked stopped once Docker says that it is. Its files
   * stay.
   */
  async stopChatContainer(id: string): Promise<SshEnvironmentResult> {
    if (!this.get(id)?.container?.chat)
      return { ok: false, message: copy.main.environments.container.containerMachines.thatContainerIsNoLonger }
    const refused = this.policyRefusal(id)
    if (refused) return { ok: false, message: refused }
    return this.stopContainer(id)
  }

  /** Stop the long-lived agents' container, whatever the policy says now: one that it turned off is stopped too. */
  async stopResidentsContainer(id: string): Promise<SshEnvironmentResult> {
    if (!isResidentsContainer(this.get(id)))
      return { ok: false, message: copy.main.environments.container.containerMachines.thatContainerIsNoLonger }
    return this.stopContainer(id)
  }

  /**
   * Stop a container that BuildDog made because the managed policy turned
   * containers off. It is not marked stopped: the policy itself keeps it from
   * being started, and once the policy allows containers again it is connected
   * and started as it was before.
   */
  async stopForPolicy(id: string): Promise<SshEnvironmentResult> {
    const saved = this.get(id)
    // Docker is asked over ssh for one on an SSH machine, which the policy may refuse as well.
    const refused = saved ? this.sshRefusal(saved) : null
    if (refused) return { ok: false, message: refused }
    return this.stopContainer(id, { mark: false })
  }

  /** Ask Docker to stop a container, and mark it stopped once it is. Calls made at once share one answer. */
  private stopContainer(id: string, options = { mark: true }): Promise<SshEnvironmentResult> {
    const running = this.stopping.get(id)
    if (running) return running
    const stopping = this.askToStop(id, options.mark).finally(() => {
      this.stopping.delete(id)
      this.changed()
    })
    this.stopping.set(id, stopping)
    this.changed()
    return stopping
  }

  private async askToStop(id: string, mark: boolean): Promise<SshEnvironmentResult> {
    const saved = this.get(id)
    if (!saved?.container)
      return { ok: false, message: copy.main.environments.container.containerMachines.thatContainerIsNoLonger }
    const where = this.hostWords(saved.container.host)
    // Its chat was used since the stop was decided, so it is left to start.
    if (this.starting.has(id))
      return { ok: false, message: copy.main.environments.ssh.sshEnvironments.theContainerWasNotStopped(where, '') }
    this.machines.get(id)?.rest()
    // In the background: an SSH machine that would ask a question is left as it is.
    const result = await this.docker(saved.container.host, saved.container, { interactive: false })
      .stop(saved.container.name, saved.container.context ?? null, { timeoutMs: 60_000 })
      .catch((error: unknown) => ({ stopped: null, said: errorMessage(error) }))
    const said = result.stopped
    if (said === 'yes' || said === 'absent') {
      if (mark) this.updateContainer(id, { stopped: true })
      return { ok: true }
    }
    const last = result.said
    this.log(`The container ${saved.container.name} on ${where} was not stopped (${said ?? 'no answer'}): ${last}`)
    return { ok: false, message: copy.main.environments.ssh.sshEnvironments.theContainerWasNotStopped(where, last) }
  }

  /**
   * Start a chat's container again because its chat is used: no longer
   * stopped, and connected, which starts it (the exec channel's `docker
   * start`). Answered once its server answers, or with why not.
   */
  async startChatContainer(id: string, ms = 120_000): Promise<SshEnvironmentResult> {
    if (!this.get(id)?.container?.chat)
      return { ok: false, message: copy.main.environments.container.containerMachines.thatContainerIsNoLonger }
    return this.startContainer(id, ms)
  }

  /** Start the long-lived agents' container, as a chat's is started. */
  async startResidentsContainer(id: string, ms = 120_000): Promise<SshEnvironmentResult> {
    if (!isResidentsContainer(this.get(id)))
      return { ok: false, message: copy.main.environments.container.containerMachines.thatContainerIsNoLonger }
    // A connect that failed before, such as while Docker was off, holds a machine. This asks Docker again.
    if (!this.connection(id)) this.rest(id)
    const started = await this.startContainer(id, ms)
    if (started.ok) return started
    const said = this.machines.get(id)?.summary().stateText ?? ''
    return { ok: false, message: copy.main.environments.container.residentsComputer.didNotStart(said) }
  }

  private async startContainer(id: string, ms: number): Promise<SshEnvironmentResult> {
    const refused = this.policyRefusal(id)
    if (refused) return { ok: false, message: refused }
    await this.stopping.get(id)
    if (this.stopped(id)) this.updateContainer(id, { stopped: false })
    if (this.connection(id)) return { ok: true }
    this.starting.add(id)
    this.changed()
    try {
      if (await this.connectQuietly(id, ms)) return { ok: true }
      const view = this.machines.get(id)?.summary()
      return {
        ok: false,
        message: copy.main.environments.ssh.sshEnvironments.theContainerDidNotStartAgain(view?.stateText ?? ''),
      }
    } finally {
      this.starting.delete(id)
      this.changed()
    }
  }

  /** Whether a chat's container is being started again now. */
  isStarting(id: string): boolean {
    return this.starting.has(id)
  }

  private hostWords(host: ContainerHost): string {
    return host.kind === 'local'
      ? copy.main.environments.ssh.sshEnvironments.thisComputer
      : (this.get(host.machine)?.label ?? copy.main.environments.ssh.sshEnvironments.itsMachine)
  }

  /** The saved containers whose host is the SSH machine `id`. */
  containersOn(id: string): SavedSshEnvironment[] {
    return this.saved.filter((entry) => entry.container?.host.kind === 'ssh' && entry.container.host.machine === id)
  }

  /** Forget a record without touching anything on its machine (a container on a machine that is gone). */
  private dropRecord(id: string): void {
    const saved = this.saved.find((entry) => entry.id === id)
    this.machines.get(id)?.disconnect()
    this.machines.delete(id)
    void this.routes.get(id)?.close()
    this.routes.delete(id)
    this.saved = this.saved.filter((entry) => entry.id !== id)
    this.persist()
    if (!saved) return
    try {
      this.deps.onRemoved?.(saved)
    } catch (error) {
      this.deps.log?.(`Could not announce that ${saved.label} was removed: ${String(error)}`)
    }
  }

  async diagnostics(id: string): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
    const saved = this.get(id)
    if (!saved) return { ok: false, message: copy.main.environments.ssh.sshEnvironments.thatSSHMachineIsNo2 }
    // What the SSH config says about the machine that this app leaves as it
    // is (host key checking off, the agent forwarded), asked of `ssh -G` again
    // here, since adding a machine no longer shows it.
    const config = saved.container
      ? []
      : await this.resolve(saved.destination).then(
          (resolved) => (resolved.ok ? resolved.resolved.notes : []),
          () => [],
        )
    const view = this.machines.get(id)?.summary()
    const probe = view?.diagnostics.probe ?? null
    const install = view?.diagnostics.install ?? null
    const lines = [
      copy.main.environments.ssh.sshEnvironments.machine(saved.label, saved.destination),
      `ssh: ${this.ssh()}`,
      saved.resolved
        ? copy.main.environments.ssh.sshEnvironments.diagnosticsResolved(
            saved.resolved.user,
            saved.resolved.hostname,
            saved.resolved.port,
            saved.resolved.proxyJump,
          )
        : copy.main.environments.ssh.sshEnvironments.resolvedNotYet,
      copy.main.environments.ssh.sshEnvironments.diagnosticsState(
        view?.stateText ?? copy.main.environments.ssh.sshEnvironments.notConnected,
      ),
      view?.server
        ? copy.main.environments.ssh.sshEnvironments.server(view.server.version, view.server.origin)
        : copy.main.environments.ssh.sshEnvironments.serverNoneReached,
      probe
        ? copy.main.environments.ssh.sshEnvironments.diagnosticsMachineProbe(
            probe.os,
            probe.machine,
            probe.libc,
            probe.base,
            probe.exec,
            probe.freeKb,
            probe.fstype,
          )
        : copy.main.environments.ssh.sshEnvironments.machineNotProbedYet,
      ...(view?.notes ?? []),
      ...(config.length > 0 ? [copy.main.environments.ssh.sshEnvironments.sshConfigSays, ...config] : []),
      ...(install ? [copy.main.environments.ssh.sshEnvironments.lastInstall(install.version, install.megabytes)] : []),
      ...(view?.diagnostics.steps.length
        ? [
            copy.main.environments.ssh.sshEnvironments.lastBootstrap(
              view.diagnostics.steps
                .map((step) => copy.main.environments.ssh.sshEnvironments.bootstrapStep(step.step, step.ms))
                .join(', '),
            ),
          ]
        : []),
      ...(view?.diagnostics.noise.trim()
        ? [copy.main.environments.ssh.sshEnvironments.printedBeforeBuildDogsFirstLine, view.diagnostics.noise.trim()]
        : []),
      ...(view?.diagnostics.stderr.trim()
        ? [copy.main.environments.ssh.sshEnvironments.sshSaid, view.diagnostics.stderr.trim()]
        : []),
    ]
    return { ok: true, text: redactDiagnostics(lines.join('\n'), probe?.user || null) }
  }

  /** The computer woke or its network changed: every live session is checked, every reconnecting one tries now. */
  wake(): void {
    for (const machine of this.machines.values()) machine.wake()
  }

  /** At quit: let every session go. The managed servers keep running (decision R32). */
  shutdown(): void {
    for (const machine of this.machines.values()) machine.disconnect()
    for (const route of this.routes.values()) void route.close()
    this.routes.clear()
    for (const prompt of this.prompts.values()) prompt.resolve(null)
    void this.broker?.then(
      (broker) => broker.close(),
      () => undefined,
    )
  }
}
