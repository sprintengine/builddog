import { STUDIO_PRODUCT_NAME } from '../../../shared/product-identity'
import { copy } from '../../../shared/copy'
import { randomBytes } from 'node:crypto'
import type { Duplex } from 'node:stream'

import { FRONT_DOOR_TIMED_OUT, type MuxEndpoint } from '../../../../resources/wsl-server/relay-mux.mjs'
import { commitFailure } from '../../hosts/remote-install'
import { remoteNodeDigests, type RemoteNodeTarget } from '../../hosts/wsl-node-runtime'
import { lineTransport, readTicket } from '../../../server/wsl/studio-door'
import { policyInForce } from '../../../server/policy/machine-policy'
import type {
  SshEnvironmentSettings,
  SshEnvironmentState,
  SshEnvironmentSummary,
  SshMachineGh,
} from '../../../shared/ssh-environments'
import type { StudioProtocolWindow } from '../../../../packages/studio-protocol/src/public'
import type { RelayReady } from './relay-client'
import { classifySshFailure, type SshFailure } from './ssh-command'
import {
  assessProbe,
  buildConnectScript,
  locateServer,
  recordWindow,
  otherHostHolding,
  parseProbe,
  spaceFor,
  type Probe,
} from './ssh-connect-script'
import { buildInstallArchive, serverTreeCarriesPty, terminalsNote } from './ssh-install'
import { RemoteSession, SessionClosedError, type SessionProcess } from './ssh-session'
import {
  connect,
  ConnectionSupervisor,
  ConnectTimeoutError,
  type ConnectionAttempt,
  type ConnectionState,
  type StudioClient,
} from '../../../../packages/client-runtime/src/public'

// One SSH machine's connection, in main (phase 8 spec, 5.6). Serialised: a
// second `connect` while a bootstrap runs waits for it. The one exception is
// the person's Connect over a quiet background try (a machine shown
// Disconnected), which runs in BatchMode and cannot prompt: that try is
// dropped, and its ssh killed, for an interactive one.
//
//   idle ─connect─► connecting ─► probing ─┬─► installing ─► (a new session) probing
//                     │ asking (a dialog)   ├─► unsupported (musl, old glibc, Windows, noexec)
//                     └─► failed            ├─► starting | upgrading | (attach) ─► connected
//                                           └─► version-blocked
//   connected ─lost─► reconnecting (BatchMode, backoff 1 → 30 s) ─► connected
//                        │ a prompt would be needed: needs-sign-in (Sign in)
//                        └ ten minutes of trying: disconnected ("last reached …"),
//                          still tried every five minutes, and at once on a wake
//
// When to try, how long to wait and what a wake does are the connection
// supervisor's (packages/client-runtime/src/connection), the same rules every other
// reconnecting connection in the app follows; this class is the bootstrap it
// runs for each attempt and the words the machine's row says.
//
// The person's own click connects interactively (ssh may ask through the
// askpass dialogs); every background reconnect runs with BatchMode, and stops
// at `needs-sign-in` rather than raise a dialog over whatever they are doing.
//
// The managed server's life is not the connection's (decision R32): losing
// the session leaves it running, and its idle rule ends it when nobody comes
// back. Sleep, wake and a network change ask the session to answer at once
// instead of waiting out the keepalive on a dead socket: one that answers is
// kept, one that does not is restarted. A wake also lets a machine shown
// Disconnected try at once, since the network it was waiting for may be back.
//
// Liveness is the server's, not the session's: ssh's keepalive only says the
// path to the machine is up, and a server that died (or hangs) under a live
// session would read Connected over a dead connection. So main holds an owner
// connection to the server itself (the `studio` door, the Studio protocol),
// and the machine is lost when that connection or the chats' wire closes,
// session up or not, or when the server leaves a `server.ping` unanswered:
// one is asked after `pingMs` with nothing heard, and the connection is given
// up when `pingMs` more pass in silence. A lost machine is reconnected the way
// a dropped session is (a new session in BatchMode, probe, start or attach),
// which starts a server that is gone.

export type SshServerConnection = {
  /** The router's key for this machine: `ssh:<saved id>`. */
  key: string
  id: string
  label: string
  /**
   * Main's own connection to the machine's server, as its owner (the `studio`
   * door): what says the server is alive, whatever the SSH session says.
   */
  owner: StudioClient
  environmentId: string | null
  serverVersion: string | null
  /** A fresh, admitted Studio-server connection for `purpose`, over the same session. */
  open(purpose: 'studio' | 'ws'): Promise<Duplex>
  /** A TCP connection made from the machine (the pane's traffic, spec 6.8). */
  openTcp(host: string, port: number): Promise<Duplex>
}

export type SshEnvironmentDeps = {
  id: string
  label(): string
  settings(): SshEnvironmentSettings
  /** Spawn `ssh … -- <destination> sh -s`; `interactive` gets an askpass token, a background one BatchMode. */
  spawn(options: { interactive: boolean }): SessionProcess
  app: { version: string; channel: 'latest' | 'nightly' }
  /** `data`, or `data-<profile>` for a desktop on another profile. */
  dataName: string
  /** "Studio on dev-macbook-air", for the remote's record. */
  startedBy: string
  serverTree(): { dir: string; digest: string } | null
  nodeBinary(target: RemoteNodeTarget): Promise<{ binary: Buffer }>
  onChange(): void
  onConnected?(connection: SshServerConnection): void
  /** The server's environment id, once reached (the pane's partition is keyed by it). */
  onEnvironmentId?(environmentId: string): void
  log?(message: string): void
  now?(): number
  sleep?(ms: number): Promise<void>
  timing?: Partial<typeof DEFAULT_TIMING>
  /** The desktop's managed policy, which goes to every server that it starts; this desktop's own when not given. */
  policy?(): { document: unknown; fingerprint: string } | null
}

export const DEFAULT_TIMING = {
  /** ConnectTimeout plus the time a person may take in the dialogs. */
  probeInteractiveMs: 20_000 + 3 * 60_000,
  probeBackgroundMs: 45_000,
  installMs: 15 * 60_000,
  startMs: 90_000,
  upgradeMs: 150_000,
  relayMs: 15_000,
  handshakeMs: 15_000,
  /** A reconnect's waits: jittered, doubling from the base to the cap. */
  backoff: { baseMs: 1_000, maxMs: 30_000 },
  /** Trying this long (awake), a machine is shown Disconnected. It keeps trying. */
  giveUpMs: 10 * 60_000,
  /** The wait between tries once a machine is shown Disconnected. */
  disconnectedRetryMs: 5 * 60_000,
  /** How long a wake waits for a connected session to answer before calling it dead. */
  livenessMs: 10_000,
  /**
   * The server's own liveness: after this long with nothing heard on main's
   * owner connection, a `server.ping`; this long again unanswered, the server is
   * taken for lost even while the SSH session stays up.
   */
  pingMs: 10_000,
  /** The backstop on one whole bootstrap; every step inside it has a shorter deadline of its own. */
  bootstrapMs: 45 * 60_000,
}

const IDLE_MS = 5 * 60_000

export type SshEnvironmentView = {
  state: SshEnvironmentState
  stateText: string
  working: boolean
  action: SshEnvironmentSummary['action']
  server: { version: string; origin: string; startedBy: string | null } | null
  /** The server's protocol window as its record last said, for the environment list's compatibility; null before one. */
  protocol: StudioProtocolWindow | null
  notes: string[]
  /** The machine's GitHub CLI as the last probe found it, with the OS it runs; null before one. */
  gh: SshMachineGh | null
  /** The last bootstrap's steps and what ssh said, for Settings › Diagnostics. */
  diagnostics: {
    noise: string
    stderr: string
    steps: Array<{ step: string; ms: number }>
    probe: Probe | null
    /** What the last install sent: the server's version and the archive's size, which the state line leaves out. */
    install?: { version: string; megabytes: number }
  }
}

class StepError extends Error {
  constructor(
    readonly state: SshEnvironmentState,
    message: string,
    readonly failure?: SshFailure,
    readonly offerUpgrade = false,
    /** The update to this app's version failed before: what is offered is its Retry. */
    readonly retryUpdate = false,
  ) {
    super(message)
  }
}

/** The handshake heard nothing back from the server it reached within its deadline. */
class NoAnswerError extends StepError {}

/**
 * The server the probe found running (an attach) did not answer the
 * handshake: alive, but hung or deadlocked. Reconnecting attaches to it again
 * and cannot replace it, so the words say what will: stopping it there.
 */
class ServerNotAnsweringError extends StepError {
  constructor(label: string) {
    super('failed', serverNotAnsweringWords(label))
  }
}

export function serverNotAnsweringWords(label: string): string {
  return copy.main.environments.ssh.sshEnvironment.theBuildDogServerOnIs2(label)
}

/** Any failure as a step's: what the bootstrap threw, or a loss's reason, in words. */
/**
 * A server under another policy that this desktop has already replaced once
 * (`restartedForPolicy`). It waits for the person: trying again in the
 * background would find the same server.
 */
class PolicyRestartRefused extends StepError {}

function asStep(error: unknown): StepError {
  return error instanceof StepError ? error : new StepError('failed', messageOf(error))
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? '')
}

function minutesAgo(ms: number): string {
  return copy.main.environments.ssh.sshEnvironment.minutesAgo(Math.round(ms / 60_000))
}

/**
 * States a background connect is refused in: each needs the person (a
 * prompt, a server to update, a machine to fix) or followed a failure the
 * person saw. Connect in Settings tries again. Disconnected is among them
 * although the machine is still tried every few minutes: a chat polling a
 * machine that has been away for ten minutes should hear so at once rather
 * than wait out the next try.
 */
const HELD_STATES: ReadonlySet<SshEnvironmentState> = new Set([
  'failed',
  'needs-sign-in',
  'disconnected',
  'version-blocked',
  'unsupported',
])

type BootstrapHint = { interactive: boolean }

/** A connected session as the supervisor holds it: the connection, and what carries it. */
type LiveSession = {
  connection: SshServerConnection
  endpoint: MuxEndpoint
  session: RemoteSession
  server: NonNullable<RelayReady['server']>
  /** Let go already: a loss heard after that is the same loss. */
  released?: boolean
}

export class SshEnvironment {
  private view: SshEnvironmentView = {
    state: 'idle',
    stateText: copy.main.environments.ssh.sshEnvironment.notConnected,
    working: false,
    action: 'connect',
    server: null,
    protocol: null,
    notes: [],
    gh: null,
    diagnostics: { noise: '', stderr: '', steps: [], probe: null },
  }
  /** Owns the session's life: when to try, how long to wait, what a wake does, when to stop. */
  private readonly supervisor: ConnectionSupervisor<LiveSession, BootstrapHint>
  /** The bootstrap under way when it is a quiet background try, which the person's Connect replaces. */
  private quietAttempt: ConnectionAttempt<LiveSession, BootstrapHint> | null = null
  /** The session the supervisor last said was up, so its arrival is announced once. */
  private announced: LiveSession | null = null
  private lastReachedAt: number | null = null
  /** Whether the failure that put the machine on hold ended a reconnect (its words differ). */
  private heldWhileReconnecting = false
  /**
   * The words for a server the probe found running that did not answer, until
   * it answers or a start replaces it: every try after says them, since each
   * attaches to the same server.
   */
  private notAnswering: string | null = null
  /** Stop server, while it runs: a connect asked for meanwhile joins it rather than start the server under it. */
  private stopping: Promise<never> | null = null
  private upgradeAsked = false
  /**
   * Whether this desktop has already started the machine's server again
   * because it ran under another policy. Another desktop with a different
   * policy that shares the server would do the same, and each would replace
   * the other's server on every reconnect. So only the first such restart, or
   * one on a connect that the person asked for, goes ahead.
   */
  private restartedForPolicy = false
  /**
   * The person disconnected the machine or stopped its server: nothing in the
   * background (a chat, the explorer, a pane) connects again until they
   * connect in Settings, or it would undo what they just did.
   */
  private heldByPerson = false
  private readonly timing: typeof DEFAULT_TIMING
  private readonly now: () => number
  private readonly log: (message: string) => void

  constructor(private readonly deps: SshEnvironmentDeps) {
    this.timing = { ...DEFAULT_TIMING, ...deps.timing }
    this.now = deps.now ?? Date.now
    this.log = deps.log ?? (() => undefined)
    const { backoff, giveUpMs, disconnectedRetryMs } = this.timing
    this.supervisor = new ConnectionSupervisor<LiveSession, BootstrapHint>({
      connect: (attempt) => this.bootstrap(attempt),
      close: (live, reason) => {
        this.log(`Closing the session to ${live.connection.label}: ${reason}`)
        live.endpoint.close(reason)
        this.release(live)
      },
      // The server's own answer, on main's owner connection to it.
      ping: (live) => live.connection.owner.request('server.ping', {}),
      classify: (error, { reconnecting }) => {
        const step = this.stepOf(error)
        this.heldWhileReconnecting = reconnecting
        if (step.failure?.code === 'needs-sign-in') return { kind: 'needs-sign-in' }
        // A first connect that fails was seen by whoever asked: it is not retried
        // in the background. Neither is a server Studio cannot use, nor a changed
        // host key, on a reconnect: each needs the person.
        if (!reconnecting || step.state === 'unsupported' || step.state === 'version-blocked') return { kind: 'fatal' }
        if (step instanceof PolicyRestartRefused) return { kind: 'fatal' }
        if (step.failure?.code === 'host-key-changed') return { kind: 'fatal' }
        return { kind: 'transient' }
      },
      backoff: {
        ...backoff,
        // Trying this long, the machine is shown Disconnected and tried less often.
        maxMs: (state) => (state.retryingForMs >= giveUpMs ? disconnectedRetryMs : backoff.maxMs),
      },
      // Each step that waits on the machine or the network has a deadline of
      // its own, and the longest bootstrap (two installs with a person in the
      // dialogs, then an upgrade) is well inside this. It is a backstop for the
      // waits between them that have none (an ssh's exit after it was killed,
      // packing the install archive), so a try stuck there cannot hold the
      // machine for good; the supervisor then kills its ssh.
      connectTimeoutMs: this.timing.bootstrapMs,
      pingTimeoutMs: this.timing.livenessMs,
      clock: {
        now: this.now,
        setTimeout: (run, ms) => {
          const timer = setTimeout(run, ms)
          timer.unref?.()
          return timer
        },
        clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
      },
    })
    this.supervisor.subscribe((state) => this.render(state))
  }

  get key(): string {
    return `ssh:${this.deps.id}`
  }

  summary(): SshEnvironmentView {
    return this.view
  }

  current(): SshServerConnection | null {
    return this.supervisor.current()?.connection ?? null
  }

  private set(next: Partial<SshEnvironmentView> & { state: SshEnvironmentState; stateText: string }): void {
    this.view = {
      ...this.view,
      working: false,
      action: null,
      ...next,
    }
    try {
      this.deps.onChange()
    } catch {
      // A listener's failure is its own.
    }
  }

  /**
   * Connect, or the connection already up. `interactive`: the person asked,
   * so ssh may ask them things; otherwise BatchMode, and a prompt it would
   * need ends at needs-sign-in.
   */
  connect(options: { interactive: boolean } = { interactive: false }): Promise<SshServerConnection> {
    if (options.interactive) this.heldByPerson = false
    else if (this.heldByPerson)
      return Promise.reject(
        new Error(copy.main.environments.ssh.sshEnvironment.wasDisconnectedInSettingsMachines(this.deps.label())),
      )
    if (this.stopping) return this.stopping
    const live = this.supervisor.current()
    if (live) return Promise.resolve(live.connection)
    const { phase } = this.supervisor.state()
    // Serialised: a second connect while one runs waits for it, except the
    // person's over a quiet BatchMode try, which could neither show its steps
    // nor ask them anything: it is replaced by one that can.
    if (phase === 'connecting') {
      if (options.interactive && this.quietAttempt?.current()) {
        this.supervisor.retryNow({ interactive: true })
        return this.joinNext()
      }
      return this.joinNext()
    }
    // A background caller (a chat, the explorer, the pane) never jumps the
    // reconnect's backoff, and never retries what needs the person: polled
    // against a host that fails at once, it would run ssh at its poll rate.
    // While a reconnect waits out its backoff, it is joined instead.
    if (!options.interactive) {
      if (HELD_STATES.has(this.view.state)) return Promise.reject(new Error(this.view.stateText))
      if (phase === 'backoff') return this.joinNext()
      this.supervisor.start({ interactive: false })
      return this.joinNext()
    }
    this.supervisor.retryNow({ interactive: true })
    return this.joinNext()
  }

  /**
   * A failure the supervisor holds, as a step's words: what the bootstrap
   * threw, a loss's reason, or the backstop running out, said the way the
   * machine's other failures are.
   */
  private stepOf(error: unknown): StepError {
    if (error instanceof ConnectTimeoutError) {
      const minutes = Math.round(this.timing.bootstrapMs / 60_000)
      const seconds = Math.max(1, Math.round(this.timing.bootstrapMs / 1000))
      return new StepError(
        'failed',
        copy.main.environments.ssh.sshEnvironment.didNotFinishConnectingIn(this.deps.label(), minutes, seconds),
      )
    }
    return asStep(error)
  }

  /** The connection the attempt under way, or the backoff's next one, brings. */
  private joinNext(): Promise<SshServerConnection> {
    return this.supervisor.next().then((live) => live.connection)
  }

  /** What the view says between and after attempts, from the supervisor's state. Attempts say their own steps. */
  private render(state: ConnectionState): void {
    const label = this.deps.label()
    switch (state.phase) {
      case 'connecting':
        return
      case 'up': {
        const live = this.supervisor.current()
        if (live && live !== this.announced) this.announce(live)
        return
      }
      case 'idle':
      case 'stopped':
        this.set({
          state: 'idle',
          stateText: copy.main.environments.ssh.sshEnvironment.notConnected,
          action: 'connect',
        })
        return
      case 'backoff':
      case 'waiting-for-wake':
        if (state.retryingForMs >= this.timing.giveUpMs) {
          // Not a give-up: it keeps trying, less often, and a wake tries at once.
          // Background callers are answered with these words meanwhile.
          this.set({
            state: 'disconnected',
            stateText: copy.main.environments.ssh.sshEnvironment.disconnectedFrom(
              label,
              this.lastReachedAt ? minutesAgo(this.now() - this.lastReachedAt) : null,
              this.stepOf(state.lastError).message,
            ),
            action: 'connect',
          })
        } else this.set({ state: 'reconnecting', stateText: this.reconnectingText(label), working: true })
        return
      case 'needs-sign-in': {
        const step = this.stepOf(state.lastError)
        this.set({
          state: 'needs-sign-in',
          stateText: this.heldWhileReconnecting
            ? copy.main.environments.ssh.sshEnvironment.needsYouToSignIn(label)
            : step.message,
          action: 'connect',
        })
        return
      }
      case 'failed': {
        const step = this.stepOf(state.lastError)
        this.set({
          state: step.state,
          stateText: step.message,
          action:
            step.state === 'version-blocked'
              ? step.offerUpgrade
                ? step.retryUpdate
                  ? 'retry-update'
                  : 'upgrade'
                : null
              : 'connect',
        })
        return
      }
    }
  }

  /** One attempt, for the supervisor: probe, install if need be, start or attach, relay, handshake. */
  private async bootstrap(attempt: ConnectionAttempt<LiveSession, BootstrapHint>): Promise<LiveSession> {
    const interactive = attempt.hint?.interactive ?? false
    const label = this.deps.label()
    // A machine shown Disconnected is tried again without saying so, so its row
    // does not flicker to Reconnecting every few minutes; it says Connected if
    // the try succeeds. An attempt the supervisor dropped says nothing at all.
    // A wake starts the count over, so the try it makes says Reconnecting again.
    const quiet = attempt.reconnecting && this.supervisor.state().retryingForMs >= this.timing.giveUpMs
    this.quietAttempt = quiet ? attempt : null
    const shows = (): boolean => attempt.current() && !quiet
    // This attempt's own ssh, and only its own: one the supervisor gives up on
    // (Disconnect, a replacing Connect, the backstop) is killed here, and never
    // a newer attempt's.
    let session: RemoteSession | null = null
    attempt.onAbandoned(() => session?.kill())
    // Its own diagnostics too, so a dropped attempt's stderr never lands in a newer one's.
    const diagnostics: SshEnvironmentView['diagnostics'] = { noise: '', stderr: '', steps: [], probe: null }
    const steps = diagnostics.steps
    const timed = async <T>(step: string, run: () => Promise<T>): Promise<T> => {
      const started = this.now()
      try {
        return await run()
      } finally {
        steps.push({ step, ms: this.now() - started })
      }
    }
    this.view.diagnostics = diagnostics
    try {
      for (let installs = 0; ; installs++) {
        if (shows())
          this.set({
            state: attempt.reconnecting ? 'reconnecting' : 'connecting',
            stateText: attempt.reconnecting
              ? this.reconnectingText(label)
              : copy.main.environments.ssh.sshEnvironment.connectingTo(label),
            working: true,
          })
        // Given up on between steps: no new ssh.
        if (!attempt.current())
          throw new StepError('failed', copy.main.environments.ssh.sshEnvironment.thisAttemptWasGivenUp)
        const current = RemoteSession.start(
          () => this.deps.spawn({ interactive }),
          buildConnectScript({
            appVersion: this.deps.app.version,
            serverDigest: this.deps.serverTree()?.digest ?? '0'.repeat(64),
            stageId: `s${randomBytes(6).toString('hex')}`,
            installDir: this.deps.settings().installDir,
            dataName: this.deps.dataName,
            channel: this.deps.app.channel,
          }),
        )
        session = current
        const probe = await timed('probe', () => this.probe(current, interactive, label, shows, diagnostics))
        diagnostics.probe = probe
        const tree = this.deps.serverTree()
        if (!tree) {
          current.kill()
          // The fix is a developer's (a checkout that skipped the server build),
          // so the person reads one line and the log keeps how to fix it.
          this.log(`${label}: this build has no server to install (run npm run build:server:wsl in a checkout).`)
          throw new StepError('failed', copy.server.noServerInBuild.ssh)
        }
        const assessed = assessProbe(probe, {
          label,
          nodeDigests: remoteNodeDigests(),
          serverDigest: tree.digest,
          installDir: this.deps.settings().installDir,
        })
        this.view.notes = assessed.notes
        this.view.gh = { ...probe.gh, os: probe.os || null }
        if (!assessed.supported) {
          current.kill()
          throw new StepError('unsupported', assessed.reason)
        }
        // A machine whose terminals can't open still runs its server: its notes say why.
        const terminals = terminalsNote({
          label,
          target: assessed.target,
          carried: await serverTreeCarriesPty(tree.dir, assessed.target),
          libc: probe.libc,
        })
        if (terminals) this.view.notes = [...assessed.notes, terminals]
        if (assessed.needs.node || assessed.needs.server) {
          if (installs >= 2) {
            current.kill()
            throw new StepError('failed', copy.main.environments.ssh.sshEnvironment.stillNeedsAnInstallAfter(label))
          }
          await timed('install', () =>
            this.install(current, probe, assessed.target, assessed.needs, tree, label, shows, diagnostics),
          )
          continue
        }
        this.view.protocol = recordWindow(probe.serverRecord) ?? this.view.protocol
        // The desktop's managed policy goes to every server that it starts,
        // and replaces the policy of the machine that the server runs on.
        const policy = this.deps.policy ? this.deps.policy() : policyInForce()
        const located = locateServer(
          probe,
          { version: this.deps.app.version, policy: policy?.fingerprint ?? null },
          label,
        )
        let decision: string
        let deadline = this.timing.relayMs
        const idle = this.deps.settings().keepRunning ? 'keep' : String(IDLE_MS)
        const by = Buffer.from(this.deps.startedBy, 'utf8').toString('base64url')
        if (located.action === 'blocked') {
          if (!(located.offerUpgrade && this.upgradeAsked)) {
            current.kill()
            throw new StepError(
              'version-blocked',
              located.reason,
              undefined,
              located.offerUpgrade,
              located.failedUpdate !== undefined,
            )
          }
          this.upgradeAsked = false
          if (shows())
            this.set({
              state: 'upgrading',
              stateText: copy.main.environments.ssh.sshEnvironment.updatingTheBuildDogServerOn(label),
              working: true,
            })
          decision = `upgrade ${idle} ${by}`
          deadline = this.timing.upgradeMs
        } else if (located.action === 'upgrade') {
          if (shows())
            this.set({
              state: 'upgrading',
              stateText: copy.main.environments.ssh.sshEnvironment.updatingTheBuildDogServerOn2(
                label,
                located.from,
                this.deps.app.version,
              ),
              working: true,
            })
          decision = `upgrade ${idle} ${by}`
          deadline = this.timing.upgradeMs
        } else if (located.action === 'restart') {
          if (this.restartedForPolicy && !interactive) {
            current.kill()
            throw new PolicyRestartRefused(
              'failed',
              copy.main.environments.ssh.sshEnvironment.runsUnderAnotherPolicy(label),
            )
          }
          this.restartedForPolicy = true
          if (shows())
            this.set({
              state: 'upgrading',
              stateText: copy.main.environments.ssh.sshEnvironment.restartingForThePolicy(label),
              working: true,
            })
          decision = `upgrade ${idle} ${by}`
          deadline = this.timing.upgradeMs
        } else if (located.action === 'start') {
          if (shows())
            this.set({
              state: 'starting',
              stateText: copy.main.environments.ssh.sshEnvironment.startingTheBuildDogServerOn(label),
              working: true,
            })
          decision = `start ${idle} ${by}`
          deadline = this.timing.startMs
        } else decision = 'attach'
        // A server started or upgraded is a new one: what the last said no longer holds.
        if (decision !== 'attach') this.notAnswering = null
        // The probe's end and SEND can come in two reads: wait for SEND itself.
        await current.waitForSend(10_000)
        current.send(decision)
        if (decision !== 'attach')
          current.send(policy ? Buffer.from(JSON.stringify(policy.document), 'utf8').toString('base64url') : '')
        const relay = await timed('relay', () =>
          current.relay(deadline).catch((error: unknown) => {
            throw this.relayFailure(current, error, label, diagnostics)
          }),
        )
        return await timed('handshake', () =>
          this.handshake(current, relay.ready, relay.endpoint, label, attempt).catch((error: unknown) => {
            // Running, by the probe, and silent: say what the person can do,
            // here and on every try after, until it answers or is replaced.
            if (decision !== 'attach' || !(error instanceof NoAnswerError)) throw error
            const words = new ServerNotAnsweringError(label)
            this.notAnswering = words.message
            this.log(`${words.message} (attached; the handshake had no answer in ${this.timing.handshakeMs} ms)`)
            throw words
          }),
        )
      }
    } catch (error) {
      session?.kill()
      diagnostics.stderr = diagnostics.stderr || (error as { stderr?: string }).stderr || ''
      // The supervisor decides what the failure means (classify) and the row
      // says so (render); here it only becomes a step's words.
      throw asStep(error)
    } finally {
      if (this.quietAttempt === attempt) this.quietAttempt = null
    }
  }

  private reconnectingText(label: string): string {
    if (this.notAnswering) return copy.main.environments.ssh.sshEnvironment.notAnsweringKeepsTrying(this.notAnswering)
    return copy.main.environments.ssh.sshEnvironment.reconnectingTo(
      label,
      this.lastReachedAt !== null ? minutesAgo(this.now() - this.lastReachedAt) : null,
    )
  }

  /** The probe, or the reason the session never got that far, in words. */
  private async probe(
    session: RemoteSession,
    interactive: boolean,
    label: string,
    shows: () => boolean = () => true,
    diagnostics: SshEnvironmentView['diagnostics'] = this.view.diagnostics,
  ): Promise<Probe> {
    try {
      await session.waitFor(
        (line) => line === '@@BUILDDOG_PROBE end=1',
        interactive ? this.timing.probeInteractiveMs : this.timing.probeBackgroundMs,
        copy.main.environments.ssh.sshEnvironment.theProbe,
      )
    } catch (error) {
      session.kill()
      await session.closed()
      diagnostics.noise = session.noise
      diagnostics.stderr = session.stderr
      if (error instanceof SessionClosedError && (session.exit?.code ?? 0) !== 0) {
        const failure = classifySshFailure(session.stderr, label, { batch: !interactive })
        throw new StepError(failure.code === 'needs-sign-in' ? 'needs-sign-in' : 'failed', failure.message, failure)
      }
      throw new StepError(
        'failed',
        copy.main.environments.ssh.sshEnvironment.couldNotReadSetupLoginPrinted(
          label,
          session.noise.trim().slice(0, 200),
        ),
      )
    }
    diagnostics.noise = session.noise
    const probe = parseProbe(session.lines)
    if (!probe)
      throw new StepError('failed', copy.main.environments.ssh.sshEnvironment.buildDogCouldntReadSSetup(label))
    if (shows())
      this.set({
        state: 'probing',
        stateText: copy.main.environments.ssh.sshEnvironment.checking(label),
        working: true,
      })
    return probe
  }

  private async install(
    session: RemoteSession,
    probe: Probe,
    target: RemoteNodeTarget,
    needs: { node: boolean; server: boolean },
    tree: { dir: string; digest: string },
    label: string,
    shows: () => boolean,
    diagnostics: SshEnvironmentView['diagnostics'],
  ): Promise<void> {
    const fetchHere = needs.node && this.deps.settings().remoteDownload
    const node = needs.node && !fetchHere ? (await this.deps.nodeBinary(target)).binary : null
    const archive = await buildInstallArchive({
      node,
      server: needs.server ? { dir: tree.dir, version: this.deps.app.version, target } : null,
    })
    const space = spaceFor(probe, archive.unpackedBytes + (fetchHere ? 120 * 1024 * 1024 : 0), label)
    if (space) {
      session.kill()
      throw new StepError('failed', space)
    }
    // The state line stays short: the row it shows on already names the
    // machine, and the version and the size are kept for its diagnostics.
    diagnostics.install = {
      version: this.deps.app.version,
      megabytes: Math.max(1, Math.round(archive.bytes / (1024 * 1024))),
    }
    if (shows())
      this.set({
        state: 'installing',
        stateText: copy.main.environments.ssh.sshEnvironment.installingTheBuildDogServer,
        working: true,
      })
    await session.waitForSend(10_000)
    session.send(fetchHere ? 'install-fetch' : 'install', { body: archive.tarGz, end: true })
    try {
      await session.waitFor(
        (line) => line === '@@BUILDDOG_COMMITTED' || line.startsWith('@@BUILDDOG_FAIL'),
        this.timing.installMs,
        copy.main.environments.ssh.sshEnvironment.theInstall,
      )
    } catch {
      // Its end says why, below.
    }
    await session.closed()
    if (session.lines.includes('@@BUILDDOG_COMMITTED')) return
    const reason = commitFailure(session.lines.join('\n'), session.stderr)
    diagnostics.stderr = session.stderr
    throw new StepError('failed', installFailureWords(reason, label))
  }

  private relayFailure(
    session: RemoteSession,
    error: unknown,
    label: string,
    diagnostics: SshEnvironmentView['diagnostics'],
  ): StepError {
    diagnostics.stderr = session.stderr
    const fail = session.lines.find((line) => line.startsWith('@@BUILDDOG_FAIL '))
    if (fail) {
      const [, code = '', ...words] = fail.split(' ')
      const message =
        code === 'base-owner'
          ? copy.main.environments.ssh.sshEnvironment.onBelongsToAnotherUser(words.join(' '), label)
          : words.join(' ')
      // An update that did not start fell back to the previous server (or
      // could not): the row says so and offers Retry, as the next probe would.
      if (code === 'update-failed')
        return new StepError(
          'version-blocked',
          message || copy.main.environments.ssh.sshEnvironment.updatingTheBuildDogServerOn3(label),
          undefined,
          true,
          true,
        )
      return new StepError(
        code === 'other-host' ? 'version-blocked' : 'failed',
        message || copy.main.environments.ssh.sshEnvironment.theBuildDogServerOnDid(label),
      )
    }
    if (session.exit && session.exit.code !== 0 && session.exit.code !== 5) {
      const failure = classifySshFailure(session.stderr, label)
      if (failure.code !== 'unknown') return new StepError('failed', failure.message, failure)
    }
    return new StepError(
      'failed',
      copy.main.environments.ssh.sshEnvironment.theBuildDogServerOnCould(
        label,
        error instanceof Error ? error.message : String(error),
      ),
    )
  }

  private async handshake(
    session: RemoteSession,
    ready: RelayReady,
    endpoint: MuxEndpoint,
    label: string,
    attempt: ConnectionAttempt<LiveSession, BootstrapHint>,
  ): Promise<LiveSession> {
    const server = ready.server
    if (!server)
      throw new StepError('failed', copy.main.environments.ssh.sshEnvironment.noBuildDogServerIsRunning(label))
    // Main's owner connection is the one connection the handshake makes: one
    // opened for a handshake that then times out is closed when it arrives,
    // not left open.
    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const opening = this.openOwner(endpoint, label)
    void opening.then(
      (late) => timedOut && late.close(),
      () => undefined,
    )
    const owner = await Promise.race([
      opening,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true
          reject(new NoAnswerError('failed', copy.main.environments.ssh.sshEnvironment.theBuildDogServerOnDid2(label)))
        }, this.timing.handshakeMs)
      }),
    ]).finally(() => clearTimeout(timer))
    const connection: SshServerConnection = {
      key: this.key,
      id: this.deps.id,
      label,
      owner,
      environmentId: server.environmentId,
      serverVersion: server.version,
      open: (purpose) => endpoint.open({ kind: 'owner', purpose }),
      openTcp: (host, port) => endpoint.open({ kind: 'tcp', host, port }),
    }
    const live: LiveSession = { connection, endpoint, session, server }
    // Lost when the session goes, and also when the server's own connections
    // end or it stops answering while the session stays up: the server died,
    // or was stopped, under a live SSH session.
    const lose = (reason: string) => {
      if (live.released) return
      this.release(live)
      if (attempt.current()) this.log(`The connection to ${label} was lost (${reason}); reconnecting.`)
      attempt.lost(new StepError('failed', reason))
    }
    endpoint.onClosed(lose)
    void owner.closed.then(
      () => lose(copy.main.environments.ssh.sshEnvironment.theBuildDogServerOnClosed(label)),
      (error: unknown) =>
        lose(copy.main.environments.ssh.sshEnvironment.wentAway(label, error instanceof Error ? error.message : '')),
    )
    void session.closed().then(() => endpoint.close(copy.main.environments.ssh.sshEnvironment.theSSHSessionEnded))
    // Up from here, not a turn of the event loop later: given up on meanwhile,
    // the supervisor closes it now.
    attempt.connected(live)
    return live
  }

  /**
   * Main's owner connection to the server, over the `studio` door: the door's
   * one-use ticket, then the Studio protocol. It does not reconnect: its end is
   * the server's, and the supervisor makes the next one.
   */
  private openOwner(endpoint: MuxEndpoint, label: string): Promise<StudioClient> {
    // A door that does not let Studio in fails the handshake in words; one
    // that took the connection and never answered is a server not answering.
    let refused: Error | null = null
    return connect({
      transport: async () => {
        const stream = await endpoint.open({ kind: 'owner', purpose: 'studio' }).catch((error: Error) => {
          const words = copy.main.environments.ssh.sshEnvironment.theBuildDogServerOnDid3(label, error.message)
          refused =
            error.message === FRONT_DOOR_TIMED_OUT ? new NoAnswerError('failed', words) : new StepError('failed', words)
          throw refused
        })
        return lineTransport(stream, await readTicket(stream, this.timing.handshakeMs))
      },
      client: { name: STUDIO_PRODUCT_NAME, kind: 'desktop' },
      reconnect: false,
      helloTimeoutMs: this.timing.handshakeMs,
      heartbeat: { intervalMs: this.timing.pingMs, timeoutMs: this.timing.pingMs },
    }).catch((error: unknown) => {
      throw refused ?? error
    })
  }

  /** A session that ended or was let go: its owner connection, its ssh, and the supervisor's hold on it. */
  private release(live: LiveSession): void {
    if (live.released) return
    live.released = true
    live.connection.owner.close()
    live.session.kill()
    if (this.announced === live) this.announced = null
  }

  /** The supervisor says a session is up: say so, once, to the view and to the listeners. */
  private announce(live: LiveSession): void {
    this.announced = live
    this.lastReachedAt = this.now()
    this.notAnswering = null
    this.set({
      state: 'connected',
      stateText: copy.main.environments.ssh.sshEnvironment.connected,
      server: {
        version: live.server.version ?? '?',
        origin: live.server.origin ?? 'bootstrap',
        startedBy: live.server.startedBy,
      },
      // The server reached, not the one probed before a start or an upgrade replaced it.
      protocol: recordWindow(live.server) ?? this.view.protocol,
    })
    if (live.server.environmentId) this.deps.onEnvironmentId?.(live.server.environmentId)
    try {
      this.deps.onConnected?.(live.connection)
    } catch (error) {
      this.log(`An SSH connection listener threw: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /**
   * The machine woke, the screen was unlocked, or the network came back. A
   * connected session may be dead, and keepalive would take up to 45 s to say
   * so: it is asked to answer now, and restarted only if it does not. Closing
   * it unasked would cost a full ssh handshake on every unlock, and a key
   * whose passphrase is not in ssh-agent cannot make one in the background,
   * so a healthy machine would end at "needs you to sign in".
   *
   * A machine reconnecting starts its backoff and its ten minutes over: time
   * asleep or offline was not time spent trying. One shown Disconnected tries
   * at once, since what it waited for may be back. What needs the person (a
   * sign-in, a changed host key) and what the person did (Disconnect, Stop
   * server) stay held.
   */
  wake(): void {
    if (this.heldByPerson) return
    this.supervisor.wake()
  }

  /** Let the session go. The managed server keeps running (its idle rule ends it). */
  disconnect(): void {
    this.heldByPerson = true
    // A bootstrap in flight is given up on, and kills its own ssh; what it
    // would have brought is closed.
    this.supervisor.stop(copy.main.environments.ssh.sshEnvironment.disconnected)
  }

  /**
   * Let the session go without holding the machine, as a chat's container is
   * let go before it is stopped: no reconnect follows, and the next connect,
   * a background one included, makes a new session.
   */
  rest(): void {
    this.supervisor.stop(copy.main.environments.ssh.sshEnvironment.disconnected)
  }

  /** The person said yes to updating an older external server in place: connect once with the upgrade. */
  upgradeOnce(): Promise<SshServerConnection> {
    this.upgradeAsked = true
    return this.connect({ interactive: true })
  }

  /**
   * Drain and stop the managed server ("Stop server on build-box"). Run as
   * the machine's one operation in flight: a connect under way ends first,
   * and one asked for meanwhile joins the stop rather than starting the
   * server again under it.
   */
  async stopServer(): Promise<void> {
    this.heldByPerson = true
    if (this.supervisor.state().phase === 'connecting') await this.supervisor.next().catch(() => undefined)
    const stopping = this.stopNow()
    const joined = stopping.then(
      () =>
        Promise.reject(new Error(copy.main.environments.ssh.sshEnvironment.theBuildDogServerOnWas(this.deps.label()))),
      (error: unknown) => Promise.reject(error),
    )
    joined.catch(() => undefined)
    this.stopping = joined
    try {
      await stopping
    } finally {
      if (this.stopping === joined) this.stopping = null
    }
  }
  private async stopNow(): Promise<void> {
    const label = this.deps.label()
    this.disconnect()
    this.set({
      state: 'connecting',
      stateText: copy.main.environments.ssh.sshEnvironment.stoppingTheBuildDogServerOn(label),
      working: true,
    })
    const session = RemoteSession.start(
      () => this.deps.spawn({ interactive: true }),
      buildConnectScript({
        appVersion: this.deps.app.version,
        serverDigest: this.deps.serverTree()?.digest ?? '0'.repeat(64),
        stageId: `s${randomBytes(6).toString('hex')}`,
        installDir: this.deps.settings().installDir,
        dataName: this.deps.dataName,
        channel: this.deps.app.channel,
      }),
    )
    try {
      const probe = await this.probe(session, true, label)
      // The pid in a lock another machine holds is no process here: stopping
      // it would signal whatever on this machine has the same number.
      const otherHost = otherHostHolding(probe)
      if (otherHost) {
        session.kill()
        throw new StepError(
          'failed',
          copy.main.environments.ssh.sshEnvironment.theBuildDogServerForThis(otherHost, label),
        )
      }
      if (probe.serverRecord && probe.serverRecord.origin !== 'bootstrap') {
        session.kill()
        throw new StepError('failed', copy.main.environments.ssh.sshEnvironment.theBuildDogServerOnWas2(label))
      }
      await session.waitForSend(10_000)
      session.send('stop', { end: true })
      await session.waitFor(
        (line) => line === '@@BUILDDOG_STOPPED',
        90_000,
        copy.main.environments.ssh.sshEnvironment.theStop,
      )
      this.set({
        state: 'idle',
        stateText: copy.main.environments.ssh.sshEnvironment.theBuildDogServerOnIs(label),
        action: 'connect',
        server: null,
      })
    } catch (error) {
      session.kill()
      this.set({
        state: 'failed',
        stateText: error instanceof Error ? error.message : String(error),
        action: 'connect',
      })
      throw error
    }
  }
}

/** What a failed install printed, as a sentence. */
export function installFailureWords(reason: string, label: string): string {
  if (/Disk quota exceeded|No space left on device/u.test(reason))
    return copy.main.environments.ssh.sshEnvironment.notEnoughSpaceToInstall(label, /quota/u.test(reason))
  if (reason.startsWith('node-run'))
    return copy.main.environments.ssh.sshEnvironment.nodeCannotRun(label, reason.slice('node-run'.length).trim())
  if (reason.startsWith('server-run') || reason.startsWith('server-version'))
    return copy.main.environments.ssh.sshEnvironment.theBuildDogServerThisApp(label, reason)
  if (reason.startsWith('digest '))
    return copy.main.environments.ssh.sshEnvironment.theNodeJsDownloadedDid(label, reason.slice(7))
  if (reason.startsWith('fetch-tool')) return copy.main.environments.ssh.sshEnvironment.hasNeitherCurlNorWget(label)
  if (reason.startsWith('fetch'))
    return copy.main.environments.ssh.sshEnvironment.couldntDownloadNodeJsCheck(label, reason.slice(6))
  if (reason === 'lock timeout') return copy.main.environments.ssh.sshEnvironment.anotherInstallOnHasNot(label)
  if (reason.startsWith('base-owner'))
    return copy.main.environments.ssh.sshEnvironment.belongsToAnotherUserInstall(
      reason.slice('base-owner'.length).trim(),
      label,
    )
  return copy.main.environments.ssh.sshEnvironment.installingFailed(label, reason)
}
