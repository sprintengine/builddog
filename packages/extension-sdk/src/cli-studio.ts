// The running Studio on this machine, as the authoring commands reach it: its
// gateway's local socket (the one Studio's own agents use, owner-only), over
// which they call the dev loop's tools (`extension.dev.*`,
// `visual.extension_shot`). Found from the discovery file in Studio's data
// folder: `--data-dir`, else $BUILDDOG_USER_DATA_DIR, else the folders that
// BuildDog keeps its data in by default (see `dataDirCandidates`).
//
// An agent Studio launched carries its launch token in its environment; it
// is presented here as Studio's own bridge presents it, so Studio knows the
// call is that agent's (an agent does not approve extensions).

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'

import { CliError } from './cli-output.js'

const INFO_FILENAME = 'builddog-mcp-info.json'
const PROTOCOL_VERSION = '2025-06-18'
const CALL_TIMEOUT_MS = 60_000

/** Where to look for BuildDog, for tests that stand in for another machine. */
export type DataDirSearch = {
  platform?: NodeJS.Platform
  env?: Record<string, string | undefined>
  home?: string
}

/**
 * The data folders that the commands look in, in the order that they are
 * tried when the discovery files do not say which server started last.
 *
 * `--data-dir` or $BUILDDOG_USER_DATA_DIR names one folder, and only that one
 * is tried. Otherwise the desktop app's folder is tried: `BuildDog` on macOS
 * and Windows, `builddog` on Linux. On Linux the folders of a BuildDog server
 * are tried too. A server that the Windows app starts in a WSL distribution,
 * or that runs on a machine reached over SSH, keeps its data in
 * `~/.local/share/builddog/data` for the app's own profile and in
 * `data-<profile>` beside it for any other profile. A server started with no
 * data folder honours $XDG_DATA_HOME, so that root is searched as well.
 */
export function dataDirCandidates(options: DataDirSearch & { dataDir?: string } = {}): string[] {
  if (options.dataDir) return [options.dataDir]
  const env = options.env ?? process.env
  const named = env.BUILDDOG_USER_DATA_DIR?.trim()
  if (named) return [named]
  const platform = options.platform ?? process.platform
  const home = options.home ?? homedir()
  if (platform === 'darwin') return [join(home, 'Library', 'Application Support', 'BuildDog')]
  if (platform === 'win32') {
    const appData = env.APPDATA?.trim()
    return appData ? [join(appData, 'BuildDog')] : []
  }
  // The XDG spec says that a relative path in one of its variables is to be ignored.
  const xdg = (value: string | undefined) => {
    const trimmed = value?.trim()
    return trimmed && posix.isAbsolute(trimmed) ? trimmed : null
  }
  const found = [posix.join(xdg(env.XDG_CONFIG_HOME) ?? posix.join(home, '.config'), 'builddog')]
  const roots = [
    ...new Set([
      posix.join(xdg(env.XDG_DATA_HOME) ?? posix.join(home, '.local', 'share'), 'builddog'),
      posix.join(home, '.local', 'share', 'builddog'),
    ]),
  ]
  for (const root of roots) {
    found.push(posix.join(root, 'data'))
    let names: string[] = []
    try {
      names = readdirSync(root)
    } catch {
      // No server has run from this root.
    }
    for (const name of names.filter((entry) => entry.startsWith('data-')).sort()) found.push(posix.join(root, name))
  }
  return found
}

const notRunning = (detail: string) =>
  new CliError('studio_unavailable', `No running BuildDog could be reached: ${detail}`, undefined, [
    'Start BuildDog on this machine, or pass --data-dir <its data folder> for another profile.',
  ])

/** What a data folder's discovery file says, or why it cannot be used. */
type Discovered =
  | { dataDir: string; socketPath: string; startedAt: number }
  | { dataDir: string; problem: string; startedAt?: undefined }

function discover(dataDir: string): Discovered {
  const path = join(dataDir, INFO_FILENAME)
  let text: string
  let modified: number
  try {
    modified = statSync(path).mtimeMs
    text = readFileSync(path, 'utf8')
  } catch {
    return { dataDir, problem: 'it holds no discovery file' }
  }
  try {
    const info = JSON.parse(text) as { socketPath?: unknown; startedAt?: unknown }
    if (typeof info.socketPath !== 'string' || !info.socketPath) throw new Error('it names no socket')
    const started = typeof info.startedAt === 'string' ? Date.parse(info.startedAt) : Number.NaN
    return { dataDir, socketPath: info.socketPath, startedAt: Number.isNaN(started) ? modified : started }
  } catch (error) {
    return {
      dataDir,
      problem: `its discovery file could not be read (${error instanceof Error ? error.message : String(error)})`,
    }
  }
}

function openSocket(socketPath: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const opened = connect(socketPath)
    opened.once('connect', () => {
      opened.removeAllListeners('error')
      resolve(opened)
    })
    opened.once('error', (error) => {
      opened.destroy()
      reject(error)
    })
  })
}

/**
 * The socket of the BuildDog that started last among the data folders whose
 * socket answers. When none answers, the error names every folder that was
 * tried and why each one could not be used.
 */
async function reachSocket(
  options: DataDirSearch & { dataDir?: string },
): Promise<{ socket: Socket; dataDir: string }> {
  const candidates = dataDirCandidates(options).map(discover)
  // The newest first; the sort is stable, so folders with no server keep their order.
  const ordered = [...candidates].sort((a, b) => (b.startedAt ?? -Infinity) - (a.startedAt ?? -Infinity))
  const problems = new Map<string, string>()
  for (const found of ordered) {
    if (found.startedAt === undefined) {
      problems.set(found.dataDir, found.problem)
      continue
    }
    try {
      return { socket: await openSocket(found.socketPath), dataDir: found.dataDir }
    } catch (error) {
      problems.set(
        found.dataDir,
        `its socket did not answer (${error instanceof Error ? error.message : String(error)})`,
      )
    }
  }
  const tried = candidates.map((found) => `${found.dataDir}: ${problems.get(found.dataDir)}.`)
  throw new CliError(
    'studio_unavailable',
    tried.length === 0
      ? 'No running BuildDog was found, because there is no data folder to look in. Pass --data-dir <its data folder>.'
      : `No running BuildDog was found. These are the data folders that were tried:\n${tried.map((line) => `  ${line}`).join('\n')}`,
    { tried: candidates.map((found) => found.dataDir) },
    ['Start BuildDog on this machine, or pass --data-dir <its data folder> for another profile.'],
  )
}

/** How an extension stands with the person's approval, as BuildDog answers it. */
export type Approval = { state: string; fingerprint?: string; growth?: string[] }

/** Said while an extension waits: only the person approves, in BuildDog's window. */
export const WAITING_WORDS = 'waiting for approval in BuildDog'

export type BuildDogTools = {
  /** The data folder of the BuildDog that answered. */
  readonly dataDir: string
  /** Call one of the gateway's tools; a refusal throws a CliError with its code. */
  call(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>>
  close(): void
}

type Pending = {
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
  timer: ReturnType<typeof setTimeout>
}

export async function connectBuildDog(options: DataDirSearch & { dataDir?: string } = {}): Promise<BuildDogTools> {
  const { socket, dataDir } = await reachSocket(options)
  const pending = new Map<number, Pending>()
  let nextId = 1
  let buffer = ''
  let closed = false
  socket.setEncoding('utf8')
  socket.on('data', (chunk: string) => {
    buffer += chunk
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      const line = buffer.slice(0, at).trim()
      buffer = buffer.slice(at + 1)
      if (!line) continue
      let message: { id?: unknown; result?: unknown; error?: { message?: string } }
      try {
        message = JSON.parse(line) as typeof message
      } catch {
        continue
      }
      if (typeof message.id !== 'number') continue
      const waiting = pending.get(message.id)
      if (!waiting) continue
      pending.delete(message.id)
      clearTimeout(waiting.timer)
      if (message.error)
        waiting.reject(new CliError('unavailable', message.error.message ?? 'BuildDog refused the call.'))
      else waiting.resolve(message.result)
    }
  })
  const lost = () => {
    closed = true
    for (const waiting of pending.values()) {
      clearTimeout(waiting.timer)
      waiting.reject(notRunning('the connection closed.'))
    }
    pending.clear()
  }
  socket.on('close', lost)
  socket.on('error', lost)
  const write = (message: Record<string, unknown>) =>
    socket.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  const request = (method: string, params: Record<string, unknown>, timeoutMs = CALL_TIMEOUT_MS) =>
    new Promise<unknown>((resolve, reject) => {
      if (closed) return reject(notRunning('the connection closed.'))
      const id = nextId++
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new CliError('unavailable', `BuildDog did not answer ${method} within ${timeoutMs / 1000}s.`))
      }, timeoutMs)
      pending.set(id, { resolve, reject, timer })
      write({ id, method, params })
    })

  const env = (name: string) => process.env[name]?.trim() ?? ''
  if (env('BUILDDOG_MCP_CHANNEL_TOKEN') || env('BUILDDOG_AGENT_ID'))
    write({
      method: 'builddog/connect',
      params: {
        workspaceId: env('BUILDDOG_WORKSPACE_ID'),
        agentId: env('BUILDDOG_AGENT_ID'),
        agentName: env('BUILDDOG_AGENT_NAME'),
        cliId: env('BUILDDOG_AGENT_CLI'),
        ...(env('BUILDDOG_MCP_CHANNEL_TOKEN') ? { launchToken: env('BUILDDOG_MCP_CHANNEL_TOKEN') } : {}),
      },
    })
  await request('initialize', {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'builddog-extension', version: '1' },
  })
  write({ method: 'notifications/initialized' })

  return {
    dataDir,
    async call(name, args, timeoutMs) {
      const result = (await request('tools/call', { name, arguments: args }, timeoutMs)) as {
        isError?: boolean
        structuredContent?: Record<string, unknown>
        content?: Array<{ text?: string }>
      }
      const structured = result?.structuredContent
      if (result?.isError) {
        const error = (structured?.error ?? {}) as { code?: string; message?: string; data?: Record<string, unknown> }
        // Studio's tools spell it `invalid_arguments`; the command line has one code for it.
        throw new CliError(
          error.code === 'invalid_arguments' ? 'invalid_argument' : (error.code ?? 'unavailable'),
          error.message ?? result.content?.[0]?.text ?? `${name} failed.`,
          error.data,
        )
      }
      if (structured) return structured
      const text = result?.content?.[0]?.text
      try {
        return text ? (JSON.parse(text) as Record<string, unknown>) : {}
      } catch {
        return { text }
      }
    },
    close() {
      closed = true
      socket.end()
      socket.destroy()
    },
  }
}

/** Connect to the running BuildDog for one piece of work. */
export async function withStudio<T>(
  dataDir: string | undefined,
  work: (studio: BuildDogTools) => Promise<T>,
): Promise<T> {
  const studio = await connectBuildDog(dataDir ? { dataDir } : {})
  try {
    return await work(studio)
  } finally {
    studio.close()
  }
}
