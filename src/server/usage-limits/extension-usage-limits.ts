import type { LoadMainModulesResult } from '../../main/module-host/load-modules'
import { ownerInvoker } from '../../main/module-host/extension-invocation'
import type { ProvidedUsageReading, UsageLimitsStore, UsageWindowUpdate } from '../../main/usage-limits/store'
import type { UsageLimitProvider } from '../../shared/usage-limits'
import { copy } from '../../shared/copy'
import {
  USAGE_LIMITS_READ_TIMEOUT_MS,
  USAGE_LIMITS_REFRESH_DEFAULT_SECONDS,
  USAGE_LIMITS_REFRESH_MIN_SECONDS,
  usageLimitsReadResultProblem,
  type UsageLimitsReadResult,
  type UsageLimitsRuntime,
} from '../../../packages/extension-sdk/src/usage-limits-provider'
import type { ExtensionUsageLimitsProviderContribution } from '../../../packages/extension-sdk/src/extension-manifest'
import type { InstalledExtensionsPlan } from '../extensions/extension-plan'

// The usage-limit providers that the installed extensions contribute
// (`contributes.usageLimitsProviders`), read into this server's usage-limits
// store. Each provider's `read` method is called when it is first seen (the
// worker started, or the extension was switched on, updated or approved
// again), and then after every `refreshSeconds`. A call that fails, or an
// answer that is not one BuildDog takes, keeps the last reading, which the
// windows draw with its age once it is old, and is tried again sooner than
// the usual wait.
//
// One runtime's reading comes from one provider. When two extensions cover
// the same runtime, the provider whose key sorts first gives it, so that the
// meter does not flip between them. A provider that goes away (uninstalled,
// switched off, its permission taken back) takes its readings with it, and
// the runtime's CLI readings show again.

/** The store's name for a runtime that an extension names. */
const PROVIDER_OF_RUNTIME: Record<UsageLimitsRuntime, UsageLimitProvider> = { 'claude-code': 'claude', codex: 'codex' }

/** How soon a read that failed is tried again, at most. */
const RETRY_AFTER_FAILURE_MS = USAGE_LIMITS_REFRESH_MIN_SECONDS * 1_000

type Clock = {
  now(): number
  setTimeout(run: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const SYSTEM_CLOCK: Clock = {
  now: () => Date.now(),
  setTimeout: (run, ms) => {
    const handle = setTimeout(run, ms) as unknown as { unref?: () => void }
    handle.unref?.()
    return handle
  },
  clearTimeout: (handle) => clearTimeout(handle as Parameters<typeof clearTimeout>[0]),
}

export type ExtensionUsageLimitsOptions = {
  /** What the kernel loaded the installed extensions as, or null before the first load. */
  plan(): InstalledExtensionsPlan | null
  /** The module kernel, or null before the first load. */
  kernel(): Pick<LoadMainModulesResult['kernel'], 'extensionGrant' | 'callModuleMethod' | 'declaredMethods'> | null
  /** Whether the extension is switched on here and its worker has not been stopped for good. */
  running(extensionId: string): boolean
  store: Pick<UsageLimitsStore, 'noteProvided'>
  log(message: string): void
  clock?: Clock
}

export type ExtensionUsageLimits = {
  /** Read the providers again: one that is new or changed is called now. */
  recheck(): void
  /** Stop every timer, and take back every reading that a provider gave. */
  stop(): void
}

type Active = {
  key: string
  extensionId: string
  extensionName: string
  provider: ExtensionUsageLimitsProviderContribution
  /** What it was seen as: a change (an update, a new approval) calls it again now. */
  identity: string
  /** The runtimes that it gives the reading of: those that no provider sorting before it covers. */
  runtimes: UsageLimitsRuntime[]
  timer: unknown
  reading: boolean
}

export function createExtensionUsageLimits(options: ExtensionUsageLimitsOptions): ExtensionUsageLimits {
  const clock = options.clock ?? SYSTEM_CLOCK
  const active = new Map<string, Active>()
  // Which provider gives each runtime's reading now.
  const owners = new Map<UsageLimitsRuntime, string>()
  let stopped = false

  /** The providers that may run here now, sorted by key. */
  function current(): Omit<Active, 'timer' | 'reading' | 'runtimes'>[] {
    const plan = options.plan()
    const kernel = options.kernel()
    if (!plan || !kernel) return []
    const listed: Omit<Active, 'timer' | 'reading' | 'runtimes'>[] = []
    for (const [extensionId, contributed] of Object.entries(plan.usageLimitsProviders)) {
      if (!options.running(extensionId)) continue
      // The approval as it stands now: a provider whose permission was taken away gives no reading.
      if (!kernel.extensionGrant(extensionId)?.includes('limits:provide')) continue
      for (const provider of contributed.providers)
        listed.push({
          key: `${extensionId}/${provider.id}`,
          extensionId,
          extensionName: contributed.name,
          provider,
          identity: JSON.stringify([plan.identities[extensionId] ?? null, provider]),
        })
    }
    return listed.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  }

  function schedule(entry: Active, delayMs: number): void {
    if (entry.timer !== null) clock.clearTimeout(entry.timer)
    entry.timer = clock.setTimeout(() => {
      entry.timer = null
      void read(entry)
    }, delayMs)
  }

  function refreshMs(entry: Active): number {
    return (entry.provider.refreshSeconds ?? USAGE_LIMITS_REFRESH_DEFAULT_SECONDS) * 1_000
  }

  async function read(entry: Active): Promise<void> {
    if (stopped || entry.reading || active.get(entry.key) !== entry) return
    entry.reading = true
    let ok = false
    try {
      const answer = await call(entry)
      if (active.get(entry.key) !== entry) return
      if (!answer.ok) {
        options.log(`${entry.key} did not answer its usage limits: ${answer.message}`)
        return
      }
      const problem = usageLimitsReadResultProblem(answer.result, entry.provider.runtimes)
      if (problem) {
        options.log(`${entry.key} answered usage limits that BuildDog does not take: ${problem}`)
        return
      }
      apply(entry, answer.result as UsageLimitsReadResult)
      ok = true
    } finally {
      entry.reading = false
      if (!stopped && active.get(entry.key) === entry)
        schedule(entry, ok ? refreshMs(entry) : Math.min(refreshMs(entry), RETRY_AFTER_FAILURE_MS))
    }
  }

  async function call(entry: Active): Promise<{ ok: true; result: unknown } | { ok: false; message: string }> {
    const kernel = options.kernel()
    if (!kernel)
      return { ok: false, message: copy.server.desktop.serverModules.extensionIsNotRunningOn(entry.extensionId) }
    const method = entry.provider.read
    // The guide asks for `read`; a worker that registered it as `operate` is called that way.
    const access = kernel.declaredMethods(entry.extensionId).find((declared) => declared.name === method)?.access
    const outcome = await kernel.callModuleMethod({
      moduleId: entry.extensionId,
      method,
      access: access ?? 'read',
      params: {},
      clientId: 'owner',
      invoker: ownerInvoker(null, copy.server.usageLimits.buildDogReadingYourUsageLimits),
      timeoutMs: USAGE_LIMITS_READ_TIMEOUT_MS,
    })
    if (!outcome.ok) return { ok: false, message: outcome.message }
    return outcome.answer.ok
      ? { ok: true, result: outcome.answer.result }
      : { ok: false, message: outcome.answer.message }
  }

  function apply(entry: Active, result: UsageLimitsReadResult): void {
    const at = clock.now()
    for (const runtime of entry.runtimes) {
      const reading = result.limits.find((candidate) => candidate.runtime === runtime)
      // Covered, and no reading now: whatever it gave before is taken back.
      if (!reading) {
        options.store.noteProvided(PROVIDER_OF_RUNTIME[runtime], null)
        continue
      }
      const windows: UsageWindowUpdate[] = reading.windows.map((window) => ({
        id: window.id,
        label: window.label.trim(),
        usedPercent: window.usedPercent,
        resetsAt: window.resetsAt ?? null,
        ...(window.durationMs ? { durationMs: window.durationMs } : {}),
        ...(window.scope ? { scope: window.scope } : {}),
        ...(window.model ? { model: window.model.trim().toLowerCase() } : {}),
        ...(window.status ? { status: window.status } : {}),
      }))
      const provided: ProvidedUsageReading = {
        source: entry.key,
        ...(reading.plan ? { plan: reading.plan.trim() } : {}),
        windows,
      }
      options.store.noteProvided(PROVIDER_OF_RUNTIME[runtime], provided, at)
    }
  }

  function drop(entry: Active): void {
    if (entry.timer !== null) clock.clearTimeout(entry.timer)
    entry.timer = null
    active.delete(entry.key)
  }

  function recheck(): void {
    if (stopped) return
    const listed = current()
    const keys = new Set(listed.map((entry) => entry.key))
    for (const entry of [...active.values()]) if (!keys.has(entry.key)) drop(entry)
    // Who gives each runtime's reading: the first provider, by key, that covers it.
    const nextOwners = new Map<UsageLimitsRuntime, string>()
    for (const entry of listed)
      for (const runtime of entry.provider.runtimes) if (!nextOwners.has(runtime)) nextOwners.set(runtime, entry.key)
    // A runtime that nobody covers any more shows its CLI's readings again.
    for (const [runtime, key] of owners)
      if (nextOwners.get(runtime) !== key) options.store.noteProvided(PROVIDER_OF_RUNTIME[runtime], null)
    owners.clear()
    for (const [runtime, key] of nextOwners) owners.set(runtime, key)
    for (const next of listed) {
      const runtimes = next.provider.runtimes.filter((runtime) => owners.get(runtime) === next.key)
      const known = active.get(next.key)
      if (known && known.identity === next.identity && sameRuntimes(known.runtimes, runtimes)) continue
      if (known) drop(known)
      if (runtimes.length === 0) continue
      const entry: Active = { ...next, runtimes, timer: null, reading: false }
      active.set(entry.key, entry)
      void read(entry)
    }
  }

  return {
    recheck,
    stop() {
      stopped = true
      for (const entry of [...active.values()]) drop(entry)
      for (const runtime of owners.keys()) options.store.noteProvided(PROVIDER_OF_RUNTIME[runtime], null)
      owners.clear()
    },
  }
}

function sameRuntimes(a: readonly UsageLimitsRuntime[], b: readonly UsageLimitsRuntime[]): boolean {
  return a.length === b.length && a.every((runtime, index) => runtime === b[index])
}
