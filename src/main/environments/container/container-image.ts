import { createHash } from 'node:crypto'

import type { ContainerImagePlan } from '../../../shared/containers'
import { hexToken, NODE_RUNTIME_REL, plainToken, serverTreeName } from '../../hosts/remote-install'
import { AGENTS, AGENTS_ROOT, agentCommandPath, agentKey, cacheAgents } from './container-agents'
import { LOGINS_ROOT } from './container-logins'
import { REPOS_ROOT } from './container-repos'

// Studio's image for a container (docs/design/container-chats.md): the base
// system (a pinned Debian with Node, git, the GitHub CLI and what agents reach
// for) and BuildDog's server, with no agent CLI in it. It is written here,
// pulled from the registry that releases publish it to, or built on the
// container's host when it was never published, the first time that it is
// needed there, and tagged by a digest of what went into it, so it changes only with the base
// or with the app's version. Docker keeps it, so every later container on that
// host starts at once, and an app update builds a new one beside the old (the
// old one is Docker's to prune, never Studio's).
//
// BuildDog's own server and the pinned Node it runs on are the last layers
// (`withServerLayer`), so an app update rebuilds only those, once on each
// host, and a container that starts from the image has its server there
// already. The agent CLIs are installed when a chat needs one, into a cache
// at each place (container-agents.ts), not into the image.

export const IMAGE_REPOSITORY = 'sprintengine-studio-agent'

/**
 * Where the release workflow publishes each release's and each nightly's
 * image (scripts/release/container-image.mjs), under the same tag that the
 * app works out for it here. A place pulls its build's image from here before
 * it builds one, so an app finds exactly the image that holds its own server:
 * the tag is a digest of the recipe, which names the server's version and its
 * payload's digest, and the release builds the installers and the image from
 * one server tree.
 */
export const PUBLISHED_IMAGE_REPOSITORY = 'ghcr.io/sprintengine/builddog-container'

/**
 * The label that a published image carries with the full digest of the
 * recipe it was built from. A place checks it after a pull, so an image
 * pushed under the wrong tag is never used as this build's.
 */
export const RECIPE_LABEL = 'sprintengine.studio.recipe'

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
 * digest names is the same wherever it is built; moved on purpose.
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

const lines = (...each: string[]) => each.join('\n')

/** The image a container gets: the base system, and BuildDog's server as its last layers when there is one. */
export function containerImage(server?: ImageServer | null): ContainerImage {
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
    '# The agent CLIs that a container is given are pinned: they do not update themselves inside it.',
    'ENV DISABLE_AUTOUPDATER=1',
    '',
    '# Each agent CLI is a link into the agent cache, at the version that this build pins and for',
    '# this architecture. It leads nowhere until a chat at this place has needed that agent.',
    'RUN arch="$(dpkg --print-architecture)" \\',
    ...AGENTS.map(
      (agent) =>
        ` && ln -s ${AGENTS_ROOT}/${agentKey(agent, '$arch')}/${agentCommandPath(agent)} /usr/local/bin/${agent.binary} \\`,
    ),
    ' && true',
    '',
    "# Agents run as the image's own unprivileged user, which owns where the logins volume is",
    "# mounted (Docker gives a new volume this folder's owner); Studio fills it after each start.",
    '# The repository cache and the agent cache are mounted read-only in a container; only a helper',
    "# writes to them, as this user. BuildDog's server goes in its own folder, owned by the same user.",
    `RUN mkdir -p ${LOGINS_ROOT} ${REPOS_ROOT} ${AGENTS_ROOT} ${SERVER_BASE} && chown node:node ${LOGINS_ROOT} ${REPOS_ROOT} ${AGENTS_ROOT} ${SERVER_BASE}`,
    'USER node',
    'WORKDIR /home/node',
    'RUN mkdir -p /home/node/work',
    '',
    "# The container idles; Studio's server is started in it over `docker exec`.",
    'CMD ["sleep", "infinity"]',
    '',
  )
  const image: ContainerImage = { tag: tagFor(dockerfile), dockerfile, agents: cacheAgents(), refused: [] }
  return server ? withServerLayer(image, server) : image
}

/** The full digest of an image's Dockerfile: what its recipe label holds. */
export function recipeDigest(image: Pick<ContainerImage, 'dockerfile'>): string {
  return createHash('sha256').update(image.dockerfile).digest('hex')
}

/** The image's tag: a digest of its Dockerfile, which names the server's version and payload when it has one. */
function tagFor(dockerfile: string): string {
  return `${IMAGE_REPOSITORY}:${recipeDigest({ dockerfile }).slice(0, 12)}`
}

/** The name that the image is published under: the published repository, with the image's own tag. */
export function publishedImageName(
  image: Pick<ContainerImage, 'tag'>,
  repository = PUBLISHED_IMAGE_REPOSITORY,
): string {
  return `${repository}:${image.tag.slice(image.tag.lastIndexOf(':') + 1)}`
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
