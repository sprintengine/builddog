import { execFile } from 'node:child_process'
import { access, constants, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

import { copy } from '../../../shared/copy'
import { errorMessage } from '../../../shared/errors'
import { MCP_CHANNEL_TOKEN_ENV } from '../../../shared/studio-env'

// The `agent-browser` that an agent runs. It is a small script of ours, first
// on the agents' PATH, that asks this server for the browser and then runs the
// real command with the agent's own arguments. The server starts Chrome when
// it has to, gives the agent a tab of its own, and refuses while the person
// has control.
//
// The script proves which chat it runs in with the launch token that the
// chat's CLI was started with, which its shells inherit. It holds its
// connection open for as long as the command runs, so that the server knows
// when the command ended even when it was killed.

const COMMAND = 'agent-browser'
const REQUEST_MAX_CHARS = 8_192
// The flags of 0.45.1 that would take an agent to another session, browser or
// profile than the one that it was given, so nobody would see what it does.
// Its own guide tells agents to name a session on every command. The command
// reads these flags wherever they stand before `--`, so they are dropped there.
const DROPPED_WITH_VALUE = [
  '--session',
  '--namespace',
  '--cdp',
  '--cdp-headers',
  '--capabilities',
  '--profile',
  '--executable-path',
  '--engine',
  '--provider',
  '-p',
  '--device',
  '--config',
]
const DROPPED = ['--auto-connect', '--no-auto-connect', '--no-pin-tab']
/** The variables that choose the same things, which an agent's shell may have set. */
const DROPPED_VARIABLES = [
  'NAMESPACE',
  'CDP_HEADERS',
  'CAPABILITIES',
  'PROFILE',
  'EXECUTABLE_PATH',
  'ENGINE',
  'PROVIDER',
  'IOS_DEVICE',
  'CONFIG',
  'AUTO_CONNECT',
].map((name) => `AGENT_BROWSER_${name}`)

export type CommandGate = {
  /** The agent whose chat a launch token was issued to, or null. */
  residentOf(token: string): string | null
  /** Make the browser and the agent's tab ready. Answers the command's variables, or why it may not run. */
  begin(resident: string): Promise<{ ok: true; env: Record<string, string> } | { ok: false; message: string }>
  /** A command that `begin` allowed has ended. */
  end(resident: string): void
}

/** The first `agent-browser` on a PATH that is not the script in `ownFolder`. */
export function findAgentBrowser(path: string, ownFolder: string): Promise<string | null> {
  return findProgram([COMMAND], path, ownFolder)
}

export async function findProgram(
  names: readonly string[],
  path: string,
  exceptFolder?: string,
): Promise<string | null> {
  for (const name of names)
    for (const folder of path.split(delimiter)) {
      if (!folder || folder === exceptFolder) continue
      const candidate = join(folder, name)
      try {
        await access(candidate, constants.X_OK)
        return await realpath(candidate)
      } catch {
        // Not here: the next folder.
      }
    }
  return null
}

// not-copy-block: a program's text, which Node runs.
function scriptOf(input: {
  node: string
  socket: string
  command: string
  noServer: string
  alreadyConnected: string
}): string {
  return `#!${input.node}
'use strict'
// Written by BuildDog's server each time it starts.
const { connect } = require('node:net')
const { spawn } = require('node:child_process')
const withValue = new Set(${JSON.stringify(DROPPED_WITH_VALUE)})
const alone = new Set(${JSON.stringify(DROPPED)})
const args = []
const given = process.argv.slice(2)
for (let at = 0; at < given.length; at += 1) {
  const arg = given[at]
  if (arg === '--') { args.push(...given.slice(at)); break }
  if (withValue.has(arg) && at + 1 < given.length) at += 1
  else if (alone.has(arg)) { if (given[at + 1] === 'true' || given[at + 1] === 'false') at += 1 }
  // The command knows no \`--flag=value\`. Before its first word it is a mistake for the flag, and after it, it is text.
  else if (args.every((each) => each.startsWith('-')) && withValue.has(arg.split('=')[0]) && arg.includes('=')) continue
  else args.push(arg)
}
const run = (env) => {
  const kept = { ...process.env }
  for (const name of ${JSON.stringify(DROPPED_VARIABLES)}) delete kept[name]
  const child = spawn(${JSON.stringify(input.command)}, args, { stdio: 'inherit', env: { ...kept, ...env } })
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal))
  child.on('error', (error) => { console.error(error.message); process.exit(1) })
  child.on('exit', (code, signal) => process.exit(signal ? 1 : code))
}
const first = args[0]
if (!first || ['skills', 'help', '--help', '-h', '--version', '-V'].includes(first) || args.includes('--help')) run({})
else if (first === 'connect') { console.error(${JSON.stringify(input.alreadyConnected)}); process.exit(1) }
else {
  const socket = connect(${JSON.stringify(input.socket)})
  let heard = ''
  let answered = false
  const failed = () => { if (!answered) { console.error(${JSON.stringify(input.noServer)}); process.exit(1) } }
  socket.on('error', failed)
  socket.on('close', failed)
  socket.on('connect', () => socket.write(JSON.stringify({ token: process.env.${MCP_CHANNEL_TOKEN_ENV} || '' }) + '\\n'))
  socket.setEncoding('utf8')
  socket.on('data', (chunk) => {
    heard += chunk
    if (answered || !heard.includes('\\n')) return
    answered = true
    const answer = JSON.parse(heard.slice(0, heard.indexOf('\\n')))
    if (answer.ok) run(answer.env)
    else { console.error(answer.message); process.exit(1) }
  })
}
`
}

export type AgentBrowserCommand = {
  /** Run the real command for the server itself, as the agent's own session. Rejects when it fails. */
  run(args: readonly string[], env: Record<string, string>): Promise<void>
  dispose(): Promise<void>
}

export async function installAgentBrowserCommand(input: {
  /** The folder that is first on the agents' PATH. */
  folder: string
  /** The real `agent-browser`. */
  command: string
  gate: CommandGate
  node?: string
}): Promise<AgentBrowserCommand> {
  const { gate } = input
  const words = copy.server.residentsComputer
  const answer = async (request: string): Promise<{ resident: string | null; answer: object }> => {
    let token = ''
    try {
      const read = JSON.parse(request) as { token?: unknown }
      if (typeof read.token === 'string') token = read.token
    } catch {
      // Not a request of the script's: refused below as one with no token.
    }
    const resident = token ? gate.residentOf(token) : null
    if (!resident) return { resident: null, answer: { ok: false, message: words.onlyForTheAgents } }
    const begun = await gate.begin(resident)
    return { resident: begun.ok ? resident : null, answer: begun }
  }

  const socketFolder = await mkdtemp(join(tmpdir(), 'bd-agents-'))
  const socketPath = join(socketFolder, 's')
  const server: Server = createServer((socket) => {
    let heard = ''
    let asked = false
    let gone = false
    let running: string | null = null
    socket.setEncoding('utf8')
    socket.on('error', () => undefined)
    socket.on('close', () => {
      gone = true
      if (running) gate.end(running)
      running = null
    })
    socket.on('data', (chunk: string) => {
      if (asked) return
      heard += chunk
      if (heard.length > REQUEST_MAX_CHARS) return void socket.destroy()
      const end = heard.indexOf('\n')
      if (end < 0) return
      asked = true
      answer(heard.slice(0, end)).then(
        (result) => {
          if (result.resident && gone) return gate.end(result.resident)
          running = result.resident
          socket.write(`${JSON.stringify(result.answer)}\n`)
        },
        (error: unknown) => {
          const message = words.browserDidNotStart(errorMessage(error))
          if (!gone) socket.write(`${JSON.stringify({ ok: false, message })}\n`)
        },
      )
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, resolve)
  })
  server.unref()
  await mkdir(input.folder, { recursive: true })
  const script = join(input.folder, COMMAND)
  // Removed first, so that a link left there is not written through.
  await rm(script, { force: true })
  await writeFile(
    script,
    scriptOf({
      node: input.node ?? process.execPath,
      socket: socketPath,
      command: input.command,
      noServer: words.serverDidNotAnswer,
      alreadyConnected: words.alreadyConnected,
    }),
    { mode: 0o755 },
  )
  return {
    run: (args, env) =>
      new Promise((resolve, reject) => {
        execFile(
          input.command,
          [...args],
          { env: { ...process.env, ...env }, timeout: 30_000 },
          (error, _stdout, stderr) =>
            error ? reject(new Error(stderr.trim().split('\n')[0] || error.message)) : resolve(),
        )
      }),
    async dispose() {
      server.close()
      await rm(socketFolder, { recursive: true, force: true })
    },
  }
}
