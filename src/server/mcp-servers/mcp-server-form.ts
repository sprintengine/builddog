// Adding and changing an MCP server from its form (`mcpServers.save`), for the
// owner's clients. The server goes into the launch settings, where every
// launch reads it. The values that are secrets go into a sealed file of their
// own (mcp-server-values.ts), and the settings keep their names.

import type { McpServerInput, McpServerSaveResult, McpServerValue } from '../../../packages/studio-protocol/src/public'
import type { AgentLaunchSettingsStore } from '../../main/launch-settings-store'
import { copy } from '../../shared/copy'
import type { McpServerConfig } from '../../shared/electron-api'
import { argumentsOfLine } from '../../shared/mcp/argument-line'
import { normalizeServer } from '../../shared/mcp/normalize-server'
import { NEW_SERVER_CLIENTS } from '../../shared/mcp/terminal-secrets'
import { STUDIO_MCP_SERVER_ID } from '../../shared/product-identity'
import type { McpServerValueStore } from './mcp-server-values'

const words = copy.server.mcpServerForm
const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u
// What a header cannot carry. A variable cannot carry a NUL alone.
const HEADER_UNSAFE = /[\0\r\n]/u

/** What stops a save, in words that never hold a value. */
class Refusal extends Error {}

type Kept = { plain: Record<string, string>; saved: Record<string, string>; names: string[] }

/** Sorts one list into plain values, secrets and bare names. `held` is null when what is saved cannot be opened. */
function sorted(
  entries: readonly McpServerValue[],
  kind: 'variable' | 'header',
  held: Record<string, string> | null,
  /** The plain values of a plugin's server. Any other value typed over one is the person's own, and is sealed. */
  plugins: Record<string, string> | null,
): Kept {
  const kept: Kept = { plain: {}, saved: {}, names: [] }
  const seen = new Set<string>()
  for (const { name: typed, value, secret } of entries) {
    const name = typed.trim()
    if (!(kind === 'variable' ? VARIABLE_NAME : HEADER_NAME).test(name)) throw new Refusal(words.nameIsNotAllowed(name))
    const key = kind === 'header' ? name.toLowerCase() : name
    if (seen.has(key)) throw new Refusal(words.nameIsThereTwice(name))
    seen.add(key)
    if (value !== undefined && (kind === 'header' ? HEADER_UNSAFE : /\0/u).test(value))
      throw new Refusal(words.valueCannotBeUsed(name))
    if (secret || (plugins && value !== undefined && plugins[name] !== value)) {
      if (value === undefined && !held) throw new Refusal(words.valuesCannotBeOpened)
      const next = value ?? held?.[name]
      if (!next) throw new Refusal(words.valueIsNeeded(name))
      kept.saved[name] = next
    } else if (value !== undefined) kept.plain[name] = value
    else if (kind === 'variable') kept.names.push(name)
    else throw new Refusal(words.valueIsNeeded(name))
  }
  return kept
}

/** An id made from the first name of a server, clear of the ones that are taken. */
function idFor(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40)
      .replace(/^-+|-+$/g, '') || 'server'
  let id = base
  for (let next = 2; taken.has(id); next += 1) id = `${base}-${next}`
  return id
}

export type McpServerForm = { save(input: McpServerInput): Promise<McpServerSaveResult> }

export function createMcpServerForm(deps: {
  settings: Pick<AgentLaunchSettingsStore, 'get' | 'update'>
  values: McpServerValueStore
}): McpServerForm {
  // One change at a time, so that two saves never take the same id.
  let last: Promise<unknown> = Promise.resolve()

  async function save(input: McpServerInput): Promise<string> {
    const servers = deps.settings.get().mcp.servers
    const before = input.id === undefined ? undefined : servers[input.id]
    if (input.id !== undefined && !before) throw new Refusal(words.serverIsGone)
    // What a plugin's server runs is the plugin's to say, and its next update writes it again.
    const plugins = before?.source === 'source' ? before : undefined
    const name = plugins?.name ?? input.name.trim()
    const command = plugins ? plugins.command : input.command?.trim() || undefined
    const url = plugins ? plugins.url : input.url?.trim() || undefined
    if (!name) throw new Refusal(words.nameIsNeeded)
    if (!command === !url) throw new Refusal(words.commandOrAddressIsNeeded)
    if (url && !(URL.canParse(url) && /^https?:$/u.test(new URL(url).protocol)))
      throw new Refusal(words.addressIsNotOne)
    const argsLine = plugins ? plugins.argsLine : input.argsLine?.trim()
    const args = plugins ? (plugins.args ?? []) : argumentsOfLine(argsLine ?? '')
    if (!args) throw new Refusal(words.quoteIsNotClosed)

    await deps.values.open()
    const id = before?.id ?? idFor(name, new Set([STUDIO_MCP_SERVER_ID, ...Object.keys(servers)]))
    const held = before ? deps.values.get(id) : { env: {}, headers: {} }
    const env = sorted(input.env, 'variable', held?.env ?? null, plugins ? (plugins.env ?? {}) : null)
    const headers = sorted(
      url ? input.headers : [],
      'header',
      held?.headers ?? null,
      plugins ? (plugins.headers ?? {}) : null,
    )
    const saved = { env: env.saved, headers: headers.saved }
    if (Object.keys(saved.env).length + Object.keys(saved.headers).length > 0 && !deps.values.sealsValues())
      throw new Refusal(words.nothingToSealWith)

    const next = normalizeServer({
      ...(before ?? {
        enabled: true,
        required: false,
        clients: NEW_SERVER_CLIENTS,
        scope: 'workspace',
        source: 'custom',
      }),
      id,
      name,
      transport: url ? (before?.transport === 'sse' ? 'sse' : 'http') : 'stdio',
      command: url ? undefined : command,
      args: url ? [] : args,
      argsLine: url ? undefined : argsLine,
      url,
      env: env.plain,
      envVarNames: env.names,
      headers: headers.plain,
      savedEnvNames: Object.keys(saved.env),
      savedHeaderNames: Object.keys(saved.headers),
      riskLevel: url ? 'network' : 'local-command',
    } as McpServerConfig)
    if (!next) throw new Refusal(words.commandOrAddressIsNeeded)
    await deps.values.put(id, saved)
    // A server that is added is to be used, which is what this switch says for terminals.
    const written = deps.settings.update(
      { mcp: { ...(before ? {} : { syncEnabled: true }), servers: { [id]: next } } },
      'ui',
    )
    if (!(await written.persisted)) throw new Refusal(words.couldNotBeSaved)
    return id
  }

  return {
    save(input) {
      const saving = last.then(
        () => save(input),
        () => save(input),
      )
      last = saving.catch(() => undefined)
      return saving.then(
        (id) => ({ ok: true, id }),
        // Any other failure says why in words of its own, which could hold what was typed.
        (error) => ({ ok: false, message: error instanceof Refusal ? error.message : words.couldNotBeSaved }),
      )
    },
  }
}
