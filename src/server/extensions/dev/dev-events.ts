// What happened to each extension lately, one numbered event at a time, for
// `builddog-extension dev watch` to follow (`extension.dev.events`): the
// lines its worker and its frames printed, each reload and each change of
// status. Kept in memory per server, the newest few hundred per extension;
// the worker's log file keeps more.

export type ExtensionDevEventKind =
  /** A line its worker or one of its frames printed (`[worker]`, `[frame]`, `[studio]`). */
  | 'log'
  /** Studio read it again after an edit: its worker restarted and its frames redraw. */
  | 'reloaded'
  /** How it stands now: `running`, `waiting`, `errored`, `invalid` … with the reason. */
  | 'status'
  /** A development folder was registered or removed. */
  | 'loaded'
  | 'unloaded'

export type ExtensionDevEvent = {
  /** Numbered per server, rising: read the ones after the last you saw. */
  seq: number
  at: string
  /** Its install key. */
  key: string
  kind: ExtensionDevEventKind
  message: string
  /** For `log`: where it came from, and how loud. */
  source?: 'worker' | 'frame' | 'studio'
  level?: 'info' | 'warn' | 'error'
  /** For `status`: the state. */
  state?: string
}

const KEPT_PER_EXTENSION = 500

export type ExtensionDevEvents = {
  add(event: Omit<ExtensionDevEvent, 'seq' | 'at'>): ExtensionDevEvent
  /** Events after `after` (0: all kept), for one extension or every one, oldest first, at most `limit`. */
  since(after: number, key?: string, limit?: number): ExtensionDevEvent[]
  /** The newest number given out, 0 before any. */
  latest(): number
}

export function createExtensionDevEvents(now: () => Date = () => new Date()): ExtensionDevEvents {
  const byKey = new Map<string, ExtensionDevEvent[]>()
  let seq = 0
  return {
    add(input) {
      seq += 1
      const event: ExtensionDevEvent = { ...input, seq, at: now().toISOString() }
      const kept = byKey.get(input.key) ?? []
      kept.push(event)
      if (kept.length > KEPT_PER_EXTENSION) kept.splice(0, kept.length - KEPT_PER_EXTENSION)
      byKey.set(input.key, kept)
      return event
    },
    since(after, key, limit = 200) {
      const pool = key ? (byKey.get(key) ?? []) : [...byKey.values()].flat().sort((a, b) => a.seq - b.seq)
      return pool.filter((event) => event.seq > after).slice(0, Math.max(1, limit))
    },
    latest: () => seq,
  }
}

/** This server's events: one process holds one Studio's extensions. */
export const extensionDevEvents = createExtensionDevEvents()
