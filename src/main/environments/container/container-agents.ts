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
export const AGENTS_VOLUME = 'sprintengine-agents'
/** The label it carries: Studio's, and never removed with a container. */
export const AGENTS_LABEL = 'sprintengine.studio.agents'
/** Where it is mounted, read-only in a container and writable only in the helper. */
export const AGENTS_ROOT = '/studio-agents'
/**
 * Where an install is made, under its key. It is the CLI's final place, since
 * a script writes absolute links into its own folder; the key's own name in
 * the cache's root is a link to it, made by a rename once the install is whole.
 */
export const AGENTS_STORE = `${AGENTS_ROOT}/.store`

/**
 * How an agent CLI gets into the cache: an npm package at the version this
 * build of Studio pins, installed under its key's folder, or the CLI's own
 * install script, run with that folder as its home, which takes its newest
 * build when it is first installed at a place. Its command is at
 * `agentCommandPath` inside its key's folder.
 */
export type AgentRecipe = { cli: string; name: string; binary: string } & (
  { npm: string; version: string } | { script: string; linkFrom: string }
)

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
  { cli: 'grok', name: 'Grok', npm: '@xai-official/grok', version: '1.0.77', binary: 'grok' },
  {
    cli: 'cursor',
    name: 'Cursor',
    script: 'curl -fsS https://cursor.com/install | bash',
    binary: 'cursor-agent',
    linkFrom: '.local/bin/cursor-agent',
  },
  {
    cli: 'kimi-code',
    name: 'Kimi Code',
    script: 'curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash',
    binary: 'kimi',
    // agent-config-dir-allow: where Kimi's installer puts its binary in a container's home.
    linkFrom: '.kimi-code/bin/kimi',
  },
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
 * An agent's key in the cache for one architecture. An npm CLI is keyed by its
 * pinned version, so each version is installed once and an app update that
 * moves a pin installs the new one beside the old. A script CLI is keyed by a
 * digest of its script: it is installed once at a place with whatever build
 * the script gives then, and installed again only when the script changes.
 */
export function agentKey(agent: AgentRecipe, arch: string): string {
  // not-copy: The architecture is one that Docker named or the image's own, so only a programming mistake reaches this.
  if (!ARCH.test(arch) && arch !== '$arch') throw new Error(`Not an architecture: ${arch}`)
  const what =
    'npm' in agent ? agent.version : `script-${createHash('sha256').update(agent.script).digest('hex').slice(0, 12)}`
  return `${agent.cli}-${what}-${arch}`
}

/** Where an agent's command is inside its key's folder. */
export function agentCommandPath(agent: AgentRecipe): string {
  return 'npm' in agent ? `bin/${agent.binary}` : agent.linkFrom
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
      'npm' in agent ? agent.version : copy.main.environments.container.containerAgents.theNewestWhenFirstInstalled,
  }))
}
