/**
 * The server's store for the model-written chat titles setting and the writing
 * style, which it owns.
 *
 * The window's own stored copy is used only to fill a store that was never set
 * (`known`), so an old copy cannot undo what the home machine sent. The server
 * titles a chat itself (`chat-titler.ts`), and the chats that most need it are
 * the ones started with no window watching: from a phone, a paired machine, a
 * schedule, or while the app runs in the background with every window closed.
 *
 * ABSENT READS AS ON, with the engine left to the first supported CLI that is
 * installed, which is exactly the renderer's own default
 * (`normalizeTextGenerationSettings`, shared so the two cannot drift). A file
 * that cannot be parsed has told us nothing, so it reads as absent too.
 */
import { normalizeTextGenerationSettings } from '../../shared/text-generation/contract'
import { createJsonFileSetting, type JsonFileSettingDeps } from '../json-file-setting'

export type TextGenerationSettingsStore = ReturnType<typeof createTextGenerationSettingsStore>

export const createTextGenerationSettingsStore = (deps: JsonFileSettingDeps) =>
  createJsonFileSetting(
    {
      fileName: 'text-generation.json',
      normalize: normalizeTextGenerationSettings,
      // not-copy: This entry goes only to the diagnostics log on disk, which no window shows.
      notSaved: {
        title: 'Chat title setting not saved',
        message:
          'The model-written chat titles setting could not be written to disk. It applies for this session but will not survive a restart.',
      },
    },
    deps,
  )
