// The usage limits of the person's plans for extensions (SDK
// `getUsageLimitsService`, permission `limits:read`, checked by the host's
// gate): what a module needs to tell whether an agent can run now, and until
// when it cannot.
//
// Read from the app's one store (usage-limits/store.ts), which the agents
// report into as they run and which the windows, the resumes and the launch
// notices all read. Nothing here asks a provider for anything. A snapshot
// names the runtime id a module uses everywhere else (`claude-code`, `codex`)
// instead of the store's provider, carries the store's own answer to "is this
// provider limited now" (which counts a turn refused without naming a
// window), and names the model family a Claude model window meters where its
// source did.

import type {
  ModuleUsageLimitsRegistry,
  UsageLimits,
  UsageLimitSnapshot,
  UsageLimitWindow,
} from '../../shared/modules/activity-service'
import {
  claudeUsageWindowModelFamily,
  USAGE_LIMIT_PROVIDERS,
  type UsageLimitProvider,
  type UsageLimitWindow as StoreWindow,
} from '../../shared/usage-limits'
import type { UsageLimitsStore } from '../usage-limits/store'

/** The runtime id whose plan a store provider's limits are. */
const CLI_OF_PROVIDER: Record<UsageLimitProvider, string> = { claude: 'claude-code', codex: 'codex' }

/** The runtime id a module names a provider's plan by. */
export function usageLimitCliOf(provider: UsageLimitProvider): string {
  return CLI_OF_PROVIDER[provider]
}

function windowOf(provider: UsageLimitProvider, window: StoreWindow): UsageLimitWindow {
  // Codex names a bucket that meters one model only by its limit's name,
  // which is no model id, so its model windows name no family.
  const model = provider === 'claude' && window.scope === 'model' ? claudeUsageWindowModelFamily(window) : null
  return {
    id: window.id,
    label: window.label,
    usedPercent: window.usedPercent,
    resetsAt: window.resetsAt,
    ...(window.durationMs ? { durationMs: window.durationMs } : {}),
    ...(window.scope ? { scope: window.scope } : {}),
    ...(model ? { model } : {}),
    status: window.status,
    observedAt: window.observedAt,
  }
}

/** The limits as a module reads them, from the store as it stands at `now`. */
function moduleUsageLimitsOf(store: Pick<UsageLimitsStore, 'state' | 'rateLimit'>, now: number): UsageLimits {
  const state = store.state()
  const snapshots: UsageLimitSnapshot[] = []
  for (const provider of USAGE_LIMIT_PROVIDERS) {
    const snapshot = state.snapshots.find((candidate) => candidate.provider === provider)
    const limit = store.rateLimit(provider, now)
    // A provider with no windows yet can still be limited: a turn was refused
    // before any reading came in.
    if (!snapshot && !limit.limited) continue
    snapshots.push({
      cli: usageLimitCliOf(provider),
      ...(snapshot?.plan ? { plan: snapshot.plan } : {}),
      limited: limit.limited,
      resetsAt: limit.limited ? limit.resetsAt : null,
      windows: (snapshot?.windows ?? []).map((window) => windowOf(provider, window)),
      observedAt: snapshot?.observedAt ?? now,
    })
  }
  return { snapshots }
}

export type ModuleUsageLimitsDeps = {
  store: Pick<UsageLimitsStore, 'state' | 'rateLimit' | 'onChanged'>
  now?: () => number
}

/**
 * What the limits say, without the age of each reading. The store publishes a
 * reading again now and then with nothing changed but its age, and a module
 * is told only when something it would act on moved.
 */
function limitsSignature(limits: UsageLimits): string {
  return JSON.stringify(
    limits.snapshots.map(({ observedAt: _snapshotAge, windows, ...snapshot }) => ({
      ...snapshot,
      windows: windows.map(({ observedAt: _windowAge, ...window }) => window),
    })),
  )
}

export function createModuleUsageLimitsRegistry(deps: ModuleUsageLimitsDeps): ModuleUsageLimitsRegistry {
  const now = deps.now ?? Date.now
  const read = (): UsageLimits => moduleUsageLimitsOf(deps.store, now())
  return {
    get: async () => read(),
    onChanged: (moduleId, listener) => {
      let told = limitsSignature(read())
      return deps.store.onChanged(() => {
        const limits = read()
        const signature = limitsSignature(limits)
        if (signature === told) return
        told = signature
        try {
          listener(limits)
        } catch (error) {
          // A module's listener throwing is its own problem, never the store's.
          console.error(`[usage-limits] onChanged listener from module "${moduleId}" threw:`, error)
        }
      })
    },
  }
}
