import type {
  LayoutTemplateSetting,
  LayoutTemplateSyncEntry,
} from '../../../packages/studio-protocol/src/agent-settings'
import { STUDIO_LAYOUT_TEMPLATES_SYNC_CAPABILITY } from '../../../packages/studio-protocol/src/handshake'
import { isSavedLayoutTemplateId, normalizeLayoutTemplateSetting } from '../../shared/layout-templates'
import {
  createSyncedRecords,
  type SyncedRecordKind,
  type SyncedRecordsPeers,
  type SyncedRecordsSettingsStore,
} from './synced-records'

// The chat layouts that the owner saved as templates, kept the same on all of
// the owner's desktops. They are the second kind of synced record
// (`synced-records.ts`): the launch settings keep them by id
// (`layoutTemplates`), and the owner's desktops trade them on
// `layoutTemplates.list` and `layoutTemplates.offer`. For each template the
// later change wins, and a delete is a change too, so a template deleted on
// one desktop is not brought back by an older edit from another.
//
// A template's id is the same on every desktop, since the desktop that saved
// it made it. Which template a device last picked stays that device's own,
// in its window's settings, and so does the layout that a schedule keeps.

/** The file in the data folder. */
const LAYOUT_TEMPLATE_SYNC_FILE = 'layout-template-sync.json'

export type LayoutTemplateSyncOptions = {
  /** BuildDog's data folder: where the times are kept. */
  dataDir: () => string
  settings: SyncedRecordsSettingsStore
  /** The paired machines; null where this BuildDog drives none. */
  peers?: () => SyncedRecordsPeers | null
  now?: () => number
  log?: (message: string) => void
}

export type LayoutTemplateSync = {
  /** Every template that is traded, deletes included, as the wire names it. */
  list(): Promise<LayoutTemplateSyncEntry[]>
  /** Take the entries that are later than the ones here; answers how many were taken. */
  take(entries: readonly LayoutTemplateSyncEntry[]): Promise<number>
  /** Read the templates of the owner's desktops (or one), and take what is later. */
  askPeers(connectionId?: string): Promise<void>
  /** Follow the launch settings and the mesh. */
  start(): void
  stop(): void
}

function sameTemplate(left: LayoutTemplateSetting | undefined, right: LayoutTemplateSetting | undefined): boolean {
  return left?.name === right?.name && JSON.stringify(left?.layout) === JSON.stringify(right?.layout)
}

const LAYOUT_TEMPLATES: SyncedRecordKind<LayoutTemplateSetting> = {
  // not-copy: only the diagnostic log names the records.
  logName: 'saved layout templates',
  commandPrefix: 'layout-templates',
  file: LAYOUT_TEMPLATE_SYNC_FILE,
  capability: STUDIO_LAYOUT_TEMPLATES_SYNC_CAPABILITY,
  records: (settings) => settings.layoutTemplates ?? {},
  patch: (changes) => ({ layoutTemplates: changes }),
  same: sameTemplate,
  // A template that this build cannot read is left for a later change, and is not taken as deleted.
  read: (value) => normalizeLayoutTemplateSetting(value) ?? undefined,
  traded: isSavedLayoutTemplateId,
  list: async (client) =>
    (await client.request('layoutTemplates.list', {})).entries.map(({ id, template, at }) => ({
      id,
      value: template,
      at,
    })),
  offer: (client, commandId, entries) =>
    client.request('layoutTemplates.offer', {
      commandId,
      entries: entries.map(({ id, value, at }) => ({ id, template: value, at })),
    }),
}

export function createLayoutTemplateSync(options: LayoutTemplateSyncOptions): LayoutTemplateSync {
  const records = createSyncedRecords(LAYOUT_TEMPLATES, options)
  return {
    list: async () => (await records.list()).map(({ id, value, at }) => ({ id, template: value, at })),
    take: (entries) => records.take(entries.map(({ id, template, at }) => ({ id, value: template, at }))),
    askPeers: records.askPeers,
    start: records.start,
    stop: records.stop,
  }
}
