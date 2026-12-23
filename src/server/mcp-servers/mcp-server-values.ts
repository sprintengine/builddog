// The secret values of the person's MCP servers: the variables and headers that
// a form saved as a secret (`mcpServers.save`), in one file of the data folder.
//
// They are kept apart from the launch settings, which every window reads and
// which hold their names alone (`savedEnvNames`, `savedHeaderNames`). All of
// one server's values are sealed together with the platform's secret cipher.
// The names in the settings decide what a server is given, so a server that
// takes another's id, from a plugin for example, gets none of its values.
//
// A value is opened into memory before an agent starts and is handed only to
// what starts the server. Nothing here answers a client with one, or logs one.

import { readFile } from 'node:fs/promises'

import type { McpServerConfig } from '../../shared/electron-api'
import { isRecord } from '../../shared/records'
import { maskSavedValues, type SecretMask } from '../agent-secrets/secret-mask'
import { writeFileAtomicSync } from '../platform/atomic-file'
import { openSecret, sealSecret, type SecretCipher } from '../platform/secret-cipher'

export const MCP_SERVER_VALUES_FILE = 'mcp-server-values.json'

export type McpServerValues = { env: Record<string, string>; headers: Record<string, string> }

export type McpServerValueStore = {
  /** Whether a value can be kept here: false where the system has nothing to seal it with. */
  sealsValues(): boolean
  /** Opens what is not open yet. A value that cannot be opened is left for the next time. */
  open(): Promise<void>
  /** A server's values once `open` has run, or null when they are sealed and could not be opened. */
  get(id: string): McpServerValues | null
  put(id: string, values: McpServerValues): Promise<void>
  /** Forgets the values of every server that is gone or names none any more. */
  keepOnly(servers: Readonly<Record<string, McpServerConfig>>): Promise<void>
  /**
   * The server with its saved values in place, for what starts it. Never for a
   * client. Only for a session that has started, which `open` came before.
   */
  filled(server: McpServerConfig): McpServerConfig
  /** The same, for what cannot know that `open` has run. */
  openedAndFilled(server: McpServerConfig): Promise<McpServerConfig>
}

const strings = (value: unknown): Record<string, string> =>
  isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
      )
    : {}

const named = (values: Record<string, string>, names: readonly string[] | undefined): Record<string, string> =>
  Object.fromEntries((names ?? []).flatMap((name) => (Object.hasOwn(values, name) ? [[name, values[name]!]] : [])))

/** Whether the settings say that a server has values here. */
export const hasSavedValues = (server: McpServerConfig): boolean =>
  Boolean(server.savedEnvNames?.length || server.savedHeaderNames?.length)

/** A server with these values over its plain ones. A value stands in for the variable that was to be read under its name. */
export function withValues(server: McpServerConfig, values: McpServerValues): McpServerConfig {
  const env = named(values.env, server.savedEnvNames)
  const headers = named(values.headers, server.savedHeaderNames)
  const replaced = new Set(Object.keys(headers).map((name) => name.toLowerCase()))
  const plain = Object.entries(server.headers ?? {}).filter(([name]) => !replaced.has(name.toLowerCase()))
  // The first name on a server with an address is its bearer token, which a saved Authorization replaces.
  const names = replaced.has('authorization')
    ? []
    : (server.envVarNames ?? []).filter((name) => !Object.hasOwn(env, name))
  return {
    ...server,
    env: { ...server.env, ...env },
    headers: { ...Object.fromEntries(plain), ...headers },
    envVarNames: names,
  }
}

export function createMcpServerValueStore(options: {
  path: string
  cipher: SecretCipher | null
  /** Hides the values in what a chat records. */
  mask?: Pick<SecretMask, 'add'>
}): McpServerValueStore {
  const { path, cipher } = options
  let sealed: Record<string, string> = {}
  let reading: Promise<void> | null = null
  // A file that is there and could not be read is never written over.
  let unreadable = false
  /** Reads the file, once. */
  const read = () =>
    (reading ??= readFile(path, 'utf8')
      .then((text) => {
        const parsed: unknown = JSON.parse(text)
        sealed = strings(isRecord(parsed) ? parsed.servers : null)
      })
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return
        unreadable = true
        // not-copy: this only goes to the log, which no window shows.
        console.warn('[mcp-servers] The saved values could not be read.')
      }))
  const opened = new Map<string, McpServerValues>()
  /** Before the values are handed to anything that could print them. */
  const mask = async ({ env, headers }: McpServerValues) => {
    if (!options.mask) return
    const all = [...Object.values(env), ...Object.values(headers)]
    await maskSavedValues(
      options.mask,
      all.map((value) => value.replace(/^(?:Bearer|Basic|Token)\s+/iu, '')),
    )
  }
  const write = (next: Record<string, string>) => {
    writeFileAtomicSync(path, `${JSON.stringify({ version: 1, servers: next }, null, 2)}\n`, { mode: 0o600 })
    sealed = next
  }
  const sealsValues = () => {
    try {
      return cipher?.available() === true
    } catch {
      return false
    }
  }
  const get = (id: string): McpServerValues | null =>
    opened.get(id) ?? (Object.hasOwn(sealed, id) ? null : { env: {}, headers: {} })
  const open = async () => {
    await read()
    if (!cipher || !sealsValues()) return
    for (const [id, body] of Object.entries(sealed)) {
      if (opened.has(id)) continue
      try {
        const read: unknown = JSON.parse(await openSecret(cipher, Buffer.from(body, 'base64')))
        if (!isRecord(read)) continue
        const values = { env: strings(read.env), headers: strings(read.headers) }
        await mask(values)
        // One saved meanwhile is newer than what was just opened.
        if (sealed[id] === body) opened.set(id, values)
      } catch {
        // not-copy: this only goes to the log, which no window shows.
        console.warn(`[mcp-servers] The saved values of "${id}" could not be opened.`)
      }
    }
  }
  const filled = (server: McpServerConfig): McpServerConfig =>
    hasSavedValues(server) ? withValues(server, get(server.id) ?? { env: {}, headers: {} }) : server

  return {
    sealsValues,
    get,
    open,
    async put(id, values) {
      await read()
      const { [id]: _before, ...others } = sealed
      if (Object.keys(values.env).length + Object.keys(values.headers).length === 0) {
        if (Object.hasOwn(sealed, id)) write(others)
        opened.delete(id)
        return
      }
      // not-copy: the form says in its own words that the server could not be saved.
      if (unreadable) throw new Error('The saved values could not be read.')
      // not-copy: the form is refused in words before it comes to this.
      if (!cipher) throw new Error('Nothing here seals a value.')
      const body = (await sealSecret(cipher, JSON.stringify(values))).toString('base64')
      await mask(values)
      write({ ...sealed, [id]: body })
      opened.set(id, values)
    },
    async keepOnly(servers) {
      await read()
      const kept = Object.entries(sealed).filter(([id]) => servers[id] && hasSavedValues(servers[id]))
      if (kept.length === Object.keys(sealed).length) return
      write(Object.fromEntries(kept))
      for (const id of opened.keys()) if (!Object.hasOwn(sealed, id)) opened.delete(id)
    },
    filled,
    async openedAndFilled(server) {
      await open()
      return filled(server)
    },
  }
}
