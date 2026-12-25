import { createHash } from 'node:crypto'

import type {
  AgentLaunchSettings,
  AgentLaunchSettingsPatch,
  LayoutTemplateSetting,
  MachineMarkSetting,
} from '../../../packages/studio-protocol/src/agent-settings'
import type { HomeMachineContent, HomeMachineGroup } from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import { isSavedLayoutTemplateId, normalizeLayoutTemplateSetting } from '../../shared/layout-templates'
import { LOCAL_MACHINE_MARK_ID, normalizeMachineMarkSetting } from '../../shared/machine-identity'
import {
  isPersonPreference,
  readPersonPreferences,
  writePersonPreferences,
  type PreferenceSources,
} from '../../shared/person-preferences'
import { stableJson } from '../../shared/stable-json'
import type { SettledChatsSettings } from '../../shared/workspace-settlement'
import type { TextGenerationSettings } from '../../shared/text-generation/contract'
import { partOf, SYNC_RUNTIMES, syncedFolder, type SyncRuntime } from '../agent-sync/runtime-setups'
import {
  applySetupFiles,
  createSetupFileCache,
  isUnder,
  readSetup,
  setupChecksum,
  type SetupFileCache,
} from '../agent-sync/setup-files'
import type { AgentConfigContext } from '../platform/agent-config-dirs'
import { errorMessage } from '../../shared/errors'

// What this machine has of everything that the home machine syncs, item by
// item, and how an item that arrives is put in place
// (docs/design/home-machine.md). The rest of the home machine knows an item
// only by its id, its checksum and its content.
//
// A machine's list says which groups of items it covers. What it does not
// cover is left alone on both sides, so a machine that stops covering a part
// (its agents use the person's own global folders, or a setup grew past the
// limits) never looks as if it had deleted that part.
//
// This machine keeps its own name under `local`. Between desktops it goes by
// its short name on the tailnet (`tailnet:<name>`), which is what the others
// know it by. The OS host name is not used, because two computers can share
// one. Until the tailnet has said this machine's name, no name is synced.
// Only paired machines and SSH machines are, since a WSL distribution's id
// names a different machine on each Windows desktop.

const NAMES = 'name/'
const LAYOUTS = 'layout/'
const PREFERENCES = 'preference/'
const setupPrefix = (entry: SyncRuntime): string => `setup/${entry.runtime}/`

/** One item as this machine has it. */
export type Item = { checksum: string; bytes: number; content(): HomeMachineContent }

export type ItemSnapshot = { groups: HomeMachineGroup[]; items: Map<string, Item> }

/** The stores that the settings are in. */
export type ItemStores = {
  launch: {
    get(): AgentLaunchSettings
    update(patch: AgentLaunchSettingsPatch, actor: 'system'): { persisted: Promise<boolean> }
  }
  textGeneration: { get(): TextGenerationSettings; set(value: TextGenerationSettings): void }
  settledChats: { get(): SettledChatsSettings; set(value: SettledChatsSettings): void }
  usageLimitResumes: {
    /** Settles once the switch has been read. */
    ready: Promise<unknown>
    getAuto(): boolean
    setAuto(enabled: boolean): void
  }
}

export type MachineItemsOptions = {
  stores: ItemStores
  /** This machine's user and system. */
  context: () => AgentConfigContext
  /** This machine's short name on the tailnet, or null while that is not known. */
  tailnetName: () => Promise<string | null>
}

export type MachineItems = {
  /** What this machine has now. `settings` leaves the setups' files out, and reads no disk. */
  snapshot(only?: 'settings'): Promise<ItemSnapshot>
  /**
   * Put items in place, where null content removes one. An item that cannot be
   * written stops none of the others, and neither does one whose file name is
   * taken here in other letter case. `listed` is what this machine has now.
   * Answers why each one that failed did.
   */
  apply(
    changes: ReadonlyMap<string, HomeMachineContent | null>,
    fromHome: string,
    listed: ItemSnapshot,
  ): Promise<Map<string, string>>
}

/** Whether an item is in one of the groups that a machine covers, and not kept apart there. */
export function covers(groups: readonly HomeMachineGroup[], id: string): boolean {
  const group = groups.find((each) => id.startsWith(each.prefix))
  return Boolean(group && !group.tooLarge && !isUnder(id.slice(group.prefix.length), group.apart ?? []))
}

/** Whether this build knows what an item is, and syncs it. */
export function isKnownItem(id: string): boolean {
  if (id.startsWith(LAYOUTS)) return isSavedLayoutTemplateId(id.slice(LAYOUTS.length))
  if (id.startsWith(PREFERENCES)) return isPersonPreference(id.slice(PREFERENCES.length))
  if (id.startsWith(NAMES)) return isTradedName(id.slice(NAMES.length))
  const file = setupFileOf(id)
  return file !== null && partOf(file.entry, file.path) !== null
}

const isTradedName = (machine: string): boolean => /^(?:tailnet|ssh):./u.test(machine)

/** The runtime and the path that a setup's item names, or null for any other item. */
export function setupFileOf(id: string): { entry: SyncRuntime; path: string } | null {
  const entry = SYNC_RUNTIMES.find((each) => id.startsWith(setupPrefix(each)))
  return entry ? { entry, path: id.slice(setupPrefix(entry).length) } : null
}

/** The words that a person knows an item by. `content` is what one of the machines holds for it. */
export function itemName(id: string, content?: HomeMachineContent | null): string {
  const words = copy.server.homeMachine
  const value = content && 'value' in content ? (content.value as { name?: unknown } | null) : null
  const given = typeof value?.name === 'string' ? value.name : null
  if (id.startsWith(NAMES)) return words.machineName(given ?? id.slice(NAMES.length).replace(/^[a-z]+:/u, ''))
  if (id.startsWith(LAYOUTS)) return given ? words.layoutName(given) : words.savedLayout
  if (id.startsWith(PREFERENCES)) return words.preferences[id.slice(PREFERENCES.length).split('/')[0]!] ?? id
  const file = setupFileOf(id)
  return file ? `${file.entry.folder}/${file.path}` : id
}

/**
 * The setup files among `changes` that would land on another file of this
 * machine's, and why. `Review.md` and `review.md` are two items, and one file
 * on the disk of most Macs and Windows PCs, where one would silently write
 * over the other. A file that this machine lists under that very name is its
 * own, and one that these changes remove is out of the way.
 */
function nameClashes(
  changes: ReadonlyMap<string, HomeMachineContent | null>,
  listed: ItemSnapshot,
): Map<string, string> {
  const clashes = new Map<string, string>()
  const taken = new Map<string, string>()
  for (const id of listed.items.keys()) if (setupFileOf(id) && changes.get(id) !== null) taken.set(id.toLowerCase(), id)
  for (const [id, content] of changes) {
    if (content === null || !setupFileOf(id) || listed.items.has(id)) continue
    const other = taken.get(id.toLowerCase())
    if (other) clashes.set(id, copy.server.homeMachine.sameNameInOtherCase(itemName(id), itemName(other)))
    else taken.set(id.toLowerCase(), id)
  }
  return clashes
}

function valueItem(value: unknown): Item {
  const json = stableJson(value)
  return {
    checksum: createHash('sha256').update(json).digest('hex'),
    bytes: Buffer.byteLength(json),
    content: () => ({ value }),
  }
}

export function createMachineItems(options: MachineItemsOptions): MachineItems {
  const { stores } = options
  /** What the last read of each runtime's setup kept, so that an unchanged file is not read again. */
  const caches = new Map<string, SetupFileCache>()
  let ownWireName: string | null = null
  async function ownName(): Promise<string | null> {
    if (ownWireName) return ownWireName
    const name = await options.tailnetName().catch(() => null)
    if (name) ownWireName = `tailnet:${name}`
    return ownWireName
  }

  async function sources(): Promise<PreferenceSources> {
    await stores.usageLimitResumes.ready.catch(() => undefined)
    return {
      launch: stores.launch.get(),
      textGeneration: stores.textGeneration.get(),
      settledChats: stores.settledChats.get(),
      usageLimitAutoResume: stores.usageLimitResumes.getAuto(),
    }
  }

  async function readSettings(into: ItemSnapshot): Promise<void> {
    const read = await sources()
    const self = await ownName()
    if (self) {
      into.groups.push({ prefix: NAMES })
      for (const [id, mark] of Object.entries(read.launch.machineMarks)) {
        // A mark that is kept here under this machine's own tailnet name would say it twice.
        const wire = id === LOCAL_MACHINE_MARK_ID ? self : id === self ? null : id
        if (wire && isTradedName(wire)) into.items.set(NAMES + wire, valueItem(mark))
      }
    }
    into.groups.push({ prefix: LAYOUTS }, { prefix: PREFERENCES })
    for (const [id, template] of Object.entries(read.launch.layoutTemplates ?? {}))
      if (isSavedLayoutTemplateId(id)) into.items.set(LAYOUTS + id, valueItem(template))
    for (const [field, value] of readPersonPreferences(read)) into.items.set(PREFERENCES + field, valueItem(value))
  }

  async function readSetups(into: ItemSnapshot): Promise<void> {
    const context = options.context()
    for (const entry of SYNC_RUNTIMES) {
      const root = syncedFolder(entry, context)
      if (!root) continue
      let cache = caches.get(root)
      if (!cache) caches.set(root, (cache = createSetupFileCache()))
      const read = await readSetup(entry, root, context.platform, { cache })
      const prefix = setupPrefix(entry)
      if (!read.ok) {
        into.groups.push({ prefix, tooLarge: true })
        continue
      }
      const apart = [...read.links, ...[...read.ownSkills].map((name) => `skills/${name}`)]
      into.groups.push({ prefix, ...(apart.length > 0 ? { apart } : {}) })
      for (const file of read.files)
        into.items.set(prefix + file.path, {
          checksum: setupChecksum([file], context.home),
          bytes: file.bytes.length,
          content: () => ({
            data: file.bytes.toString('base64'),
            ...(file.executable ? { executable: true as const } : {}),
          }),
        })
    }
  }

  async function applySettings(
    changes: ReadonlyMap<string, HomeMachineContent | null>,
    failed: Map<string, string>,
  ): Promise<void> {
    const marks: Record<string, MachineMarkSetting | null> = {}
    const templates: Record<string, LayoutTemplateSetting | null> = {}
    const preferences = new Map<string, unknown>()
    const self = await ownName()
    for (const [id, content] of changes) {
      const value = content && 'value' in content ? content.value : null
      if (id.startsWith(PREFERENCES)) {
        preferences.set(id.slice(PREFERENCES.length), value)
        continue
      }
      const read = id.startsWith(NAMES) ? normalizeMachineMarkSetting(value) : normalizeLayoutTemplateSetting(value)
      // Content that this build cannot read, as a newer one may send, must not pass for a delete.
      if (content && !read) {
        failed.set(id, copy.server.homeMachine.notUnderstood)
        continue
      }
      if (id.startsWith(LAYOUTS)) templates[id.slice(LAYOUTS.length)] = read as LayoutTemplateSetting | null
      else {
        const wire = id.slice(NAMES.length)
        marks[wire === self ? LOCAL_MACHINE_MARK_ID : wire] = read as MachineMarkSetting | null
      }
    }
    const writes = writePersonPreferences(await sources(), preferences)
    const { persisted } = stores.launch.update(
      { ...writes.launch, machineMarks: marks, layoutTemplates: templates },
      'system',
    )
    if (writes.textGeneration) stores.textGeneration.set(writes.textGeneration)
    if (writes.settledChats) stores.settledChats.set(writes.settledChats)
    if (writes.usageLimitAutoResume !== undefined) stores.usageLimitResumes.setAuto(writes.usageLimitAutoResume)
    // Settings that are only in memory are gone after a restart, when the old ones would look like an edit.
    if (!(await persisted))
      for (const id of changes.keys()) if (!failed.has(id)) failed.set(id, copy.server.homeMachine.notSaved)
  }

  return {
    async snapshot(only) {
      const read: ItemSnapshot = { groups: [], items: new Map() }
      if (only !== 'settings') await readSetups(read)
      await readSettings(read)
      return read
    },
    async apply(changes, fromHome, listed) {
      const failed = nameClashes(changes, listed)
      const context = options.context()
      const settings = new Map<string, HomeMachineContent | null>()
      const setups = new Map<SyncRuntime, Map<string, { data: string; executable?: boolean } | null>>()
      for (const [id, content] of changes) {
        if (!isKnownItem(id) || failed.has(id)) continue
        const file = setupFileOf(id)
        if (!file) settings.set(id, content)
        else if (content === null || 'data' in content)
          setups.set(file.entry, (setups.get(file.entry) ?? new Map()).set(file.path, content))
      }
      for (const [entry, files] of setups) {
        const root = syncedFolder(entry, context)
        if (!root) continue
        const failures = await applySetupFiles({ entry, root, context, from: fromHome, files }).catch(
          (error: unknown) => new Map([...files.keys()].map((path) => [path, errorMessage(error)])),
        )
        for (const [path, message] of failures) failed.set(setupPrefix(entry) + path, message)
      }
      if (settings.size > 0) await applySettings(settings, failed)
      return failed
    },
  }
}
