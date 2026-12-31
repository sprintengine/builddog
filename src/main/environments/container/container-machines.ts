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
import { errorMessage } from '../../../shared/errors'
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
import { containerPolicyRefusal } from './container-policy'
import { installsRefusal } from '../../../server/policy/installs-policy'
import { sshMachinesRefusal } from '../ssh/ssh-policy'
import { agentPolicyRefusal } from '../../agent-policy'
import { cloneAddress, cloneFolderName, parseDockerStatus } from './container-scripts'
import type { DockerDriver, DockerEngine, StepEnd } from './docker-driver'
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
  /**
   * The steps that a host takes for its containers (docker-driver.ts). On
   * Windows, `engine` names the Docker that they use. `interactive` lets an
   * SSH machine ask the person through Studio's dialogs.
   */
  docker(host: ContainerHost, engine?: DockerEngine | null, options?: { interactive?: boolean }): DockerDriver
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

/**
 * On Windows, the Docker that a status or a container names: Docker on
 * Windows, or a WSL distribution's; null when it names neither.
 */
function engineOf(on: DockerEngine | null | undefined): DockerEngine | null {
  if (on?.dockerOnWindows) return { dockerOnWindows: true }
  if (on?.wslDistro) return { wslDistro: on.wslDistro }
  return null
}

/** Why a step did not work, in its own last line, else that it did not finish or said nothing. */
const whyNot = (end: Exclude<StepEnd, { ok: true }>): string =>
  end.said ||
  (end.timedOut
    ? copy.main.environments.container.containerMachines.itDidNotFinishIn
    : copy.main.environments.container.containerMachines.itSaidNothing)

export class ContainerMachines {
  private readonly timing: typeof TIMING
  private readonly log: (message: string) => void
  private toldNoServer = false
  /**
   * On Windows, the Docker that answered when this computer was last asked:
   * Docker on Windows or a WSL distribution's. Its place's own steps (its
   * caches, its GitHub sign-in) use it. A container's steps use its own.
   */
  private localEngine: DockerEngine | null = null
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
   * The steps that a host takes. On an SSH machine ssh may need to ask (a
   * passphrase), so the dialogs listen first, unless the step is `quiet`,
   * when nothing may ask the person anything. On Windows the steps use
   * `engine`, a container's own Docker, else the one that answered last.
   */
  private async docker(
    host: ContainerHost,
    { quiet, engine }: { quiet?: boolean; engine?: DockerEngine | null } = {},
  ): Promise<DockerDriver> {
    const ask = host.kind === 'ssh' && quiet !== true
    const chosen = this.windows(host) ? (engineOf(engine) ?? this.localEngine) : null
    if (this.windows(host) && !chosen) throw new Error(copy.main.environments.container.windowsDocker.noDockerAnswers)
    if (ask) await this.deps.machines.readyToAsk()
    return this.deps.machines.docker(host, chosen, { interactive: ask })
  }

  /** The image a container gets now, or why it cannot be worked out, in words. */
  private async plannedImage(): Promise<{ ok: true; image: ContainerImage } | { ok: false; message: string }> {
    try {
      return { ok: true, image: await this.deps.image() }
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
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
    // Said as the place's own words, so nothing is offered, installed or started there.
    const off = containerPolicyRefusal()
    if (off) return { ...parseDockerStatus('', where), state: 'unusable', words: off }
    const refused = host.kind === 'ssh' ? sshMachinesRefusal() : null
    if (refused) return { ...parseDockerStatus('', where), words: refused }
    const planned = await this.plannedImage()
    const plan = planned.ok
      ? { image: { tag: planned.image.tag, agents: planned.image.agents, refused: planned.image.refused } }
      : { imageProblem: planned.message }
    if (this.windows(host)) {
      const status = await windowsDockerStatus(this.deps.windowsDocker ?? this.windowsProbe(), {
        image: planned.ok ? planned.image.tag : 'builddog-agent:none',
        context,
        where,
        timeoutMs: this.timing.statusMs,
        lastAnswered: this.lastWslDistro,
        log: this.log,
      })
      this.localEngine = engineOf(status)
      if (status.wslDistro) this.lastWslDistro = status.wslDistro
      return { ...status, ...(planned.ok ? {} : { imageReady: false }), ...plan }
    }
    try {
      const docker = await this.docker(host, { quiet })
      const { status, said } = await docker.status(
        { image: planned.ok ? planned.image.tag : 'builddog-agent:none', context, where },
        { timeoutMs: this.timing.statusMs },
      )
      if (status.state === 'unreachable' && said) this.log(`Docker on ${where}: ${said}`)
      return { ...status, ...(planned.ok ? {} : { imageReady: false }), ...plan }
    } catch (error) {
      this.log(`Docker on ${where} could not be asked: ${errorMessage(error)}`)
      return { ...parseDockerStatus('', where), ...plan }
    }
  }

  /** This PC's own way to find its Docker, with the status asked of Docker on Windows and of a distribution's. */
  private windowsProbe(): WindowsDockerProbe {
    return windowsDockerProbe({
      exeStatus: (input, timeoutMs) =>
        this.deps.machines.docker({ kind: 'local' }, { dockerOnWindows: true }).status(input, { timeoutMs }),
      statusInDistro: (distro, input, timeoutMs) =>
        this.deps.machines.docker({ kind: 'local' }, { wslDistro: distro }).status(input, { timeoutMs }),
    })
  }

  /** Ready the host's logins volume in a container; why not, in words, when it could not be. */
  private async prepareLogins(
    host: ContainerHost,
    name: string,
    context: string | null,
    engine: DockerEngine | null,
    cli: string | undefined,
  ): Promise<string | null> {
    const docker = await this.docker(host, { engine })
    const prepared = await docker.prepareLogins(name, context, { timeoutMs: this.timing.runMs, chat: { cli } })
    if (prepared.ok) return null
    const why = whyNot(prepared)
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
    const engine = engineOf(docker)
    const key = JSON.stringify([host, docker.context ?? null, engine, image.tag])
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
    shared.done = this.obtainImage(host, image, docker.context ?? null, engine, say).finally(() => {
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
    engine: DockerEngine | null,
    say: (words: string) => void,
  ): Promise<string | null> {
    const where = this.deps.hostLabel(host)
    const published = this.deps.publishedImages
    // Only an image with the server is ever published.
    if (published && image.server) {
      say(copy.main.environments.container.containerMachines.downloadingBuildDogsContainerImageTo(where))
      if (await this.pullImage(host, image, published, context, engine)) return null
    }
    say(copy.main.environments.container.containerMachines.buildingBuildDogsContainerImageOn(where))
    return this.buildImage(host, image, context, engine)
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
    engine: DockerEngine | null,
  ): Promise<boolean> {
    const where = this.deps.hostLabel(host)
    const published = publishedImageName(image, repository)
    try {
      const docker = await this.docker(host, { engine })
      const result = await docker.pull(
        { published, image: image.tag, recipe: recipeDigest(image), context },
        { timeoutMs: this.timing.pullMs },
      )
      const said = result.pulled
      if (said === 'ok') {
        this.log(`BuildDog's container image was pulled to ${where} from ${published}.`)
        return true
      }
      // not-copy: Why a pull did not work goes only to the log; the chat says that the image is being built.
      const why =
        said === 'mismatch'
          ? 'its recipe label is not the one that this build works out'
          : result.timedOut
            ? 'it did not finish in time'
            : result.said || 'Docker said nothing'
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
    engine: DockerEngine | null,
  ): Promise<string | null> {
    const where = this.deps.hostLabel(host)
    let built: StepEnd
    if (image.server) {
      // The server's layers are copied from a context sent with the build:
      // the SSH install's archive, with the Node for the host's architecture.
      const archive = await this.serverContext(host, image, image.server, context, engine)
      if (typeof archive === 'string') return archive
      const docker = await this.docker(host, { engine })
      built = await docker.buildFromContext({ image: image.tag, archive, context }, { timeoutMs: this.timing.buildMs })
    } else {
      const docker = await this.docker(host, { engine })
      built = await docker.build(
        { image: image.tag, dockerfile: image.dockerfile, context },
        { timeoutMs: this.timing.buildMs },
      )
    }
    return built.ok
      ? null
      : copy.main.environments.container.containerMachines.buildDogsContainerImageDidNot(where, built.said)
  }

  /**
   * An image that is never published (residents-image.ts), built on a host
   * when it is not there yet. The Docker that has it, or why not, in words.
   * `onBuilding` is told only when it has to be built. A container that was
   * made `before` stays with the Docker that has its volumes, so the image is
   * built there, whichever Docker is the current one now.
   */
  async ensureBuilt(
    host: ContainerHost,
    image: ContainerImage,
    onBuilding: () => void,
    before: (DockerEngine & { context?: string | null }) | null = null,
  ): Promise<{ ok: true; context: string | null; engine: DockerEngine | null } | { ok: false; message: string }> {
    const refused = containerPolicyRefusal()
    if (refused) return { ok: false, message: refused }
    if (this.serverMissing()) return { ok: false, message: copy.server.noServerInBuild.container }
    const current = before ? null : await this.status(host)
    if (current && current.state !== 'ready') return { ok: false, message: current.words }
    const context = (before ?? current)?.context ?? null
    const engine = engineOf(before ?? current)
    const docker = await this.docker(host, { engine })
    const { status } = await docker.status(
      { image: image.tag, context, where: this.deps.hostLabel(host) },
      { timeoutMs: this.timing.statusMs },
    )
    if (status.state !== 'ready') return { ok: false, message: status.words }
    // `default` is whichever Docker is the current one, so once that is another the volumes are out of reach.
    const now = status.context || 'default'
    if (before && (context ?? 'default') === 'default' && now !== 'default')
      return { ok: false, message: copy.main.environments.container.residentsComputer.inAnotherDocker(now) }
    if (!status.imageReady) {
      onBuilding()
      const unbuilt = await this.buildImage(host, image, context, engine)
      if (unbuilt) return { ok: false, message: unbuilt }
    }
    return { ok: true, context, engine }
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
    engine: DockerEngine | null,
  ): Promise<Buffer | string> {
    const where = this.deps.hostLabel(host)
    const docker = await this.docker(host, { engine })
    const arch = await docker.arch(context, { timeoutMs: this.timing.statusMs })
    const target: RemoteNodeTarget | null = arch === 'amd64' ? 'linux-x64' : arch === 'arm64' ? 'linux-arm64' : null
    if (!target) return copy.main.environments.container.containerMachines.noServerForArch(where, arch)
    const payload = await this.deps.machines.serverPayload?.(target, where)
    // The plan and the payload are read from one tree: a tree that changed between them is a new plan.
    if (!payload || payload.tree.digest !== server.digest) return copy.server.noServerInBuild.container
    const archive = await buildInstallArchive({
      node: payload.node.binary,
      // With the terminal module for its processor, so that its chats' terminals run in it.
      server: { dir: payload.tree.dir, version: server.version, target },
      extra: imageContextFiles(image, payload.node.digest),
    })
    return archive.tarGz
  }

  /**
   * Start Colima where it is installed and stopped, with its own saved
   * settings, or Docker Desktop on Windows where nothing answers.
   */
  async startDocker(host: ContainerHost): Promise<DockerStatus> {
    const before = await this.status(host)
    if (before.canStart !== 'colima' && before.canStart !== 'docker-desktop') return before
    const desktop = before.canStart === 'docker-desktop'
    const docker = await this.docker(host, desktop ? { engine: { dockerOnWindows: true } } : {})
    const result = await docker.startDocker({ timeoutMs: this.timing.startDockerMs })
    if (result.ok) return this.status(host)
    const said = result.said
    this.log(`${desktop ? 'Docker Desktop' : 'colima start'} on ${this.deps.hostLabel(host)}: ${said}`)
    const after = await this.status(host)
    if (after.state === 'ready') return after
    return {
      ...after,
      words: desktop
        ? copy.main.environments.container.windowsDocker.dockerDesktopDidNotStart(said)
        : copy.main.environments.container.containerMachines.colimaDidNotStart(said),
    }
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
    const refused = installsRefusal()
    if (refused) return { ...before, words: refused }
    const result = await (await this.docker(host)).installDocker({ timeoutMs: this.timing.installMs })
    if (result.ok) return this.status(host)
    const said = result.said
    this.log(`brew install colima docker on ${this.deps.hostLabel(host)}: ${said}`)
    const after = await this.status(host)
    return after.state === 'missing'
      ? { ...after, words: copy.main.environments.container.containerMachines.homebrewDidNotInstall(said) }
      : after
  }

  /** How much the host's repository cache holds, or null when it has none or could not be read. */
  async repoCache(host: ContainerHost): Promise<RepoCache | null> {
    try {
      const docker = await this.docker(host)
      const result = await docker.repoCache({ volume: this.deps.reposVolume }, { timeoutMs: this.timing.statusMs })
      if (!result.cache && result.failed)
        this.log(`The repository cache on ${this.deps.hostLabel(host)} could not be read: ${result.said}`)
      return result.cache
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
    const docker = await this.docker(host)
    const result = await docker.clearRepoCache({ volume: this.deps.reposVolume }, { timeoutMs: this.timing.clearMs })
    const said = result.cleared
    if (said === 'yes' || said === 'none') return { ok: true }
    this.log(`The repository cache on ${where} was not cleared (${said ?? 'no answer'}): ${result.said}`)
    return {
      ok: false,
      message:
        said === 'busy'
          ? copy.main.environments.container.containerMachines.theCacheIsStillInUse(where)
          : copy.main.environments.container.containerMachines.theCacheWasNotCleared(where, result.said),
    }
  }

  /** Whether GitHub is signed in on the host's logins volume; null when that could not be read. */
  async gitHubSignedIn(host: ContainerHost): Promise<boolean | null> {
    try {
      const docker = await this.docker(host)
      return await docker.gitHubSignedIn({ loginsVolume: this.deps.loginsVolume }, { timeoutMs: this.timing.statusMs })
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
    const refused = containerPolicyRefusal() ?? (request.host.kind === 'ssh' ? sshMachinesRefusal() : null)
    if (refused) return { ok: false, message: refused }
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
    const name = `builddog-${id}`
    const context = docker.context ?? null
    const engine = engineOf(docker)
    const step = (words: string) => {
      this.deps.machines.setPreparing(id, words)
      options.onStep?.(words)
    }
    // Its making failed: what there is of it goes, and its record with it.
    const undo = async (message: string): Promise<ContainerCreateResult> => {
      await this.deps.machines.forget(id)
      return { ok: false, message }
    }
    try {
      // Saved before anything is built or started: the person sees it on the
      // list at once, and a making cut short (Studio quits, the machine goes
      // away) is still there to be deleted, never left running unseen.
      const container: SavedContainer = {
        host: request.host,
        name,
        context,
        ...(docker.wslDistro ? { wslDistro: docker.wslDistro } : {}),
        ...(docker.dockerOnWindows ? { dockerOnWindows: true } : {}),
        image: image.tag,
        agents: [],
        createdAt: this.deps.now?.() ?? Date.now(),
        provisioning: true,
        loginFiles: true,
        ...(image.server ? { serverInImage: true } : {}),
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
      const unbuilt = await this.ensureImage(request.host, image, docker, step)
      if (unbuilt) return await undo(unbuilt)
      if (needed.agent) {
        // Installed before the container starts, from the image just made, so its chat finds it there.
        // It is a step only when the cache lacks it: one installed already is found at once.
        const agent = needed.agent
        const uninstalled = await this.installAgentAt(request.host, agent, image.tag, context, engine, () =>
          step(copy.main.environments.container.containerAgents.installing(agent.name, where)),
        )
        if (uninstalled) return await undo(uninstalled)
        this.deps.machines.updateContainer(id, { agents: [needed.agent.cli] })
      }
      step(copy.main.environments.container.containerMachines.startingTheContainerOn(where))
      const driver = await this.docker(request.host, { engine })
      const started = await driver.run(
        {
          name,
          image: image.tag,
          machineId: id,
          context,
          loginsVolume: this.deps.loginsVolume,
          loginFiles: true,
          reposVolume: this.deps.reposVolume,
          agentsVolume: this.deps.agentsVolume,
        },
        { timeoutMs: this.timing.runMs },
      )
      if (!started.ok && started.timedOut) {
        // Docker did not answer in time, and its own command may still be
        // starting the container: the record is kept, so it stays listed and
        // can be deleted once Docker answers, never dropped while it may run.
        return {
          ok: false,
          message: copy.main.environments.container.containerMachines.dockerOnDidNotAnswer(where),
        }
      }
      if (!started.ok)
        return await undo(
          copy.main.environments.container.containerMachines.theContainerDidNotStart(where, started.said),
        )
      // Ready for every CLI: the shared logins' folders, the home's links to them, and its first files.
      const unprepared = await this.prepareLogins(request.host, name, context, engine, needed.agent?.cli)
      if (unprepared) return await undo(unprepared)
      step(copy.main.environments.container.containerMachines.startingBuildDogsServerInThe)
      const connected = await this.deps.machines.connect(id)
      if (!connected.ok) return await undo(connected.message)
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
      if (this.deps.machines.get(id)?.container?.provisioning)
        await this.deps.machines.forget(id).catch(() => undefined)
      return { ok: false, message: errorMessage(error) }
    } finally {
      this.deps.machines.setPreparing(id, options.stayPreparing ?? null)
    }
  }

  /** The agent that a chat on `cli` needs in a container, or why none can run it; none when no CLI is named. */
  private agentFor(cli: string | undefined): { ok: true; agent: AgentRecipe | null } | { ok: false; message: string } {
    if (!cli) return { ok: true, agent: null }
    // A CLI that the managed policy does not allow is never installed in a container.
    const refused = agentPolicyRefusal(cli)
    if (refused) return { ok: false, message: refused }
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
    engine: DockerEngine | null,
    // Told when the cache lacks it, as its install starts (or waits on another's).
    onInstalling?: () => void,
  ): Promise<string | null> {
    const where = this.deps.hostLabel(host)
    const docker = await this.docker(host, { engine })
    const result = await docker.installAgent(
      { agent, image, context, volume: this.deps.agentsVolume, network: this.deps.agentInstallNetwork ?? null },
      { timeoutMs: this.timing.agentMs, ...(onInstalling ? { onInstalling } : {}) },
    )
    const said = result.installed
    if (said) {
      if (said === 'installed') this.log(`${agent.name} was installed in the agent cache on ${where}.`)
      return null
    }
    const why = result.timedOut ? copy.main.environments.container.containerMachines.itDidNotFinishIn : result.said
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
    const failed = await this.installAgentAt(
      container.host,
      needed.agent,
      container.image,
      container.context ?? null,
      engineOf(container),
    )
    if (failed) return { ok: false, message: failed }
    // Kimi Code's models are written into this home too, now that it can run here.
    if (container.loginFiles)
      await this.prepareLogins(
        container.host,
        container.name,
        container.context ?? null,
        engineOf(container),
        needed.agent.cli,
      )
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
   * credentials: through the host's repository cache, directly when the
   * address carries a credential or when the cache did not work, which the
   * log says.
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
    const useCache = !carriesCredential(address)
    const docker = await this.docker(container.host, { engine: container })
    const result = await docker.clone(
      {
        name: container.name,
        address,
        folder,
        context: container.context ?? null,
        cache: useCache
          ? {
              volume: this.deps.reposVolume,
              loginsVolume: this.deps.loginsVolume,
              loginFiles: container.loginFiles,
              image: container.image,
              mirror: mirrorName(address, folder),
            }
          : null,
      },
      { timeoutMs: this.timing.cloneMs },
    )
    const where = this.deps.hostLabel(container.host)
    if (result.cacheFailed !== null)
      this.log(
        `The repository cache on ${where} did not work for a clone into ${container.name}, so it was cloned directly: ${result.cacheFailed || 'it said nothing'}`,
      )
    if (result.path) return { ok: true, folder: result.path }
    if (result.exists)
      return {
        ok: false,
        message: copy.main.environments.container.containerMachines.isAlreadyThereInThe(result.exists),
      }
    if (result.timedOut)
      return { ok: false, message: copy.main.environments.container.containerMachines.theCloneDidNotFinish }
    return {
      ok: false,
      message: copy.main.environments.container.containerMachines.gitCloneDidNotWork(result.said),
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
      const docker = await this.docker(container.host, { engine: container })
      const result = await docker.unpushed(container.name, container.context ?? null, {
        timeoutMs: this.timing.unpushedMs,
      })
      const work = result.work
      if (!work)
        return {
          ok: false,
          message: copy.main.environments.container.containerMachines.buildDogCouldNotLookInside(where, result.said),
        }
      return { ok: true, ...work, chats: await this.chats(id), ...(container.loginFiles ? { loginFiles: true } : {}) }
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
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
