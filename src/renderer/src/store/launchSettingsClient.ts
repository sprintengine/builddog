/**
 * The window's side of main's agent-launch settings.
 *
 * Main owns the settings a launch is composed from (CLI runtimes, MCP, project
 * knowledge roots, the last-selected CLI, the spawn permission presets). The
 * store's `appSettings` copy of them is a read model: this client fills it at
 * boot, keeps it current from main's `changed` broadcast, and turns every
 * setter into a partial `update` on main. A setter may apply its change to the
 * store at once so the control does not lag, but main's answer is what the
 * store ends up holding.
 *
 * Boot, in order: subscribe to the broadcast (so nothing is missed), then read
 * the snapshot. `ready` resolves when that is done, and the workspace window
 * does not render before it (bounded), so no picker shows defaults the person
 * never chose. Updates issued before then wait for it.
 *
 * Ordering: a record is adopted only when its revision is newer than the last
 * one adopted, and nothing is adopted while this window has an update in
 * flight. When the last in-flight update settles, the newest record seen is
 * adopted, which is also what reverts an optimistic change main refused or
 * never received.
 *
 * Configured by `workspaceStore` (which owns the store) with `start`; this
 * module imports nothing from the store, so the slices can call `update`
 * without an import cycle.
 */
import type {
  AgentLaunchSettings,
  AgentLaunchSettingsPatch,
  AgentLaunchSettingsRecord,
} from '../../../shared/launch-settings'
import { agentSettingsApi, windowHasStudio, type AgentSettingsApi } from '../studio/agentSettings'

export type LaunchSettingsApi = Pick<
  AgentSettingsApi,
  'launchSettingsGet' | 'launchSettingsUpdate' | 'onLaunchSettingsChanged'
>

export type LaunchSettingsClientConfig = {
  api: LaunchSettingsApi | null
  /** Replace the store's launch fields with these settings. */
  apply: (settings: AgentLaunchSettings) => void
}

export type LaunchSettingsClient = {
  start: (config: LaunchSettingsClientConfig) => Promise<void>
  /**
   * Send main a patch. Resolves true once main has answered with a record that
   * is on disk, false when main refused, failed or could keep it only in
   * memory. Most callers ignore it.
   */
  update: (patch: AgentLaunchSettingsPatch) => Promise<boolean>
  /** Resolves once the boot read has finished or failed. */
  ready: Promise<void>
  stop: () => void
}

/** The Studio's launch settings over the window's connection, for a page that has one. */
export function launchSettingsApiFromWindow(): LaunchSettingsApi | null {
  return windowHasStudio() ? agentSettingsApi : null
}

export function createLaunchSettingsClient(): LaunchSettingsClient {
  let config: LaunchSettingsClientConfig | null = null
  let booted = false
  let latest: AgentLaunchSettingsRecord | null = null
  let appliedRevision = 0
  let inFlight = 0
  // An update was issued since the last adoption: re-adopt main's record when
  // the in-flight ones settle, even at an unchanged revision, so a refused or
  // lost update does not leave its optimistic value behind.
  let dirty = false
  let unsubscribe: (() => void) | null = null
  let resolveReady: () => void = () => undefined
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve
  })

  function offer(record: AgentLaunchSettingsRecord | null | undefined): void {
    if (!record || typeof record.revision !== 'number') return
    if (!latest || record.revision > latest.revision) latest = record
  }

  function settle(): void {
    if (!config || !booted || inFlight > 0 || !latest) return
    if (latest.revision <= appliedRevision && !dirty) return
    appliedRevision = latest.revision
    dirty = false
    config.apply(latest.settings)
  }

  async function boot(active: LaunchSettingsClientConfig, api: LaunchSettingsApi): Promise<void> {
    unsubscribe = api.onLaunchSettingsChanged((record) => {
      offer(record)
      settle()
    })
    try {
      const snapshot = await api.launchSettingsGet()
      const record = snapshot?.record ?? null
      if (record) offer(record)
      else if (snapshot?.settings && !latest) {
        // Main has never been written: show what main would launch with (an
        // old unrevisioned file, or the defaults), so the two agree before
        // the first write.
        active.apply(snapshot.settings)
      }
    } catch (error) {
      // Main did not answer: the window keeps what it shows.
      console.warn('[launchSettings] could not read the launch settings from main', {
        message: error instanceof Error ? error.message : 'unknown',
      })
    } finally {
      booted = true
      resolveReady()
      settle()
    }
  }

  return {
    ready,

    start(next) {
      config = next
      const api = next.api
      if (!api) {
        booted = true
        resolveReady()
        return ready
      }
      void boot(next, api)
      return ready
    },

    update(patch) {
      const api = config?.api
      if (!api) return Promise.resolve(false)
      inFlight += 1
      dirty = true
      return ready
        .then(() => api.launchSettingsUpdate(patch))
        .then((ack) => {
          offer(ack?.record)
          return Boolean(ack?.record) && ack?.persisted === true
        })
        .catch((error: unknown) => {
          console.warn('[launchSettings] update was not applied by main', {
            message: error instanceof Error ? error.message : 'unknown',
          })
          return false
        })
        .finally(() => {
          inFlight -= 1
          settle()
        })
    },

    stop() {
      unsubscribe?.()
      unsubscribe = null
    },
  }
}

/** The one client the store and its slices share. */
export const launchSettingsClient: LaunchSettingsClient = createLaunchSettingsClient()
