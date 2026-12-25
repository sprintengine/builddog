import type { BrowserCaptureInput } from '../../../../../../shared/browser'
import { errorMessage } from '../../../../../../shared/errors'
import { paneSpellingOf } from '../../../../../../shared/machine-spelling'
import { filesApi } from '../../../../studio/files'

/** Where a capture was saved, as the machine that holds it spells the path. */
export type SavedCapture = { ok: true; path: string } | { ok: false; message: string }

/**
 * Save a picture of the page with the project's other captures, on the machine
 * that the chat runs on, so that its agent can open it. Main writes it for a
 * chat on this computer. Another machine's server is handed the picture, and
 * answers with a path that its agent is told as that machine spells it.
 */
export async function saveBrowserCapture(
  input: BrowserCaptureInput,
  route: string | null,
  folderPath: string | null,
): Promise<SavedCapture> {
  if (!route || !folderPath) return window.api.browserCapture(input)
  const taken = await window.api.browserCaptureImage(input)
  if (!taken.ok) return taken
  try {
    const path = await filesApi.saveCapture(folderPath, { name: taken.name, dataBase64: taken.dataBase64 })
    return { ok: true, path: paneSpellingOf(route)?.toMachine(path) ?? path }
  } catch (error) {
    return { ok: false, message: errorMessage(error) }
  }
}
