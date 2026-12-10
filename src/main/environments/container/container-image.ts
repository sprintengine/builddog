import { createHash } from 'node:crypto'

// The Agent SDK names the Claude Code that it is paired with. The package
// exports no path to this file, so it is read by its place in node_modules.
import { claudeCodeVersion as SDK_CLAUDE_CODE_VERSION } from '../../../../node_modules/@anthropic-ai/claude-agent-sdk/package.json'
import type { ContainerImagePlan } from '../../../shared/containers'
import { copy } from '../../../shared/copy'
import { hexToken, NODE_RUNTIME_REL, plainToken, serverTreeName } from '../../hosts/remote-install'
import { LOGINS_ROOT } from './container-logins'
import { REPOS_ROOT } from './container-repos'

// Studio's image for a container (docs/design/container-chats.md): written
// here from the agents the person has set up in Studio, at the versions this
// build of Studio pins, built on the container's host the first time it is
// needed there, and tagged by a digest of what went into it. Docker keeps it,
// so every later container on that host with the same agents starts at once,
// and a changed set of agents (or an app update that moves a version) builds
// a new one beside the old (the old one is Docker's to prune, never Studio's).
//
// One layer per agent, in a fixed order after the base, so adding or
// dropping an agent rebuilds only the layers after it. BuildDog's own server
// and the pinned Node it runs on are the last layers (`withServerLayer`), so
// an app update rebuilds only those, once on each host, and a container that
// starts from the image has its server there already.

export const IMAGE_REPOSITORY = 'sprintengine-studio-agent'

/**
 * Where the image keeps BuildDog's server and its Node: the install directory
 * a container's connect uses, outside the home volume (which would hide it)
 * and owned by the agent's user, as an SSH machine's install directory is.
 */
export const SERVER_BASE = '/opt/sprintengine-studio'

/** The server a container's image carries: this app's version and its tree's payload digest. */
export type ImageServer = { version: string; digest: string }

/**
 * An image a container runs: its plan (tag, agents, the ones left out), the
 * Dockerfile that builds it, and the server it carries, when it carries one.
 */
export type ContainerImage = ContainerImagePlan & { dockerfile: string; server?: ImageServer }

/**
 * Node 22 on Debian, pinned by digest (the multi-platform index), so the image a
 * digest names is the same wherever it is built; moved on purpose, with the CLIs.
 */
const BASE_IMAGE = 'node:22-bookworm-slim@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee'

/** The GitHub CLI: a release archive checked against its published SHA-256 for each architecture. */
const GH = {
  version: '2.83.1',
  sha256: {
    amd64: '1c5252d4ce3db07b51c01ff0b909583da6364ff3fdc06d0c2e75e62dc0380a34',
    arm64: '36af472f8e96fd67253f813f71d9610624cc4e3c7a5b148459e42ffa1a933f64',
  },
}

/**
 * How each agent CLI gets into a container: an npm package at the version this
 * build of Studio pins, or the CLI's own install script, which takes its newest
 * build when the image is built (said so where the image's agents are listed).
 * A script installs under a directory of its own in /opt, outside the home
 * (a volume, which a new image would never reach), and its command is linked
 * onto PATH.
 */
type AgentRecipe = { cli: string; name: string; binary: string } & (
  { npm: string; version: string } | { script: string; dir: string; linkFrom: string }
)

/**
 * The Claude Code that the image installs: the one that the Agent SDK in this
 * build is paired with. The server in the container drives Claude Code
 * through that SDK, and the SDK refuses a Claude Code that is older than it
 * expects, so the image takes its version from the SDK rather than from a pin
 * of its own that could fall behind. An SDK update changes the Dockerfile, and
 * so the image's tag, and the next container on each host gets a new image.
 */
export const IMAGE_CLAUDE_CODE_VERSION = plainVersion(SDK_CLAUDE_CODE_VERSION)

function plainVersion(version: unknown): string {
  if (typeof version === 'string' && /^\d+\.\d+\.\d+$/u.test(version)) return version
  // not-copy: Only a broken Agent SDK package reaches this, and the image's test fails on it first.
  throw new Error(`The Agent SDK names no plain Claude Code version (${String(version)}).`)
}

// not-copy-block: The table holds the product names of the agent command-line tools that the image installs.
const AGENTS: readonly AgentRecipe[] = [
  {
    cli: 'claude-code',
    name: 'Claude Code',
    npm: '@anthropic-ai/claude-code',
    version: IMAGE_CLAUDE_CODE_VERSION,
    binary: 'claude',
  },
  { cli: 'codex', name: 'Codex', npm: '@openai/codex', version: '0.169.0', binary: 'codex' },
  { cli: 'opencode', name: 'OpenCode', npm: 'opencode-ai', version: '1.19.5', binary: 'opencode' },
  { cli: 'grok', name: 'Grok', npm: '@xai-official/grok', version: '1.0.77', binary: 'grok' },
  {
    cli: 'cursor',
    name: 'Cursor',
    script: 'curl -fsS https://cursor.com/install | bash',
    dir: 'cursor',
    binary: 'cursor-agent',
    linkFrom: '.local/bin/cursor-agent',
  },
  {
    cli: 'kimi-code',
    name: 'Kimi Code',
    script: 'curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash',
    dir: 'kimi-code',
    binary: 'kimi',
    linkFrom: '.kimi-code/bin/kimi',
  },
  {
    cli: 'muse',
    name: 'Muse',
    script: 'curl -fsSL https://dev.meta.ai/install.sh | bash',
    dir: 'muse',
    binary: 'muse',
    linkFrom: '.local/bin/muse',
  },
]

/**
 * The agent a container gets for one set up in Studio, by the command it runs:
 * an agent built on another's command (a chat provider on Claude Code's, say)
 * is that one. Null when Studio has no Linux install of that command.
 */
export function containerAgentFor(binary: string): string | null {
  return AGENTS.find((agent) => agent.binary === binary)?.cli ?? null
}

/** Commands every image has already (a plain shell agent runs `sh`): nothing to install, nothing to refuse. */
export const IMAGE_BASE_COMMANDS: ReadonlySet<string> = new Set(['sh', 'bash', 'node', 'npm', 'git', 'gh'])

/**
 * The image for the agent CLIs set up on this computer: each registered agent
 * whose command was found (`installed`, keyed by its id), by the command it
 * runs. One whose check gave no answer (it failed, or the CLI was being
 * updated) refuses the lot, in words: an image of a guess would differ from
 * the next one, and build an image for nothing.
 */
export function imageForSetUp(
  entries: ReadonlyArray<{ id: string; displayName: string; binary?: string | null }>,
  installed: Readonly<Record<string, { installed?: boolean } | undefined>>,
  server?: ImageServer | null,
): ContainerImage {
  const clis = new Set<string>()
  const without = new Set<string>()
  const unknown: string[] = []
  for (const entry of entries) {
    if (!entry.binary) continue
    const found = installed[entry.id]
    if (!found) {
      unknown.push(entry.displayName)
      continue
    }
    if (!found.installed || IMAGE_BASE_COMMANDS.has(entry.binary)) continue
    const cli = containerAgentFor(entry.binary)
    if (cli) clis.add(cli)
    else without.add(entry.displayName)
  }
  if (unknown.length > 0)
    throw new Error(copy.main.environments.container.containerImage.couldNotTellWhetherSetUp(unknown))
  return imageFor([...clis], [...without], server)
}

const lines = (...each: string[]) => each.join('\n')

/**
 * The Dockerfile for these agents (`containerAgentFor` ids, any order).
 * `without` names agents set up in Studio that have no Linux build Studio can
 * install: left out, and said so.
 */
export function imageFor(
  clis: readonly string[],
  without: readonly string[] = [],
  server?: ImageServer | null,
): ContainerImage {
  const wanted = new Set(clis)
  const installed = AGENTS.filter((agent) => wanted.has(agent.cli))
  const refused: ContainerImage['refused'] = [...new Set(without)].sort().map((name) => ({
    cli: name,
    why: copy.main.environments.container.containerImage.hasNoLinuxBuildBuildDog(name),
  }))
  // not-copy-block: The Dockerfile is read by Docker and its digest names the image, so its lines are not words that the app shows.
  const dockerfile = lines(
    "# Studio's image for a container: written by Studio (container-image.ts), not edited.",
    `FROM ${BASE_IMAGE}`,
    '',
    '# git, the GitHub CLI (its archive checked against its published digest), and what agents reach for.',
    'RUN apt-get -o Acquire::Retries=3 update \\',
    ' && apt-get -o Acquire::Retries=3 install -y --no-install-recommends \\',
    '      ca-certificates git openssh-client procps less ripgrep curl \\',
    ' && rm -rf /var/lib/apt/lists/* \\',
    ' && arch="$(dpkg --print-architecture)" \\',
    ` && case "$arch" in amd64) sum=${GH.sha256.amd64} ;; arm64) sum=${GH.sha256.arm64} ;; *) echo "No GitHub CLI for $arch" >&2; exit 1 ;; esac \\`,
    ` && curl -fsSL -o /tmp/gh.tgz "https://github.com/cli/cli/releases/download/v${GH.version}/gh_${GH.version}_linux_$arch.tar.gz" \\`,
    ' && echo "$sum  /tmp/gh.tgz" | sha256sum -c - \\',
    ` && tar -xzf /tmp/gh.tgz -C /tmp && mv /tmp/gh_${GH.version}_linux_$arch/bin/gh /usr/local/bin/gh && rm -rf /tmp/gh*`,
    '',
    // One layer each, so a changed set rebuilds only from the first difference.
    ...installed.map((agent) =>
      'npm' in agent
        ? `RUN npm install -g "${agent.npm}@${agent.version}" && npm cache clean --force`
        : `RUN mkdir -p /opt/${agent.dir} && HOME=/opt/${agent.dir} bash -o pipefail -c '${agent.script}' </dev/null && ln -sf /opt/${agent.dir}/${agent.linkFrom} /usr/local/bin/${agent.binary} && chmod -R a+rX /opt/${agent.dir}`,
    ),
    '',
    '# The CLIs are pinned here: they do not update themselves inside a container that is kept.',
    'ENV DISABLE_AUTOUPDATER=1',
    '',
    "# Agents run as the image's own unprivileged user, which owns where the logins volume is",
    "# mounted (Docker gives a new volume this folder's owner); Studio fills it after each start.",
    '# The repository cache is mounted read-only in a container; only a helper writes to it, as this',
    "# user. BuildDog's server goes in its own folder, owned by the same user (the last layers).",
    `RUN mkdir -p ${LOGINS_ROOT} ${REPOS_ROOT} ${SERVER_BASE} && chown node:node ${LOGINS_ROOT} ${REPOS_ROOT} ${SERVER_BASE}`,
    'USER node',
    'WORKDIR /home/node',
    'RUN mkdir -p /home/node/work',
    '',
    "# The container idles; Studio's server is started in it over `docker exec`.",
    'CMD ["sleep", "infinity"]',
    '',
  )
  const image: ContainerImage = {
    tag: tagFor(dockerfile),
    dockerfile,
    agents: installed.map((agent) => ({
      cli: agent.cli,
      name: agent.name,
      version: 'npm' in agent ? agent.version : copy.main.environments.container.containerImage.theNewestWhenTheImage,
    })),
    refused,
  }
  return server ? withServerLayer(image, server) : image
}

/** The image's tag: a digest of its Dockerfile, which names the server's version and payload when it has one. */
function tagFor(dockerfile: string): string {
  return `${IMAGE_REPOSITORY}:${createHash('sha256').update(dockerfile).digest('hex').slice(0, 12)}`
}

/**
 * The image with BuildDog's server as its last layers: the pinned Node first,
 * which changes rarely, then this version's server tree, which every app
 * update changes. Both are copied from the build's context, which is the
 * archive an SSH machine's install is sent (`imageContextFiles`), with the
 * markers the install would write, so a container's connect finds them ready
 * and installs nothing. The server is run once to check that it loads here.
 * The tag is worked out again: the version and the payload's digest are in
 * the Dockerfile, so either changing names a new image.
 */
export function withServerLayer(image: ContainerImage, server: ImageServer): ContainerImage {
  // not-copy: These labels only go into an error that a programming mistake raises (see plainToken and hexToken).
  const version = plainToken(server.version, 'The app version')
  // not-copy: This label only goes into an error that a programming mistake raises (see hexToken).
  const digest = hexToken(server.digest, 'The server digest')
  const tree = serverTreeName(version)
  // not-copy-block: The Dockerfile is read by Docker and its digest names the image, so its lines are not words that the app shows.
  const layer = lines(
    `# BuildDog's server ${version} (payload ${digest}) and the Node it runs on: the last layers.`,
    `COPY --chown=node:node ${NODE_RUNTIME_REL}/ ${SERVER_BASE}/${NODE_RUNTIME_REL}/`,
    `COPY --chown=node:node ${tree}/ ${SERVER_BASE}/${tree}/`,
    `RUN out="$(${SERVER_BASE}/${NODE_RUNTIME_REL}/bin/node ${SERVER_BASE}/${tree}/server.cjs --version)" && [ "$out" = '${version}' ]`,
    '',
  )
  const dockerfile = `${image.dockerfile.replace(/\n*$/u, '\n')}\n${layer}`
  return { ...image, dockerfile, tag: tagFor(dockerfile), server: { version, digest } }
}

/** The Dockerfile's name in the build's context. */
// not-copy: Docker looks for this file name in a build's context.
export const CONTEXT_DOCKERFILE = 'Dockerfile'

/**
 * The extra files the build's context holds beside the SSH install's archive:
 * the Dockerfile, and the two markers the install writes once a tree is in
 * place (the Node archive's digest, and the server payload's).
 */
export function imageContextFiles(
  image: ContainerImage,
  nodeDigest: string,
): Array<{ path: string; data: Buffer; mode?: number }> {
  // not-copy: Only a programming mistake asks for the context of an image without a server.
  if (!image.server) throw new Error('This image carries no server, so its build needs no context.')
  return [
    { path: CONTEXT_DOCKERFILE, data: Buffer.from(image.dockerfile) },
    // not-copy: This label only goes into an error that a programming mistake raises (see hexToken).
    { path: `${NODE_RUNTIME_REL}/.ready`, data: Buffer.from(hexToken(nodeDigest, 'The Node digest')) },
    { path: `${serverTreeName(image.server.version)}/.ready`, data: Buffer.from(image.server.digest) },
  ]
}
