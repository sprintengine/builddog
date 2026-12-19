// A Studio server's module kernel with real worker processes, for the worker
// suites: installed extensions written to a scratch folder, approved as they
// are, loaded the way server-modules.ts loads them, each worker forked from
// the built entry (tests/extension-worker.ts).

import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { extensionManifest, writeExtensionFolder } from './extension-folder'
import { workerEntryForTests } from './extension-worker'
import {
  loadMainModules,
  type CapabilityModule,
  type LoadMainModulesResult,
} from '../src/main/module-host/load-modules'
import { createServiceToken, WORKSPACE_GIT_INFO_SERVICE_KEY } from '../src/main/module-host/main-host'
import { approvedContext } from '../src/main/modules/extension-approvals.test-helper'
import { developmentFolderApproval } from '../src/main/modules/extension-approvals'
import { discoverUserModulesSync } from '../src/main/modules/user-module-registry'
import type { ModuleNotifyInput } from '../src/shared/modules/notifications'
import { planInstalledExtensions, type InstalledExtensionsPlan } from '../src/server/extensions/extension-plan'
import {
  ExtensionWorkers,
  type ExtensionWorkersOptions,
  type InstalledStanding,
} from '../src/server/extensions/workers/worker-manager'
import { flushWorkerLogs } from '../src/server/extensions/workers/worker-log'

export type TestExtension = {
  id: string
  /** Its worker, as CommonJS (or as `sources[mainPath]`). */
  main: string
  /** Its worker's file, when not `dist/main.cjs`: `main` is written there. */
  mainPath?: string
  /** More of its files, by path: modules its worker imports. */
  sources?: Record<string, string>
  permissions?: string[]
  background?: boolean
  mcpTools?: Array<{
    name: string
    description: string
    access: 'read' | 'operate'
    inputSchema?: Record<string, unknown>
  }>
  hooks?: Array<{ point: string; onError?: 'pass' | 'deny' }>
  /** The events it lists (`contributes.events`). */
  events?: string[]
  /** The speech providers it contributes (`contributes.speechProviders`). */
  speechProviders?: Array<{ id: string; name: string; transcribe: string; polish?: string; languages?: string[] }>
  /** The usage-limit providers it contributes (`contributes.usageLimitsProviders`). */
  usageLimitsProviders?: Array<{
    id: string
    name: string
    runtimes: Array<'claude-code' | 'codex'>
    read: string
    refreshSeconds?: number
  }>
  /** The hidden pages it declares (`contributes.hiddenPages`); their entries go in `sources`. */
  hiddenPages?: Array<{ id: string; entry: string }>
  /** Its display name; the id when absent. */
  name?: string
  /** Registered as an approved development folder (`<scratch>/work/<id>`), not installed. */
  development?: boolean
}

export type WorkerHarness = {
  load: LoadMainModulesResult
  /** What the installed extensions were planned as, as server-modules.ts plans them. */
  plan: InstalledExtensionsPlan
  workers: ExtensionWorkers
  /** The approvals the workers hold each extension to, by install key; change them to revoke one. */
  approvals: Map<string, { fingerprint: string }>
  /**
   * Take an extension's approval away everywhere at once, as the person does:
   * the workers stop it, and the host's gate refuses its calls from now on,
   * the stops of what it subscribed to among them.
   */
  revoke(key: string): void
  /** The extensions as installed now, as discovery would find them; change them to remove or change one. */
  installed: Map<string, InstalledStanding>
  /** Bell rows rung for an extension. */
  bell: Array<{ moduleId: string; input: ModuleNotifyInput }>
  toolsChanged: () => number
  logDir: string
  /** Each extension's folder, by install key: a development folder's by its real path. */
  folders: Record<string, string>
  close(): Promise<void>
}

/**
 * The app's part, providing the workspace git reader `getWorkspaceGitInfo`
 * reaches (a host method that needs `workspace:read` of its invoker), and any
 * stand-in services a suite names by key.
 */
function appModule(services: Record<string, unknown>): CapabilityModule {
  return {
    manifest: { id: 'agent-runtime', displayName: 'Agent runtime', version: 1, defaultEnabled: true },
    registerMain: (host) => {
      host.provideService(createServiceToken(WORKSPACE_GIT_INFO_SERVICE_KEY), () => ({
        read: async (workspaceId: string) => ({ ok: true, workspaceId, branch: 'main', remotes: [] }),
      }))
      for (const [key, value] of Object.entries(services)) host.provideService(createServiceToken(key), () => value)
    },
  }
}

export function startWorkerHarness(
  extensions: TestExtension[],
  options: Partial<Omit<ExtensionWorkersOptions, 'gate' | 'grant' | 'toolNameProblem' | 'notify' | 'approvals'>> = {},
  services: Record<string, unknown> = {},
  wiring: Pick<Parameters<typeof loadMainModules>[0], 'openExtensionPanel' | 'hiddenPages' | 'publishDoorNav'> = {},
): WorkerHarness {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'extension-workers-')))
  const root = join(scratch, 'extensions')
  const folders: Record<string, string> = {}
  const devFolders: string[] = []
  for (const extension of extensions) {
    const key = `local.${extension.id}`
    const folder = extension.development ? join(scratch, 'work', extension.id) : join(root, key)
    if (extension.development) devFolders.push(folder)
    folders[key] = writeExtensionFolder(folder, {
      manifest: extensionManifest({
        id: extension.id,
        name: extension.name ?? extension.id,
        permissions: extension.permissions ?? [],
        ...(extension.mainPath ? { main: extension.mainPath } : {}),
        ...(extension.background ? { background: true } : {}),
        ...(extension.mcpTools ||
        extension.hooks ||
        extension.events ||
        extension.speechProviders ||
        extension.usageLimitsProviders ||
        extension.hiddenPages
          ? {
              contributes: {
                ...(extension.mcpTools ? { mcpTools: extension.mcpTools } : {}),
                ...(extension.hooks ? { hooks: extension.hooks } : {}),
                ...(extension.events ? { events: extension.events.map((on) => ({ on })) } : {}),
                ...(extension.speechProviders ? { speechProviders: extension.speechProviders } : {}),
                ...(extension.usageLimitsProviders ? { usageLimitsProviders: extension.usageLimitsProviders } : {}),
                ...(extension.hiddenPages ? { hiddenPages: extension.hiddenPages } : {}),
              },
            }
          : {}),
      }),
      files: { [extension.mainPath ?? 'dist/main.cjs']: extension.main, ...extension.sources },
    })
  }
  const installedFolders = Object.fromEntries(
    Object.entries(folders).filter(([, folder]) => !devFolders.includes(folder)),
  )
  const context = { ...approvedContext(installedFolders), devFolders }
  // Each development folder holds the approval that discovery keeps for it.
  for (const module of discoverUserModulesSync(root, context).modules) {
    if (module.development)
      context.approvals.set(module.key, developmentFolderApproval(module.moduleRoot, module.extension))
  }
  const approvals = new Map([...context.approvals].map(([key, record]) => [key, { fingerprint: record.fingerprint }]))
  const installed = new Map<string, InstalledStanding>(
    [...approvals].map(([key, { fingerprint }]) => [key, { runnable: true, fingerprint }]),
  )
  const bell: WorkerHarness['bell'] = []
  let toolsChanged = 0
  let kernelRef: LoadMainModulesResult['kernel'] | null = null
  const logDir = join(scratch, 'logs')
  const workers = new ExtensionWorkers({
    entryPath: workerEntryForTests(),
    logDir,
    approvals: () => approvals,
    installed: () => installed,
    gate: (moduleId, method) => kernelRef!.gateHostMethod(moduleId, method),
    grant: (moduleId) => kernelRef!.extensionGrant(moduleId),
    toolNameProblem: (moduleId, names) => kernelRef!.mcpToolNameProblem(moduleId, names),
    notify: (moduleId, input) => {
      bell.push({ moduleId, input })
      kernelRef!.emitNotification(moduleId, input)
    },
    toolsChanged: () => void toolsChanged++,
    ...options,
  })
  const listed = discoverUserModulesSync(root, context)
  if (listed.rejected.length > 0) throw new Error(JSON.stringify(listed.rejected))
  const plan = planInstalledExtensions(listed, () => workers)
  const load = loadMainModules({
    modules: [appModule(services), ...plan.modules],
    moduleRoots: plan.moduleRoots,
    moduleVerifiedFiles: plan.verifiedFiles,
    moduleMcpTools: plan.mcpTools,
    extensionApprovals: plan.approvals,
    ineligible: plan.ineligible,
    launchErrors: plan.launchErrors,
    ...wiring,
    onKernel: (kernel) => {
      kernelRef = kernel
      kernel.attachWorkers(workers)
    },
  })
  // The processes of the workers that a test revoked, which close waits for.
  const revoked: number[] = []
  return {
    load,
    plan,
    workers,
    approvals,
    revoke: (key) => {
      const pid = workers.status(key)?.pid
      if (pid !== undefined) revoked.push(pid)
      approvals.delete(key)
      delete plan.approvals[key]
      workers.reconcile()
    },
    installed,
    bell,
    toolsChanged: () => toolsChanged,
    logDir,
    folders,
    close: async () => {
      // A revoked worker is no longer the manager's to close, and one that is
      // still exiting writes its log after the test file's temp folder is gone.
      await until(() => !revoked.some(alive), 5_000, 'the revoked workers to exit')
      await workers.close()
      await flushWorkerLogs()
    },
  }
}

/** Wait until `check` holds, or fail after `ms`. */
export async function until(check: () => boolean, ms = 10_000, what = 'the condition'): Promise<void> {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/** Whether a process id is alive. */
export function alive(pid: number | undefined): boolean {
  if (pid === undefined) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
