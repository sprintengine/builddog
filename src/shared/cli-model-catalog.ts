// Models an agent CLI reported about itself, and the merged catalog the pickers
// render. Node-free on purpose: `src/shared` cannot import `src/main` (TS6307),
// and the discovery probes that populate this shape live in the main process.
import type { PluginModelOption, PluginModelSelection } from './plugin-manifest'
import { MODEL_RELEASE_NEW_FOR_MS, NEW_FOR_MS } from './new-for-days'
import type { CliModelManifestCli, CliModelManifestModel } from './cli-model-manifest'
import { compareSemver } from './semver'
import type { DiscoveredCliModel, DiscoveredCliModelCatalog } from '../../packages/studio-protocol/src/public'

// One model and one CLI's catalog, as the Studio protocol carries them (`cliModels.*`).
export type { DiscoveredCliModel, DiscoveredCliModelCatalog }

/**
 * Models the app names by id, where a choice must not depend on the order a
 * CLI lists its models in, which changes with every release. A
 * long-lived agent's chat starts on one of these when nobody chose their model.
 */
export const PINNED_MODELS = {
  opus55: { cli: 'claude-code', model: 'claude-opus-5-5' },
  gpt62Sol: { cli: 'codex', model: 'gpt-6.2-sol' },
} as const

/**
 * The model that the long-lived agents' chats start on when nobody chose one,
 * from the agent CLIs that are installed where they run: Opus 5.5 where Claude
 * Code is installed, else GPT 6.2 Sol where Codex is. With neither, Opus 5.5,
 * and the launch says that Claude Code is not installed. `installed` maps a
 * CLI's id to whether its command was found; a CLI that could not be checked is
 * absent.
 */
export function residentsDefaultModel(installed: Readonly<Record<string, boolean | undefined>>): {
  cli: string
  model: string
} {
  const { opus55, gpt62Sol } = PINNED_MODELS
  const pinned = installed[opus55.cli] !== true && installed[gpt62Sol.cli] === true ? gpt62Sol : opus55
  return { cli: pinned.cli, model: pinned.model }
}

// Which layer a merged row came from. A row present in both reports the
// stronger claim: user > discovered > manifest. Never rendered as words — it
// drives the custom tag in the Settings CLI detail.
export type CliModelOrigin = 'discovered' | 'user' | 'manifest'

export type MergedCliModelOption = PluginModelOption & {
  origin: CliModelOrigin
  // Set on a discovered row whose `firstSeenAt` falls within NEW_FOR_DAYS of
  // the merge's clock, or a manifest model released within a week of it: what
  // the picker's "New" chip reads. A user id alone is never new.
  isNew?: true
  /** The manifest says it takes a reasoning level. */
  reasoning?: true
  /** The manifest names it as the CLI's own default. */
  isDefault?: true
}

/** A model the manifest knows that this CLI is too old to run. */
export type CliModelNeedingUpdate = { id: string; label?: string; minCliVersion: string }

// The picker-facing catalog: PluginModelCatalog with every row source-tagged.
// Assignable to PluginModelCatalog, so hosts that only render id/label need no
// change to display a discovered row.
export type MergedCliModelCatalog = {
  options: MergedCliModelOption[]
  allowCustomId: boolean
  /** Manifest models this CLI's version cannot run: never offered, shown in Settings with the version they need. */
  needsUpdate?: CliModelNeedingUpdate[]
}

/** What the merge reads beyond the CLI's list and the person's ids. */
export type CliModelMergeExtras = {
  /** This CLI's entry in the model manifest. */
  manifest?: CliModelManifestCli | undefined
  /** The installed CLI's version, which a manifest model's `minCliVersion` is held to; unknown offers them. */
  cliVersion?: string | null | undefined
}

// The rows a CLI's model picker offers, from three sources:
//
//   what the CLI reported  +  the model manifest  +  the user's own ids
//
// The manifest (src/shared/cli-model-manifest.ts) came back on 2026-11-29 in
// a different shape from the seed it replaces below: it is refreshed from the
// repository between releases, it is held to the installed CLI's version (a
// model the CLI is too old to run is listed apart, as needing an update, and
// never offered), and a model it marks legacy is never added on its word
// alone. A row the CLI reports and the manifest knows, by id or alias, is one
// row, the CLI's, with the manifest's tags. Before it:
//
// The CLI's list was the list (owner ruling 2026-09-22). This replaced a union
// of a manifest seed, a hosted model list and the discovered rows, which was
// kept because discovery once under-reported and a replacement would have hidden
// working models. The union's cost turned out higher: a model the CLI stopped
// accepting stayed in the picker forever, a label nobody maintained outlived
// the model, and every release meant hand edits in two repositories. The one
// case the union protected — an id the CLI runs but does not advertise — is
// what the user's own ids are for.
//
// The rows are the discovered rows in the CLI's own order, followed by the
// user's ids that the CLI did not list. A model the CLI stops listing
// disappears on the next refresh. Hidden rows (Codex `visibility: "hide"`)
// never reach the catalog; the probe drops them, so this function trusts the
// list it is given.
//
// Until a probe has answered — fresh install, CLI not installed, a CLI with no
// probe (Kimi Code), every probe failing — there are no discovered rows, and
// the list is the user's ids alone. The picker always has the CLI's own row
// above them, which launches with the CLI's default model, so an empty list is
// not an empty picker. The manifest names no models to stand in (owner ruling
// 2026-11-15): a baked-in list is a guess about the person's account and goes
// stale with every release.
//
// Dedupe is by exact `id` and nothing else. An alias the CLI reports (`opus`,
// `default`, `opus[1m]`) is an ordinary row with the CLI's own label, and is
// never collapsed onto a versioned id through `resolvedModel`: that field is
// stale for some rows (measured: `opus[1m]` reported as `claude-opus-4-8[1m]`
// while it actually resolves to `claude-opus-5[1m]`), so trusting it would
// merge two different models and mislabel the survivor.
//
// "New" is decided by the manifest for a model that it knows: a legacy model is
// never new, and one with a release date is new for MODEL_RELEASE_NEW_FOR_DAYS
// after it. Otherwise it is per machine: a discovered row is new while its
// `firstSeenAt` — when a probe on this machine first listed the id — is within
// NEW_FOR_DAYS of `now`. The first-ever probe for a CLI writes no `firstSeenAt`, so a fresh
// install does not light up every model. A future `firstSeenAt` (the clock
// moved back) still counts as new, as the Design door reads its own dates.
//
// A persisted choice the CLI no longer lists is not this function's concern:
// the picker renders it as a "Not listed" row and the launch still passes it.
//
// User additions only apply when the plugin declares modelSelection — without
// declared args the launch path could not pass the model anyway.
//
// `removedModels` are the ids the person hid from the picker in Settings (it
// was "removed" before the list had a switch per row, and the stored name
// stayed so nothing hidden then comes back). A hidden id is left out whatever
// listed it, so a refresh that lists it again does not bring it back; typing
// it in again unhides it (cliModelListEdit.ts).
export function mergeCliModelCatalog(
  declared: PluginModelSelection | undefined,
  userModels: string[] | undefined,
  discovered: DiscoveredCliModelCatalog | undefined,
  now: number,
  removedModels?: readonly string[],
  extras: CliModelMergeExtras = {},
): MergedCliModelCatalog | undefined {
  if (!declared) return undefined
  const byId = new Map<string, MergedCliModelOption>()
  const hidden = new Set((removedModels ?? []).map((id) => (typeof id === 'string' ? id.trim() : '')))
  const add = (option: MergedCliModelOption): void => {
    const id = option.id.trim()
    if (!id) return
    if (hidden.has(id)) return
    const existing = byId.get(id)
    if (!existing) {
      byId.set(id, { ...option, id })
      return
    }
    // An id the user also typed keeps its place and label but reports the
    // stronger claim, which is what the Settings custom tag reads.
    if (option.origin === 'user') existing.origin = 'user'
  }
  // Tolerate a catalog that never went through the settings normalizer (a raw
  // IPC payload, a hand-edited profile): a bad discovered layer reads as no
  // answer, and only the user's ids are listed.
  const discoveredModels = (Array.isArray(discovered?.models) ? discovered.models : []).filter(
    (model) => model && typeof model.id === 'string' && model.id.trim(),
  )
  const manifestModels = Array.isArray(extras.manifest?.models) ? extras.manifest.models : []
  const manifestByName = new Map<string, CliModelManifestModel>()
  for (const model of manifestModels) {
    manifestByName.set(model.id, model)
    for (const alias of model.aliases ?? []) if (!manifestByName.has(alias)) manifestByName.set(alias, model)
  }
  const defaultModel = extras.manifest?.defaultModel
  const tagsOf = (model: CliModelManifestModel | undefined, id: string) => ({
    ...(model?.reasoning ? { reasoning: true as const } : {}),
    ...(defaultModel && (id === defaultModel || model?.id === defaultModel) ? { isDefault: true as const } : {}),
  })
  const accounted = new Set<CliModelManifestModel>()
  for (const model of discoveredModels) {
    const label = typeof model.displayName === 'string' ? model.displayName.trim() : ''
    const known = manifestByName.get(model.id.trim())
    if (known) accounted.add(known)
    const fallbackLabel = known && known.id === model.id.trim() ? known.displayName : undefined
    add({
      id: model.id,
      ...(label ? { label } : fallbackLabel ? { label: fallbackLabel } : {}),
      origin: 'discovered',
      ...(isNewDiscoveredRow(model.firstSeenAt, manifestEntryOf(model.id.trim(), manifestByName), now)
        ? { isNew: true as const }
        : {}),
      ...(model.supportsFastMode === true ? { fastMode: true as const } : {}),
      ...(model.effortLevels?.length ? { effortLevels: model.effortLevels } : {}),
      ...tagsOf(known, model.id.trim()),
    })
  }
  // The manifest's own rows: current models the CLI did not list, held to
  // the version it is. One the CLI cannot run yet waits in `needsUpdate`.
  const needsUpdate: CliModelNeedingUpdate[] = []
  for (const model of manifestModels) {
    if (accounted.has(model) || model.status === 'legacy') continue
    if (model.minCliVersion && extras.cliVersion) {
      const compared = compareSemver(extras.cliVersion, model.minCliVersion)
      if (compared !== null && compared < 0) {
        if (!hidden.has(model.id)) {
          needsUpdate.push({
            id: model.id,
            ...(model.displayName ? { label: model.displayName } : {}),
            minCliVersion: model.minCliVersion,
          })
        }
        continue
      }
    }
    add({
      id: model.id,
      ...(model.displayName ? { label: model.displayName } : {}),
      origin: 'manifest',
      ...(isRecentlyReleased(model.releasedAt, now) ? { isNew: true as const } : {}),
      ...tagsOf(model, model.id),
    })
  }
  for (const entry of userModels ?? []) {
    if (typeof entry === 'string') add({ id: entry, origin: 'user' })
  }
  return {
    options: [...byId.values()],
    allowCustomId: declared.allowCustomId,
    ...(needsUpdate.length > 0 ? { needsUpdate } : {}),
  }
}

/** One row of a CLI's model list in Settings: what the merge offers, and whether the person hid it. */
export type CliModelListingRow = MergedCliModelOption & { hidden: boolean }

export type CliModelListing = {
  /** Every model the list knows, in the picker's order, hidden ones included and marked. */
  rows: CliModelListingRow[]
  /** What the pickers offer, in their order: the rows not hidden. */
  listed: MergedCliModelOption[]
  /** Manifest models this CLI is too old to run. */
  needsUpdate: CliModelNeedingUpdate[]
  /** Every id the CLI or the manifest offers: what hiding one has to remember. */
  reportedIds: ReadonlySet<string>
}

// The list Settings edits. `listed` is the merge every picker makes, so what
// the page shows and what a picker offers cannot disagree. A hidden id nothing
// lists any more has no row to switch back on and is not shown; it stays
// stored, so it stays hidden if it is listed again.
export function cliModelListing(
  declared: PluginModelSelection | undefined,
  userModels: string[] | undefined,
  discovered: DiscoveredCliModelCatalog | undefined,
  now: number,
  removedModels: readonly string[] | undefined,
  extras: CliModelMergeExtras = {},
): CliModelListing {
  const merged = mergeCliModelCatalog(declared, userModels, discovered, now, removedModels, extras)
  if (!merged) return { rows: [], listed: [], needsUpdate: [], reportedIds: new Set() }
  const hidden = new Set(removedModels ?? [])
  const all = mergeCliModelCatalog(declared, userModels, discovered, now, undefined, extras)
  const offered = mergeCliModelCatalog(declared, undefined, discovered, now, undefined, extras)?.options ?? []
  return {
    rows: (all?.options ?? []).map((option) => ({ ...option, hidden: hidden.has(option.id) })),
    listed: merged.options,
    needsUpdate: all?.needsUpdate ?? [],
    reportedIds: new Set(offered.map((option) => option.id)),
  }
}

// The manifest entry that a listed id names, for deciding whether it is new:
// by its id or an alias, then without its context-window suffix (`opus[1m]`)
// and without a trailing release date (`claude-haiku-4-5-20251001`). Only the
// New mark reads this wider match. Labels and the rows the manifest adds keep
// the exact one, so a dated id is never relabelled as its undated twin.
function manifestEntryOf(
  id: string,
  byName: ReadonlyMap<string, CliModelManifestModel>,
): CliModelManifestModel | undefined {
  const withoutWindow = id.replace(/\[[^\]]*\]$/u, '')
  return byName.get(id) ?? byName.get(withoutWindow) ?? byName.get(withoutWindow.replace(/-\d{8}$/u, ''))
}

// Whether a model that the CLI listed is new. The manifest decides for a model
// that it knows: one it marks legacy is never new, however recently this
// machine first listed it, and a release date it gives is what counts. Only a
// model it does not know, or a current one with no date, falls back to when a
// probe on this machine first listed it. A CLI that starts listing its back
// catalogue (Claude Code 2.1.349 began listing its older versioned models
// beside its aliases) therefore lights nothing up.
function isNewDiscoveredRow(
  firstSeenAt: string | undefined,
  entry: CliModelManifestModel | undefined,
  now: number,
): boolean {
  if (entry?.status === 'legacy') return false
  if (entry?.releasedAt) return isRecentlyReleased(entry.releasedAt, now)
  return isRecentlyFirstSeen(firstSeenAt, now)
}

function isRecentlyReleased(releasedAt: string | undefined, now: number): boolean {
  if (typeof releasedAt !== 'string' || !releasedAt) return false
  const released = Date.parse(releasedAt)
  if (Number.isNaN(released)) return false
  return now - released < MODEL_RELEASE_NEW_FOR_MS && now >= released
}

function isRecentlyFirstSeen(firstSeenAt: string | undefined, now: number): boolean {
  if (typeof firstSeenAt !== 'string' || !firstSeenAt) return false
  const seen = Date.parse(firstSeenAt)
  if (Number.isNaN(seen)) return false
  return now - seen < NEW_FOR_MS
}
