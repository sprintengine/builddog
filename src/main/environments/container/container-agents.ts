import { createHash } from 'node:crypto'

// The Agent SDK names the Claude Code that it is paired with. The package
// exports no path to this file, so it is read by its place in node_modules.
import { claudeCodeVersion as SDK_CLAUDE_CODE_VERSION } from '../../../../node_modules/@anthropic-ai/claude-agent-sdk/package.json'
import type { ContainerImageAgent } from '../../../shared/containers'
import { copy } from '../../../shared/copy'

// The agent cache in containers (docs/design/container-chats.md): one Docker
// volume for each place, beside the logins volume and the repository cache,
// holding the agent CLIs that chats there have needed. The image holds none
// (container-image.ts). A CLI at one version for one chip architecture is
// installed once at a place, the first time that a chat there needs it, by a
// short-lived helper container that has the cache writable
// (`installAgentScript` in container-scripts.ts). Every chat container mounts
// the cache read-only, so an agent in one container cannot change what
// another container runs.
//
// The image has a link in /usr/local/bin for each agent below, at the version
// that this build pins and for the image's own architecture, pointing into the
// cache. Until that agent is installed the link leads nowhere, and the CLI is
// simply not there. Once it is installed, every container that mounts the
// cache has it at once, a running one included, since the cache is a volume.
// /usr/local/bin is on every PATH in the container, a login shell's too, so
// BuildDog's server, an agent and a terminal all find the same commands.

/** The volume's name on every host. */
export const AGENTS_VOLUME = 'builddog-agents'
/** The label it carries: Studio's, and never removed with a container. */
export const AGENTS_LABEL = 'builddog.agents'
/** Where it is mounted, read-only in a container and writable only in the helper. */
export const AGENTS_ROOT = '/studio-agents'
/**
 * Where an install is made, under its key. It is the CLI's final place, since
 * a script writes absolute links into its own folder; the key's own name in
 * the cache's root is a link to it, made by a rename once the install is whole.
 */
export const AGENTS_STORE = `${AGENTS_ROOT}/.store`

/**
 * How an agent CLI gets into the cache, in one of three ways. An npm package is
 * installed at the version that this build of BuildDog pins, under its key's
 * folder. npm checks each package against the integrity that the registry
 * publishes, and a published version can never be replaced, so the pin names
 * fixed bytes. A release download is the vendor's archive or program at a
 * pinned version, checked against the SHA-256 that the vendor publishes for it,
 * as the GitHub CLI in the image is. The CLI's own install script, run with the
 * key's folder as its home, is kept only for a vendor that publishes neither,
 * and it takes the vendor's newest build when it is first installed at a place.
 * The command is at `agentCommandPath` inside the key's folder.
 */
export type AgentRecipe = { cli: string; name: string; binary: string } & (
  { npm: string; version: string } | { release: AgentRelease } | { script: string; linkFrom: string }
)

/** The architectures that BuildDog builds a container image for, as Docker names them. */
export type ContainerArch = 'amd64' | 'arm64'

/**
 * A vendor's release of an agent CLI at one version: the file for each
 * architecture and the SHA-256 that the vendor publishes for it. A `tar` file
 * is a gzipped archive whose one top folder is dropped as it is unpacked into
 * `dist/`, and `command` is the program's place in it. A `program` file is the
 * program itself, saved as `bin/<binary>`.
 */
export type AgentRelease = {
  version: string
  files: Readonly<Record<ContainerArch, { url: string; sha256: string }>>
} & ({ unpack: 'tar'; command: string } | { unpack: 'program' })

/**
 * The Claude Code that a container is given: the one that the Agent SDK in
 * this build is paired with. The server in the container drives Claude Code
 * through that SDK, and the SDK refuses a Claude Code that is older than it
 * expects, so the version comes from the SDK rather than from a pin of its own
 * that could fall behind. An SDK update moves the key, and so the image's link,
 * and the next chat at each place installs that version.
 */
export const IMAGE_CLAUDE_CODE_VERSION = plainVersion(SDK_CLAUDE_CODE_VERSION)

function plainVersion(version: unknown): string {
  if (typeof version === 'string' && /^\d+\.\d+\.\d+$/u.test(version)) return version
  // not-copy: Only a broken Agent SDK package reaches this, and the cache's test fails on it first.
  throw new Error(`The Agent SDK names no plain Claude Code version (${String(version)}).`)
}

/** The build of Cursor's agent that a container is given. */
const CURSOR_VERSION = '2026.12.15-99da7c2'
/** The version of Kimi Code that a container is given. */
const KIMI_CODE_VERSION = '2.10.1'

// not-copy-block: The table holds the product names of the agent command-line tools that a container is given.
export const AGENTS: readonly AgentRecipe[] = [
  {
    cli: 'claude-code',
    name: 'Claude Code',
    npm: '@anthropic-ai/claude-code',
    version: IMAGE_CLAUDE_CODE_VERSION,
    binary: 'claude',
  },
  { cli: 'codex', name: 'Codex', npm: '@openai/codex', version: '0.169.0', binary: 'codex' },
  { cli: 'opencode', name: 'OpenCode', npm: 'opencode-ai', version: '1.19.5', binary: 'opencode' },
  { cli: 'grok', name: 'Grok Build', npm: '@xai-official/grok', version: '1.0.77', binary: 'grok' },
  // Cursor publishes each build of its agent at a versioned address, with a
  // .sha256 file beside it. The sums below were read from those files.
  {
    cli: 'cursor',
    name: 'Cursor',
    binary: 'cursor-agent',
    release: {
      version: CURSOR_VERSION,
      unpack: 'tar',
      command: 'cursor-agent',
      files: {
        amd64: {
          url: `https://downloads.cursor.com/lab/${CURSOR_VERSION}/linux/x64/agent-cli-package.tar.gz`,
          sha256: 'af67770ce88e20bd9271acf9f72f2b734aa8a1b4d2d3b557691358ced1c46343',
        },
        arm64: {
          url: `https://downloads.cursor.com/lab/${CURSOR_VERSION}/linux/arm64/agent-cli-package.tar.gz`,
          sha256: '9a0046ecf1269b3f58e2254ac2329f2694e40c6ecc1829434597f0bf8bf37c3c',
        },
      },
    },
  },
  // Kimi Code publishes a manifest for each version that lists the SHA-256 of
  // each platform's program. The sums below were read from the manifest of
  // this version. Its npm package needs a newer Node than the image has.
  {
    cli: 'kimi-code',
    name: 'Kimi Code',
    binary: 'kimi',
    release: {
      version: KIMI_CODE_VERSION,
      unpack: 'program',
      files: {
        amd64: {
          url: `https://code.kimi.com/kimi-code/binaries/${KIMI_CODE_VERSION}/kimi-code-linux-x64`,
          sha256: '00bd19fe50514544e392026b84ce493c67f79f8100a24377eaa41026b58baec5',
        },
        arm64: {
          url: `https://code.kimi.com/kimi-code/binaries/${KIMI_CODE_VERSION}/kimi-code-linux-arm64`,
          sha256: '9826b348efd7ad0085b1cf3e9a9f1fffffd22bcc298e58fda9fa803621dc6ae3',
        },
      },
    },
  },
  // Muse publishes no versioned build and no checksum that its installer can be
  // pinned to: its script fetches a launcher that installs the newest build. So
  // it is the one agent that is still installed by its vendor's script, and a
  // managed policy can leave it out.
  {
    cli: 'muse',
    name: 'Muse',
    script: 'curl -fsSL https://dev.meta.ai/install.sh | bash',
    binary: 'muse',
    linkFrom: '.local/bin/muse',
  },
]

/** The architectures Docker names that a container can run: Studio's images are built for the host's own. */
const ARCH = /^[a-z0-9]{2,16}$/u

/**
 * An agent's key in the cache for one architecture. An npm CLI or a release
 * download is keyed by its pinned version, so each version is installed once
 * and an app update that moves a pin installs the new one beside the old. A
 * script CLI is keyed by a digest of its script: it is installed once at a
 * place with whatever build the script gives then, and installed again only
 * when the script changes.
 */
export function agentKey(agent: AgentRecipe, arch: string): string {
  // not-copy: The architecture is one that Docker named or the image's own, so only a programming mistake reaches this.
  if (!ARCH.test(arch) && arch !== '$arch') throw new Error(`Not an architecture: ${arch}`)
  const what =
    'npm' in agent
      ? agent.version
      : 'release' in agent
        ? agent.release.version
        : `script-${createHash('sha256').update(agent.script).digest('hex').slice(0, 12)}`
  return `${agent.cli}-${what}-${arch}`
}

/** Where an agent's command is inside its key's folder. */
export function agentCommandPath(agent: AgentRecipe): string {
  if ('npm' in agent) return `bin/${agent.binary}`
  if ('release' in agent)
    return agent.release.unpack === 'tar' ? `dist/${agent.release.command}` : `bin/${agent.binary}`
  return agent.linkFrom
}

/** The agent with this CLI id, or null when a container has no install of it. */
export function agentRecipe(cli: string): AgentRecipe | null {
  return AGENTS.find((agent) => agent.cli === cli) ?? null
}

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
 * The agent that a chat on `cli` needs in its container, from the agents
 * registered in Studio: the cache's agent for the command it runs, none for a
 * command that every image has, or a refusal in words for an agent with no
 * Linux install. An unknown id is left for the server in the container to
 * refuse, as it refuses one anywhere.
 */
export function containerAgentOfCli(
  cli: string,
  entries: ReadonlyArray<{ id: string; displayName: string; binary?: string | null }>,
): { ok: true; agent: AgentRecipe | null } | { ok: false; message: string } {
  const entry = entries.find((each) => each.id === cli)
  if (!entry?.binary || IMAGE_BASE_COMMANDS.has(entry.binary)) return { ok: true, agent: null }
  const found = containerAgentFor(entry.binary)
  if (!found)
    return {
      ok: false,
      message: copy.main.environments.container.containerAgents.hasNoLinuxBuildBuildDog(entry.displayName),
    }
  return { ok: true, agent: agentRecipe(found) }
}

/** What a container at a place can be given, by name and version: every agent above. */
export function cacheAgents(): ContainerImageAgent[] {
  return AGENTS.map((agent) => ({
    cli: agent.cli,
    name: agent.name,
    version:
      'npm' in agent
        ? agent.version
        : 'release' in agent
          ? agent.release.version
          : copy.main.environments.container.containerAgents.theNewestWhenFirstInstalled,
  }))
}
