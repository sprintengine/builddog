/**
 * One group of settings that the server keeps in its own small JSON file under
 * the data directory, read synchronously and written whole on change. An on/off
 * setting alone is `boolean-file-setting.ts`.
 *
 * A window follows it (`personSettings.held`) and sends what the person
 * chooses. An absent or unreadable file reads as the defaults, but the defaults
 * are not the person's choice, so `known` tells the two apart.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { writeFileAtomicSync } from '../server/platform/atomic-file'
import { errorMessage } from '../shared/errors'
import { isRecord } from '../shared/records'

export type JsonFileSettingDeps = {
  resolveUserDataDir: () => string
  logDiagnostic?: (input: { level: 'warning'; title: string; message: string; details?: string }) => void
}

export type JsonFileSettingSpec<T> = {
  fileName: string
  /** Checks each field itself, and fills what is missing with the defaults. */
  normalize: (value: Partial<T> | undefined) => T
  /** The warning logged when a change cannot be written; it still applies for the session. */
  notSaved: { title: string; message: string }
}

export function createJsonFileSetting<T>(spec: JsonFileSettingSpec<T>, deps: JsonFileSettingDeps) {
  let cached: T | null = null
  // A file that was read, or a setting that was made this run.
  let known = false
  const listeners = new Set<() => void>()

  const filePath = (): string => join(deps.resolveUserDataDir(), spec.fileName)
  const read = (value: unknown): T => spec.normalize(isRecord(value) ? (value as Partial<T>) : undefined)

  function get(): T {
    if (cached !== null) return cached
    try {
      cached = read(JSON.parse(readFileSync(filePath(), 'utf8')))
      known = true
    } catch {
      cached = read(undefined)
    }
    return cached
  }

  return {
    /** The current settings. Never throws. */
    get,

    /** Whether the settings are the person's: read from the file, or set this run. */
    known(): boolean {
      get()
      return known
    },

    /**
     * Take the settings. Once they are known, an unchanged value never rewrites
     * the file or tells anyone. The first one is news even at the defaults: it
     * is the first that anyone hears of the person's choice.
     */
    set(value: unknown): void {
      const next = read(value)
      const current = get()
      if (known && JSON.stringify(current) === JSON.stringify(next)) return
      known = true
      cached = next
      try {
        writeFileAtomicSync(filePath(), `${JSON.stringify(next)}\n`)
      } catch (error) {
        // In memory it still applies, so the choice takes effect now; it just
        // will not survive a restart, which is what the warning says.
        deps.logDiagnostic?.({ level: 'warning', ...spec.notSaved, details: errorMessage(error) })
      }
      for (const listener of [...listeners]) listener()
    },

    /** Hear each change. Returns the unsubscribe. */
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
