import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import type { AgentSyncItemState, AgentSyncState } from '../../packages/studio-protocol/src/agent-sync'
import { pairingUrl } from '../../src/main/automation/tailnet/tailnet-service'
import { TAILNET_SCOPES } from '../../src/shared/tailnet'
import { desktopClient } from './clients/desktop'
import { startCutter, type Cutter } from './cutter'
import type { HostConfig, HostReady } from './host'
import type { Matrix } from './matrix'

// Agent-setup sync between two desktops that are paired with each other. Each
// one is a real server process from the same build (host.ts), with its own
// home, data folder and tailnet listener, so that `~/.builddog/agents/...`
// and the global `~/.claude` of each are under the gate's scratch folder.
// Each is driven by its own window client (clients/desktop.ts), which pairs
// it with the other machine by a code, turns sync on and reads its state
// over the wire. Where a machine has to ask the other one again, the gate
// presses Retry on its paired machine's row: the shell's ask of the mesh,
// which checks the machine now, and sync asks it what it has as it does
// after every check that reaches a machine. No one waits for the five-minute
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
  dataDir: string
  host: SyncHost
  desktop: ReturnType<typeof desktopClient>
  workspace: { workspaceId: string; workspaceRoot: string }
  tailnetPort: number
  /** Claude Code's folder in BuildDog's setup there. */
  claude: string
}

/** Whom a setup is the same as, or why it is not settled. A setup that never had anything in it has no version. */
const standing = (item: AgentSyncItemState): string => {
  if (item.problem) return item.problem
  if (item.tooLarge) return 'too large'
  if (item.peers.some((peer) => peer.waiting || peer.newer)) return 'waiting'
  if (!item.version) return 'nothing yet'
  const same = item.peers.filter((peer) => peer.same).map((peer) => peer.machineName)
  if (same.length > 0) return `same as ${same.join(', ')}`
  return item.peers.length > 0 ? 'behind' : 'only here'
}
const CLAUDE = 'setup:claude-code'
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

/** The global setup of Claude Code in a home: what a person's own agents read, which sync never touches. */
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

export async function runAgentSyncLeg(input: {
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
    const root = join(input.scratch, `sync-${name.toLowerCase()}`)
    const home = join(root, 'home')
    const repository = join(root, 'repo')
    // The person's own global setup on this machine, which sync never reads or writes.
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
    const machine: Partial<Machine> & { host: SyncHost } = { name, home, dataDir, host, global: globalChecksum(home) }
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
    // Where Claude Code's setup is kept there, as the row in Settings writes it.
    const state = await stateOf(machine as Machine)
    const folder = state.items.find((item) => item.item === CLAUDE)?.folder
    if (!folder?.startsWith('~/')) throw new Error(`${name}: sync lists no folder in the home for Claude Code`)
    machine.claude = join(home, folder.slice(2))
    return machine as Machine
  }

  async function stateOf(machine: Machine): Promise<AgentSyncState> {
    return (await machine.desktop.studio()).request('agentSync.state', {})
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

  /**
   * Press Retry there, and wait until the check of the paired machine that it
   * set off has ended, which tells Settings at its last step
   * (`agentSync.changed`). Nothing else there tells Settings meanwhile: its
   * folder is not edited, and no paired machine takes from it.
   */
  async function retryChecked(machine: Machine): Promise<AgentSyncState> {
    const studio = await machine.desktop.studio()
    let heard: AgentSyncState | null = null
    const stop = studio.subscribe('agentSync.changed', {}, { onPayload: (state) => void (heard ??= state) })
    try {
      // Asked after the subscription, on the same connection, so the subscription is in place before the check.
      await studio.request('agentSync.setup', {})
      await retry(machine)
      await until(`the check on ${machine.name}`, () => (heard ? null : 'sync has not said that it ended'))
      return heard!
    } finally {
      stop()
    }
  }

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
    const names = new Map<Machine, string>()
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
      names.set(from, paired.connection.machineName)
    }

    /**
     * Wait until both machines say that Claude Code is in sync
     * with the other, and that every other agent has nothing set up.
     */
    const statusTrue = () =>
      Promise.all(
        machines.map((machine) =>
          until(`what ${machine.name} says`, async () => {
            const state = await stateOf(machine)
            const wrong = state.items.flatMap((item) => {
              const line = state.enabled ? standing(item) : 'off'
              const want = item.item === CLAUDE ? `same as ${names.get(machine)!}` : 'nothing yet'
              return line === want ? [] : [`${item.runtime} says "${line}", not "${want}"`]
            })
            return wrong.length ? wrong.join('; ') : null
          }),
        ),
      )

    // 1. A's setup reaches B once both turn sync on. Its login does not.
    const instructions = (text: string) => `# Gate\n\n${text}\n`
    const skill = 'skills/gate-skill/SKILL.md'
    await matrix.run('peer', 'sync', async () => {
      writeText(file(a, 'CLAUDE.md'), instructions('Written on A.'))
      writeText(file(a, skill), '---\nname: gate-skill\ndescription: The gate’s skill.\n---\n\nSay hello.\n')
      writeText(file(a, 'settings.json'), `${JSON.stringify({ env: { GATE_SYNC: 'from A' } }, null, 2)}\n`)
      writeText(file(a, '.credentials.json'), '{ "claudeAiOauth": { "accessToken": "gate-fake-token" } }\n')
      writeText(
        file(a, '.claude.json'),
        `${JSON.stringify({ oauthAccount: { accountUuid: 'gate-account' }, userID: 'gate-user', mcpServers: { gate: { command: 'gate-mcp' } } }, null, 2)}\n`,
      )
      for (const machine of [a, b]) {
        const state = await command<AgentSyncState>(machine, 'agentSync.setSettings', { enabled: true })
        if (!state.enabled) throw new Error(`sync did not turn on on ${machine.name}`)
      }
      await arrives(b, 'CLAUDE.md', instructions('Written on A.'))
      await arrives(b, skill, readText(file(a, skill)))
      const settings = JSON.parse(readText(file(b, 'settings.json')) ?? '{}') as { env?: Record<string, string> }
      if (settings.env?.GATE_SYNC !== 'from A') throw new Error('settings.json did not arrive on B')
      if (existsSync(file(b, '.credentials.json'))) throw new Error('the login file went to B')
      const state = JSON.parse(readText(file(b, '.claude.json')) ?? '{}') as Record<string, unknown>
      if (!(state.mcpServers as Record<string, unknown> | undefined)?.gate)
        throw new Error('the MCP servers in .claude.json did not arrive on B')
      for (const login of ['oauthAccount', 'userID'])
        if (login in state) throw new Error(`${login} in .claude.json went to B`)
      await statusTrue()
      globalsUnchanged()
    })

    // 3. Two edits made on the two machines before either asks are a conflict. Neither machine changes until the
    // person keeps one side, and then both hold it.
    await matrix.run('peer', 'conflict', async () => {
      const onB = instructions('An edit on B.')
      const onA = instructions('An edit on A, made apart from the one on B.')
      writeText(file(b, 'CLAUDE.md'), onB)
      // Each machine records its edit as it does when Settings is open there.
      await stateOf(b)
      writeText(file(a, 'CLAUDE.md'), onA)
      await stateOf(a)
      await retryChecked(a)
      await retryChecked(b)
      for (const [machine, text] of [
        [a, onA],
        [b, onB],
      ] as const) {
        if (readText(file(machine, 'CLAUDE.md')) !== text) throw new Error(`${machine.name} changed before an answer`)
        const peer = (await stateOf(machine)).items.find((item) => item.item === CLAUDE)?.peers[0]
        if (peer?.waiting !== 'conflict') throw new Error(`${machine.name} does not say that the setup is in conflict`)
      }
      // The person, at A, keeps B's.
      await command(a, 'agentSync.settle', { item: CLAUDE, machineName: names.get(a)!, keep: 'theirs' })
      await arrives(a, 'CLAUDE.md', onB)
      await retryChecked(b)
      if (readText(file(b, 'CLAUDE.md')) !== onB) throw new Error('B changed its kept side')
      await statusTrue()
      globalsUnchanged()
    })

    // 4. A skill deleted on A is deleted on B, and a later sync does not bring it back.
    await matrix.run('peer', 'deletion', async () => {
      rmSync(join(a.claude, 'skills', 'gate-skill'), { recursive: true })
      await retry(b)
      await arrives(b, skill, null)
      await statusTrue()
      writeText(file(b, 'CLAUDE.md'), instructions('Edited on B after the deletion.'))
      await retry(a)
      await arrives(a, 'CLAUDE.md', instructions('Edited on B after the deletion.'))
      await statusTrue()
      for (const machine of [a, b])
        if (existsSync(file(machine, skill))) throw new Error(`the deleted skill came back on ${machine.name}`)
      globalsUnchanged()
    })

    // 5. A machine whose agents use the global setup takes nothing, and catches up once it is back.
    await matrix.run('peer', 'global', async () => {
      const kept = readText(file(a, 'CLAUDE.md'))
      await command(a, 'agentSync.setSetup', { setup: 'global' })
      try {
        const away = await stateOf(a)
        if (away.available) throw new Error('Settings on A still offers sync in the global setup')
        writeText(file(b, 'CLAUDE.md'), instructions('Edited on B while A used the global setup.'))
        // B hears that A offers nothing now.
        await retry(b)
        await until('what B says', async () => {
          const state = await stateOf(b)
          const item = state.items.find((each) => each.item === CLAUDE)
          const line = item && state.enabled ? standing(item) : 'no row'
          return line === 'only here' ? null : `it says "${line}"`
        })
        // A's check runs while A uses the global setup, and takes nothing. It
        // says nothing either, so A's folder is watched for longer than a take
        // between these two machines takes (well under a second).
        await retry(a)
        await holds('A while it used the global setup', 3_000, () =>
          readText(file(a, 'CLAUDE.md')) !== kept ? 'it took the edit from B' : null,
        )
        globalsUnchanged()
      } finally {
        // Back on its BuildDog setup, whatever happened above, so that the next leg starts from there.
        await command(a, 'agentSync.setSetup', { setup: 'builddog' })
      }
      await arrives(a, 'CLAUDE.md', instructions('Edited on B while A used the global setup.'))
      await statusTrue()
      globalsUnchanged()
    })

    // 6. An edit on A is read when a chat starts there, without Settings open on A, and reaches B.
    await matrix.run('peer', 'pickup', async () => {
      const recorded = () => {
        const record = JSON.parse(readFileSync(join(a.dataDir, 'agent-sync.json'), 'utf8')) as {
          versions?: Record<string, { checksum?: string }>
        }
        return record.versions?.[CLAUDE]?.checksum ?? null
      }
      const before = recorded()
      writeText(file(a, 'CLAUDE.md'), instructions('Edited on A, then a chat started.'))
      await a.desktop.createChat!(a.workspace, 'sync-pickup-chat')
      await until('the edit recorded on A after the chat started', () =>
        recorded() !== before ? null : 'A still records the version from before the edit',
      )
      await retry(b)
      await arrives(b, 'CLAUDE.md', instructions('Edited on A, then a chat started.'))
      await statusTrue()
      globalsUnchanged()
    })
  } catch (error) {
    for (const machine of machines)
      if (machine.host.stderr)
        console.log(`\nThe server on ${machine.name} said:\n${machine.host.stderr.slice(-3_000)}`)
    throw error
  } finally {
    for (const machine of machines) await machine.desktop?.close().catch(() => undefined)
    for (const machine of machines) await machine.host.stop()
    for (const cutter of cutters) await cutter.close()
    console.log(`  (agent sync between two desktops: ${Math.round((Date.now() - started) / 1000)} s)`)
  }
}
