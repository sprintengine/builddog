import {
  CONTAINER_LABEL,
  CONTAINER_MACHINE_LABEL,
  CONTAINER_NAME,
  IMAGE_LABEL,
  type ContainerWork,
  type DockerStatus,
} from '../../../shared/containers'
import { shellQuote } from './docker-host'
import {
  CHAT_HOME_SEEDS,
  CHAT_LOGINS_ENV,
  CHAT_LOGINS_FOLDERS,
  CHAT_LOGINS_LINKS,
  CHAT_LOGINS_VOLUME,
  GH_CONFIG,
  LOGINS_ENV,
  LOGINS_HOME_LINKS,
  LOGINS_LABEL,
  LOGINS_ROOT,
  LOGINS_SEEDS,
  LOGINS_VOLUME,
} from './container-logins'
import { REPOS_LABEL, REPOS_LOCK, REPOS_ROOT, REPOS_VOLUME } from './container-repos'
import {
  AGENTS_LABEL,
  AGENTS_ROOT,
  AGENTS_STORE,
  AGENTS_VOLUME,
  agentCommandPath,
  agentKey,
  type AgentRecipe,
  type AgentRelease,
  type ContainerArch,
} from './container-agents'
import { RECIPE_LABEL } from './container-image'
import { copy } from '../../../shared/copy'

// The shell scripts a container's host runs (docs/design/container-chats.md),
// as pure functions of what they act on, so each is read and tested here.
// Every one is POSIX `sh`, runs as the person on their own machine (this
// computer, or an SSH machine over their own ssh), and spells nothing bare
// but names Studio minted: a value from anywhere else is `shellQuote`d.
//
// Each prints its findings as `@@` lines, the way the SSH bootstrap does, so a
// login profile's greeting on an SSH machine is never mistaken for an answer.

/** The user every agent runs as inside the image (container-image.ts). */
export const CONTAINER_USER = 'node'
export const CONTAINER_HOME = '/home/node'
/** Where repositories are cloned inside a container. */
export const CONTAINER_WORK = '/home/node/work'

export function checkName(name: string): string {
  // not-copy: Container names are the ones that BuildDog made, so only a programming mistake reaches this.
  if (!CONTAINER_NAME.test(name)) throw new Error(`Not a container name BuildDog made: ${name}`)
  return name
}

/**
 * Docker's command on a host for one Docker context: the context a container
 * was made under is saved with it and named on every later call, so a person
 * switching their default context (Colima to Docker Desktop, say) does not
 * send Studio looking for its containers in the wrong engine. No context, or
 * `default`, is the host's own default (which `DOCKER_HOST` may point).
 */
export function dockerCommand(context: string | null | undefined): string {
  return ['docker', ...dockerContextArgs(context)].join(' ')
}

/** The words that name a Docker context on Docker's command line: none for the default. */
export function dockerContextArgs(context: string | null | undefined): string[] {
  if (!context || context === 'default') return []
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(context))
    throw new Error(copy.main.environments.container.containerScripts.notADockerContextName(context))
  return ['--context', context]
}

/** A heredoc delimiter no Dockerfile line will be. */
const DOCKERFILE_END = 'BUILDDOG_DOCKERFILE_END_7f3a'

export function checkImage(image: string): string {
  // not-copy: The image tag is one that BuildDog computed, so only a programming mistake reaches this.
  if (!/^[a-z0-9][a-z0-9._/-]{0,127}:[A-Za-z0-9._-]{1,128}$/u.test(image)) throw new Error(`Not an image tag: ${image}`)
  return image
}

/** Docker on the host, and whether `image` is there: `@@docker <state> …` and `@@image present|absent`. */
export function dockerStatusScript(image: string, context: string | null = null): string {
  const tag = checkImage(image)
  // The image is looked for under the context asked (a container's own), else the default.
  const inContext = dockerCommand(context)
  return [
    // What a place can be offered to set it up: its system, and whether Homebrew is there.
    'echo "@@os $(uname -s 2>/dev/null)"',
    'if command -v brew >/dev/null 2>&1; then echo "@@brew yes"; fi',
    'if ! command -v docker >/dev/null 2>&1; then',
    '  if command -v colima >/dev/null 2>&1; then echo "@@docker missing colima"; else echo "@@docker missing"; fi',
    '  exit 0',
    'fi',
    // Only one word counts as an answer, such as 29.1.3 or a build's `dev`: Docker
    // Desktop's stand-in `docker`, in a WSL distribution whose integration is off,
    // prints sentences and fails.
    `v="$(docker version --format '{{.Server.Version}}' 2>/dev/null)" || v=''`,
    `case "$v" in *[[:space:]]*) v='' ;; esac`,
    'if [ -n "$v" ]; then',
    '  ctx="$(docker context show 2>/dev/null)"',
    '  echo "@@docker ready $v"',
    '  echo "@@context $ctx"',
    `  if ${inContext} image inspect ${tag} >/dev/null 2>&1; then echo "@@image present"; else echo "@@image absent"; fi`,
    '  exit 0',
    'fi',
    'if command -v colima >/dev/null 2>&1; then',
    '  if colima status >/dev/null 2>&1; then echo "@@docker not-running colima-up"; else echo "@@docker stopped colima"; fi',
    'else',
    '  echo "@@docker not-running"',
    'fi',
  ].join('\n')
}

/** What `dockerStatusScript` printed, in the popover's words. `where` is "this Mac" or the SSH machine's name. */
export function parseDockerStatus(stdout: string, where: string): DockerStatus {
  const line = stdout
    .split('\n')
    .map((each) => each.trim())
    .find((each) => each.startsWith('@@docker '))
  const imageReady = /^@@image present$/mu.test(stdout)
  const parts = (line ?? '').split(/\s+/u).slice(1)
  const status = parseDockerState(parts, stdout, where, imageReady)
  const os = /^@@os (\S+)$/mu.exec(stdout)?.[1]
  return {
    ...status,
    ...(os ? { os } : {}),
    ...(/^@@brew yes$/mu.test(stdout) ? { homebrew: true as const } : {}),
  }
}

function parseDockerState(parts: string[], stdout: string, where: string, imageReady: boolean): DockerStatus {
  const state = parts[0]
  if (state === 'ready') {
    const version = parts[1] ?? ''
    const named = /^@@context (\S+)$/mu.exec(stdout)?.[1] ?? null
    const context = named && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(named) ? named : null
    const via = context === 'colima' || context?.startsWith('colima-') ? ' (Colima)' : ''
    return {
      state: 'ready',
      words: copy.main.environments.container.containerScripts.dockerIsRunningOn(version, where, via),
      imageReady,
      canStart: null,
      context,
      ...(version ? { version } : {}),
    }
  }
  if (state === 'stopped')
    return {
      state: 'stopped',
      words: copy.main.environments.container.containerScripts.colimaIsInstalledOnBut(where),
      imageReady: false,
      canStart: 'colima',
    }
  if (state === 'not-running')
    return {
      state: 'not-running',
      words:
        parts[1] === 'colima-up'
          ? copy.main.environments.container.containerScripts.colimaIsRunningOnBut(where)
          : copy.main.environments.container.containerScripts.dockerIsInstalledOnBut(where),
      imageReady: false,
      canStart: null,
    }
  if (state === 'missing')
    return {
      state: 'missing',
      words:
        parts[1] === 'colima'
          ? copy.main.environments.container.containerScripts.colimaIsOnButDockers(where)
          : copy.main.environments.container.containerScripts.dockerWasNotFoundOn(where),
      imageReady: false,
      canStart: null,
    }
  return {
    state: 'unreachable',
    words: copy.main.environments.container.containerScripts.buildDogCouldNotAskAbout(where),
    imageReady: false,
    canStart: null,
  }
}

/** Start Colima with its own saved settings; nothing about its size is changed. */
export function startColimaScript(): string {
  // not-copy: This is the shell command that starts Colima.
  return 'colima start'
}

/**
 * Install Colima and Docker's command with Homebrew, on a Mac where Homebrew
 * is there and no Docker is, once the person pressed Install. It runs as the
 * person and asks for no administrator rights.
 */
export function installColimaScript(): string {
  // not-copy: This is the shell command that installs Colima with Homebrew.
  return 'brew install colima docker'
}

/**
 * Build Studio's image from its Dockerfile, carried in the script itself (no
 * build context: it copies nothing in), so the script is all a host is sent.
 */
export function buildImageScript(image: string, dockerfile: string, context: string | null = null): string {
  if (dockerfile.split('\n').some((line) => line.trim() === DOCKERFILE_END))
    // not-copy: The Dockerfile is BuildDog's own, so only a programming mistake puts the heredoc's end line in it.
    throw new Error('The Dockerfile holds the line that ends it.')
  return [
    `${dockerCommand(context)} build -q -t ${checkImage(image)} --label ${IMAGE_LABEL}=agent - <<'${DOCKERFILE_END}'`,
    dockerfile.replace(/\n$/u, ''),
    DOCKERFILE_END,
  ].join('\n')
}

/** The line the build prints once it has read all of itself: the context follows on stdin. */
export const BUILD_READY_MARKER = '@@BUILD_CONTEXT'

/**
 * Build Studio's image from a context sent on stdin: a gzipped tar holding
 * the Dockerfile and the server's files (`imageContextFiles`). The script
 * says it is ready first, so an SSH machine's shell has read all of it before
 * any of the context is written (`holdUntil`).
 */
export function buildImageFromContextScript(image: string, context: string | null = null): string {
  return [
    `echo ${BUILD_READY_MARKER}`,
    `exec ${dockerCommand(context)} build -q -t ${checkImage(image)} --label ${IMAGE_LABEL}=agent -`,
  ].join('\n')
}

/** A published image's name: a registry, with a port when it has one, a repository and a tag. */
export function checkPublished(name: string): string {
  // not-copy: The published name is one that BuildDog worked out, so only a programming mistake reaches this.
  if (!/^[a-z0-9][a-z0-9.-]*(:[0-9]{1,5})?(\/[a-z0-9][a-z0-9._-]*)+:[A-Za-z0-9._-]{1,128}$/u.test(name))
    throw new Error(`Not a published image name: ${name}`)
  return name
}

/**
 * Pull this build's image from where releases publish it, and keep it under
 * the tag that a build would have given it, so that everything after treats
 * it as one built here. It is used only when its recipe label names the
 * recipe that this build works out (`recipe`), and the published name is
 * removed again either way, leaving only the image's own tag. Prints
 * `@@pull ok`, `@@pull mismatch` or `@@pull failed`, with Docker's last word on
 * stderr; it never fails by itself, because a build follows a pull that did
 * not work.
 */
export function pullImageScript(input: {
  published: string
  image: string
  recipe: string
  context?: string | null
}): string {
  const docker = dockerCommand(input.context)
  const published = checkPublished(input.published)
  const image = checkImage(input.image)
  // not-copy: The recipe digest is BuildDog's own, so only a programming mistake reaches this.
  if (!/^[a-f0-9]{64}$/u.test(input.recipe)) throw new Error('Not a recipe digest.')
  return [
    `if ! said="$(${docker} pull -q ${published} 2>&1)"; then`,
    `  echo "@@pull failed"; printf '%s\\n' "$said" | tail -n 1 >&2; exit 0`,
    'fi',
    `got="$(${docker} image inspect --format '{{ index .Config.Labels "${RECIPE_LABEL}" }}' ${published} 2>/dev/null)"`,
    `if [ "$got" != '${input.recipe}' ]; then`,
    `  ${docker} image rm ${published} >/dev/null 2>&1`,
    '  echo "@@pull mismatch"; exit 0',
    'fi',
    `if ! said="$(${docker} tag ${published} ${image} 2>&1)"; then`,
    `  ${docker} image rm ${published} >/dev/null 2>&1`,
    `  echo "@@pull failed"; printf '%s\\n' "$said" | tail -n 1 >&2; exit 0`,
    'fi',
    `${docker} image rm ${published} >/dev/null 2>&1`,
    'echo "@@pull ok"',
  ].join('\n')
}

/** The architecture Docker on a host runs containers for, as Go names it: `@@arch amd64` or `@@arch arm64`. */
export function dockerArchScript(context: string | null = null): string {
  return `echo "@@arch $(${dockerCommand(context)} version --format '{{.Server.Arch}}')"`
}

/** The volume that is a container's home: its repositories, worktrees and Studio's server, kept across a rebuild. */
export function homeVolumeName(name: string): string {
  return `${checkName(name)}-home`
}

/**
 * Start a container: idle, labelled as Studio's, on Docker's default (full)
 * network, with every Linux capability dropped and no way to gain one through
 * a setuid program: nothing in it runs as root. Its home is a volume of its
 * own, made first with Studio's label, so a container made again from a new
 * image keeps its repositories, and deleting it removes only Studio's. The
 * host's logins volume (container-logins.ts) is mounted too, made the first
 * time, with each CLI pointed into it.
 */
export function runContainerScript(input: RunContainerInput): string {
  const docker = dockerCommand(input.context)
  const args = runContainerArgs(input)
  return [
    ...args.volumes.map((volume) => `${docker} ${volume.join(' ')} >/dev/null || exit 4`),
    // A run that fails ends the script with its failure: nothing after it may claim the container runs.
    `${docker} ${args.run.join(' ')} >/dev/null || exit 4`,
  ].join('\n')
}

/** A container to start, with its volumes: what `runContainerScript` and Docker on Windows both start. */
export type RunContainerInput = {
  name: string
  image: string
  machineId: string
  context?: string | null
  /** The host's logins volume; a suite names one of its own. */
  loginsVolume?: string
  /** A chat's container, which shares only the login files (`CHAT_LOGINS_ENV`). */
  loginFiles?: boolean
  /** The host's repository cache, mounted read-only; a suite names one of its own. */
  reposVolume?: string
  /** The host's agent cache, mounted read-only; a suite names one of its own. */
  agentsVolume?: string
  /** Variables that it is started with beside the logins' own. */
  env?: Readonly<Record<string, string>>
  /** False for a container that clones nothing, which does not mount the repository cache. */
  repos?: boolean
}

/**
 * Docker's words for starting a container, after `docker` and its context:
 * the volumes that are made first, each with BuildDog's label, and the
 * run itself. Every word is a name that BuildDog made or checked, so none
 * needs quoting.
 */
export function runContainerArgs(input: RunContainerInput): { volumes: string[][]; run: string[] } {
  const name = checkName(input.name)
  // not-copy: The machine id is one that BuildDog minted, so only a programming mistake reaches this.
  if (!/^[a-f0-9]{16}$/u.test(input.machineId)) throw new Error('Not a machine id BuildDog minted.')
  const home = homeVolumeName(name)
  const logins = checkLoginsVolume(input.loginsVolume ?? (input.loginFiles ? CHAT_LOGINS_VOLUME : undefined))
  const repos = checkReposVolume(input.reposVolume)
  const agents = checkAgentsVolume(input.agentsVolume)
  return {
    volumes: [
      [
        'volume',
        'create',
        '--label',
        `${CONTAINER_LABEL}=1`,
        '--label',
        `${CONTAINER_MACHINE_LABEL}=${input.machineId}`,
        home,
      ],
      ['volume', 'create', '--label', `${LOGINS_LABEL}=1`, logins],
      ...(input.repos === false ? [] : [['volume', 'create', '--label', `${REPOS_LABEL}=1`, repos]]),
      ['volume', 'create', '--label', `${AGENTS_LABEL}=1`, agents],
    ],
    run: [
      'run',
      '-d',
      '--name',
      name,
      '--hostname',
      name,
      '--label',
      `${CONTAINER_LABEL}=1`,
      '--label',
      `${CONTAINER_MACHINE_LABEL}=${input.machineId}`,
      '--init',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      '-v',
      `${home}:${CONTAINER_HOME}`,
      '-v',
      `${logins}:${LOGINS_ROOT}`,
      // Read-only: a container clones from the cache and can never write to it.
      ...(input.repos === false ? [] : ['-v', `${repos}:${REPOS_ROOT}:ro`]),
      // Read-only too: an agent in one container can never change what another one runs.
      '-v',
      `${agents}:${AGENTS_ROOT}:ro`,
      ...Object.entries(input.loginFiles ? CHAT_LOGINS_ENV : LOGINS_ENV).flatMap(([name, value]) => [
        '-e',
        `${name}=${value}`,
      ]),
      ...Object.entries(input.env ?? {}).flatMap(([name, value]) => ['-e', checkVariable(name, value)]),
      checkImage(input.image),
    ],
  }
}

/** A variable for a container, spelled so that no shell has anything to read in it. */
function checkVariable(name: string, value: string): string {
  // not-copy: The variables are BuildDog's own, so only a programming mistake reaches this.
  if (!/^[A-Z][A-Z0-9_]*$/u.test(name) || !/^[A-Za-z0-9._/-]*$/u.test(value)) throw new Error(`Not a variable: ${name}`)
  return `${name}=${value}`
}

/** The host's logins volume, by the name BuildDog gave it. */
export function checkLoginsVolume(volume: string | undefined): string {
  const logins = volume ?? LOGINS_VOLUME
  // not-copy: The logins volume is one that BuildDog named, so only a programming mistake reaches this.
  if (!/^builddog-logins[a-z0-9-]{0,40}$/u.test(logins)) throw new Error('Not a logins volume BuildDog named.')
  return logins
}

/** The host's repository cache volume, by the name BuildDog gave it. */
export function checkReposVolume(volume: string | undefined): string {
  const repos = volume ?? REPOS_VOLUME
  // not-copy: The cache volume is one that BuildDog named, so only a programming mistake reaches this.
  if (!/^builddog-repos[a-z0-9-]{0,40}$/u.test(repos)) throw new Error('Not a repository cache BuildDog named.')
  return repos
}

/** The host's agent cache volume, by the name BuildDog gave it. */
export function checkAgentsVolume(volume: string | undefined): string {
  const agents = volume ?? AGENTS_VOLUME
  // not-copy: The cache volume is one that BuildDog named, so only a programming mistake reaches this.
  if (!/^builddog-agents[a-z0-9-]{0,40}$/u.test(agents)) throw new Error('Not an agent cache BuildDog named.')
  return agents
}

/**
 * Ready the host's logins volume in a container once it is made, as the
 * agent's user: every CLI's folder there (`LOGINS_ENV`), the files it starts
 * with where none is yet (`LOGINS_SEEDS`), and each CLI's login folder in the
 * home linked into it (`LOGINS_HOME_LINKS`; a folder already there is moved
 * in first). Nothing is overwritten.
 */
export function prepareLoginsScript(
  name: string,
  context: string | null = null,
  lines: string = prepareLoginsLines(),
): string {
  const checked = checkName(name)
  return `${dockerCommand(context)} exec -u ${CONTAINER_USER} -e HOME=${CONTAINER_HOME} ${checked} sh -c ${shellQuote(lines)}`
}

/**
 * The lines that ready a chat's container, run inside it as the agent's user:
 * the shared volume's folders, each link into it, and the home's first files.
 * What is there already is left, so they can run again.
 *
 * Kimi Code's sign-in also writes its models into the home's own
 * `config.toml`, without which it says that no model is configured. With a
 * login there already, `kimi login` writes it and asks nobody anything.
 */
export function prepareChatLoginsLines(cli?: string): string {
  const home = (path: string) => `"$HOME/${path}"`
  const parents = [...Object.keys(CHAT_LOGINS_LINKS), ...Object.keys(CHAT_HOME_SEEDS)].map((path) =>
    home(path.slice(0, path.lastIndexOf('/'))),
  )
  return [
    `mkdir -p ${[...CHAT_LOGINS_FOLDERS.map((dir) => `${LOGINS_ROOT}/${dir}`), ...new Set(parents)].join(' ')} || exit 1`,
    ...Object.entries(CHAT_LOGINS_LINKS).map(
      ([path, target]) =>
        `[ -e ${home(path)} ] || [ -L ${home(path)} ] || ln -s ${LOGINS_ROOT}/${target} ${home(path)} || exit 1`,
    ),
    ...Object.entries(CHAT_HOME_SEEDS).map(
      ([path, text]) => `[ -e ${home(path)} ] || printf '%s' ${shellQuote(text)} > ${home(path)} || exit 1`,
    ),
    ...(cli === 'kimi-code'
      ? [
          `if [ -n "$(ls ${LOGINS_ROOT}/kimi-code/credentials)" ]; then timeout 30 kimi login </dev/null >/dev/null 2>&1; fi`,
          'exit 0',
        ]
      : []),
  ].join('\n')
}

/** The lines that ready the logins volume, run inside the container as the agent's user. */
export function prepareLoginsLines(): string {
  const folders = [
    ...Object.values(LOGINS_ENV),
    ...Object.keys(LOGINS_SEEDS).map((file) => `${LOGINS_ROOT}/${file.slice(0, file.lastIndexOf('/'))}`),
    ...Object.values(LOGINS_HOME_LINKS).map((dir) => `${LOGINS_ROOT}/${dir}`),
  ]
  const inside = [
    `mkdir -p ${[...new Set(folders)].join(' ')}`,
    ...Object.entries(LOGINS_SEEDS).map(
      ([file, text]) => `[ -e ${LOGINS_ROOT}/${file} ] || printf '%s' ${shellQuote(text)} > ${LOGINS_ROOT}/${file}`,
    ),
    ...Object.entries(LOGINS_HOME_LINKS).map(([home, dir]) =>
      [
        `if [ ! -L "$HOME/${home}" ]; then`,
        `  if [ -d "$HOME/${home}" ]; then cp -an "$HOME/${home}/." ${LOGINS_ROOT}/${dir}/ && rm -rf "$HOME/${home}"; fi`,
        `  ln -s ${LOGINS_ROOT}/${dir} "$HOME/${home}"`,
        'fi',
      ].join('\n'),
    ),
  ].join('\n')
  return inside
}

/** The line the exec channel prints just before it becomes the container's shell (see `hostRunner`'s `holdUntil`). */
export const EXEC_READY_MARKER = '@@CONTAINER_EXEC'

/**
 * The container's exec channel, in place of an SSH machine's `sh -s`: started
 * again if Docker stopped it (a restart, Colima stopped overnight), then a
 * shell inside it, as the image's user, reading Studio's script from stdin.
 */
export function execSessionScript(name: string, options: { context?: string | null } = {}): string {
  const checked = checkName(name)
  const docker = dockerCommand(options.context)
  return [
    `${docker} start ${checked} >/dev/null || exit 125`,
    // Nothing more is read by this shell: what follows on stdin is the container's.
    `echo ${EXEC_READY_MARKER}`,
    `exec ${docker} exec -i -u ${CONTAINER_USER} -w ${CONTAINER_HOME} -e HOME=${CONTAINER_HOME} ${checked} sh -s`,
  ].join('\n')
}

/**
 * Remove a container, only when it carries Studio's label: anything else on
 * the host is never touched. Docker must answer first: a container is called
 * gone only when Docker says it has no such container, never because Docker
 * was not running. `keepHome` leaves its home volume, for a container that is
 * made again on it. Prints `@@removed yes|absent|not-ours|no-docker|failed`.
 */
export function removeContainerScript(
  name: string,
  context: string | null = null,
  options: { keepHome?: boolean } = {},
): string {
  const checked = checkName(name)
  const docker = dockerCommand(context)
  const removeHome = options.keepHome ? ':' : removeHomeVolume(docker, checked)
  return [
    `if ! ${docker} version --format '{{.Server.Version}}' >/dev/null 2>&1; then echo "@@removed no-docker"; exit 4; fi`,
    `if ! said="$(${docker} inspect -f '{{index .Config.Labels "${CONTAINER_LABEL}"}}' ${checked} 2>&1)"; then`,
    '  case "$said" in',
    // Docker 29 says it in lower case.
    `    *[Nn]"o such object"*|*[Nn]"o such container"*) ${removeHome}; echo "@@removed absent"; exit 0 ;;`,
    '  esac',
    '  echo "@@removed failed"; echo "$said" >&2; exit 4',
    'fi',
    'if [ "$said" != "1" ]; then echo "@@removed not-ours"; exit 3; fi',
    `${docker} rm -f ${checked} >/dev/null || { echo "@@removed failed"; exit 4; }`,
    removeHome,
    'echo "@@removed yes"',
  ].join('\n')
}

/**
 * Stop a chat's container while its chat is idle or settled, only when it
 * carries Studio's label. Its files stay; the exec channel starts it again.
 * Prints `@@stopped yes|absent|not-ours|failed`.
 */
export function stopContainerScript(name: string, context: string | null = null): string {
  const checked = checkName(name)
  const docker = dockerCommand(context)
  return [
    `if ! said="$(${docker} inspect -f '{{index .Config.Labels "${CONTAINER_LABEL}"}}' ${checked} 2>&1)"; then`,
    '  case "$said" in',
    // Docker 29 says it in lower case.
    '    *[Nn]"o such object"*|*[Nn]"o such container"*) echo "@@stopped absent"; exit 0 ;;',
    '  esac',
    '  echo "@@stopped failed"; echo "$said" >&2; exit 4',
    'fi',
    'if [ "$said" != "1" ]; then echo "@@stopped not-ours"; exit 3; fi',
    `${docker} stop -t 10 ${checked} >/dev/null || { echo "@@stopped failed"; exit 4; }`,
    'echo "@@stopped yes"',
  ].join('\n')
}

/** The container's home volume goes with it, only when it carries Studio's label; one already gone is fine. */
function removeHomeVolume(docker: string, name: string): string {
  const home = homeVolumeName(name)
  return `if [ "$(${docker} volume inspect -f '{{index .Labels "${CONTAINER_LABEL}"}}' ${home} 2>/dev/null)" = "1" ]; then ${docker} volume rm ${home} >/dev/null; fi`
}

/**
 * A repository's address as a person types it, checked and spelled as git
 * takes it: `https://…`, `ssh://…`, `git@host:owner/repo`, or `owner/repo`,
 * which is GitHub's. Null when it is none of these.
 */
export function cloneAddress(typed: string): string | null {
  const value = typed.trim()
  if (!value || value.length > 2048 || /[\s\0]/u.test(value)) return null
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(value)) return `https://github.com/${value.replace(/\.git$/u, '')}.git`
  if (/^(?:https?|ssh|git):\/\/[^/]+\/.+/u.test(value)) return value
  if (/^[A-Za-z0-9_.-]+@[A-Za-z0-9_.-]+:[^/].*/u.test(value)) return value
  return null
}

/** The folder a clone lands in under `CONTAINER_WORK`: the address's last part, plain characters only. */
export function cloneFolderName(address: string): string {
  const last =
    address
      .replace(/[\\/]+$/u, '')
      .replace(/\.git$/u, '')
      .split(/[\\/:]/u)
      .pop() ?? ''
  const clean = last.replace(/[^A-Za-z0-9._-]+/gu, '-').replace(/^[.-]+/u, '')
  return clean.slice(0, 64) || 'repo'
}

/**
 * The repository cache for one clone: the host's cache volume, the image the
 * helper runs (the container's own, so it is on the host already), and the
 * mirror's folder in the cache (`mirrorName`).
 */
export type CloneCache = {
  volume?: string
  image: string
  mirror: string
  loginsVolume?: string
  /** The container shares only the login files, so the helper reads GitHub's from there. */
  loginFiles?: boolean
}

/**
 * Clone a repository inside a container, into `CONTAINER_WORK/<folder>`, as
 * the agent's user, with the container's own credentials (none of the
 * host's). git never stops to ask for a password: a repository it cannot
 * reach fails in words. Prints `@@clone ok <path>`, `@@clone exists <path>`
 * or `@@clone failed`.
 *
 * With `cache`, the clone goes through the host's repository cache first:
 * a helper container fetches the repository into its mirror
 * (`mirrorFetchLines`), then the container clones from the mirror, mounted
 * read-only in it, as a copy with nothing linking it to the mirror
 * (`--no-hardlinks`, no alternates), and points `origin` at the repository
 * itself. It prints `@@cache used` when it did, and `@@cache failed <why>`
 * when either step failed, and then clones directly, as without a cache.
 */
export function cloneScript(input: {
  name: string
  address: string
  folder: string
  context?: string | null
  cache?: CloneCache | null
}): string {
  const name = checkName(input.name)
  const docker = dockerCommand(input.context)
  const path = clonePath(input.folder)
  const exec = `${docker} exec -u ${CONTAINER_USER} -e HOME=${CONTAINER_HOME} -w ${CONTAINER_HOME} ${name}`
  const address = shellQuote(input.address)
  const inside = cloneLines(path)
  const lines = [`${docker} start ${name} >/dev/null || exit 125`, "mirror=''"]
  if (input.cache) {
    const mirror = checkMirror(input.cache.mirror)
    lines.push(
      // A folder already there is said before the cache is fetched into for nothing.
      `if ${exec} test -e ${path}; then echo "@@clone exists ${path}"; exit 3; fi`,
      `if said="$(${mirrorFetchCommand(docker, input.cache)} ${address} 2>&1)"; then`,
      `  mirror=${REPOS_ROOT}/${mirror}`,
      'else',
      `  echo "@@cache failed $(printf '%s' "$said" | tail -n 1)"`,
      'fi',
    )
  }
  lines.push(`${exec} sh -c ${shellQuote(inside)} sh ${address} "$mirror" || echo "@@clone failed"`)
  return lines.join('\n')
}

/** Where a clone lands in a container, for a folder name that BuildDog chose. */
export function clonePath(folder: string): string {
  if (!/^[A-Za-z0-9._-]{1,64}$/u.test(folder) || folder.startsWith('.'))
    // not-copy: The folder name is one that BuildDog derived from the address, so only a programming mistake reaches this.
    throw new Error('Not a folder name BuildDog chose.')
  return `${CONTAINER_WORK}/${folder}`
}

/**
 * The lines that clone inside the container, as the agent's user, into
 * `path`. They take the repository's address as `$1` and the mirror to copy
 * from as `$2`, which is empty when there is none.
 */
export function cloneLines(path: string): string {
  // not-copy-block: This is the shell script that runs inside the container, and its @@ lines are parsed back by the app.
  return [
    `mkdir -p ${CONTAINER_WORK}`,
    `if [ -e ${path} ]; then echo "@@clone exists ${path}"; exit 3; fi`,
    'if [ -n "$2" ]; then',
    // The copy holds the cache's lock shared, so Clear waits for it.
    `  if [ -r ${REPOS_LOCK} ]; then exec 8<${REPOS_LOCK}; flock -s -w 600 8; fi`,
    `  if out="$(git clone -q --no-hardlinks -- "$2" ${path} 2>&1)" && git -C ${path} remote set-url origin "$1"; then`,
    '    echo "@@cache used"',
    `    echo "@@clone ok ${path}"`,
    '    exit 0',
    '  fi',
    `  echo "@@cache failed $(printf '%s' "$out" | tail -n 1)"`,
    `  rm -rf ${path}`,
    '  exec 8<&-',
    'fi',
    `GIT_TERMINAL_PROMPT=0 git clone -q -- "$1" ${path} && echo "@@clone ok ${path}"`,
  ].join('\n')
}

/** A mirror's folder in the cache, by the name BuildDog gave it. */
export function checkMirror(mirror: string): string {
  // not-copy: The mirror's name is one that BuildDog derived from the address, so only a programming mistake reaches this.
  if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,80}\.git$/u.test(mirror)) throw new Error('Not a mirror name BuildDog chose.')
  return mirror
}

/**
 * The helper that fetches a repository into its mirror in the cache, as one
 * command that takes the repository's address as its last word: a container
 * removed as soon as it ends, made like every other (no capabilities, the
 * agent's user, BuildDog's label), with the cache mounted writable and the
 * host's sign-ins read-only. It is the only thing that ever writes to the cache.
 *
 * The sign-ins volume is one that every container can write to, so nothing
 * in it may steer the helper: git reads no global or system configuration
 * (a container could have put a command there, which would then run with the
 * cache writable), and the one setting it needs, the GitHub CLI as its
 * credential helper for GitHub, is given on the command line. Where the volume
 * holds the logins alone, the GitHub CLI has settings of the helper's own and
 * a link to its login. An address it
 * cannot reach without a prompt (an SSH key in a container's own home, say)
 * fails here, and the clone goes on directly.
 */
export function mirrorFetchLines(mirror: string): string {
  const path = `${REPOS_ROOT}/${checkMirror(mirror)}`
  const ghLogin = `${LOGINS_ROOT}/gh/hosts.yml`
  // A transfer that stalls gives up after a minute below a kilobyte a second.
  const options =
    "-c http.lowSpeedLimit=1000 -c http.lowSpeedTime=60 -c credential.helper= -c 'credential.https://github.com.helper=!/usr/local/bin/gh auth git-credential'"
  // not-copy-block: This is the shell script that the helper container runs.
  return [
    'export GIT_TERMINAL_PROMPT=0 GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1',
    "export GIT_SSH_COMMAND='ssh -o BatchMode=yes'",
    `if [ -f ${ghLogin} ]; then mkdir -p "$HOME/.config/gh" && ln -s ${ghLogin} "$HOME/.config/gh/hosts.yml" && printf '%s' ${shellQuote(GH_CONFIG)} > "$HOME/.config/gh/config.yml"; fi`,
    `g() { git ${options} "$@"; }`,
    // The whole cache shared, so Clear waits for this fetch; then two clones of one repository take turns on its mirror.
    `exec 8>${REPOS_LOCK} && flock -s -w 600 8 || { echo "the cache is being cleared" >&2; exit 3; }`,
    `exec 9>${path}.lock && flock -w 600 9 || { echo "the cache is busy" >&2; exit 3; }`,
    // A mirror made here that did not get its default branch is removed: a copy of it would check nothing out.
    'fresh=0',
    `fail() { [ "$fresh" = 1 ] && rm -rf ${path}; exit 3; }`,
    `if [ ! -d ${path} ]; then git init -q --bare ${path} || exit 3; fresh=1; fi`,
    // The fetch has a deadline well inside the clone's own, so the direct clone still has time.
    `timeout ${MIRROR_FETCH_LIMIT_S} git ${options} -C ${path} fetch -q --prune --no-write-fetch-head "$1" '+refs/heads/*:refs/heads/*' '+refs/tags/*:refs/tags/*' || fail`,
    // The repository's default branch, which a clone from the mirror checks out.
    `head="$(g ls-remote --symref "$1" HEAD | sed -n 's|^ref: refs/heads/\\(.*\\)\tHEAD$|\\1|p')"`,
    `if [ -n "$head" ]; then git -C ${path} symbolic-ref HEAD "refs/heads/$head" || fail`,
    'elif [ "$fresh" = 1 ]; then echo "the repository named no default branch" >&2; fail; fi',
  ].join('\n')
}

/** How long the helper's fetch may take, in seconds: a third of the clone's fifteen minutes. */
const MIRROR_FETCH_LIMIT_S = 300

function mirrorFetchCommand(docker: string, cache: CloneCache): string {
  const args = mirrorFetchArgs(cache)
  return [
    `${docker} ${args.volume.join(' ')} >/dev/null &&`,
    `${docker} ${args.helper.join(' ')}`,
    `sh -c ${shellQuote(mirrorFetchLines(cache.mirror))} sh`,
  ].join(' ')
}

/**
 * Docker's words for the mirror's fetch, after `docker` and its context: the
 * cache volume made first, then the helper's run, which the fetch's lines
 * and the repository's address follow.
 */
export function mirrorFetchArgs(cache: CloneCache): { volume: string[]; helper: string[] } {
  const repos = checkReposVolume(cache.volume)
  const logins = checkLoginsVolume(cache.loginsVolume ?? (cache.loginFiles ? CHAT_LOGINS_VOLUME : undefined))
  return {
    volume: ['volume', 'create', '--label', `${REPOS_LABEL}=1`, repos],
    helper: helperRunArgs({
      mounts: [`${logins}:${LOGINS_ROOT}:ro`, `${repos}:${REPOS_ROOT}`],
      env: cache.loginFiles ? {} : LOGINS_ENV,
      image: cache.image,
    }),
  }
}

/**
 * The start of a short-lived helper container's command, which a cache's
 * writer runs in: removed as soon as it ends, made like every other container
 * (BuildDog's label, no capabilities, the agent's user), with what it mounts.
 * Only such a helper ever writes to a cache that the chat containers mount
 * read-only. The command that it runs follows.
 */
export function helperRunArgs(input: {
  mounts: string[]
  env?: Readonly<Record<string, string>>
  image: string
  network?: string | null
}): string[] {
  // not-copy: The network is one that a suite names, so only a programming mistake reaches this.
  if (input.network && !/^[a-z][a-z0-9_-]{0,40}$/u.test(input.network)) throw new Error('Not a Docker network name.')
  return [
    'run',
    '--rm',
    '--label',
    `${CONTAINER_LABEL}=1`,
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '-u',
    CONTAINER_USER,
    '-e',
    `HOME=${CONTAINER_HOME}`,
    '-w',
    CONTAINER_HOME,
    ...(input.network ? ['--network', input.network] : []),
    ...input.mounts.flatMap((mount) => ['-v', mount]),
    ...Object.entries(input.env ?? {}).flatMap(([name, value]) => ['-e', `${name}=${value}`]),
    checkImage(input.image),
  ]
}

/** How long a second install of one agent waits for the first, in seconds: as long as an install may take. */
const AGENT_INSTALL_WAIT_S = 900

/**
 * The lines that install a vendor's release download into "$store": the file
 * for the helper's architecture, fetched over HTTPS only and checked against
 * the SHA-256 that this build pins before anything in it is unpacked or run.
 * A download that does not match is removed and the install fails.
 */
function releaseInstallLines(name: string, binary: string, release: AgentRelease): string {
  const file = (arch: ContainerArch) => release.files[arch]
  const place =
    release.unpack === 'tar'
      ? 'mkdir -p "$store/dist" && tar --strip-components=1 -xzf "$store/.download" -C "$store/dist" && rm -f "$store/.download" || fail'
      : `mkdir -p "$store/bin" && mv "$store/.download" "$store/bin/${binary}" && chmod 755 "$store/bin/${binary}" || fail`
  // not-copy-block: These are shell lines that the helper container runs, and what they write to stderr is the reason a failed install gives.
  return [
    'case "$arch" in',
    `  amd64) url=${shellQuote(file('amd64').url)}; sum=${file('amd64').sha256} ;;`,
    `  arm64) url=${shellQuote(file('arm64').url)}; sum=${file('arm64').sha256} ;;`,
    `  *) echo "${name} has no build for $arch" >&2; fail ;;`,
    'esac',
    `curl -fsSL --proto '=https' --retry 2 -o "$store/.download" "$url" || fail`,
    `echo "$sum  $store/.download" | sha256sum -c - >/dev/null 2>&1 || { echo "the download of ${name} ${release.version} did not match its published SHA-256" >&2; fail; }`,
    place,
  ].join('\n')
}

/**
 * The lines that install one agent into the cache, run inside the helper with
 * the cache writable, under the agent's key for the helper's architecture
 * (`agentKey`). Two installs of one agent take turns on its lock, the way two
 * fetches into one mirror do, so the second finds the first's install and
 * installs nothing. The install is made in the key's folder in the store and
 * appears under its key only by a rename once it is whole and its command is
 * there, so a cut-short install is never one that a container trusts: the next
 * install removes it and starts again. Prints `@@agent installed` or
 * `@@agent present`, else says why on stderr.
 */
export function installAgentLines(agent: AgentRecipe): string {
  const key = agentKey(agent, '$arch')
  const command = agentCommandPath(agent)
  const install =
    'npm' in agent
      ? // npm's own pointer to its log is not a reason, so it is left out of what is said.
        `if ! out="$(npm_config_cache=/tmp/npm-cache npm install -g --prefix "$store" --no-fund --no-audit --loglevel=error ${shellQuote(`${agent.npm}@${agent.version}`)} 2>&1)"; then printf '%s\\n' "$out" | grep -v 'complete log of this run' >&2; fail; fi`
      : 'release' in agent
        ? releaseInstallLines(agent.name, agent.binary, agent.release)
        : `HOME="$store" bash -o pipefail -c ${shellQuote(agent.script)} </dev/null >/dev/null || fail`
  // not-copy-block: This is the shell script that the helper container runs, and its @@ lines are parsed back by the app.
  return [
    'arch="$(dpkg --print-architecture)" || exit 3',
    `key="${key}"`,
    `entry="${AGENTS_ROOT}/$key"`,
    `store="${AGENTS_STORE}/$key"`,
    `mkdir -p ${AGENTS_STORE} || exit 3`,
    // Said before the lock, so that one installed already is not an install step, and a wait on another's is.
    `if [ -x "$entry/${command}" ]; then echo "@@agent present"; exit 0; fi`,
    'echo "@@agent installing"',
    `exec 9>"${AGENTS_ROOT}/.$key.lock" && flock -w ${AGENT_INSTALL_WAIT_S} 9 || { echo "another install of it did not finish" >&2; exit 3; }`,
    `if [ -x "$entry/${command}" ]; then echo "@@agent present"; exit 0; fi`,
    'fail() { rm -rf "$store"; exit 3; }',
    `rm -rf "$store" "${AGENTS_ROOT}/.$key.ready"`,
    'mkdir -p "$store" || exit 3',
    install,
    `[ -x "$store/${command}" ] || { echo "its install left no ${agent.binary} command" >&2; fail; }`,
    // The rename is what makes it an install that containers use.
    `ln -s ".store/$key" "${AGENTS_ROOT}/.$key.ready" && mv -T "${AGENTS_ROOT}/.$key.ready" "$entry" || fail`,
    'echo "@@agent installed"',
  ].join('\n')
}

/**
 * Install one agent into the host's agent cache, in a helper made from a
 * container's own image (so it is on the host already, and its architecture
 * is the one whose key the image links to). The cache volume is made the first
 * time, with BuildDog's label. `network` is for a suite that takes the
 * helper's network away.
 */
export function installAgentScript(input: {
  agent: AgentRecipe
  image: string
  context?: string | null
  volume?: string
  network?: string | null
}): string {
  const docker = dockerCommand(input.context)
  const args = installAgentArgs(input)
  return [
    `${docker} ${args.volume.join(' ')} >/dev/null || exit 4`,
    `${docker} ${args.helper.join(' ')} sh -c ${shellQuote(installAgentLines(input.agent))}`,
  ].join('\n')
}

/**
 * Docker's words for an agent's install, after `docker` and its context: the
 * agent cache made first, then the helper's run, which `sh -c` and the
 * install's lines follow.
 */
export function installAgentArgs(input: { image: string; volume?: string; network?: string | null }): {
  volume: string[]
  helper: string[]
} {
  const agents = checkAgentsVolume(input.volume)
  return {
    volume: ['volume', 'create', '--label', `${AGENTS_LABEL}=1`, agents],
    helper: helperRunArgs({ mounts: [`${agents}:${AGENTS_ROOT}`], image: input.image, network: input.network ?? null }),
  }
}

/**
 * A short-lived container on a host's repository cache, made like the helper
 * that fetches into it: BuildDog's label, no capabilities, the agent's user.
 * It runs from any image that BuildDog built there, since the cache was only
 * ever filled from one. `writable` mounts the cache so; otherwise read-only.
 * Prints `@@<what> none` when there is no cache, and `@@<what> no-image` when
 * there is no image to run.
 */
function cacheHelper(input: {
  volume?: string
  context?: string | null
  writable: boolean
  what: string
  lines: string
}) {
  const docker = dockerCommand(input.context)
  const repos = checkReposVolume(input.volume)
  return [
    `if ! ${docker} volume inspect ${repos} >/dev/null 2>&1; then echo "@@${input.what} none"; exit 0; fi`,
    `set -- $(${docker} ${AGENT_IMAGES_ARGS.join(' ')})`,
    `if [ $# -eq 0 ]; then echo "@@${input.what} no-image"; exit 0; fi`,
    `${docker} ${volumeHelperArgs(repoCacheMount(repos, input.writable), '"$1"').join(' ')} sh -c ${shellQuote(input.lines)}`,
  ].join('\n')
}

/** Docker's words that list the images BuildDog built on a host, one id to a line. */
export const AGENT_IMAGES_ARGS: readonly string[] = ['image', 'ls', '-q', '--filter', `label=${IMAGE_LABEL}=agent`]

/** The repository cache's mount in a helper: read-only unless it is `writable`. */
export function repoCacheMount(repos: string, writable: boolean): string {
  return `${repos}:${REPOS_ROOT}${writable ? '' : ':ro'}`
}

/**
 * Docker's words for a short-lived helper that reads or clears a volume,
 * after `docker` and its context: BuildDog's label, no capabilities, the
 * agent's user, the one volume, and the image to run, which `sh -c` and its
 * lines follow.
 */
export function volumeHelperArgs(mount: string, image: string): string[] {
  return [
    'run',
    '--rm',
    '--label',
    `${CONTAINER_LABEL}=1`,
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '-u',
    CONTAINER_USER,
    '-v',
    mount,
    image,
  ]
}

/** How much the repository cache holds: `@@cache <kilobytes> <mirrors>`, or `@@cache none|no-image`. */
export function repoCacheScript(input: { volume?: string; context?: string | null } = {}): string {
  return cacheHelper({
    ...input,
    writable: false,
    what: 'cache',
    lines: repoCacheLines(),
  })
}

/** The line that says how much the cache holds, run inside the helper. */
export function repoCacheLines(): string {
  return `echo "@@cache $(du -sk ${REPOS_ROOT} | cut -f1) $(find ${REPOS_ROOT} -mindepth 1 -maxdepth 1 -name '*.git' | wc -l)"`
}

/** What `repoCacheScript` printed: the cache's size and how many repositories it holds, or null for none. */
export function parseRepoCache(stdout: string): { bytes: number; mirrors: number } | null {
  const said = /^@@cache (\d+)\s+(\d+)$/mu.exec(stdout)
  if (!said) return null
  return { bytes: Number.parseInt(said[1]!, 10) * 1024, mirrors: Number.parseInt(said[2]!, 10) }
}

/**
 * Whether GitHub's CLI is signed in for a host's chat containers, read in a
 * short-lived helper from the agent image with the volume mounted read-only:
 * `@@github yes`, or `@@github no` (no volume, no image, or no GitHub there).
 */
export function gitHubSignedInScript(input: { loginsVolume?: string; context?: string | null } = {}): string {
  const docker = dockerCommand(input.context)
  const logins = checkLoginsVolume(input.loginsVolume ?? CHAT_LOGINS_VOLUME)
  // not-copy-block: This is the shell script that the helper container runs, and its @@ lines are parsed back by the app.
  return [
    `if ! ${docker} volume inspect ${logins} >/dev/null 2>&1; then echo "@@github no"; exit 0; fi`,
    `set -- $(${docker} ${AGENT_IMAGES_ARGS.join(' ')})`,
    'if [ $# -eq 0 ]; then echo "@@github no"; exit 0; fi',
    `${docker} ${volumeHelperArgs(`${logins}:${LOGINS_ROOT}:ro`, '"$1"').join(' ')} sh -c ${shellQuote(gitHubSignedInLines())}`,
  ].join('\n')
}

/** The line that says whether GitHub's CLI is signed in on the logins volume, run inside the helper. */
export function gitHubSignedInLines(): string {
  const hosts = `${LOGINS_ROOT}/gh/hosts.yml`
  // not-copy: This is the shell line that the helper container runs, and its @@ lines are parsed back by the app.
  return `if grep -qs '^github.com:' ${hosts}; then echo "@@github yes"; else echo "@@github no"; fi`
}

/** How long Clear waits for a clone that is using the cache, in seconds: longer than a clone's fetch may take. */
const CLEAR_WAIT_S = 900

/**
 * The lines that clear the cache, run inside the helper with it writable: the
 * cache's lock taken alone, waiting for every fetch and copy that holds it
 * shared, then everything in the cache but the lock itself removed. Prints
 * `@@cleared yes`, or `@@cleared busy` when a clone held it too long.
 */
export function clearCacheLines(): string {
  // not-copy-block: This is the shell script that the helper container runs, and its @@ lines are parsed back by the app.
  return [
    `exec 9>${REPOS_LOCK} || exit 4`,
    `flock -x -w ${CLEAR_WAIT_S} 9 || { echo "@@cleared busy"; exit 3; }`,
    `find ${REPOS_ROOT} -mindepth 1 -maxdepth 1 ! -name ${REPOS_LOCK.slice(REPOS_ROOT.length + 1)} -exec rm -rf {} + || { echo "@@cleared failed"; exit 4; }`,
    'echo "@@cleared yes"',
  ].join('\n')
}

/** Clear the host's repository cache: `@@cleared yes|busy|failed|none|no-image`. Clones keep working: each is a full copy. */
export function clearRepoCacheScript(input: { volume?: string; context?: string | null } = {}): string {
  return cacheHelper({ ...input, writable: true, what: 'cleared', lines: clearCacheLines() })
}

/**
 * Everything in the container's repositories that exists nowhere else, what
 * deleting the container would lose. Looks in the home's folders (not its
 * hidden ones, where Studio's server and the CLIs keep their own), four deep,
 * and in every worktree of each repository found:
 *
 *   @@branch <commits>\t<repo>\t<branch>     a branch with commits no remote has
 *   @@dirty <files>\t<worktree>              uncommitted or untracked changes
 *   @@detached <commits>\t<worktree>         a detached HEAD's commits on no branch or remote
 *   @@stash <count>\t<repo>                  stashed changes
 *
 * then `@@done`, so an answer cut short is never read as "nothing".
 */
export function unpushedScript(name: string, context: string | null = null): string {
  const checked = checkName(name)
  const docker = dockerCommand(context)
  const inside = unpushedLines()
  return [
    // One that was stopped (a chat's, while its chat rests) is stopped again once it has been looked in.
    `was="$(${docker} inspect -f '{{.State.Running}}' ${checked} 2>/dev/null)"`,
    `${docker} start ${checked} >/dev/null || exit 125`,
    `${docker} exec -u ${CONTAINER_USER} -e HOME=${CONTAINER_HOME} ${checked} sh -c ${shellQuote(inside)}`,
    'said=$?',
    `if [ "$was" = "false" ]; then ${docker} stop -t 10 ${checked} >/dev/null 2>&1; fi`,
    'exit $said',
  ].join('\n')
}

/** The lines that look for unpushed work, run inside the container as the agent's user. */
export function unpushedLines(): string {
  return [
    `find ${CONTAINER_HOME} -maxdepth 4 \\( -name node_modules -o -path '${CONTAINER_HOME}/.*' \\) -prune -o -type d -name .git -print 2>/dev/null |`,
    'while IFS= read -r g; do',
    '  r="${g%/.git}"',
    '  git -C "$r" for-each-ref --format=\'%(refname:short)\' refs/heads | while IFS= read -r b; do',
    '    n="$(git -C "$r" rev-list --count "refs/heads/$b" --not --remotes 2>/dev/null)"',
    '    if [ -n "$n" ] && [ "$n" -gt 0 ]; then printf \'@@branch %s\\t%s\\t%s\\n\' "$n" "$r" "$b"; fi',
    '  done',
    '  n="$(git -C "$r" stash list 2>/dev/null | wc -l | tr -d " ")"',
    '  if [ -n "$n" ] && [ "$n" -gt 0 ]; then printf \'@@stash %s\\t%s\\n\' "$n" "$r"; fi',
    '  git -C "$r" worktree list --porcelain 2>/dev/null | sed -n \'s/^worktree //p\' | while IFS= read -r w; do',
    '    [ -d "$w" ] || continue',
    '    n="$(git -C "$w" status --porcelain 2>/dev/null | wc -l | tr -d " ")"',
    '    if [ -n "$n" ] && [ "$n" -gt 0 ]; then printf \'@@dirty %s\\t%s\\n\' "$n" "$w"; fi',
    '    if ! git -C "$w" symbolic-ref -q HEAD >/dev/null 2>&1; then',
    '      n="$(git -C "$w" rev-list --count HEAD --not --branches --remotes 2>/dev/null)"',
    '      if [ -n "$n" ] && [ "$n" -gt 0 ]; then printf \'@@detached %s\\t%s\\n\' "$n" "$w"; fi',
    '    fi',
    '  done',
    'done',
    'echo "@@done"',
  ].join('\n')
}

/** What `unpushedScript` printed: null when it did not finish (Docker did not answer). */
export function parseUnpushed(stdout: string): Omit<ContainerWork, 'chats'> | null {
  if (!/^@@done$/mu.test(stdout)) return null
  const work: Omit<ContainerWork, 'chats'> = { branches: [], dirty: [], detached: [], stashes: [] }
  for (const line of stdout.split('\n')) {
    const said = /^@@(branch|dirty|detached|stash) (\d+)\t([^\t]+)(?:\t(.+))?$/u.exec(line.trimEnd())
    if (!said) continue
    const count = Number.parseInt(said[2]!, 10)
    if (!(count > 0)) continue
    const path = said[3]!
    if (said[1] === 'branch' && said[4]) work.branches.push({ repo: path, branch: said[4], commits: count })
    if (said[1] === 'dirty') work.dirty.push({ worktree: path, files: count })
    if (said[1] === 'detached') work.detached.push({ worktree: path, commits: count })
    if (said[1] === 'stash') work.stashes.push({ repo: path, count })
  }
  return work
}

/** What removing a container said (docker-driver.ts's `RemoveEnd`), in words: `ok` only when the container is gone. */
export function removalOutcome(
  end: { removed: string | null; timedOut: boolean; said: string },
  name: string,
  where: string,
): { ok: true } | { ok: false; message: string } {
  const said = end.removed
  if (said === 'yes' || said === 'absent') return { ok: true }
  if (said === 'not-ours')
    return { ok: false, message: copy.main.environments.container.containerScripts.isNotAContainerBuildDog(name) }
  // Nothing removes it later: the person deletes it again once Docker answers, or forgets its record.
  const after = copy.main.environments.container.containerScripts.deleteItAgainOnceDocker
  if (said === 'no-docker')
    return {
      ok: false,
      message: copy.main.environments.container.containerScripts.dockerIsNotRunningOn(where, name, after),
    }
  if (end.timedOut)
    return {
      ok: false,
      message: copy.main.environments.container.containerScripts.didNotAnswerInTime(where, name, after),
    }
  return {
    ok: false,
    message: copy.main.environments.container.containerScripts.couldNotBeRemovedOn(
      name,
      where,
      end.said || undefined,
      after,
    ),
  }
}
