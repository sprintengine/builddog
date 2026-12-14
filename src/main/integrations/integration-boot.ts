// What the app does with its integrations on every start, before any agent
// launches: write the launcher and point it at this build, list what an
// earlier build wrote (once), and move those entries onto the launcher.

import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  AGENT_CONFIG_RUNTIMES,
  agentConfigDir,
  agentConfigFolderInHome,
  agentSkillsReadDir,
  globalAgentConfigDir,
  localAgentConfigContext,
} from '../../server/platform/agent-config-dirs'
import { isPathStrictlyInside } from '../path-containment'
import { removeHooksDirIfOnlyOurs } from '../agent-state'
import { scanForIntegrations, type ScanHome, type ScanRoot } from './integration-scan'
import { migrateLedgerEntry, removeUnnamedHookScript, type MigrationContext } from './integration-migrate'
import {
  ensureStudioLauncher,
  launcherRefForHome,
  setLocalLauncherWritten,
  type LauncherPointer,
  type LauncherShell,
} from './launcher'
import { ledgerKey, type IntegrationLedger, type IntegrationLedgerEntry } from './ledger'
import { studioHomeDir, studioHomeDirName } from '../studio-home'
import type { GitCommandResult } from '../git'
import type { IntegrationRemovalReport } from '../../shared/integration-removal'
import { removeIntegrations, SESSION_INTEGRATION_KINDS } from './remove-integrations'

export type PrepareIntegrationsInput = {
  ledger: IntegrationLedger
  /** This machine's home. */
  home: string
  shell: LauncherShell
  pointer: LauncherPointer
  /** The checkouts the app knows (workspace folders), for the one-time scan. */
  listRoots: () => ScanRoot[]
  /** Homes besides this machine's to scan once (none today: a distribution is scanned when it is prepared). */
  extraHomes?: ScanHome[]
  runGit?: (cwd: string, args: string[]) => Promise<GitCommandResult>
  env?: NodeJS.ProcessEnv
  log?: (message: string) => void
  /**
   * Called once the launcher and its pointer are on disk — the only part an
   * agent launch has to wait for. The scan and the migration after it touch
   * every known checkout and must not hold up the first launch.
   */
  onLauncherReady?: () => void
}

export type PrepareIntegrationsResult = { scanned: number | null; migrated: number; removedScripts: number }

export async function prepareStudioIntegrations(input: PrepareIntegrationsInput): Promise<PrepareIntegrationsResult> {
  let launcher: Awaited<ReturnType<typeof ensureStudioLauncher>>
  try {
    launcher = await ensureStudioLauncher({ nativeHome: input.home, shell: input.shell, pointer: input.pointer })
    setLocalLauncherWritten(true)
  } catch (error) {
    // Writers keep the older form this run rather than name a missing launcher.
    setLocalLauncherWritten(false)
    throw error
  } finally {
    input.onLauncherReady?.()
  }
  await input.ledger.record([
    { kind: 'launcher', path: launcher.dir, marker: 'owned', hostId: 'local', createdFile: true },
  ])

  let scanned: number | null = null
  if ((await input.ledger.scannedAt()) === null) {
    const found = await scanForIntegrations({
      roots: input.listRoots(),
      homes: [{ native: input.home, hostId: 'local' }, ...(input.extraHomes ?? [])],
      ...(input.runGit ? { runGit: input.runGit } : {}),
      ...(input.env ? { env: input.env } : {}),
    })
    await input.ledger.record(found)
    await input.ledger.markScanned()
    scanned = found.length
    input.log?.(`Listed ${found.length} integration entries an earlier build wrote.`)
  }

  const context: MigrationContext = {
    localLauncher: launcherRefForHome(input.home, input.shell, studioHomeDirName(input.home)),
  }
  const result = await migrateHostEntries(input.ledger, 'local', context)
  return { scanned, ...result }
}

/**
 * Move one machine's listed entries onto the launcher, then delete the
 * reporter copies nothing names any more. Also run for a WSL distribution once
 * its helper is up, with that distribution's launcher as the context.
 */
export async function migrateHostEntries(
  ledger: IntegrationLedger,
  hostId: string,
  context: MigrationContext,
): Promise<{ migrated: number; removedScripts: number }> {
  const entries = (await ledger.list()).filter((entry) => entry.hostId === hostId)
  let migrated = 0
  for (const entry of entries) {
    if (await migrateLedgerEntry(entry, context)) migrated += 1
  }
  let removedScripts = 0
  const gone: string[] = []
  for (const script of entries.filter((entry) => entry.kind === 'hook-script')) {
    const namers = namersFor(script, entries)
    if (await removeUnnamedHookScript(script.path, namers).catch(() => false)) {
      removedScripts += 1
      gone.push(ledgerKey(script))
      await removeHooksDirIfOnlyOurs(dirname(script.path)).catch(() => undefined)
    }
  }
  await ledger.forget(gone)
  return { migrated, removedScripts }
}

// The files that could name a reporter copy: every hook or status-line config
// listed under the same checkout (or home) — the directory holding the
// copy's `.sprintengine/hooks` (in a home, `.builddog/hooks`). Matched on the
// path rather than on the recorded repository, which a symlinked or
// differently-spelled route to the same checkout would miss.
//
// Every config file a CLI registration could live in under that directory is
// read too, listed or not: a registration the ledger never saw (a spelling of
// the path the scan did not reach) must still keep the copy it runs. Each
// runtime's folder has the same name in a checkout as in a home.
const KNOWN_REGISTRATION_FILES: ReadonlyArray<readonly string[]> = [
  [...agentConfigFolderInHome('claude'), 'settings.local.json'],
  [...agentConfigFolderInHome('claude'), 'settings.json'],
  [...agentConfigFolderInHome('codex'), 'config.toml'],
  [...agentConfigFolderInHome('cursor'), 'hooks.json'],
  [...agentConfigFolderInHome('grok'), 'hooks', 'sprintengine-agent-state.json'],
  [...agentConfigFolderInHome('kimi'), 'config.toml'],
  [...agentConfigFolderInHome('antigravity'), 'config', 'hooks.json'],
]

function namersFor(script: IntegrationLedgerEntry, entries: readonly IntegrationLedgerEntry[]): string[] {
  const configKinds = new Set(['agent-state-hooks', 'status-line'])
  const owner = dirname(dirname(dirname(script.path)))
  const under = (path: string) => path.startsWith(`${owner}/`) || path.startsWith(`${owner}\\`)
  return [
    ...entries.filter((entry) => configKinds.has(entry.kind) && under(entry.path)).map((entry) => entry.path),
    ...KNOWN_REGISTRATION_FILES.map((parts) => join(owner, ...parts)),
  ].filter((path, index, all) => all.indexOf(path) === index)
}

/** The ledger's mirror inside a distribution, as this process opens it. */
export function wslLedgerMirrorPath(nativeHome: string): string {
  return join(studioHomeDir(nativeHome), 'integration-ledger.json')
}

// ── Taking out what launches no longer write ────────────────────────────────
//
// Every launch on this machine now hands its CLI the app's hooks, MCP servers
// and skills itself, or keeps them in the CLI's user-level configuration for
// as long as the app runs (`launch-integration.ts`). What earlier builds wrote
// into repositories for the same purpose is therefore only clutter in
// `git status`, and a second registration beside the launch's own. Each start
// takes it out before the first launch (which waits for this): the ledger's
// entries, and once per clean-up version a fresh scan of the known checkouts
// and their worktrees for what the ledger never saw. Only what the removal can
// prove is the app's goes — its markers, its command shapes, its provenance
// files — and nothing the repository has committed.

/** Bump to scan the known checkouts again on the next start. 1: the launch-integration move. */
export const REPOSITORY_CLEANUP_VERSION = 1

/** What a start removes: everything a launch writes again when it needs it, and the reporter copies. */
export const BOOT_CLEANUP_KINDS: ReadonlySet<IntegrationLedgerEntry['kind']> = new Set<IntegrationLedgerEntry['kind']>([
  ...[...SESSION_INTEGRATION_KINDS].filter((kind) => kind !== 'launcher'),
  'hook-script',
])

export type BootCleanupInput = {
  ledger: IntegrationLedger
  listRoots: () => ScanRoot[]
  runGit?: (cwd: string, args: string[]) => Promise<GitCommandResult>
  /** This machine's home and environment, whose global agent folders are cleaned. Default: this process's. */
  home?: string
  env?: NodeJS.ProcessEnv
  /** Stop before the next entry after this; what is left is tried at the next start or quit. */
  deadline?: number
  stop?: () => boolean | Promise<boolean>
}

// BuildDog never writes into a runtime's global folder (`~/.claude` and the
// rest): its agents use their folders in BuildDog's own setup. What an earlier
// build left in a global folder is taken out at each start, by the same
// removal. The kinds that a launch writes are taken out anyway (above). The
// one left is the entry that Claude Code adds to its own marketplace list for
// BuildDog's plugin, which stays in BuildDog's folder (`BOOT_CLEANUP_KINDS`
// leaves it), and goes from the global folder.
const GLOBAL_FOLDER_CLEANUP_KINDS: ReadonlySet<IntegrationLedgerEntry['kind']> = new Set<
  IntegrationLedgerEntry['kind']
>(['claude-known-marketplace'])

/** Whether an entry is one that a start takes out: a launch's own, or one that an earlier build left in a global folder. */
function startCleansEntry(entry: IntegrationLedgerEntry, home: string, env: NodeJS.ProcessEnv): boolean {
  if (!GLOBAL_FOLDER_CLEANUP_KINDS.has(entry.kind)) return true
  const context = localAgentConfigContext(home, env)
  return AGENT_CONFIG_RUNTIMES.some((runtime) => {
    const global = globalAgentConfigDir(runtime, context)
    return global !== agentConfigDir(runtime, context) && isPathStrictlyInside(global, entry.path)
  })
}

/**
 * Whether an entry lies in a runtime's global folder that BuildDog's own setup
 * does not use: the entries that switching to BuildDog's own setup takes out.
 * Cursor's folder in the home stays, because Cursor reads its hooks there in
 * either setup.
 */
function inGlobalFolderOutsideOwnSetup(entry: IntegrationLedgerEntry, home: string, env: NodeJS.ProcessEnv): boolean {
  const context = localAgentConfigContext(home, env, 'builddog')
  return AGENT_CONFIG_RUNTIMES.some((runtime) => {
    const global = globalAgentConfigDir(runtime, context)
    if (global === agentConfigDir(runtime, context) || global === agentSkillsReadDir(runtime, context)) return false
    return isPathStrictlyInside(global, entry.path)
  })
}

export type GlobalFolderCleanupInput = {
  ledger: IntegrationLedger
  runGit?: (cwd: string, args: string[]) => Promise<GitCommandResult>
  /** This machine's home and environment, whose global agent folders are cleaned. Default: this process's. */
  home?: string
  env?: NodeJS.ProcessEnv
}

/**
 * The person chose BuildDog's own setup again, after the agents here used
 * their global folders: BuildDog takes its own hooks, status line, skill
 * copies and plugin entries back out of those folders. The ledger says which
 * entries are BuildDog's, so nothing of the person's is touched. Switching the
 * other way needs nothing here: each launch writes what it needs into the
 * folder of its chat's setup, and BuildDog's folder is left as it is.
 */
export async function removeFromGlobalFolders(input: GlobalFolderCleanupInput): Promise<IntegrationRemovalReport> {
  return removeIntegrations(
    { ledger: input.ledger, scan: false, ...(input.runGit ? { runGit: input.runGit } : {}) },
    {
      kinds: new Set([...BOOT_CLEANUP_KINDS, ...GLOBAL_FOLDER_CLEANUP_KINDS]),
      where: (entry) => inGlobalFolderOutsideOwnSetup(entry, input.home ?? homedir(), input.env ?? process.env),
      hostId: 'local',
      keepCommitted: true,
      keepLauncher: true,
    },
  )
}

export async function cleanRepositoriesAtBoot(input: BootCleanupInput): Promise<IntegrationRemovalReport> {
  if ((await input.ledger.cleanedVersion()) < REPOSITORY_CLEANUP_VERSION) {
    const found = await scanForIntegrations({
      roots: input.listRoots(),
      homes: [],
      ...(input.runGit ? { runGit: input.runGit } : {}),
    }).catch(() => [])
    await input.ledger.record(found)
    await input.ledger.markCleaned(REPOSITORY_CLEANUP_VERSION)
  }
  return removeIntegrations(
    { ledger: input.ledger, scan: false, ...(input.runGit ? { runGit: input.runGit } : {}) },
    {
      kinds: new Set([...BOOT_CLEANUP_KINDS, ...GLOBAL_FOLDER_CLEANUP_KINDS]),
      where: (entry) => startCleansEntry(entry, input.home ?? homedir(), input.env ?? process.env),
      hostId: 'local',
      keepCommitted: true,
      keepLauncher: true,
      ...(input.deadline !== undefined ? { deadline: input.deadline } : {}),
      ...(input.stop ? { stop: input.stop } : {}),
    },
  )
}
