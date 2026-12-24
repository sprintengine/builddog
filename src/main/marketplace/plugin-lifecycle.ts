import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type {
  MarketplaceInstallEnvelope,
  MarketplacePluginInstalledComponent,
  MarketplacePluginRegistryInstallResult,
  MarketplacePluginUninstallInput,
  MarketplacePluginUninstallResult,
} from '../../shared/electron-api'
import type { MarketplacePluginEntry } from '../../shared/marketplace'
import { isClaudeCodePluginEntry } from '../../shared/marketplace'
import type { SkillHarness } from '../../shared/electron-api'
import { SKILL_HARNESS_DIR, SKILL_PACK_HARNESSES } from '../../shared/skill-harnesses'
import { uninstallSkill } from '../skills/install'
import {
  defaultMarketplacePluginStagingRoot,
  downloadClaudeCodePluginSource,
  type MarketplaceInstallLog,
} from './plugin-download'
import type { MarketplaceResourceResolver } from './resources'
import { trustPinsMatch, type TrustGrant } from './trust-tokens'
import { isRecord } from '../../shared/records'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'
import { validateRegistryEntry } from './plugin-verify'

const MARKETPLACE_PLUGIN_INSTALLS_FILENAME = 'marketplace-plugin-installs.json'
// A receipt records the skill copies a Claude Code plugin install wrote; a
// store holding any other kind is not one this Studio wrote.
const RECEIPT_COMPONENT_KINDS = new Set(['skills'])

export type MarketplacePluginInstallReceipt = {
  id: string
  displayName: string
  version: number
  sourceUrl: string
  classification: 'verified' | 'community' | 'unsigned'
  installedAt: string
  components: MarketplacePluginInstalledComponent[]
}

const INSTALL_STORE_SCHEMA_VERSION = 2

type MarketplacePluginInstallStore = {
  schemaVersion: typeof INSTALL_STORE_SCHEMA_VERSION
  plugins: Record<string, MarketplacePluginInstallReceipt>
}

type InstallFailure = Extract<MarketplacePluginRegistryInstallResult, { ok: false }>

type FilesystemComponentBackup = {
  originalPath: string
  backupPath: string
  existed: boolean
}

export type MarketplacePluginLifecycleServices = {
  receiptStorePath: string
  stagingRoot?: string
  /**
   * Harness dirs a Claude-plugin skill install fans out to when the caller
   * passes no explicit `skillHarnesses` (see resolveInstalledSkillHarnesses).
   * Absent, installs fall back to Claude-only.
   */
  resolveSkillHarnesses?: () => Promise<SkillHarness[]>
  /** Test seam for packaged resource resolution (bundled claude-plugin skills). */
  packagedResourceResolver?: MarketplaceResourceResolver
  log?: MarketplaceInstallLog
}

/**
 * One install or update, as main hands it to the lifecycle. The entry was
 * resolved in main — from the app's registry, or carried inside a trust
 * grant — and never came from the renderer. `grant` is the spent trust token:
 * the person's approval of exactly the content its pin names. A Claude Code
 * plugin is refused without one, and a grant whose pin does not match what
 * was staged is refused too.
 */
export type MarketplacePluginLifecycleInstallInput = MarketplaceInstallEnvelope & {
  entry: MarketplacePluginEntry
  grant?: TrustGrant | null
}

export function defaultMarketplacePluginInstallStorePath(userDataDir: string): string {
  return join(userDataDir, MARKETPLACE_PLUGIN_INSTALLS_FILENAME)
}

export function createMarketplacePluginLifecycleService(services: MarketplacePluginLifecycleServices) {
  // One change at a time. Each reads the whole receipt store, copies skills and
  // writes the store back, so two at once would lose the receipt of the first.
  let last: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const turn = last.then(run)
    last = turn.catch(() => undefined)
    return turn
  }
  const install = (input: MarketplacePluginLifecycleInstallInput) =>
    inTurn(() => installOrUpdateMarketplacePlugin(input, services))
  return {
    install,
    update: install,
    uninstall: (input: MarketplacePluginUninstallInput) => inTurn(() => uninstallMarketplacePlugin(input, services)),
  }
}

// Read-only view of the install receipts for update detection: the receipt's
// `version` is the registry entry's `latest` at install time.
export async function readMarketplacePluginInstallReceipts(
  receiptStorePath: string,
): Promise<{ ok: true; receipts: MarketplacePluginInstallReceipt[] } | { ok: false; message: string }> {
  const store = await loadInstallStore(receiptStorePath)
  if (!store.ok) return store
  return { ok: true, receipts: Object.values(store.store.plugins) }
}

async function installOrUpdateMarketplacePlugin(
  rawInput: MarketplacePluginLifecycleInstallInput,
  services: MarketplacePluginLifecycleServices,
): Promise<MarketplacePluginRegistryInstallResult> {
  const entry = validateRegistryEntry(rawInput.entry)
  if (!entry.ok) return { ok: false, message: entry.message, issues: entry.issues }
  if (rawInput.grant && rawInput.grant.entryId !== entry.entry.id) {
    return { ok: false, message: copy.main.marketplace.pluginLifecycle.theTrustApprovalIsFor }
  }
  // Only the harnesses the app writes skills for: a name outside that set is
  // a path segment nobody chose (`join(workspaceRoot, '.' + harness, …)`).
  const input: MarketplacePluginLifecycleInstallInput = rawInput.skillHarnesses
    ? { ...rawInput, skillHarnesses: knownSkillHarnesses(rawInput.skillHarnesses) }
    : rawInput

  const storeResult = await loadInstallStore(services.receiptStorePath)
  if (!storeResult.ok) return { ok: false, message: storeResult.message }
  const store = storeResult.store
  const previous = store.plugins[entry.entry.id]

  // Claude Code plugins are the one kind of row the marketplace installs:
  // their content is Claude's plugin format, routed through the claude-plugin
  // adapter (skills copied into workspace harness dirs) behind the trust gate.
  if (!isClaudeCodePluginEntry(entry.entry)) {
    return { ok: false, message: copy.main.marketplace.pluginLifecycle.isNotAClaudeCode(entry.entry.name) }
  }
  return installClaudeCodePluginEntry(entry.entry, input, services, store, previous)
}

// Claude Code plugins install by copying each staged `skills/<dir>` into the
// workspace's harness skill dirs — the same surface the driving-skill install
// uses, so the skills appear in the workspace inventory and skill pickers.
// SKILL.md content is harness-portable, so the default target set is resolved
// via services.resolveSkillHarnesses (shared `.agents` + every installed CLI
// with native skill support); input.skillHarnesses overrides, and this
// Claude-only constant is the last-resort fallback when no resolver is wired.
// Commands/agents in the plugin are not installed — skills are the one
// component the studio delivers.
const DEFAULT_CLAUDE_PLUGIN_HARNESSES: SkillHarness[] = ['claude']

async function resolveInstallHarnesses(
  input: MarketplacePluginLifecycleInstallInput,
  services: MarketplacePluginLifecycleServices,
  previous: MarketplacePluginInstallReceipt | undefined,
): Promise<SkillHarness[]> {
  // An explicit caller set is authoritative — a deliberate narrowing may
  // legitimately drop harness copies (the stale sweep handles it).
  if (input.skillHarnesses?.length) return input.skillHarnesses

  let resolved = DEFAULT_CLAUDE_PLUGIN_HARNESSES
  if (services.resolveSkillHarnesses) {
    // A resolver failure or empty set must not turn the install into a
    // silent no-op writing nowhere — fall back to the Claude-only default.
    try {
      const set = await services.resolveSkillHarnesses()
      if (set.length > 0) resolved = set
    } catch {
      // fall through to the default
    }
  }
  // Auto-resolution must never REMOVE a harness a previous install owned: a
  // transient CLI-probe hiccup (or resolver error) would otherwise narrow the
  // set and make the stale sweep permanently delete still-wanted skill copies
  // from CLIs that are actually still installed. Union with the prior set so
  // an auto-resolved update is only ever additive; a genuinely-removed CLI
  // keeps its harmless copy until an explicit skillHarnesses narrows it.
  const union = new Set<SkillHarness>([
    ...resolved,
    ...(previous?.components ?? []).flatMap((component) => component.harnesses ?? []),
  ])
  return SKILL_PACK_HARNESSES.filter((harness) => union.has(harness))
}

async function installClaudeCodePluginEntry(
  entry: MarketplacePluginEntry,
  input: MarketplacePluginLifecycleInstallInput,
  services: MarketplacePluginLifecycleServices,
  store: MarketplacePluginInstallStore,
  previous: MarketplacePluginInstallReceipt | undefined,
): Promise<MarketplacePluginRegistryInstallResult> {
  const updated = Boolean(previous)
  const sourceUrl = entry.source?.trim() ?? ''
  const refused = (message: string, extra: Partial<InstallFailure> = {}): InstallFailure => ({
    ok: false,
    sourceUrl,
    classification: 'unsigned',
    updated,
    message,
    ...extra,
  })
  if (previous && entry.latest < previous.version) {
    return refused(
      copy.main.marketplace.pluginLifecycle.versionIsOlderThanThe(entry.name, entry.latest, previous.version),
    )
  }
  const grant = input.grant
  if (!grant) {
    return refused(copy.main.marketplace.pluginLifecycle.claudeCodePluginRequiresTrust, {
      trust: 'unsigned',
      loadEligible: false,
      issues: [{ path: 'source', message: copy.main.marketplace.pluginLifecycle.grantTrustInTheMarketplace }],
    })
  }
  const workspaceRoot = input.workspaceRoot?.trim()
  if (!workspaceRoot) return refused(copy.main.marketplace.pluginLifecycle.workspaceRootIsRequiredTo)

  services.log?.('claude-plugin:install-start', { entryId: entry.id })
  const download = await downloadClaudeCodePluginSource({
    entry,
    stagingRoot: services.stagingRoot ?? defaultMarketplacePluginStagingRoot(dirname(services.receiptStorePath)),
    packagedResourceResolver: services.packagedResourceResolver,
    log: services.log,
  })
  if (!download.ok) {
    services.log?.('claude-plugin:install-failed', { entryId: entry.id, message: download.message })
    return refused(download.message, { issues: [{ path: 'source', message: download.message }] })
  }

  // Install exactly what the trust prompt disclosed: the bundled payload
  // changes only with the app or its catalogue, and when it does the person
  // goes back through the prompt rather than getting different skills.
  if (!trustPinsMatch(grant.pin, download.pin)) {
    services.log?.('claude-plugin:pin-mismatch', { entryId: entry.id })
    await rm(download.stagedPath, { recursive: true, force: true }).catch(() => undefined)
    return refused(copy.main.marketplace.pluginLifecycle.thisExtensionChangedAfterYou, {
      issues: [{ path: 'source', message: copy.main.marketplace.pluginLifecycle.installedContentDoesNotMatch }],
    })
  }

  const harnesses = await resolveInstallHarnesses(input, services, previous)
  // Ownership is per dir AND per harness: a previous install owning "foo" in
  // .claude says nothing about a hand-authored .agents/skills/foo.
  const previousHarnessesByDir = new Map<string, Set<SkillHarness>>()
  for (const component of previous?.components ?? []) {
    const dir = componentDir(component)
    const owned = previousHarnessesByDir.get(dir) ?? new Set<SkillHarness>()
    for (const harness of component.harnesses ?? []) owned.add(harness)
    previousHarnessesByDir.set(dir, owned)
  }

  const backupRoot = join(dirname(services.receiptStorePath), `${entry.id}-claude-previous-${Date.now()}`)
  try {
    // Pre-flight: never silently clobber a skill dir this plugin does not own
    // (a hand-dropped custom skill or another pack sharing the name) — checked
    // per harness, so widening the harness set cannot skip the check.
    for (const dir of download.skillDirs) {
      for (const harness of harnesses) {
        if (previousHarnessesByDir.get(dir)?.has(harness)) continue
        const target = join(workspaceRoot, SKILL_HARNESS_DIR[harness], 'skills', dir)
        if (await pathExists(target)) {
          return refused(
            copy.main.marketplace.pluginLifecycle.aSkillFolderNamedAlready(dir, SKILL_HARNESS_DIR[harness]),
          )
        }
      }
    }

    const snapshot = await snapshotComponents(previous?.components ?? [], input, backupRoot)
    if (!snapshot.ok) {
      return refused(copy.main.marketplace.pluginLifecycle.couldNotSnapshotPreviousMarketplace(snapshot.message))
    }
    // A step after the first copy failed: what this install wrote goes, and
    // what the previous one had comes back. A failure of either is said too.
    // Awaited where it is returned: the `finally` below deletes the backups.
    const undo = async (
      message: string,
      installed: MarketplacePluginInstalledComponent[],
      written = installed,
    ): Promise<InstallFailure> => {
      const rollback = await removeComponents(entry.id, written, input)
      if (!rollback.ok)
        message = copy.main.marketplace.pluginLifecycle.rollbackAfterFailedMarketplace(message, rollback.message)
      const restored = await restoreSnapshot(snapshot.backups)
      if (!restored.ok)
        message = copy.main.marketplace.pluginLifecycle.restoreOfPreviousMarketplaceInstall(message, restored.message)
      return refused(message, { trust: 'unsigned', loadEligible: false, installed })
    }

    const components: MarketplacePluginInstalledComponent[] = []
    for (const dir of download.skillDirs) {
      // Count each harness BEFORE its copy starts so a mid-copy failure still
      // rolls back the partially written target — an untracked partial dir
      // would otherwise survive as an orphan the next install refuses over.
      const attempted: SkillHarness[] = []
      try {
        for (const harness of harnesses) {
          attempted.push(harness)
          const target = join(workspaceRoot, SKILL_HARNESS_DIR[harness], 'skills', dir)
          await mkdir(dirname(target), { recursive: true })
          await cp(join(download.stagedPath, 'skills', dir), target, { recursive: true, force: true })
        }
      } catch (error) {
        services.log?.('claude-plugin:copy-failed', { entryId: entry.id, skill: dir, message: errorMessage(error) })
        const partial: MarketplacePluginInstalledComponent = {
          kind: 'skills',
          id: dir,
          installedDirName: dir,
          harnesses: attempted,
          message: copy.main.marketplace.pluginLifecycle.partialCopyRolledBack,
        }
        return await undo(
          copy.main.marketplace.pluginLifecycle.couldNotCopyPluginSkill(dir, errorMessage(error)),
          components,
          [...components, partial],
        )
      }
      components.push({
        kind: 'skills',
        id: dir,
        installedDirName: dir,
        harnesses,
        message: copy.main.marketplace.pluginLifecycle.installedFor(harnesses.join(', ')),
      })
    }

    const receipt: MarketplacePluginInstallReceipt = {
      id: entry.id,
      displayName: entry.name,
      version: entry.latest,
      sourceUrl,
      classification: 'unsigned',
      installedAt: new Date().toISOString(),
      components,
    }

    // Stale = previous skill dirs the new install no longer ships, PLUS the
    // harness copies a still-shipped dir no longer targets (else a harness
    // change would strand untracked copies forever).
    const stale = (previous?.components ?? []).flatMap((component): MarketplacePluginInstalledComponent[] => {
      if (!download.skillDirs.includes(componentDir(component))) return [component]
      const dropped = (component.harnesses ?? []).filter((harness) => !harnesses.includes(harness))
      return dropped.length > 0 ? [{ ...component, harnesses: dropped }] : []
    })
    const removed = await removeComponents(entry.id, stale, input)
    if (!removed.ok) {
      return await undo(
        copy.main.marketplace.pluginLifecycle.couldNotRemovePreviousMarketplace(removed.message),
        components,
      )
    }

    store.plugins[receipt.id] = receipt
    try {
      await writeInstallStore(services.receiptStorePath, store)
    } catch (error) {
      return await undo(
        copy.main.marketplace.pluginLifecycle.couldNotWriteMarketplacePlugin(errorMessage(error)),
        components,
      )
    }

    services.log?.('claude-plugin:install-ok', {
      entryId: entry.id,
      skills: receipt.components.length,
      harnesses,
      updated,
    })
    const notices =
      download.metadataOnlySkills.length > 0
        ? [copy.main.marketplace.pluginLifecycle.skillsShipWithoutBundledContent(download.metadataOnlySkills)]
        : []
    return {
      ok: true,
      id: receipt.id,
      displayName: receipt.displayName,
      version: receipt.version,
      trust: 'unsigned',
      loadEligible: false,
      installed: receipt.components,
      ...(notices.length > 0 ? { notices } : {}),
      sourceUrl,
      classification: 'unsigned',
      updated,
    }
  } finally {
    await rm(download.stagedPath, { recursive: true, force: true }).catch(() => undefined)
    await rm(backupRoot, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function uninstallMarketplacePlugin(
  input: MarketplacePluginUninstallInput,
  services: MarketplacePluginLifecycleServices,
): Promise<MarketplacePluginUninstallResult> {
  const pluginId = input.pluginId?.trim()
  if (!pluginId) return { ok: false, message: copy.main.marketplace.pluginLifecycle.pluginIdIsRequired }

  const storeResult = await loadInstallStore(services.receiptStorePath)
  if (!storeResult.ok) return { ok: false, message: storeResult.message }
  const store = storeResult.store
  const receipt = store.plugins[pluginId]
  if (!receipt)
    return { ok: false, message: copy.main.marketplace.pluginLifecycle.marketplacePluginIsNotInstalled(pluginId) }

  const result = await removeComponents(receipt.id, receipt.components, input)
  if (!result.ok) return result

  delete store.plugins[pluginId]
  await writeInstallStore(services.receiptStorePath, store)
  return result
}

async function removeComponents(
  id: string,
  components: MarketplacePluginInstalledComponent[],
  input: Omit<MarketplacePluginUninstallInput, 'pluginId'>,
): Promise<MarketplacePluginUninstallResult> {
  const removed: MarketplacePluginInstalledComponent[] = []

  for (const component of [...components].reverse()) {
    try {
      await removeSkillComponent(component, input)
      removed.push(component)
    } catch (error) {
      return { ok: false, message: errorMessage(error), removed }
    }
  }

  return { ok: true, id, removed }
}

async function removeSkillComponent(
  component: MarketplacePluginInstalledComponent,
  input: Omit<MarketplacePluginUninstallInput, 'pluginId'>,
): Promise<void> {
  const workspaceRoot = input.workspaceRoot?.trim()
  if (!workspaceRoot) throw new Error(copy.main.marketplace.pluginLifecycle.workspaceRootIsRequiredTo2)
  const result = await uninstallSkill({
    workspaceRoot,
    dirName: componentDir(component),
    // The receipt names the harnesses the install wrote; without one, every
    // harness dir is swept rather than guessing which held a copy.
    harnesses: component.harnesses?.length
      ? knownSkillHarnesses(component.harnesses)
      : input.skillHarnesses?.length
        ? knownSkillHarnesses(input.skillHarnesses)
        : SKILL_PACK_HARNESSES,
  })
  // Already gone is the state uninstall wants, so an empty sweep is fine here;
  // only a real failure is one.
  if (!result.ok) throw new Error(result.message)
}

async function snapshotComponents(
  components: MarketplacePluginInstalledComponent[],
  input: MarketplacePluginLifecycleInstallInput,
  backupRoot: string,
): Promise<{ ok: true; backups: FilesystemComponentBackup[] } | { ok: false; message: string }> {
  try {
    const backups: FilesystemComponentBackup[] = []
    for (const originalPath of new Set(components.flatMap((component) => skillComponentPaths(component, input)))) {
      const backupPath = join(backupRoot, String(backups.length))
      const existed = await pathExists(originalPath)
      if (existed) {
        await mkdir(dirname(backupPath), { recursive: true })
        await cp(originalPath, backupPath, { recursive: true, force: true })
      }
      backups.push({ originalPath, backupPath, existed })
    }
    return { ok: true, backups }
  } catch (error) {
    return { ok: false, message: errorMessage(error) }
  }
}

async function restoreSnapshot(
  backups: FilesystemComponentBackup[],
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    for (const backup of [...backups].reverse()) {
      await rm(backup.originalPath, { recursive: true, force: true })
      if (!backup.existed) continue
      await mkdir(dirname(backup.originalPath), { recursive: true })
      await cp(backup.backupPath, backup.originalPath, { recursive: true, force: true })
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, message: errorMessage(error) }
  }
}

/** The skill folder an installed component is, in each harness that it names. */
function componentDir(component: MarketplacePluginInstalledComponent): string {
  return component.installedDirName ?? component.id
}

function skillComponentPaths(
  component: MarketplacePluginInstalledComponent,
  input: MarketplacePluginLifecycleInstallInput,
): string[] {
  const workspaceRoot = input.workspaceRoot?.trim()
  if (!workspaceRoot) return []
  // These paths are snapshotted and, on a failed update, removed and restored,
  // so a harness is only ever one of the app's own dirs.
  const harnesses = component.harnesses?.length
    ? knownSkillHarnesses(component.harnesses)
    : input.skillHarnesses?.length
      ? knownSkillHarnesses(input.skillHarnesses)
      : (['agents'] as SkillHarness[])
  return harnesses.map((harness) => join(workspaceRoot, SKILL_HARNESS_DIR[harness], 'skills', componentDir(component)))
}

function knownSkillHarnesses(harnesses: readonly string[]): SkillHarness[] {
  return SKILL_PACK_HARNESSES.filter((harness) => harnesses.includes(harness))
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (isMissingFileError(error)) return false
    throw error
  }
}

async function loadInstallStore(
  path: string,
): Promise<{ ok: true; store: MarketplacePluginInstallStore } | { ok: false; message: string }> {
  const empty: MarketplacePluginInstallStore = { schemaVersion: INSTALL_STORE_SCHEMA_VERSION, plugins: {} }
  try {
    return { ok: true, store: validateInstallStore(JSON.parse(await readFile(path, 'utf8'))) }
  } catch (error) {
    if (isMissingFileError(error)) return { ok: true, store: empty }
    return {
      ok: false,
      message: copy.main.marketplace.pluginLifecycle.marketplacePluginInstallReceiptStore(errorMessage(error)),
    }
  }
}

async function writeInstallStore(path: string, store: MarketplacePluginInstallStore): Promise<void> {
  validateInstallStore(store)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(store, null, 2)}\n`, 'utf8')
}

function validateInstallStore(value: unknown): MarketplacePluginInstallStore {
  if (!isRecord(value) || value.schemaVersion !== INSTALL_STORE_SCHEMA_VERSION || !isRecord(value.plugins)) {
    throw new Error(copy.main.marketplace.pluginLifecycle.schemaVersionMustBeAndPlugins(INSTALL_STORE_SCHEMA_VERSION))
  }
  const plugins: Record<string, MarketplacePluginInstallReceipt> = {}
  for (const [pluginId, receipt] of Object.entries(value.plugins)) {
    if (!isSafeIdentifier(pluginId))
      throw new Error(copy.main.marketplace.pluginLifecycle.pluginsPluginIdIsNot(pluginId))
    plugins[pluginId] = validateReceipt(receipt, `plugins.${pluginId}`)
  }
  return { schemaVersion: INSTALL_STORE_SCHEMA_VERSION, plugins }
}

function validateReceipt(value: unknown, path: string): MarketplacePluginInstallReceipt {
  if (!isRecord(value)) throw new Error(copy.main.marketplace.pluginLifecycle.receiptMustBeAnObject(path))
  if (!isSafeIdentifier(value.id)) throw new Error(copy.main.marketplace.pluginLifecycle.idIdIsRequiredAnd(path))
  if (typeof value.displayName !== 'string' || value.displayName.trim().length === 0) {
    throw new Error(copy.main.marketplace.pluginLifecycle.displayNameDisplayNameIsRequired(path))
  }
  const version = value.version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    throw new Error(copy.main.marketplace.pluginLifecycle.versionVersionMustBeA(path))
  }
  if (typeof value.sourceUrl !== 'string')
    throw new Error(copy.main.marketplace.pluginLifecycle.sourceUrlSourceUrlMustBeA(path))
  if (
    value.classification !== 'verified' &&
    value.classification !== 'community' &&
    value.classification !== 'unsigned'
  ) {
    throw new Error(copy.main.marketplace.pluginLifecycle.classificationClassificationMustBe(path))
  }
  if (typeof value.installedAt !== 'string' || value.installedAt.trim().length === 0) {
    throw new Error(copy.main.marketplace.pluginLifecycle.installedAtInstalledAtIsRequired(path))
  }
  if (!Array.isArray(value.components))
    throw new Error(copy.main.marketplace.pluginLifecycle.componentsComponentsMustBeAn(path))
  const receipt: MarketplacePluginInstallReceipt = {
    id: value.id,
    displayName: value.displayName,
    version,
    sourceUrl: value.sourceUrl,
    classification: value.classification,
    installedAt: value.installedAt,
    components: value.components.map((component, index) =>
      validateReceiptComponent(component, `${path}.components[${index}]`),
    ),
  }
  return receipt
}

function validateReceiptComponent(value: unknown, path: string): MarketplacePluginInstalledComponent {
  if (!isRecord(value)) throw new Error(copy.main.marketplace.pluginLifecycle.componentMustBeAnObject(path))
  if (typeof value.kind !== 'string' || !RECEIPT_COMPONENT_KINDS.has(value.kind)) {
    throw new Error(copy.main.marketplace.pluginLifecycle.kindUnsupportedComponentKind(path))
  }
  if (!isSafeIdentifier(value.id)) throw new Error(copy.main.marketplace.pluginLifecycle.idComponentIdMustBe(path))
  const component: MarketplacePluginInstalledComponent = {
    kind: value.kind as MarketplacePluginInstalledComponent['kind'],
    id: value.id,
    ...(typeof value.message === 'string' ? { message: value.message } : {}),
  }
  if (value.installedDirName !== undefined) {
    if (!isSafeIdentifier(value.installedDirName))
      throw new Error(copy.main.marketplace.pluginLifecycle.installedDirNameInstalledDirectory(path))
    component.installedDirName = value.installedDirName
  }
  if (value.harnesses !== undefined)
    component.harnesses = validateStringArray(
      value.harnesses,
      `${path}.harnesses`,
      isSafeIdentifier,
    ) as typeof component.harnesses
  return component
}

function validateStringArray(value: unknown, path: string, predicate: (entry: unknown) => entry is string): string[] {
  if (!Array.isArray(value)) throw new Error(copy.main.marketplace.pluginLifecycle.mustBeAnArray(path))
  return value.map((entry, index) => {
    if (!predicate(entry)) throw new Error(copy.main.marketplace.pluginLifecycle.valueMustBeASafe(path, index))
    return entry
  })
}

function isSafeIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    !value.includes('\0') &&
    !value.includes('/') &&
    !value.includes('\\') &&
    value !== '.' &&
    value !== '..'
  )
}

function isMissingFileError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === 'ENOENT'
}
