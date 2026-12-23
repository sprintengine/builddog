/**
 * Keeps `appSettings.textGeneration` the same as the window's Studio holds it
 * (`heldSettingSync.ts`).
 *
 * A chat is titled by the process that runs it, from the chat's own events,
 * so a chat a phone starts while no window is open or in front still gets a
 * model-written title (`main/text-generation/chat-titler.ts`). That process
 * cannot ask a window for the setting, so the Studio is the one that keeps it.
 *
 * Mounted once from `WorkspaceManager`, next to the background-mode sync.
 */
import { normalizeTextGenerationSettings } from '../../../shared/text-generation/contract'
import { agentSettingsApi, windowHasStudio } from '../studio/agentSettings'
import { windowStudioIsAnotherMachine } from '../studio/windowStudioClient'
import { followHeldSetting } from './heldSettingSync'

export function initTextGenerationSettingsSync(): () => void {
  if (!windowHasStudio()) return () => undefined
  // The desktop window's alone: a web tab keeps settings of its own.
  if (windowStudioIsAnotherMachine(window.api)) return () => undefined
  return followHeldSetting({
    held: (from) => from.textGeneration && normalizeTextGenerationSettings(from.textGeneration),
    read: (settings) => normalizeTextGenerationSettings(settings.textGeneration),
    write: (settings, value) => {
      settings.textGeneration = value
    },
    send: (value) => agentSettingsApi.setTextGenerationSettings(value),
  })
}
