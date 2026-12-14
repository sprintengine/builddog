import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { AgentSetupImportOffer, AgentSetupMode } from '../../../packages/studio-protocol/src/agent-sync'
import { copy } from '../../shared/copy'
import { fromHome } from '../agent-sync/runtime-setups'
import {
  agentConfigRuntimeOfCli,
  isAgentConfigRuntime,
  localAgentConfigContext,
  type AgentConfigContext,
} from '../platform/agent-config-dirs'
import { writeFileAtomic } from '../platform/atomic-file'
import { copyAgentSession } from './session-copy'
import { describeGlobalSetup, importAgentSetup, importedRuntimes } from './setup-import'

// When the one-time import of the person's existing setup runs on this
// machine (setup-import.ts does the copying), and the record that says it has.
//
// It runs once (owner, 2026-12-13). The record in the data folder says
// whether it is still to be answered (`offered`) or has been (`done`), and
// is written on the first start of a build that has it:
//
// - On an upgrade, it runs by itself with no screen, before any agent starts:
//   every runtime's setup, and the transcripts of BuildDog's own chats from
//   the last week. An upgrade is told from a new install by BuildDog's own
//   data: the data folder held its database before this start, or the
//   workspaces hold a chat. Any earlier build ran its agents in the global
//   folders, so either means the person's agents have a setup there.
// - On a new install, it waits for the first-run setup, which lists what each
//   runtime's global folder holds and imports the runtimes that the person
//   picks (`agentSync.importOffer`, `agentSync.import`). An answer that picks
//   none is still the answer. There is no import later, and no button for one.
// - A machine whose agents use the person's global folders imports nothing.
//
// A WSL distribution's and an SSH machine's BuildDog decide the same way on
// their own data, and import into their own home. In a container that
// BuildDog made, the agents keep the folders in the volume of sign-ins, so
// there is nothing to import into.
//
// Every agent start that this server makes waits for the import first
// (`beforeAgentStart`), and copies the session that it resumes into
// BuildDog's folder when it is only in the global one: an older chat's
// history follows it the first time that it is resumed.

/** The file in the data folder. */
export const AGENT_SETUP_IMPORT_FILE = 'agent-setup-import.json'

/** How far back an upgrade copies BuildDog's own chats: a week. */
export const RECENT_CHATS_MS = 7 * 24 * 60 * 60 * 1000

export type AgentSetupImportRecord = {
  state: 'offered' | 'done'
  /** When it was written. */
  at: number
  /** The runtimes that were imported, once it is done. */
  runtimes?: string[]
}

/** The record in `dataDir`, or null when there is none or it cannot be read. */
export async function readAgentSetupImportRecord(dataDir: string): Promise<AgentSetupImportRecord | null> {
  try {
    const value = JSON.parse(await readFile(join(dataDir, AGENT_SETUP_IMPORT_FILE), 'utf8')) as Record<string, unknown>
    if (value.state !== 'offered' && value.state !== 'done') return null
    const runtimes = Array.isArray(value.runtimes)
      ? value.runtimes.filter((name): name is string => typeof name === 'string')
      : undefined
    return { state: value.state, at: typeof value.at === 'number' ? value.at : 0, ...(runtimes ? { runtimes } : {}) }
  } catch {
    return null
  }
}

async function writeRecord(dataDir: string, record: AgentSetupImportRecord): Promise<void> {
  await mkdir(dataDir, { recursive: true })
  await writeFileAtomic(
    join(dataDir, AGENT_SETUP_IMPORT_FILE),
    `${JSON.stringify({ version: 1, ...record }, null, 2)}\n`,
  )
}

/** A chat's session that an upgrade copies, named by the agent CLI or provider that resumes it. */
export type RecentChatSession = { cli: string; sessionId: string }

type Refusal = { ok: false; code: 'conflict'; message: string }

export type AgentSetupImportService = {
  /** Decide, from the record and this machine's data, and run the upgrade's import when it is one. Once. */
  start(): void
  /** Settled once `start` has decided and anything that it ran is done. */
  whenReady(): Promise<void>
  /** What the import would bring to this machine, for the first-run setup. */
  offer(): Promise<AgentSetupImportOffer>
  /** Import the runtimes named, and answer the import for good. */
  bringOver(runtimes: readonly string[]): Promise<{ ok: true; imported: string[] } | Refusal>
  /**
   * Before an agent starts: wait for the import, and copy the session that
   * it resumes into BuildDog's folder when only the global folder has it.
   * Never refuses: an agent whose history could not be copied starts anyway.
   */
  beforeAgentStart(input: { cli: string; sessionId?: string | null; setup: AgentSetupMode }): Promise<void>
}

export type AgentSetupImportServiceOptions = {
  /** BuildDog's data folder, where the record is kept. */
  dataDir: () => string
  /** Whether BuildDog's own data shows that it was used before this build. Asked on the first start of this build only. */
  earlierUse: () => boolean
  /** The sessions of BuildDog's own chats that ran in the last week, for an upgrade to copy. */
  recentSessions: (since: number) => Promise<RecentChatSession[]>
  /** The context of this machine's agents in a setup. This machine's own unless given (tests). */
  context?: (setup?: AgentSetupMode) => AgentConfigContext
  now?: () => number
  log?: (message: string) => void
}

export function createAgentSetupImportService(options: AgentSetupImportServiceOptions): AgentSetupImportService {
  const context =
    options.context ??
    ((setup?: AgentSetupMode) =>
      setup ? localAgentConfigContext(undefined, undefined, setup) : localAgentConfigContext())
  const now = options.now ?? Date.now
  const log = options.log ?? (() => undefined)
  let started: Promise<void> | null = null
  let markReady: () => void = () => undefined
  const ready = new Promise<void>((resolve) => {
    markReady = resolve
  })
  // Imports one at a time, so an answer that arrives while the upgrade runs waits for it.
  let queue: Promise<unknown> = ready

  async function importAll(names: readonly string[], ctx: AgentConfigContext): Promise<string[]> {
    const imported: string[] = []
    for (const runtime of importedRuntimes(ctx)) {
      if (!names.includes(runtime)) continue
      try {
        const report = await importAgentSetup(runtime, ctx)
        if (!report) continue
        imported.push(runtime)
        for (const failure of report.failed) log(`The import of ${runtime}'s setup could not copy ${failure}`)
      } catch (error) {
        log(`The import of ${runtime}'s setup stopped: ${String(error)}`)
      }
    }
    return imported
  }

  async function upgrade(): Promise<void> {
    const dataDir = options.dataDir()
    if (await readAgentSetupImportRecord(dataDir)) return
    if (!options.earlierUse()) {
      await writeRecord(dataDir, { state: 'offered', at: now() })
      return
    }
    const ctx = context()
    const imported = await importAll(importedRuntimes(ctx), ctx)
    const since = now() - RECENT_CHATS_MS
    let sessions: RecentChatSession[] = []
    try {
      sessions = imported.length > 0 ? await options.recentSessions(since) : []
    } catch (error) {
      log(`The import could not list the chats of the last week: ${String(error)}`)
    }
    for (const session of sessions) {
      const runtime = agentConfigRuntimeOfCli(session.cli)
      if (!runtime) continue
      await copyAgentSession({ runtime, sessionId: session.sessionId, context: ctx, newerThan: since }).catch(
        (error: unknown) => log(`The import could not copy session ${session.sessionId}: ${String(error)}`),
      )
    }
    await writeRecord(dataDir, { state: 'done', at: now(), runtimes: imported })
  }

  return {
    start() {
      if (started) return
      started = upgrade()
        .catch((error: unknown) => log(`The import of the agents' setup stopped: ${String(error)}`))
        .finally(markReady)
    },

    whenReady: () => ready,

    async offer() {
      await ready
      const record = await readAgentSetupImportRecord(options.dataDir())
      const ctx = context()
      if (record?.state === 'done' || ctx.setup === 'global') return { state: record?.state ?? 'offered', runtimes: [] }
      const runtimes: AgentSetupImportOffer['runtimes'] = []
      for (const runtime of importedRuntimes(ctx)) {
        const found = await describeGlobalSetup(runtime, ctx).catch(() => null)
        if (found) runtimes.push({ runtime, folder: fromHome(found.folder, ctx), holds: found.holds })
      }
      return { state: 'offered', runtimes }
    },

    bringOver(runtimes) {
      const run = queue.then(async (): Promise<{ ok: true; imported: string[] } | Refusal> => {
        const dataDir = options.dataDir()
        if ((await readAgentSetupImportRecord(dataDir))?.state === 'done')
          return { ok: false, code: 'conflict', message: copy.server.agentSetupImport.alreadyAnswered }
        const ctx = context()
        if (ctx.setup === 'global')
          return { ok: false, code: 'conflict', message: copy.server.agentSetupImport.globalSetup }
        const imported = await importAll(runtimes.filter(isAgentConfigRuntime), ctx)
        await writeRecord(dataDir, { state: 'done', at: now(), runtimes: imported })
        return { ok: true, imported }
      })
      queue = run.catch(() => undefined)
      return run
    },

    async beforeAgentStart({ cli, sessionId, setup }) {
      await ready
      const runtime = agentConfigRuntimeOfCli(cli)
      const id = sessionId?.trim()
      if (!runtime || !id) return
      try {
        await copyAgentSession({ runtime, sessionId: id, context: context(setup) })
      } catch (error) {
        log(`Session ${id} of ${cli} could not be copied into BuildDog's folder: ${String(error)}`)
      }
    },
  }
}
