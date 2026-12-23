// The public registry of agents that speak the Agent Client Protocol: one JSON
// file, read when the person opens the list or installs from it, and never in
// the background. The request says nothing about the person or the machine.
//
// What it says is another party's word. Each entry is checked field by field,
// and one that does not hold up is left out. The last list that was read is
// kept in the data folder, for when the registry cannot be reached and to tell
// that an installed agent has a newer version.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  CUSTOM_AGENT_LIMITS,
  customAgentVariableAllowed,
  isRegistryAgentId,
  isRegistryAgentVersion,
  type RegistryAgent,
} from '../../shared/custom-agents'
import { isRecord } from '../../shared/records'
import { fetchCatalogueJson, type PublicFileReader } from '../extensions/catalogue/catalogue-fetch'
import { artworkAddressAllowed } from '../extensions/catalogue/remote-artwork'
import { writeFileAtomicSync } from '../platform/atomic-file'
import { managedFeedUrl } from '../policy/feed-policy'

export const AGENT_REGISTRY_URL = 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json'
const CACHE_FILE = 'acp-registry.json'
const MAX_BYTES = 2 * 1024 * 1024
const FRESH_MS = 5 * 60_000

// Agents that BuildDog runs itself, with more than the registry's build of them would have.
const ALREADY_HERE = new Set([
  'antigravity-acp',
  'claude-acp',
  'codex-acp',
  'cursor',
  'grok-build',
  'kimi-code',
  'opencode',
  'opencode-v2',
])

/** What is installed for this computer. Both kinds can be checked: one by its SHA-256, the other by npm. */
export type RegistryBuild = { args: string[]; env: Record<string, string> } & (
  { kind: 'binary'; archive: string; sha256: string; program: string } | { kind: 'npm'; name: string; version: string }
)

export type RegistryEntry = Omit<RegistryAgent, 'installs'> & { build: RegistryBuild | null }

/** The registry's word for this computer, such as `darwin-aarch64`. */
export function registryPlatform(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  musl: () => boolean = runsOnMusl,
): string | null {
  const system = { darwin: 'darwin', linux: 'linux', win32: 'windows' }[platform as string]
  const cpu = { arm64: 'aarch64', x64: 'x86_64' }[arch]
  return system && cpu ? `${system}-${cpu}${platform === 'linux' && musl() ? '-musl' : ''}` : null
}

function runsOnMusl(): boolean {
  const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined
  return Boolean(report?.header && !report.header.glibcVersionRuntime)
}

const line = (value: unknown, most: number): string =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, most) : ''

const webPage = (...values: unknown[]): string | undefined =>
  values.find((value): value is string => typeof value === 'string' && artworkAddressAllowed(value) !== null)

function launch(value: Record<string, unknown>): { args: string[]; env: Record<string, string> } | null {
  const { args = [], env = {} } = value
  if (!Array.isArray(args) || args.length > CUSTOM_AGENT_LIMITS.args || !isRecord(env)) return null
  if (!args.every((arg): arg is string => typeof arg === 'string' && !arg.includes('\0'))) return null
  const variables = Object.entries(env)
  if (!variables.every(([name, set]) => customAgentVariableAllowed(name) && typeof set === 'string')) return null
  return { args, env: env as Record<string, string> }
}

const NPM_PACKAGE = /^((?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*)@(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?)$/

/** Whether a path stays in the folder that it is in, on any system. */
export function staysInside(path: string): boolean {
  return !/^(?:[\\/]|[A-Za-z]:)/.test(path) && !path.split(/[\\/]/).includes('..')
}

function buildFor(distribution: unknown, platform: string | null): RegistryBuild | null {
  if (!isRecord(distribution)) return null
  const binary = platform && isRecord(distribution.binary) ? distribution.binary[platform] : null
  if (isRecord(binary)) {
    const { archive, sha256, cmd } = binary
    const start = launch(binary)
    const program = typeof cmd === 'string' ? cmd.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '') : ''
    if (start && program && staysInside(program) && !program.endsWith('/') && webPage(archive))
      if (typeof sha256 === 'string' && /^[0-9a-f]{64}$/i.test(sha256))
        return { kind: 'binary', archive: archive as string, sha256: sha256.toLowerCase(), program, ...start }
  }
  const npm = isRecord(distribution.npx) ? distribution.npx : null
  const named = npm && typeof npm.package === 'string' ? NPM_PACKAGE.exec(npm.package) : null
  const start = npm && launch(npm)
  return named && start ? { kind: 'npm', name: named[1]!, version: named[2]!, ...start } : null
}

/** The entries of a registry file that hold up, without the agents that BuildDog has already. */
export function readRegistry(raw: unknown, url: string, platform: string | null): RegistryEntry[] {
  const agents = isRecord(raw) && Array.isArray(raw.agents) ? raw.agents : []
  const entries = new Map<string, RegistryEntry>()
  for (const agent of agents.slice(0, 1_000)) {
    if (!isRecord(agent)) continue
    const { id, version, icon } = agent
    const name = line(agent.name, CUSTOM_AGENT_LIMITS.name)
    if (!isRegistryAgentId(id) || !isRegistryAgentVersion(version) || !name) continue
    if (ALREADY_HERE.has(id) || entries.has(id)) continue
    // An author is a name, and sometimes a mail address after it.
    const author = Array.isArray(agent.authors) ? line(agent.authors[0], 200).replace(/\s*<[^>]*>$/, '') : ''
    const page = webPage(agent.website, agent.repository)
    const build = buildFor(agent.distribution, platform)
    // Nothing to install and nowhere to go for it.
    if (!build && !page) continue
    const ownIcon = typeof icon === 'string' && URL.canParse(icon) && new URL(icon).origin === new URL(url).origin
    entries.set(id, {
      id,
      name,
      version,
      description: line(agent.description, 400),
      publisher: author || name,
      ...(ownIcon ? { icon } : {}),
      ...(page ? { page } : {}),
      build,
    })
  }
  return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export type AgentRegistry = {
  /** The list, read from the registry unless that was done in the last minutes. Null when the policy turns it off. */
  read(): Promise<RegistryEntry[] | null>
  /** The list as it was last read, asking nobody. */
  known(): Promise<RegistryEntry[]>
}

export function createAgentRegistry(options: {
  dataDir: string
  readFile?: PublicFileReader
  platform?: string | null
  now?: () => number
}): AgentRegistry {
  const { dataDir, now = Date.now } = options
  const path = join(dataDir, CACHE_FILE)
  let platform = options.platform
  const parse = (raw: unknown, url: string) => readRegistry(raw, url, (platform ??= registryPlatform()))
  const address = () => {
    const source = managedFeedUrl('agentRegistry', AGENT_REGISTRY_URL, null)
    return source.kind === 'url' ? source.url : null
  }
  let last: { url: string; at: number; entries: RegistryEntry[] } | null = null

  /** What is kept of the list at `url`; another address's list is not it. */
  const kept = async (url: string) => {
    if (last?.url === url) return last
    try {
      const file: unknown = JSON.parse(await readFile(path, 'utf8'))
      if (isRecord(file) && file.url === url) return (last = { url, at: 0, entries: parse(file.registry, url) })
    } catch {
      // No list was kept, or it cannot be read: the next one that is fetched replaces it.
    }
    return null
  }

  return {
    async read() {
      const url = address()
      if (!url) return null
      const before = await kept(url)
      if (before && now() - before.at < FRESH_MS) return before.entries
      try {
        const registry = await fetchCatalogueJson(url, MAX_BYTES, options.readFile)
        const entries = parse(registry, url)
        last = { url, at: now(), entries }
        // An answer with no agent in it is not worth keeping over one that had some.
        if (entries.length > 0) writeFileAtomicSync(path, JSON.stringify({ url, registry }), { mode: 0o600 })
        return entries
      } catch (error) {
        if (before) return before.entries
        throw error
      }
    },
    async known() {
      const url = address()
      return (url && (await kept(url))?.entries) || []
    },
  }
}
