import type { CliModelDiscoveryInput, CliModelDiscoveryResult } from '../../shared/ipc/cli-model-discovery'
import { discoverCliModels } from './service'
import type { CliModelManifest } from '../../shared/cli-model-manifest'
import { sharedModelManifest } from './model-manifest-client'

export type CliModelDiscoveryPassDeps = {
  discover?: (input: CliModelDiscoveryInput) => Promise<CliModelDiscoveryResult>
  // The CLI command and WSL overrides a pass runs with when its caller sends
  // none; defaults to the resolver the composition installs (below).
  mainCliRuntimes?: () => CliModelDiscoveryInput['cliRuntimes']
  /** The model manifest a pass hands every client; the shared one, refreshed hourly (or now, on a forced pass). */
  manifest?: (force: boolean) => Promise<CliModelManifest | null>
}

// The manifest last handed to followers, so a newer one is pushed once even
// when no CLI produced a new catalog.
let lastToldManifestAt: string | null = null

// A pass the Studio starts on its own — the boot pass, the pass after an
// install — has no client to hand it the person's per-CLI command and WSL
// overrides. The Studio owns those settings (launch-settings-store.ts), which
// is what makes this kind of headless path possible, and its composition
// points this resolver at that store. Without it a boot pass on a Windows
// machine with a CLI installed both natively and in WSL would probe the
// native one and serve its list for a day.
let resolveMainCliRuntimes: (() => CliModelDiscoveryInput['cliRuntimes']) | null = null

export function setCliModelDiscoveryRuntimesResolver(
  resolver: (() => CliModelDiscoveryInput['cliRuntimes']) | null,
): void {
  resolveMainCliRuntimes = resolver
}

function withMainCliRuntimes(
  input: CliModelDiscoveryInput,
  resolve: (() => CliModelDiscoveryInput['cliRuntimes']) | null,
): CliModelDiscoveryInput {
  if (input.cliRuntimes) return input
  let cliRuntimes: CliModelDiscoveryInput['cliRuntimes']
  try {
    cliRuntimes = resolve?.()
  } catch {
    cliRuntimes = undefined
  }
  return cliRuntimes && Object.keys(cliRuntimes).length > 0 ? { ...input, cliRuntimes } : input
}

// Whoever follows the catalogs: the Studio protocol's `cliModels.changed`.
const changedListeners = new Set<(result: CliModelDiscoveryResult) => void>()

/** Hear every catalog a pass produced, whoever started it. Returns the unsubscriber. */
export function onCliModelsChanged(listener: (result: CliModelDiscoveryResult) => void): () => void {
  changedListeners.add(listener)
  return () => void changedListeners.delete(listener)
}

// The manifest held now, without waiting on GitHub: a pass is not held up by
// the network. The ask runs beside it, and a newer copy it brings back is told
// to every follower on its own.
async function defaultManifest(force: boolean): Promise<CliModelManifest> {
  const client = sharedModelManifest()
  void client
    .refresh({ force })
    .then((manifest) => {
      if (manifest.updatedAt === lastToldManifestAt) return
      lastToldManifestAt = manifest.updatedAt
      const payload: CliModelDiscoveryResult = {
        entries: [],
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        manifest,
      }
      for (const listener of [...changedListeners]) listener(payload)
    })
    .catch(() => undefined)
  return client.current()
}

// Runs a discovery pass and tells every follower each catalog a probe actually
// produced, so a client that did not ask (a second window, or any window when
// the pass came from the Studio at boot or after an install) still updates its
// pickers. A skipped or failed CLI is not told: there is nothing new to store.
export async function discoverAndBroadcastCliModels(
  input: CliModelDiscoveryInput = {},
  deps: CliModelDiscoveryPassDeps = {},
): Promise<CliModelDiscoveryResult> {
  const readManifest = deps.manifest ?? defaultManifest
  const [discovered, manifest] = await Promise.all([
    (deps.discover ?? discoverCliModels)(withMainCliRuntimes(input, deps.mainCliRuntimes ?? resolveMainCliRuntimes)),
    readManifest(input.force === true).catch(() => null),
  ])
  const result: CliModelDiscoveryResult = manifest ? { ...discovered, manifest } : discovered
  const produced = result.entries.filter((entry) => entry.catalog && !entry.skipped)
  const newManifest = manifest !== null && manifest.updatedAt !== lastToldManifestAt
  if (produced.length > 0 || newManifest) {
    if (manifest) lastToldManifestAt = manifest.updatedAt
    const payload: CliModelDiscoveryResult = { ...result, entries: produced }
    for (const listener of [...changedListeners]) listener(payload)
  }
  return result
}
