import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import type { HomeMachineReplaced, HomeMachineState } from '../../packages/studio-protocol/src/home-machine'
import { pairingUrl } from '../../src/main/automation/tailnet/tailnet-service'
import { TAILNET_SCOPES } from '../../src/shared/tailnet'
import { desktopClient } from './clients/desktop'
import { startCutter, type Cutter } from './cutter'
import type { HostConfig, HostReady } from './host'
import type { Matrix } from './matrix'

// The home machine, between two desktops that are paired with each other. Each
// one is a real server process from the same build (host.ts), with its own
// home, data folder and tailnet listener, so that `~/.builddog/agents/...`
// and the global `~/.claude` of each are under the gate's scratch folder.
// Each is driven by its own window client (clients/desktop.ts), which pairs
// it with the other machine by a code, chooses the home machine and reads how
// it stands over the wire. A is the home machine and B follows it. Where B has
// to ask A again, the gate presses Retry on the row of its paired machine: the
// shell's ask of the mesh, which checks the machine now, and B syncs after
// every check that reaches its home machine. No one waits for the five-minute
// check.

/** The gate's server host process, as main.ts starts it. */
export type SyncHost = {
  start(firstBoot: boolean): Promise<HostReady>
  request<T>(body: Record<string, unknown>): Promise<T>
  stop(): Promise<void>
  kill(): Promise<void>
  readonly ready: HostReady | null
  readonly stderr: string
}

type Machine = {
  name: 'A' | 'B'
  home: string
  /** The checksum of the global `~/.claude` and `~/.claude.json` there, before its server started. */
  global: string
  host: SyncHost
  desktop: ReturnType<typeof desktopClient>
  workspace: { workspaceId: string; workspaceRoot: string }
  tailnetPort: number
  /** Claude Code's folder in BuildDog's setup there. */
  claude: string
}

const DEADLINE_MS = 30_000

/** The variables that would point an agent's global folder somewhere other than the gate's home. */
const AGENT_FOLDER_VARIABLES = [
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME',
  'OPENCODE_CONFIG_DIR',
  'CURSOR_CONFIG_DIR',
  'GROK_HOME',
  'KIMI_CODE_HOME',
]

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Wait until `check` answers null, for at most the deadline; else fail with what it last said. */
async function until(what: string, check: () => Promise<string | null> | string | null): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS
  let last: string | null = 'never checked'
  for (;;) {
    try {
      last = await check()
    } catch (error) {
      last = error instanceof Error ? error.message : String(error)
    }
    if (last === null) return
    if (Date.now() > deadline) throw new Error(`${what}: not so after ${DEADLINE_MS / 1000} s (${last})`)
    await sleep(200)
  }
}

/**
 * Hold for `ms` that `check` stays null, and fail as soon as it does not. For
 * a claim that nothing happens: a machine that rightly does nothing says
 * nothing, so no event can end the wait sooner.
 */
async function holds(what: string, ms: number, check: () => string | null): Promise<void> {
  const end = Date.now() + ms
  for (;;) {
    const wrong = check()
    if (wrong !== null) throw new Error(`${what}: ${wrong}`)
    if (Date.now() > end) return
    await sleep(200)
  }
}

/** The SHA-256 of every file under a path, with each file's path, or of nothing when it is not there. */
function treeChecksum(path: string): string {
  const hash = createHash('sha256')
  const walk = (at: string, name: string) => {
    if (!existsSync(at)) return
    if (statSync(at).isDirectory()) {
      hash.update(`dir ${name}\n`)
      for (const entry of readdirSync(at).sort()) walk(join(at, entry), `${name}/${entry}`)
    } else hash.update(`file ${name}\n`).update(readFileSync(at))
  }
  walk(path, '.')
  return hash.digest('hex')
}

/** The global setup of Claude Code in a home: what a person's own agents read, which the home machine never touches. */
function globalChecksum(home: string): string {
  return `${treeChecksum(join(home, '.claude'))} ${treeChecksum(join(home, '.claude.json'))}`
}

function readText(path: string): string | null {
  return existsSync(path) ? readFileSync(path, 'utf8') : null
}

function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

export async function runHomeMachineLeg(input: {
  matrix: Matrix
  scratch: string
  serverBundle: string
  appRoot: string
  /** The environment that the gate's own server host runs with; the leg gives each machine its own home over it. */
  env: NodeJS.ProcessEnv
  makeHost(config: Omit<HostConfig, 'firstBoot'>, env: NodeJS.ProcessEnv): SyncHost
  makeRepository(path: string): void
  freePort(): Promise<number>
}): Promise<void> {
  const { matrix } = input
  const started = Date.now()
  const machines: Machine[] = []
  const cutters: Cutter[] = []

  async function startMachine(name: 'A' | 'B'): Promise<Machine> {
    const root = join(input.scratch, `home-${name.toLowerCase()}`)
    const home = join(root, 'home')
    const repository = join(root, 'repo')
    // The person's own global setup on this machine, which the home machine never reads or writes.
    writeText(join(home, '.claude', 'CLAUDE.md'), `The global instructions on ${name}.\n`)
    writeText(join(home, '.claude', 'settings.json'), '{ "env": { "GLOBAL_ONLY": "1" } }\n')
    writeText(
      join(home, '.claude.json'),
      '{ "userID": "global-user", "mcpServers": { "global": { "command": "x" } } }\n',
    )
    input.makeRepository(repository)
    const env: NodeJS.ProcessEnv = Object.fromEntries(
      Object.entries({
        ...input.env,
        HOME: home,
        USERPROFILE: home,
        XDG_CONFIG_HOME: join(home, '.config'),
        XDG_DATA_HOME: join(home, '.local', 'share'),
      }).filter(([key]) => !AGENT_FOLDER_VARIABLES.includes(key)),
    )
    const dataDir = join(root, 'data')
    const shellSocket = join(root, 'shell.sock')
    const host = input.makeHost(
      {
        bundle: input.serverBundle,
        dataDir,
        appRoot: input.appRoot,
        repository,
        webPort: await input.freePort(),
        publicOrigins: [],
        tailnetPort: await input.freePort(),
        shellSocket,
      },
      env,
    )
    const machine: Partial<Machine> & { host: SyncHost } = {
      name,
      home,
      host,
      global: globalChecksum(home),
      claude: join(home, '.builddog', 'agents', 'claude'),
    }
    machines.push(machine as Machine)
    const ready = await host.start(true)
    if (!ready.tailnet.running) throw new Error(`${name}: the tailnet listener did not start: ${ready.tailnet.detail}`)
    const cutter = await startCutter(() => ({ port: Number(new URL(host.ready?.window ?? 'ws://127.0.0.1:0').port) }))
    cutters.push(cutter)
    machine.desktop = desktopClient(cutter, shellSocket, async (chat, patch) => {
      await host.request({ op: 'recordChat', workspaceId: chat.workspaceId, agentId: chat.agentId, patch })
    })
    machine.workspace = { workspaceId: ready.workspaceId, workspaceRoot: repository }
    machine.tailnetPort = Number(ready.tailnet.detail.split(':').at(-1))
    return machine as Machine
  }

  async function stateOf(machine: Machine): Promise<HomeMachineState> {
    return (await machine.desktop.studio()).request('homeMachine.state', {})
  }

  async function command<T>(machine: Machine, method: string, params: Record<string, unknown>): Promise<T> {
    const studio = await machine.desktop.studio()
    return (studio.request as (method: string, params: unknown) => Promise<T>)(method, {
      commandId: randomUUID(),
      ...params,
    })
  }

  /** Press Retry on the paired machine's row there. */
  const retry = (machine: Machine) => machine.host.request({ op: 'retryMachines' })

  const file = (machine: Machine, path: string) => join(machine.claude, path)

  /** Wait until a file in Claude Code's setup there holds `text`, or is gone for null. */
  const arrives = (machine: Machine, path: string, text: string | null) =>
    until(`${path} on ${machine.name}`, () => {
      const now = readText(file(machine, path))
      return now === text ? null : `it holds ${JSON.stringify(now)}`
    })

  const globalsUnchanged = () => {
    for (const machine of machines)
      if (globalChecksum(machine.home) !== machine.global)
        throw new Error(`the global ~/.claude on ${machine.name} changed`)
  }

  try {
    const a = await startMachine('A')
    const b = await startMachine('B')

    // Each pairs with the other by a code that the other offers, as a person does from Settings.
    for (const [from, to] of [
      [a, b],
      [b, a],
    ] as const) {
      const offer = await command<{ token: string }>(to, 'tailnet.offerPairing', { scopes: [...TAILNET_SCOPES] })
      const paired = await command<{ ok: boolean; message?: string; connection?: { machineName: string } }>(
        from,
        'mesh.pair',
        { pairingUrl: pairingUrl('127.0.0.1', to.tailnetPort, offer.token) },
      )
      if (!paired.ok || !paired.connection)
        throw new Error(`${from.name} could not pair with ${to.name}: ${paired.message ?? 'no connection'}`)
    }

    /** Wait until both machines say that A is the home machine and that nothing waits. */
    const statusTrue = () =>
      Promise.all(
        machines.map((machine) =>
          until(`what ${machine.name} says`, async () => {
            const state = await stateOf(machine)
            if (!state.home) return 'no home machine is chosen'
            if (state.home.here !== (machine === a)) return `its home machine is ${state.home.name}, not A`
            return state.upToDate && state.waiting.length === 0 ? null : JSON.stringify(state.waiting)
          }),
        ),
      )

    // 1. The person chooses A as the home machine. A's setup reaches B and replaces what B has under the same name,
    // which B keeps in its backup folder and tells its window about. What only B has reaches A. No login moves.
    const instructions = (text: string) => `# Gate\n\n${text}\n`
    const skill = 'skills/gate-skill/SKILL.md'
    const onlyOnB = 'commands/only-on-b.md'
    const replaced: HomeMachineReplaced[] = []
    const stop = (await b.desktop.studio()).subscribe(
      'homeMachine.replaced',
      {},
      { onPayload: (payload) => void replaced.push(payload) },
    )
    /** Wait until B has said that a sync replaced its `CLAUDE.md`, and hold the copy that it kept to `text`. */
    const keptBefore = async (text: string) => {
      const id = 'setup/claude-code/CLAUDE.md'
      await until('what B says that it replaced', () =>
        replaced.some((push) => push.items.some((item) => item.id === id)) ? null : 'nothing yet',
      )
      const push = replaced.find((each) => each.items.some((item) => item.id === id))!
      const files = readdirSync(push.backupFolder, { recursive: true, encoding: 'utf8' })
      const copy = files.find((name) => name.endsWith('CLAUDE.md'))
      const held = copy ? readText(join(push.backupFolder, copy)) : null
      if (held !== text) throw new Error(`the backup on B holds ${JSON.stringify(held)}`)
      replaced.length = 0
    }
    await matrix.run('peer', 'sync', async () => {
      writeText(file(a, 'CLAUDE.md'), instructions('Written on A.'))
      writeText(file(a, skill), '---\nname: gate-skill\ndescription: The gate’s skill.\n---\n\nSay hello.\n')
      writeText(file(a, 'settings.json'), `${JSON.stringify({ env: { GATE_SYNC: 'from A' } }, null, 2)}\n`)
      writeText(file(a, '.credentials.json'), '{ "claudeAiOauth": { "accessToken": "gate-fake-token" } }\n')
      writeText(
        file(a, '.claude.json'),
        `${JSON.stringify({ oauthAccount: { accountUuid: 'gate-account' }, userID: 'gate-user', mcpServers: { gate: { command: 'gate-mcp' } } }, null, 2)}\n`,
      )
      writeText(file(b, 'CLAUDE.md'), instructions('Written on B.'))
      writeText(file(b, onlyOnB), 'A command that only B has.\n')
      const here = (await stateOf(a)).candidates.find((candidate) => candidate.here)
      if (!here) throw new Error('A does not offer itself as the home machine')
      await command(a, 'homeMachine.choose', { environmentId: here.environmentId })
      await arrives(b, 'CLAUDE.md', instructions('Written on A.'))
      await arrives(b, skill, readText(file(a, skill)))
      await arrives(a, onlyOnB, 'A command that only B has.\n')
      await statusTrue()
      await keptBefore(instructions('Written on B.'))
      const settings = JSON.parse(readText(file(b, 'settings.json')) ?? '{}') as { env?: Record<string, string> }
      if (settings.env?.GATE_SYNC !== 'from A') throw new Error('settings.json did not arrive on B')
      if (existsSync(file(b, '.credentials.json'))) throw new Error('the login file went to B')
      const state = JSON.parse(readText(file(b, '.claude.json')) ?? '{}') as Record<string, unknown>
      if (!(state.mcpServers as Record<string, unknown> | undefined)?.gate)
        throw new Error('the MCP servers in .claude.json did not arrive on B')
      for (const login of ['oauthAccount', 'userID'])
        if (login in state) throw new Error(`${login} in .claude.json went to B`)
      globalsUnchanged()
    })

    // 2. Of two edits to one file that were made apart, the home machine's stands, and B keeps its own in the backup.
    await matrix.run('peer', 'conflict', async () => {
      const onA = instructions('An edit on A, made apart from the one on B.')
      const onB = instructions('An edit on B.')
      writeText(file(a, 'CLAUDE.md'), onA)
      writeText(file(b, 'CLAUDE.md'), onB)
      await retry(b)
      await arrives(b, 'CLAUDE.md', onA)
      await keptBefore(onB)
      await statusTrue()
      if (readText(file(a, 'CLAUDE.md')) !== onA) throw new Error('A changed the file that stood')
      globalsUnchanged()
    })

    // 3. A skill deleted on B is deleted on A, and a later sync does not bring it back.
    await matrix.run('peer', 'deletion', async () => {
      rmSync(join(b.claude, 'skills', 'gate-skill'), { recursive: true })
      await retry(b)
      await arrives(a, skill, null)
      writeText(file(a, 'CLAUDE.md'), instructions('Edited on A after the deletion.'))
      await retry(b)
      await arrives(b, 'CLAUDE.md', instructions('Edited on A after the deletion.'))
      await statusTrue()
      for (const machine of [a, b])
        if (existsSync(file(machine, skill))) throw new Error(`the deleted skill came back on ${machine.name}`)
      globalsUnchanged()
    })

    // 4. A machine whose agents use the global setup takes no setup files, and catches up once it is back.
    await matrix.run('peer', 'global', async () => {
      const kept = readText(file(b, 'CLAUDE.md'))
      await command(b, 'agentSync.setSetup', { setup: 'global' })
      try {
        writeText(file(a, 'CLAUDE.md'), instructions('Edited on A while B used the global setup.'))
        await retry(b)
        // B says nothing about a file that it does not take, so its folder is watched for longer than a take
        // between these two machines takes (well under a second).
        await holds('B while it used the global setup', 3_000, () =>
          readText(file(b, 'CLAUDE.md')) !== kept ? 'it took the edit from A' : null,
        )
        globalsUnchanged()
      } finally {
        // Back on its BuildDog setup, whatever happened above, so that the next leg starts from there.
        await command(b, 'agentSync.setSetup', { setup: 'builddog' })
      }
      await arrives(b, 'CLAUDE.md', instructions('Edited on A while B used the global setup.'))
      await statusTrue()
      globalsUnchanged()
    })

    // 5. An edit on B is read when a chat starts there, without Settings open on B, and reaches A.
    await matrix.run('peer', 'pickup', async () => {
      writeText(file(b, 'CLAUDE.md'), instructions('Edited on B, then a chat started.'))
      await b.desktop.createChat!(b.workspace, 'home-pickup-chat')
      await arrives(a, 'CLAUDE.md', instructions('Edited on B, then a chat started.'))
      await statusTrue()
      globalsUnchanged()
    })
    stop()
  } catch (error) {
    for (const machine of machines)
      if (machine.host.stderr)
        console.log(`\nThe server on ${machine.name} said:\n${machine.host.stderr.slice(-3_000)}`)
    throw error
  } finally {
    for (const machine of machines) await machine.desktop?.close().catch(() => undefined)
    for (const machine of machines) await machine.host.stop()
    for (const cutter of cutters) await cutter.close()
    console.log(`  (the home machine between two desktops: ${Math.round((Date.now() - started) / 1000)} s)`)
  }
}
