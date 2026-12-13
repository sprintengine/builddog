import { randomBytes } from 'node:crypto'
import { copy } from '../../../shared/copy'

import type {
  RepoCache,
  ContainerCreateRequest,
  ContainerCreateResult,
  ContainerHost,
  ContainerUnpushed,
  DockerStatus,
  SavedContainer,
} from '../../../shared/containers'
import { DEFAULT_SSH_ENVIRONMENT_SETTINGS, type SavedSshEnvironment } from '../../../shared/ssh-environments'
import type { RemoteNodeTarget } from '../../hosts/wsl-node-runtime'
import { buildInstallArchive, type NodeBinary } from '../ssh/ssh-install'
import {
  imageContextFiles,
  publishedImageName,
  recipeDigest,
  type ContainerImage,
  type ImageServer,
} from './container-image'
import { agentRecipe, containerAgentOfCli, type AgentRecipe } from './container-agents'
import { mirrorName } from './container-repos'
import {
  BUILD_READY_MARKER,
  buildImageFromContextScript,
  buildImageScript,
  cloneAddress,
  cloneFolderName,
  cloneScript,
  dockerArchScript,
  clearRepoCacheScript,
  dockerStatusScript,
  installAgentScript,
  installColimaScript,
  parseRepoCache,
  gitHubSignedInScript,
  repoCacheScript,
  prepareLoginsScript,
  parseDockerStatus,
  parseUnpushed,
  pullImageScript,
  runContainerScript,
  startColimaScript,
  unpushedScript,
} from './container-scripts'
import { runOnHost, type HostResult, type HostRunner } from './docker-host'
import { windowsDockerProbe, windowsDockerStatus, type WindowsDockerProbe } from './windows-docker'

// Containers in main (docs/design/container-chats.md): Docker on a host in
// words, setting a place up, making a container for a chat (the image pulled
// or built on first use, the container started and saved as a machine with the host's
// logins, Studio's server in it, a repository cloned), and what deleting one
// would lose. Once made, a container is one more saved machine
// (`SavedSshEnvironment.container`): the SSH machines' code connects to it,
// reconnects, signs its CLIs in and deletes it, over `docker exec`.

/** What this needs of the saved machines (ssh/ssh-environments.ts). */
export type ContainerMachinesStore = {
  get(id: string): SavedSshEnvironment | null
  list(): SavedSshEnvironment[]
  /** How a script runs on a host; on Windows, `wslDistro` names the distribution whose Docker is used. */
  hostRunner(host: ContainerHost, wslDistro?: string | null): HostRunner
  readyToAsk(): Promise<void>
  addContainer(entry: SavedSshEnvironment & { container: SavedContainer }): void
  updateContainer(id: string, patch: Partial<SavedContainer>): void
  /** What a container being made is doing now, shown as its row's state; null once it is done. */
  setPreparing(id: string, words: string | null): void
  connect(id: string): Promise<{ ok: true } | { ok: false; message: string }>
  /** The machine's live connection, or null; never connects. */
  connection(id: string): {
    owner: {
      request(
        method: 'conversation.list',
        params: Record<string, never>,
      ): Promise<{ conversations: Array<{ phase: string }> }>
    }
  } | null
  disconnect(id: string): unknown
  forget(id: string): Promise<{ ok: true } | { ok: false; message: string }>
  /** A CLI's sign-in on a connected machine, shown to the person in a dialog (ssh-environments.ts). */
  signIn(id: string, providerId: string): Promise<{ ok: true } | { ok: false; message: string }>
  /** Main's own client of a machine's server, to have it look again for an agent installed for it. */
  ownerClient?(
    id: string,
  ): Promise<
    | { ok: true; client: { request(method: 'cliRuntimes.detect', params: { cli: string }): Promise<unknown> } }
    | { ok: false }
  >
  /**
   * The pinned Node for a Linux target and this build's server tree, which an
   * image's server layer is built from; null in a build without the server.
   */
  serverPayload?(
    target: RemoteNodeTarget,
    subject: string,
  ): Promise<{ node: NodeBinary; tree: { dir: string; digest: string } } | null>
}

export type ContainerMachinesDeps = {
  machines: ContainerMachinesStore
  /**
   * The image a container gets now: from the agents set up in Studio, at the
   * versions this build pins. Rejects, in words, when which agents are set up
   * cannot be told (rather than build an image of a guess).
   */
  image(): Promise<ContainerImage>
  /**
   * Where releases publish the image (PUBLISHED_IMAGE_REPOSITORY), which a
   * place pulls its build's image from before it builds one; a suite names a
   * registry of its own. None, and the image is only ever built.
   */
  publishedImages?: string | null
  /** The host's logins volume; a suite names one of its own so a real one is never touched. */
  loginsVolume?: string
  /** The host's repository cache; a suite names one of its own so a real one is never touched. */
  reposVolume?: string
  /** The host's agent cache; a suite names one of its own so a real one is never touched. */
  agentsVolume?: string
  /** The Docker network that the agent cache's helper runs on; a suite takes it away with `none`. */
  agentInstallNetwork?: string | null
  /** The agents registered in Studio, by id and the command each runs: what a chat's CLI needs in a container. */
  agentEntries?(): ReadonlyArray<{ id: string; displayName: string; binary?: string | null }>
  /** "this Mac", or an SSH machine's label. */
  hostLabel(host: ContainerHost): string
  /** Whether this build has the server a container runs; false in a checkout that skipped the server build. */
  hasServer?(): boolean
  log?(message: string): void
  now?(): number
  timing?: Partial<typeof TIMING>
  /** This computer's system; on Windows its Docker is found as windows-docker.ts says. */
  platform?: NodeJS.Platform
  /** How Docker is found on Windows; a suite stands its own in. */
  windowsDocker?: WindowsDockerProbe
}

const TIMING = {
  statusMs: 30_000,
  startDockerMs: 5 * 60_000,
  installMs: 20 * 60_000,
  // An agent's install, with the wait for another install of the same agent to finish first.
  agentMs: 30 * 60_000,
  // Clear may wait for a clone that is using the cache (fifteen minutes), then removes it.
  clearMs: 17 * 60_000,
  buildMs: 30 * 60_000,
  // A pull that has not finished by then is given up, and the image is built instead.
  pullMs: 10 * 60_000,
  runMs: 120_000,
  cloneMs: 15 * 60_000,
  unpushedMs: 60_000,
}

/** Whether an address carries a credential: a token or a password before its host (`https://token@…`, `ssh://user:password@…`). */
export function carriesCredential(address: string): boolean {
  return /^https?:\/\/[^/]*@/iu.test(address) || /^[a-z][a-z0-9+.-]*:\/\/[^/@]*:[^/@]*@/iu.test(address)
}

const lastLine = (result: HostResult): string =>
  result.stderr
    .trim()
    .split('\n')
    .filter((line) => line.trim())
    .pop()
    ?.trim() ?? ''

export class ContainerMachines {
  private readonly timing: typeof TIMING
  private readonly log: (message: string) => void
  private toldNoServer = false
  /**
   * On Windows, the WSL distribution whose Docker answered when this computer
   * was last asked: what its place's own steps (its caches, its GitHub
   * sign-in) run in. A container's steps run in its own distribution.
   */
  private localWslDistro: string | null = null
  /** The WSL distribution whose Docker answered last, kept when none answers, so that it is asked again even if stopped. */
  private lastWslDistro: string | null = null
  /**
   * Images being pulled or built, by place, Docker context and tag: the step
   * under way, the containers waiting for it, and its end.
   */
  private readonly builds = new Map<
    string,
    { words: string; listeners: Set<(words: string) => void>; done: Promise<string | null> }
  >()

  constructor(private readonly deps: ContainerMachinesDeps) {
    this.timing = { ...TIMING, ...deps.timing }
    this.log = deps.log ?? (() => undefined)
  }

  private windows(host: ContainerHost): boolean {
    return host.kind === 'local' && (this.deps.platform ?? process.platform) === 'win32'
  }

  /**
   * Run a script on a host. On an SSH machine ssh may need to ask (a
   * passphrase), so the dialogs listen first, unless the run is `quiet`, when
   * nothing may ask the person anything. On Windows it runs in `wslDistro`, a
   * container's own, else in the one whose Docker answered last.
   */
  private run(
    host: ContainerHost,
    script: string,
    timeoutMs: number,
    {
      quiet,
      wslDistro,
      ...options
    }: {
      input?: Buffer
      holdUntil?: string
      quiet?: boolean
      onLine?: (line: string) => void
      wslDistro?: string | null
    } = {},
  ) {
    const ask = host.kind === 'ssh' && quiet !== true
    const distro = this.windows(host) ? (wslDistro ?? this.localWslDistro) : null
    if (this.windows(host) && !distro)
      return Promise.reject(new Error(copy.main.environments.container.windowsDocker.noDistribution))
    return (ask ? this.deps.machines.readyToAsk() : Promise.resolve()).then(() =>
      runOnHost(this.deps.machines.hostRunner(host, distro), script, { timeoutMs, interactive: ask, ...options }),
    )
  }

  /** The image a container gets now, or why it cannot be worked out, in words. */
  private async plannedImage(): Promise<{ ok: true; image: ContainerImage } | { ok: false; message: string }> {
    try {
      return { ok: true, image: await this.deps.image() }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Docker on a host, in words, whether the image a container gets now is
   * built there (under `context`, a container's own, else the host's default),
   * and what is in it, or why that image cannot be worked out. A `quiet` ask
   * never prompts the person, for a caller that is not a person (an agent).
   */
  async status(
    host: ContainerHost,
    context: string | null = null,
    options: { quiet?: boolean } = {},
  ): Promise<DockerStatus> {
    const status = await this.dockerStatus(host, context, options.quiet === true)
    return this.serverMissing() ? { ...status, noServer: true } : status
  }

  /**
   * Whether this build lacks the server a container runs. How to fix that is
   * a developer's, so it goes to the log once, never into a window.
   */
  private serverMissing(): boolean {
    if (this.deps.hasServer?.() ?? true) return false
    if (!this.toldNoServer) {
      this.toldNoServer = true
      this.log('This build has no server to install in a container (run npm run build:server:wsl in a checkout).')
    }
    return true
  }

  private async dockerStatus(host: ContainerHost, context: string | null, quiet = false): Promise<DockerStatus> {
    const where = this.deps.hostLabel(host)
    const planned = await this.plannedImage()
    const plan = planned.ok
      ? { image: { tag: planned.image.tag, agents: planned.image.agents, refused: planned.image.refused } }
      : { imageProblem: planned.message }
    if (this.windows(host)) {
      const status = await windowsDockerStatus(this.deps.windowsDocker ?? this.windowsProbe(), {
        image: planned.ok ? planned.image.tag : 'sprintengine-studio-agent:none',
        context,
        where,
        timeoutMs: this.timing.statusMs,
        lastAnswered: this.lastWslDistro,
        log: this.log,
      })
      this.localWslDistro = status.wslDistro ?? null
      if (status.wslDistro) this.lastWslDistro = status.wslDistro
      return { ...status, ...(planned.ok ? {} : { imageReady: false }), ...plan }
    }
    try {
      const result = await this.run(
        host,
        dockerStatusScript(planned.ok ? planned.image.tag : 'sprintengine-studio-agent:none', context),
        this.timing.statusMs,
        { quiet },
      )
      const status = parseDockerStatus(result.stdout, where)
      if (status.state === 'unreachable' && lastLine(result)) this.log(`Docker on ${where}: ${lastLine(result)}`)
      return { ...status, ...(planned.ok ? {} : { imageReady: false }), ...plan }
    } catch (error) {
      this.log(`Docker on ${where} could not be asked: ${error instanceof Error ? error.message : String(error)}`)
      return { ...parseDockerStatus('', where), ...plan }
    }
  }

  /** This PC's own way to find its Docker, with scripts in a distribution run by the WSL runner. */
  private windowsProbe(): WindowsDockerProbe {
    return windowsDockerProbe((distro, script, timeoutMs) =>
      runOnHost(this.deps.machines.hostRunner({ kind: 'local' }, distro), script, { timeoutMs }),
    )
  }

  /** Ready the host's logins volume in a container; why not, in words, when it could not be. */
  private async prepareLogins(
    host: ContainerHost,
    name: string,
    context: string | null,
    wslDistro: string | null,
  ): Promise<string | null> {
    const prepared = await this.run(host, prepareLoginsScript(name, context), this.timing.runMs, { wslDistro })
    if (prepared.code === 0) return null
    const why =
      lastLine(prepared) ||
      (prepared.code === null
        ? copy.main.environments.container.containerMachines.itDidNotFinishIn
        : copy.main.environments.container.containerMachines.itSaidNothing)
    this.log(`The logins were not readied in ${name} on ${this.deps.hostLabel(host)}: ${why}`)
    return copy.main.environments.container.containerMachines.theLoginsCouldNotBe(why)
  }

  /**
   * Get the image onto a host when it is not there yet: pulled from where
   * releases publish it, or built there when it cannot be pulled. Each step
   * is said on the container's row, and in its chat.
   */
  private async ensureImage(
    host: ContainerHost,
    image: ContainerImage,
    docker: DockerStatus,
    step: (words: string) => void,
  ): Promise<string | null> {
    if (docker.imageReady) return null
    // Containers made together at a place share one pull or build of their
    // image, rather than each running its own, and each says what it is doing.
    const key = JSON.stringify([host, docker.context ?? null, docker.wslDistro ?? null, image.tag])
    const known = this.builds.get(key)
    if (known) {
      known.listeners.add(step)
      step(known.words)
      return known.done
    }
    const shared = { words: '', listeners: new Set([step]), done: Promise.resolve<string | null>(null) }
    const say = (words: string) => {
      shared.words = words
      for (const listener of shared.listeners) listener(words)
    }
    shared.done = this.obtainImage(host, image, docker.context ?? null, docker.wslDistro ?? null, say).finally(() => {
      if (this.builds.get(key) === shared) this.builds.delete(key)
    })
    this.builds.set(key, shared)
    return shared.done
  }

  /** Pull the image, else build it; why not, in words, when neither gave it. */
  private async obtainImage(
    host: ContainerHost,
    image: ContainerImage,
    context: string | null,
    wslDistro: string | null,
    say: (words: string) => void,
  ): Promise<string | null> {
    const where = this.deps.hostLabel(host)
    const published = this.deps.publishedImages
    // Only an image with the server is ever published.
    if (published && image.server) {
      say(copy.main.environments.container.containerMachines.downloadingBuildDogsContainerImageTo(where))
      if (await this.pullImage(host, image, published, context, wslDistro)) return null
    }
    say(copy.main.environments.container.containerMachines.buildingBuildDogsContainerImageOn(where))
    return this.buildImage(host, image, context, wslDistro)
  }

  /**
   * Pull this build's image from where releases publish it. False when it
   * could not be had, for whatever reason (a development build, a build whose
   * image was never published, no network, a registry that refuses, an image
   * whose recipe label is not this build's), which the log says, and a build
   * follows. A pull never fails a container by itself.
   */
  private async pullImage(
    host: ContainerHost,
    image: ContainerImage,
    repository: string,
    context: string | null,
    wslDistro: string | null,
  ): Promise<boolean> {
    const where = this.deps.hostLabel(host)
    const published = publishedImageName(image, repository)
    try {
      const result = await this.run(
        host,
        pullImageScript({ published, image: image.tag, recipe: recipeDigest(image), context }),
        this.timing.pullMs,
        { wslDistro },
      )
      const said = /^@@pull (ok|mismatch|failed)$/mu.exec(result.stdout)?.[1]
      if (said === 'ok') {
        this.log(`BuildDog's container image was pulled to ${where} from ${published}.`)
        return true
      }
      // not-copy: Why a pull did not work goes only to the log; the chat says that the image is being built.
      const why =
        said === 'mismatch'
          ? 'its recipe label is not the one that this build works out'
          : result.code === null
            ? 'it did not finish in time'
            : lastLine(result) || 'Docker said nothing'
      this.log(`BuildDog's container image was not pulled to ${where} from ${published}, so it is built: ${why}`)
      return false
    } catch (error) {
      this.log(`BuildDog's container image was not pulled to ${where}, so it is built: ${String(error)}`)
      return false
    }
  }

  /** Build the image on a host; why not, in words, when it was not built. */
  private async buildImage(
    host: ContainerHost,
    image: ContainerImage,
    context: string | null,
    wslDistro: string | null,
  ): Promise<string | null> {
    const where = this.deps.hostLabel(host)
    let built: HostResult
    if (image.server) {
      // The server's layers are copied from a context sent with the build:
      // the SSH install's archive, with the Node for the host's architecture.
      const archive = await this.serverContext(host, image, image.server, context, wslDistro)
      if (typeof archive === 'string') return archive
      built = await this.run(host, buildImageFromContextScript(image.tag, context), this.timing.buildMs, {
        input: archive,
        holdUntil: BUILD_READY_MARKER,
        wslDistro,
      })
    } else
      built = await this.run(host, buildImageScript(image.tag, image.dockerfile, context), this.timing.buildMs, {
        wslDistro,
      })
    return built.code === 0
      ? null
      : copy.main.environments.container.containerMachines.buildDogsContainerImageDidNot(where, lastLine(built))
  }

  /**
   * The build's context for an image that carries the server: the archive an
   * SSH machine's install is sent (the pinned Node for the architecture that
   * Docker on the host runs, and this build's server tree), with the
   * Dockerfile and the install's markers. Why not, in words, when there is none.
   */
  private async serverContext(
    host: ContainerHost,
    image: ContainerImage,
    server: ImageServer,
    context: string | null,
    wslDistro: string | null,
  ): Promise<Buffer | string> {
    const where = this.deps.hostLabel(host)
    const asked = await this.run(host, dockerArchScript(context), this.timing.statusMs, { wslDistro })
    const arch = /^@@arch (\S*)$/mu.exec(asked.stdout)?.[1] ?? ''
    const target: RemoteNodeTarget | null = arch === 'amd64' ? 'linux-x64' : arch === 'arm64' ? 'linux-arm64' : null
    if (!target) return copy.main.environments.container.containerMachines.noServerForArch(where, arch)
    const payload = await this.deps.machines.serverPayload?.(target, where)
    // The plan and the payload are read from one tree: a tree that changed between them is a new plan.
    if (!payload || payload.tree.digest !== server.digest) return copy.server.noServerInBuild.container
    const archive = await buildInstallArchive({
      node: payload.node.binary,
      server: { dir: payload.tree.dir, version: server.version },
      extra: imageContextFiles(image, payload.node.digest),
    })
    return archive.tarGz
  }

  /** Start Colima where it is installed and stopped, with its own saved settings. */
  async startDocker(host: ContainerHost): Promise<DockerStatus> {
    const before = await this.status(host)
    if (before.canStart !== 'colima') return before
    const result = await this.run(host, startColimaScript(), this.timing.startDockerMs)
    if (result.code === 0) return this.status(host)
    const said = lastLine(result)
    this.log(`colima start on ${this.deps.hostLabel(host)}: ${said}`)
    const after = await this.status(host)
    return after.state === 'ready'
      ? after
      : { ...after, words: copy.main.environments.container.containerMachines.colimaDidNotStart(said) }
  }

  /**
   * Install Colima and Docker's command with Homebrew, on this computer only,
   * when it is a Mac with Homebrew and no Docker. The person pressed Install;
   * nothing else calls this. Docker as it stands afterwards, with what
   * Homebrew said when the install did not work.
   */
  async installDocker(host: ContainerHost): Promise<DockerStatus> {
    const before = await this.status(host)
    if (host.kind !== 'local' || before.state !== 'missing' || before.os !== 'Darwin' || !before.homebrew) return before
    const result = await this.run(host, installColimaScript(), this.timing.installMs)
    if (result.code === 0) return this.status(host)
    const said = lastLine(result)
    this.log(`brew install colima docker on ${this.deps.hostLabel(host)}: ${said}`)
    const after = await this.status(host)
    return after.state === 'missing'
      ? { ...after, words: copy.main.environments.container.containerMachines.homebrewDidNotInstall(said) }
      : after
  }

  /** How much the host's repository cache holds, or null when it has none or could not be read. */
  async repoCache(host: ContainerHost): Promise<RepoCache | null> {
    try {
      const result = await this.run(host, repoCacheScript({ volume: this.deps.reposVolume }), this.timing.statusMs)
      const cache = parseRepoCache(result.stdout)
      if (!cache && result.code !== 0)
        this.log(`The repository cache on ${this.deps.hostLabel(host)} could not be read: ${lastLine(result)}`)
      return cache
    } catch (error) {
      this.log(`The repository cache on ${this.deps.hostLabel(host)} could not be read: ${String(error)}`)
      return null
    }
  }

  /**
   * Clear the host's repository cache, once no clone is using it: Clear waits
   * for the lock that each one holds. Every clone keeps working, since each is
   * a full copy; the next clone of a repository fetches it again.
   */
  async clearRepoCache(host: ContainerHost): Promise<{ ok: true } | { ok: false; message: string }> {
    const where = this.deps.hostLabel(host)
    const result = await this.run(host, clearRepoCacheScript({ volume: this.deps.reposVolume }), this.timing.clearMs)
    const said = /^@@cleared (\S+)/mu.exec(result.stdout)?.[1]
    if (said === 'yes' || said === 'none') return { ok: true }
    this.log(`The repository cache on ${where} was not cleared (${said ?? 'no answer'}): ${lastLine(result)}`)
    return {
      ok: false,
      message:
        said === 'busy'
          ? copy.main.environments.container.containerMachines.theCacheIsStillInUse(where)
          : copy.main.environments.container.containerMachines.theCacheWasNotCleared(where, lastLine(result)),
    }
  }

  /** Whether GitHub is signed in on the host's logins volume; null when that could not be read. */
  async gitHubSignedIn(host: ContainerHost): Promise<boolean | null> {
    try {
      const result = await this.run(
        host,
        gitHubSignedInScript({ loginsVolume: this.deps.loginsVolume }),
        this.timing.statusMs,
      )
      const said = /^@@github (yes|no)$/mu.exec(result.stdout)?.[1]
      return said ? said === 'yes' : null
    } catch {
      return null
    }
  }

  /**
   * Sign GitHub in at a place with no container of the person's own: a
   * short-lived container is made there, with the logins volume that every
   * container there mounts, GitHub's sign-in runs in it as it does in any
   * container, and it is deleted again. The chat containers made there later
   * have the login.
   */
  async signInGitHub(host: ContainerHost): Promise<{ ok: true } | { ok: false; message: string }> {
    const signingIn = copy.main.environments.container.containerMachines.signingInToGitHub
    const made = await this.create(
      { host, label: this.deps.hostLabel(host), clone: null, forChat: true },
      // Kept as being made, so it is never listed as a chat container that no chat owns.
      { stayPreparing: signingIn },
    )
    if (!made.ok) return made
    try {
      // GitHub's sign-in is named `github` (server/machine/machine-sign-in.ts).
      return await this.deps.machines.signIn(made.id, 'github')
    } finally {
      this.deps.machines.setPreparing(made.id, null)
      const removed = await this.deps.machines.forget(made.id).catch(() => null)
      if (!removed?.ok)
        this.log(`The container made to sign in to GitHub on ${this.deps.hostLabel(host)} was not deleted.`)
    }
  }

  /**
   * A container on `host`, made for a chat: Docker must answer there; Studio's image is
   * built on first use; the container is saved as a machine before Docker is
   * asked to start it, gets Studio's server, and the repository asked for is
   * cloned in. Anything that fails after the container started deletes it
   * again, so nothing is left behind.
   */
  async create(
    request: ContainerCreateRequest,
    options: {
      // The words its row keeps once it is made, for a container that is used at once and then deleted.
      stayPreparing?: string
      /** Each step of its making, in words, as it starts, for a caller that shows them (a chat being set up). */
      onStep?: (words: string) => void
    } = {},
  ): Promise<ContainerCreateResult> {
    const where = this.deps.hostLabel(request.host)
    const label = request.label.trim().slice(0, 60)
    if (!label) return { ok: false, message: copy.main.environments.container.containerMachines.giveTheContainerAName }
    // A chat's container is never listed as a machine, so its name need not be told apart.
    if (!request.forChat && this.deps.machines.list().some((entry) => entry.label === label))
      return { ok: false, message: copy.main.environments.container.containerMachines.isAlreadyOneOfYour(label) }
    const address = request.clone?.trim() ? cloneAddress(request.clone) : null
    if (request.clone?.trim() && !address)
      return {
        ok: false,
        message: copy.main.environments.container.containerMachines.isNotARepositoryAddress(request.clone.trim()),
      }
    if (this.serverMissing()) return { ok: false, message: copy.server.noServerInBuild.container }
    // The agent that the chat starts on, or why a container cannot run it, before anything is made.
    const needed = this.agentFor(request.agent)
    if (!needed.ok) return needed
    options.onStep?.(copy.main.environments.container.containerMachines.checkingDockerOn(where))
    const planned = await this.plannedImage()
    if (!planned.ok) return { ok: false, message: planned.message }
    const image = planned.image
    const docker = await this.status(request.host)
    if (docker.state !== 'ready') return { ok: false, message: docker.words }
    const id = randomBytes(8).toString('hex')
    const name = `sprintengine-${id}`
    const context = docker.context ?? null
    const wslDistro = docker.wslDistro ?? null
    const step = (words: string) => {
      this.deps.machines.setPreparing(id, words)
      options.onStep?.(words)
    }
    let recorded = false
    try {
      // Saved before anything is built or started: the person sees it on the
      // list at once, and a making cut short (Studio quits, the machine goes
      // away) is still there to be deleted, never left running unseen.
      const container: SavedContainer = {
        host: request.host,
        name,
        context,
        ...(wslDistro ? { wslDistro } : {}),
        image: image.tag,
        agents: [],
        agentCache: true,
        createdAt: this.deps.now?.() ?? Date.now(),
        provisioning: true,
        ...(image.server ? { serverInImage: true } : {}),
        repoCache: true,
        ...(request.forChat ? { chat: { workspaceId: null } } : {}),
      }
      this.deps.machines.addContainer({
        id,
        label,
        destination: name,
        resolved: null,
        environmentId: null,
        // A container's server keeps running between chats: nothing else runs in it.
        settings: { ...DEFAULT_SSH_ENVIRONMENT_SETTINGS, keepRunning: true },
        addedAt: container.createdAt,
        container,
      })
      recorded = true
      const unbuilt = await this.ensureImage(request.host, image, docker, step)
      if (unbuilt) {
        await this.deps.machines.forget(id)
        recorded = false
        return { ok: false, message: unbuilt }
      }
      if (needed.agent) {
        // Installed before the container starts, from the image just made, so its chat finds it there.
        // It is a step only when the cache lacks it: one installed already is found at once.
        const agent = needed.agent
        const uninstalled = await this.installAgentAt(request.host, agent, image.tag, context, wslDistro, () =>
          step(copy.main.environments.container.containerAgents.installing(agent.name, where)),
        )
        if (uninstalled) {
          await this.deps.machines.forget(id)
          recorded = false
          return { ok: false, message: uninstalled }
        }
        this.deps.machines.updateContainer(id, { agents: [needed.agent.cli] })
      }
      step(copy.main.environments.container.containerMachines.startingTheContainerOn(where))
      const started = await this.run(
        request.host,
        runContainerScript({
          name,
          image: image.tag,
          machineId: id,
          context,
          loginsVolume: this.deps.loginsVolume,
          reposVolume: this.deps.reposVolume,
          agentsVolume: this.deps.agentsVolume,
        }),
        this.timing.runMs,
        { wslDistro },
      )
      if (started.code === null) {
        // Docker did not answer in time, and its own command may still be
        // starting the container: the record is kept, so it stays listed and
        // can be deleted once Docker answers, never dropped while it may run.
        return {
          ok: false,
          message: copy.main.environments.container.containerMachines.dockerOnDidNotAnswer(where),
        }
      }
      if (started.code !== 0) {
        const removed = await this.deps.machines.forget(id)
        recorded = !removed.ok
        return {
          ok: false,
          message: copy.main.environments.container.containerMachines.theContainerDidNotStart(where, lastLine(started)),
        }
      }
      // The host's logins volume ready for every CLI: its folders, its first files, the home's links.
      const unprepared = await this.prepareLogins(request.host, name, context, wslDistro)
      if (unprepared) {
        await this.deps.machines.forget(id)
        recorded = false
        return { ok: false, message: unprepared }
      }
      step(copy.main.environments.container.containerMachines.startingBuildDogsServerInThe)
      const connected = await this.deps.machines.connect(id)
      if (!connected.ok) {
        await this.deps.machines.forget(id)
        recorded = false
        return { ok: false, message: connected.message }
      }
      this.deps.machines.updateContainer(id, { provisioning: false })
      let folder: string | null = null
      if (address) {
        step(copy.main.environments.container.containerMachines.cloning(request.clone!.trim()))
        const cloned = await this.clone(id, address)
        // The container is made either way: a clone that failed is said, and can be tried again.
        if (!cloned.ok) return { ok: true, id, folder: null, cloneFailed: cloned.message }
        folder = cloned.folder
      }
      return { ok: true, id, folder }
    } catch (error) {
      if (recorded && this.deps.machines.get(id)?.container?.provisioning)
        await this.deps.machines.forget(id).catch(() => undefined)
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    } finally {
      this.deps.machines.setPreparing(id, options.stayPreparing ?? null)
    }
  }

  /** The agent that a chat on `cli` needs in a container, or why none can run it; none when no CLI is named. */
  private agentFor(cli: string | undefined): { ok: true; agent: AgentRecipe | null } | { ok: false; message: string } {
    if (!cli) return { ok: true, agent: null }
    const entries = this.deps.agentEntries?.()
    // A caller that does not say which agents are registered installs the one that a recipe names, if any.
    return entries ? containerAgentOfCli(cli, entries) : { ok: true, agent: agentRecipe(cli) }
  }

  /** Install an agent in a host's agent cache when it lacks it; why not, in words, when it could not be. */
  private async installAgentAt(
    host: ContainerHost,
    agent: AgentRecipe,
    image: string,
    context: string | null,
    wslDistro: string | null,
    // Told when the cache lacks it, as its install starts (or waits on another's).
    onInstalling?: () => void,
  ): Promise<string | null> {
    const where = this.deps.hostLabel(host)
    const result = await this.run(
      host,
      installAgentScript({
        agent,
        image,
        context,
        volume: this.deps.agentsVolume,
        network: this.deps.agentInstallNetwork ?? null,
      }),
      this.timing.agentMs,
      {
        wslDistro,
        onLine: (line) => {
          if (line === '@@agent installing') onInstalling?.()
        },
      },
    )
    const said = /^@@agent (installed|present)$/mu.exec(result.stdout)?.[1]
    if (said) {
      if (said === 'installed') this.log(`${agent.name} was installed in the agent cache on ${where}.`)
      return null
    }
    const why =
      result.code === null ? copy.main.environments.container.containerMachines.itDidNotFinishIn : lastLine(result)
    this.log(`${agent.name} was not installed in the agent cache on ${where}: ${why || 'it said nothing'}`)
    return copy.main.environments.container.containerAgents.couldNotBeInstalled(agent.name, where, why)
  }

  /**
   * Give a container an agent on another CLI, for a second agent started in
   * its chat: installed in its place's agent cache when the cache lacks it,
   * which the running container sees at once, since the cache is a volume
   * that it has mounted. Its server is then asked to look for the CLI again.
   */
  async installAgent(id: string, cli: string): Promise<{ ok: true } | { ok: false; message: string }> {
    const saved = this.deps.machines.get(id)
    const container = saved?.container
    if (!container)
      return { ok: false, message: copy.main.environments.container.containerMachines.thatContainerIsNoLonger }
    const needed = this.agentFor(cli)
    if (!needed.ok) return needed
    if (!needed.agent) return { ok: true }
    if (!container.agentCache)
      return {
        ok: false,
        message: copy.main.environments.container.containerAgents.isNotInThisContainersImage(needed.agent.name),
      }
    const failed = await this.installAgentAt(
      container.host,
      needed.agent,
      container.image,
      container.context ?? null,
      container.wslDistro ?? null,
    )
    if (failed) return { ok: false, message: failed }
    const agents = container.agents ?? []
    if (!agents.includes(needed.agent.cli))
      this.deps.machines.updateContainer(id, { agents: [...agents, needed.agent.cli] })
    // The server held "not installed" for this CLI; a fresh look finds it, and every list after it does.
    const owner = await this.deps.machines.ownerClient?.(id).catch(() => null)
    if (owner?.ok) await owner.client.request('cliRuntimes.detect', { cli }).catch(() => undefined)
    return { ok: true }
  }

  /**
   * Clone a repository into a container, with the container's own
   * credentials: through the host's repository cache when the container has
   * it mounted, directly when it does not or when the cache did not work,
   * which the log says.
   */
  async clone(id: string, typed: string): Promise<{ ok: true; folder: string } | { ok: false; message: string }> {
    const container = this.deps.machines.get(id)?.container
    if (!container)
      return { ok: false, message: copy.main.environments.container.containerMachines.thatContainerIsNoLonger }
    const address = cloneAddress(typed)
    if (!address)
      return {
        ok: false,
        message: copy.main.environments.container.containerMachines.isNotARepositoryAddress(typed.trim()),
      }
    const folder = cloneFolderName(address)
    // A credential in the address would reach the helper and a mirror every container there reads: cloned directly.
    const useCache = container.repoCache === true && !carriesCredential(address)
    const result = await this.run(
      container.host,
      cloneScript({
        name: container.name,
        address,
        folder,
        context: container.context,
        cache: useCache
          ? {
              volume: this.deps.reposVolume,
              loginsVolume: this.deps.loginsVolume,
              image: container.image,
              mirror: mirrorName(address, folder),
            }
          : null,
      }),
      this.timing.cloneMs,
      { wslDistro: container.wslDistro ?? null },
    )
    const where = this.deps.hostLabel(container.host)
    const cacheFailed = /^@@cache failed ?(.*)$/mu.exec(result.stdout)
    if (cacheFailed)
      this.log(
        `The repository cache on ${where} did not work for a clone into ${container.name}, so it was cloned directly: ${cacheFailed[1] || 'it said nothing'}`,
      )
    else if (!container.repoCache)
      this.log(`${container.name} was made before the repository cache, so the clone into it was made directly.`)
    const ok = /^@@clone ok (\S+)$/mu.exec(result.stdout)
    if (ok) return { ok: true, folder: ok[1]! }
    const exists = /^@@clone exists (\S+)$/mu.exec(result.stdout)
    if (exists)
      return { ok: false, message: copy.main.environments.container.containerMachines.isAlreadyThereInThe(exists[1]) }
    if (result.code === null)
      return { ok: false, message: copy.main.environments.container.containerMachines.theCloneDidNotFinish }
    return {
      ok: false,
      message: copy.main.environments.container.containerMachines.gitCloneDidNotWork(lastLine(result)),
    }
  }

  /**
   * What exists only inside the container (unpushed branches, uncommitted
   * changes, detached commits, stashes), and how many chats run in it now,
   * or why that could not be read.
   */
  async unpushed(id: string): Promise<ContainerUnpushed> {
    const container = this.deps.machines.get(id)?.container
    if (!container)
      return { ok: false, message: copy.main.environments.container.containerMachines.thatContainerIsNoLonger }
    const where = this.deps.hostLabel(container.host)
    try {
      const result = await this.run(
        container.host,
        unpushedScript(container.name, container.context ?? null),
        this.timing.unpushedMs,
        { wslDistro: container.wslDistro ?? null },
      )
      const work = parseUnpushed(result.stdout)
      if (!work)
        return {
          ok: false,
          message: copy.main.environments.container.containerMachines.buildDogCouldNotLookInside(
            where,
            lastLine(result),
          ),
        }
      return { ok: true, ...work, chats: await this.chats(id) }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * How many chats its own server holds, in any phase: a chat whose start was
   * cut short is in it too, and goes with it. Null when it is not connected
   * or did not answer.
   */
  private async chats(id: string): Promise<number | null> {
    const connection = this.deps.machines.connection(id)
    if (!connection) return null
    try {
      const listed = await connection.owner.request('conversation.list', {})
      return listed.conversations.length
    } catch {
      return null
    }
  }
}
