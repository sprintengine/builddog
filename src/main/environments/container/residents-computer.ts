import { randomBytes, randomUUID } from 'node:crypto'

import {
  STUDIO_RESIDENT_COMPUTER_CAPABILITY,
  type ResidentComputer,
  type ResidentComputerCheck,
  type StudioEnvironmentWork,
} from '../../../../packages/studio-protocol/src/public'
import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import { hasBackgroundWork } from '../../../server/core/background-work'
import { isResidentsContainer, placeLine, type ContainerHost, type SavedContainer } from '../../../shared/containers'
import { copy } from '../../../shared/copy'
import { DEFAULT_SSH_ENVIRONMENT_SETTINGS, type SavedSshEnvironment } from '../../../shared/ssh-environments'
import { errorMessage } from '../../../shared/errors'
import type { ContainerImage } from './container-image'
import type { ContainerMachines } from './container-machines'
import { removalOutcome } from './container-scripts'
import type { DockerDriver, DockerEngine } from './docker-driver'
import { residentsRunInput } from './residents-container'

// The one container that the long-lived agents share, over its life
// (docs/design/long-lived-agents.md, "The container"): made the first time
// that it is needed, started when it sleeps, made again on the same home and
// logins when this build's image is another one, stopped when nobody has
// needed it for a while, and deleted only when the person says so.
//
// It is a saved machine, as a chat's container is, so the SSH machines' code
// connects to it. A making that failed or was cut short leaves its record,
// marked `provisioning`, and the next wake makes the container again on it.

const HOST: ContainerHost = { kind: 'local' }

const TIMING = {
  /** How long nothing may happen in it before it is stopped. */
  idleMs: 30 * 60_000,
  checkEveryMs: 60_000,
  runMs: 120_000,
  stopMs: 60_000,
  /** Chrome writes its cookies as it closes; one that hangs does not keep the container up. */
  closeBrowserMs: 15_000,
}

type Result = { ok: true } | { ok: false; message: string }
export type ResidentsWake = { ok: true; environmentId: string } | { ok: false; message: string }

export type ResidentsMachines = {
  list(): Array<SavedSshEnvironment & { state: string }>
  addContainer(entry: SavedSshEnvironment & { container: SavedContainer }): void
  updateContainer(id: string, patch: Partial<SavedContainer>): void
  docker(host: ContainerHost, engine?: DockerEngine | null): DockerDriver
  startResidentsContainer(id: string): Promise<Result>
  stopResidentsContainer(id: string): Promise<Result>
  /** Let its session go, for one that is connected again in the background afterwards. */
  rest(id: string): void
  forget(id: string, options: { recordOnly: true; residents: true }): Promise<Result>
  connection(id: string): { environmentId: string | null; owner: Pick<StudioClient, 'request' | 'supports'> } | null
  onChanged(listener: () => void): unknown
  onConnected(listener: (connection: { id: string }) => void): void
  onChatContainerUsed(listener: (id: string) => void): void
}

export type ResidentsComputerDeps = {
  machines: ResidentsMachines
  containers: Pick<ContainerMachines, 'ensureBuilt' | 'installAgent' | 'status'>
  image(): ContainerImage
  volumes: { loginsVolume: string; agentsVolume: string }
  availability(): 'on' | 'off' | 'policy'
  browserAllowed(): boolean
  /** The agent CLI that they run on, installed in the place's agent cache before it is needed. */
  agent(): string
  /** "this Mac". */
  hostLabel: string
  log?(message: string): void
  now?(): number
  timing?: Partial<typeof TIMING>
}

export class ResidentsComputer {
  private readonly timing: typeof TIMING
  private readonly log: (message: string) => void
  private readonly now: () => number
  /** The agent CLIs to install again, since the container was made again. */
  private readonly owed = new Set<string>()
  private readonly listeners = new Set<(computer: ResidentComputer) => void>()
  private phase: 'making' | 'starting' | null = null
  private steps: string[] = []
  private problem: string | null = null
  private told = ''
  private waking: Promise<ResidentsWake> | null = null
  private stopping: Promise<Result> | null = null
  private removing: Promise<Result> | null = null
  /** A stop was asked for while it was waking: the wake ends with it stopped. */
  private stopAsked = false
  /** Docker did not stop it when it was asked, so the next look asks again, unless it is used first. */
  private stopOwed = false
  private lastUsed: number
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly deps: ResidentsComputerDeps) {
    this.timing = { ...TIMING, ...deps.timing }
    this.log = deps.log ?? (() => undefined)
    this.now = deps.now ?? Date.now
    this.lastUsed = this.now()
    this.told = JSON.stringify(this.state())
    const used = (id: string) => {
      if (id !== this.saved()?.id) return
      this.lastUsed = this.now()
      this.stopOwed = false
    }
    deps.machines.onConnected((connection) => used(connection.id))
    deps.machines.onChatContainerUsed(used)
    deps.machines.onChanged(() => this.changed())
  }

  /** The saved machine that it is, or null before it is made. */
  saved(): (SavedSshEnvironment & { state: string; container: SavedContainer }) | null {
    const found = this.deps.machines.list().find(isResidentsContainer)
    return found?.container ? { ...found, container: found.container } : null
  }

  state(): ResidentComputer {
    const saved = this.saved()
    const said = (state: ResidentComputer['state']) => ({ state, steps: [...this.steps], problem: this.problem })
    if (this.phase) return said(this.phase)
    if (this.problem) return said('failed')
    if (!saved || saved.container.provisioning) return said(saved ? 'stopped' : 'none')
    // A session that dropped for a moment is still a computer that runs.
    const up = !saved.container.stopped && (saved.state === 'connected' || saved.state === 'reconnecting')
    return said(up ? 'running' : 'stopped')
  }

  /** Whether Docker here could run it, asked quietly: nothing is started, installed or signed in to. */
  async canRun(): Promise<ResidentComputerCheck> {
    const status = await this.deps.containers.status(HOST, null, { quiet: true })
    // Nothing that a person does with Docker gives this build a server to put in a container.
    if (status.noServer)
      return {
        problem: { words: copy.main.environments.container.residentsComputer.thisBuildCannot, canFix: false },
      }
    return { problem: status.state === 'ready' ? null : { words: placeLine(status), canFix: true } }
  }

  onChanged(listener: (computer: ResidentComputer) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  private changed(): void {
    const state = this.state()
    const text = JSON.stringify(state)
    if (text === this.told) return
    this.told = text
    for (const listener of [...this.listeners]) listener(state)
  }

  private step(words: string): void {
    if (this.steps.at(-1) !== words) this.steps.push(words)
    this.changed()
  }

  /** Follow it from the app's start: one that was left running is reached again, or stopped when agents are off. */
  begin(): void {
    if (!this.timer) this.checkLater()
    const saved = this.saved()
    if (!saved || saved.container.stopped || saved.container.provisioning) return
    void (this.deps.availability() === 'on' ? this.ensure() : this.stop())
  }

  /** The next check is set only once this one has finished, so two never overlap. */
  private checkLater(): void {
    const timer = setTimeout(() => {
      void this.check()
        .catch((error: unknown) => this.log(`The agents' computer was not looked at: ${errorMessage(error)}`))
        .finally(() => {
          // `end()` may have been called meanwhile.
          if (this.timer === timer) this.checkLater()
        })
    }, this.timing.checkEveryMs)
    timer.unref?.()
    this.timer = timer
  }

  end(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** Make it, update it or start it, whichever it needs. Calls made at once share one. */
  ensure(): Promise<ResidentsWake> {
    if (this.waking) return this.stopAsked ? this.waking.then(() => this.ensure()) : this.waking
    this.lastUsed = this.now()
    this.stopAsked = false
    this.stopOwed = false
    const waking = this.wake()
      .catch((error: unknown) => ({ ok: false as const, message: errorMessage(error) }))
      .then(async (woken): Promise<ResidentsWake> => {
        this.phase = null
        this.steps = []
        if (this.stopAsked) {
          await this.stopNow()
          return { ok: false, message: copy.main.environments.container.residentsComputer.stoppedMeanwhile }
        }
        this.problem = woken.ok || this.deps.availability() !== 'on' ? null : woken.message
        return woken
      })
      .finally(() => {
        this.waking = null
        this.lastUsed = this.now()
        this.changed()
      })
    this.waking = waking
    return waking
  }

  private async wake(): Promise<ResidentsWake> {
    const said = copy.main.environments.container.residentsComputer
    if (this.removing) return { ok: false, message: said.deleting }
    const availability = this.deps.availability()
    if (availability !== 'on') return { ok: false, message: availability === 'policy' ? said.offByPolicy : said.off }
    await this.stopping
    let saved = this.saved()
    const image = this.deps.image()
    const current =
      saved !== null &&
      !saved.container.provisioning &&
      saved.container.image === image.tag &&
      saved.container.residentsBrowser === this.deps.browserAllowed()
    if (!saved || !this.deps.machines.connection(saved.id)) {
      this.problem = null
      this.phase = saved && current ? 'starting' : 'making'
      this.step(copy.main.environments.container.containerMachines.checkingDockerOn(this.deps.hostLabel))
    }
    if (!current && !(await this.busy(saved))) {
      const made = await this.make(saved, image)
      // One that could not be updated is still the agents' computer as it was.
      if (!made.ok && (!saved || made.gone)) return { ok: false, message: made.message }
      if (!made.ok) this.log(`The agents' computer was not updated, so it runs as it was: ${made.message}`)
      saved = this.saved()
    }
    if (!saved) return { ok: false, message: said.didNotSayWhoItIs }
    if (this.stopAsked) return { ok: false, message: said.stoppedMeanwhile }
    const started = await this.start(saved, image)
    if (!started.ok) return started
    const { id } = saved
    if (!this.saved()?.container.agents?.includes(this.deps.agent())) {
      const installed = await this.deps.containers.installAgent(id, this.deps.agent())
      if (!installed.ok) return installed
    }
    // The others that it had before it was made again: a chat stays on the CLI that it began with.
    for (const cli of [...this.owed]) {
      const has = this.saved()?.container.agents?.includes(cli)
      const installed = has ? { ok: true as const } : await this.deps.containers.installAgent(id, cli)
      if (installed.ok) this.owed.delete(cli)
      else this.log(`${cli} was not installed again on the agents' computer: ${installed.message}`)
    }
    const environmentId = this.deps.machines.connection(id)?.environmentId
    return environmentId ? { ok: true, environmentId } : { ok: false, message: said.didNotSayWhoItIs }
  }

  /** Whether one that was left running has an agent at work, so that it is not made again under it. */
  private async busy(saved: ReturnType<ResidentsComputer['saved']>): Promise<boolean> {
    if (!saved || saved.container.stopped || saved.container.provisioning) return false
    if (!this.deps.machines.connection(saved.id)) await this.deps.machines.startResidentsContainer(saved.id)
    // One whose server cannot be reached or asked is of no use as it is, and what it keeps is on its volumes.
    return (await this.working(saved.id).catch(() => null)) === true
  }

  private async start(saved: { id: string; container: SavedContainer }, image: ContainerImage): Promise<Result> {
    if (this.deps.machines.connection(saved.id)) return { ok: true }
    const said = copy.main.environments.container.residentsComputer
    this.step(said.starting)
    const started = await this.deps.machines.startResidentsContainer(saved.id)
    if (started.ok) return started
    // A container that is no longer in Docker, though its home may be, is made again on that home.
    const { name, context } = saved.container
    const looked = await this.docker(saved.container).stop(name, context ?? null, { timeoutMs: this.timing.stopMs })
    if (looked.stopped !== 'absent') return started
    const made = await this.make(saved, image)
    return made.ok ? this.deps.machines.startResidentsContainer(saved.id) : made
  }

  private docker(container: SavedContainer): DockerDriver {
    return this.deps.machines.docker(container.host, container)
  }

  /**
   * Make the container, on the volumes that it has when it was made before.
   * `gone` says that the one before was taken away, so there is nothing to go
   * back to.
   */
  private async make(
    before: { id: string; container: SavedContainer } | null,
    image: ContainerImage,
  ): Promise<{ ok: true } | { ok: false; message: string; gone: boolean }> {
    const said = copy.main.environments.container.residentsComputer
    this.phase = 'making'
    const lost = before === null || before.container.provisioning === true
    const built = await this.deps.containers.ensureBuilt(
      HOST,
      image,
      () => this.step(said.building(this.deps.hostLabel)),
      before?.container ?? null,
    )
    if (!built.ok) return { ...built, gone: lost }
    if (this.stopAsked) return { ok: false, message: said.stoppedMeanwhile, gone: lost }
    const id = before?.id ?? randomBytes(8).toString('hex')
    const name = before?.container.name ?? `builddog-${id}`
    // One made before stays with the Docker that has its volumes.
    const context = before ? (before.container.context ?? null) : built.context
    const engine = before ? before.container : built.engine
    const docker = this.deps.machines.docker(HOST, engine)
    const browser = this.deps.browserAllowed()
    if (before) {
      this.step(lost ? said.starting : said.updating)
      await this.closeBrowser(id)
      this.deps.machines.updateContainer(id, { provisioning: true })
      this.deps.machines.rest(id)
      const removed = removalOutcome(
        await docker.remove(name, context, { timeoutMs: this.timing.runMs, keepHome: true }),
        name,
        this.deps.hostLabel,
      )
      if (!removed.ok) return { ...removed, gone: true }
    } else {
      const createdAt = this.now()
      // Saved before Docker is asked to start it, so one whose making is cut short is never left unseen.
      this.deps.machines.addContainer({
        id,
        label: said.label,
        destination: name,
        resolved: null,
        environmentId: null,
        settings: { ...DEFAULT_SSH_ENVIRONMENT_SETTINGS, keepRunning: true },
        addedAt: createdAt,
        container: {
          host: HOST,
          name,
          context,
          ...(engine?.wslDistro ? { wslDistro: engine.wslDistro } : {}),
          ...(engine?.dockerOnWindows ? { dockerOnWindows: true } : {}),
          image: image.tag,
          agents: [],
          createdAt,
          provisioning: true,
          residents: true,
        },
      })
    }
    this.step(said.startingServer)
    const input = { name, image: image.tag, machineId: id, context, volumes: this.deps.volumes, browser }
    let ran = await docker.run(residentsRunInput(input), { timeoutMs: this.timing.runMs })
    if (ran.ok) ran = await docker.prepareLogins(name, context, { timeoutMs: this.timing.runMs })
    if (!ran.ok) return { ok: false, message: said.didNotStart(ran.said), gone: true }
    for (const cli of before?.container.agents ?? []) this.owed.add(cli)
    this.deps.machines.updateContainer(id, {
      image: image.tag,
      residentsBrowser: browser,
      serverInImage: Boolean(image.server),
      agents: [],
      provisioning: false,
      stopped: false,
    })
    return { ok: true }
  }

  /** Whether an agent works, a screen is watched, somebody has control, or the server has work of its own to come. */
  private async working(id: string): Promise<boolean | null> {
    const connection = this.deps.machines.connection(id)
    if (!connection) return null
    const work: StudioEnvironmentWork = await connection.owner.request('environment.work', {})
    return work.working || hasBackgroundWork(work)
  }

  /** Stop it once nothing has happened in it for a while, and at once when agents were turned off. */
  async check(): Promise<void> {
    const saved = this.saved()
    if (!saved || saved.container.stopped || saved.container.provisioning || this.waking || this.removing) return
    if (this.stopOwed || this.deps.availability() !== 'on') return void (await this.stop())
    const working = await this.working(saved.id).catch((error: unknown) => {
      this.log(`Could not tell whether the agents' computer rests: ${errorMessage(error)}`)
      return null
    })
    if (working === null) return
    if (working) this.lastUsed = this.now()
    if (this.waking || this.now() - this.lastUsed < this.timing.idleMs) return
    this.log("Stopping the agents' computer: nothing has happened in it for a while.")
    await this.stop()
  }

  /** Close its browser and stop it. Nothing is deleted. One that is waking is stopped as soon as it can be. */
  async stop(): Promise<Result> {
    if (this.waking) {
      this.stopAsked = true
      await this.waking
      return { ok: true }
    }
    return this.stopNow()
  }

  private stopNow(): Promise<Result> {
    this.stopping ??= (async (): Promise<Result> => {
      this.problem = null
      const saved = this.saved()
      if (!saved || saved.container.stopped) return { ok: true }
      await this.closeBrowser(saved.id)
      const stopped = await this.deps.machines.stopResidentsContainer(saved.id)
      this.stopOwed = !stopped.ok
      if (!stopped.ok) this.log(`The agents' computer was not stopped: ${stopped.message}`)
      return stopped
    })().finally(() => {
      this.stopping = null
      this.changed()
    })
    return this.stopping
  }

  private async closeBrowser(id: string): Promise<void> {
    const owner = this.deps.machines.connection(id)?.owner
    if (!owner?.supports(STUDIO_RESIDENT_COMPUTER_CAPABILITY)) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_resolve, reject) => {
      // not-copy: only the log says it.
      timer = setTimeout(() => reject(new Error('it took too long')), this.timing.closeBrowserMs)
    })
    await Promise.race([owner.request('computer.close', { commandId: randomUUID() }), late]).catch((error: unknown) =>
      this.log(`The agents' browser was not closed before their computer stopped: ${errorMessage(error)}`),
    )
    clearTimeout(timer)
  }

  /** Delete the container with its home and its logins: every file and sign-in that the agents have. */
  remove(): Promise<Result> {
    this.removing ??= (async (): Promise<Result> => {
      this.stopAsked = this.waking !== null
      await this.waking
      await this.stopping
      const saved = this.saved()
      if (!saved) return { ok: true }
      const { id, container } = saved
      // Marked stopped first, so that nothing in the background starts it again.
      this.deps.machines.updateContainer(id, { stopped: true })
      this.deps.machines.rest(id)
      const docker = this.docker(container)
      const context = container.context ?? null
      const time = { timeoutMs: this.timing.runMs }
      const removed = removalOutcome(
        await docker.remove(container.name, context, time),
        container.name,
        this.deps.hostLabel,
      )
      if (!removed.ok) return removed
      // Its record stays until its logins are gone too, so that Delete can be pressed again.
      this.deps.machines.updateContainer(id, { provisioning: true })
      const logins = await docker.removeResidentsLogins(this.deps.volumes.loginsVolume, context, time)
      if (!logins.ok)
        return {
          ok: false,
          message: copy.main.environments.container.residentsComputer.loginsWereNotDeleted(logins.said),
        }
      return this.deps.machines.forget(id, { recordOnly: true, residents: true })
    })()
      .catch((error: unknown) => ({ ok: false as const, message: errorMessage(error) }))
      .finally(() => {
        this.removing = null
        this.problem = null
        this.changed()
      })
    return this.removing
  }
}
