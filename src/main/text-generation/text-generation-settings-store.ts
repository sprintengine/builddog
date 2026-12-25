/**
 * The server's store for the model-written chat titles setting and the writing
 * style, which it owns.
 *
 * A window follows it (`personSettings.held`) and sends what the person
 * chooses. The window's own stored copy is used only to fill a store that was
 * never set (`known`), so an old copy cannot undo what the home machine sent.
 * It is persisted under the data directory. The server titles a chat itself
 * (`chat-titler.ts`), and the chats that most need it are the ones started
 * with no window watching: from a phone, a paired machine, a schedule, or
 * while the app runs in the background with every window closed.
 *
 * ABSENT READS AS ON, with the engine left to the first supported CLI that is
 * installed, which is exactly the renderer's own default
 * (`normalizeTextGenerationSettings`, shared so the two cannot drift). A file
 * that cannot be parsed has told us nothing, so it reads as absent too.
 */
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { isRecord } from '../../shared/records'
import { normalizeTextGenerationSettings, type TextGenerationSettings } from '../../shared/text-generation/contract'
import { errorMessage } from '../../shared/errors'

const FILE_NAME = 'text-generation.json'

export type TextGenerationSettingsStoreDeps = {
  resolveUserDataDir: () => string
  logDiagnostic?: (input: { level: 'warning'; title: string; message: string; details?: string }) => void
}

export type TextGenerationSettingsStore = ReturnType<typeof createTextGenerationSettingsStore>

export function createTextGenerationSettingsStore(deps: TextGenerationSettingsStoreDeps) {
  let cached: TextGenerationSettings | null = null
  // A file that was read, or a setting that was made this run.
  let known = false
  const listeners = new Set<() => void>()

  function filePath(): string {
    return join(deps.resolveUserDataDir(), FILE_NAME)
  }

  // The normalizer checks every field's type itself, so anything shaped like
  // an object can be handed to it; anything else is nothing set.
  function read(value: unknown): TextGenerationSettings {
    return normalizeTextGenerationSettings(isRecord(value) ? (value as Partial<TextGenerationSettings>) : undefined)
  }

  return {
    /** The setting the titler reads for each chat it titles. Never throws. */
    get(): TextGenerationSettings {
      if (cached !== null) return cached
      try {
        cached = read(JSON.parse(readFileSync(filePath(), 'utf8')))
        known = true
      } catch {
        cached = read(undefined)
      }
      return cached
    },

    /** Whether the setting was ever made: read from the file, or set this run. */
    known(): boolean {
      this.get()
      return known
    },

    /** Take a setting. An unchanged value never rewrites the file, but the first one is always written. */
    set(value: unknown): void {
      const next = read(value)
      // `get()` first so the compare is against the persisted value on the
      // very first push of a session, not against an unread cache.
      const current = this.get()
      if (known && JSON.stringify(current) === JSON.stringify(next)) return
      known = true
      cached = next
      const target = filePath()
      const tmp = `${target}.tmp-${process.pid}`
      try {
        writeFileSync(tmp, `${JSON.stringify(next)}\n`, 'utf8')
        renameSync(tmp, target)
      } catch (error) {
        try {
          unlinkSync(tmp)
        } catch {
          // The temp file may never have been created; nothing to clean up.
        }
        // In memory it still applies, so the choice takes effect now; it just
        // will not survive a restart, which is what the warning says.
        // not-copy: This entry goes only to the diagnostics log on disk, which no window shows.
        deps.logDiagnostic?.({
          level: 'warning',
          title: 'Chat title setting not saved',
          message:
            'The model-written chat titles setting could not be written to disk. It applies for this session but will not survive a restart.',
          details: errorMessage(error),
        })
      }
      for (const listener of [...listeners]) listener()
    },

    /** Hear each change that a push makes. Returns the unsubscribe. */
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
