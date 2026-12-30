/**
 * The server's store for Settings ▸ Settled chats, which it owns: whether a
 * merge settles a chat, whether an open pull request keeps one from the idle rule, and how
 * many quiet days settle one. The rest sweep reads it
 * (`automation/workspace-settlement-sweep.ts`), with or without a window open.
 *
 * Absent or unreadable reads as the renderer's own defaults
 * (`normalizeSettledChatsSettings`, shared so the two cannot drift): merges
 * settle, an open pull request keeps a chat, three quiet days. But a default
 * read is not the person's choice, and the sweep acts on the choice: until a
 * file was read or a window pushed this run (`known`), the sweep waits rather
 * than settle chats on settings the person may have changed.
 */
import { copy } from '../shared/copy'
import { normalizeSettledChatsSettings } from '../shared/workspace-settlement'
import { createJsonFileSetting, type JsonFileSettingDeps } from './json-file-setting'

export const createSettledChatsSettingsStore = (deps: JsonFileSettingDeps) =>
  createJsonFileSetting(
    {
      fileName: 'settled-chats.json',
      normalize: normalizeSettledChatsSettings,
      notSaved: {
        title: copy.main.settledChatsSettingsStore.settledChatsSettingsNotSaved,
        message: copy.main.settledChatsSettingsStore.theSettledChatsSettingsCould,
      },
    },
    deps,
  )
