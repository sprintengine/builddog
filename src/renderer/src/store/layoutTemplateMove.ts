import type { AgentLaunchSettingsPatch } from '../../../shared/launch-settings'
import type { ChatLayoutTemplate } from '../../../shared/workspace'
import { normalizeLayoutTemplates } from './slices/settingsSlice'

// Saved layout templates used to be kept in each window's own settings. They
// are now main's (`AgentLaunchSettings.layoutTemplates`), so that the owner's
// desktops can keep them the same. A window that reads settings from before
// that moves their templates to main once.
//
// The window stops writing them to its settings at once, so they are first
// set aside under a key of their own. They are moved from there to main, and
// the key is removed only when main has kept them on disk, so a window that
// closes, or a main that cannot be reached, loses none of them.

/** Where a window sets its templates aside until main has them. */
export const LAYOUT_TEMPLATES_TO_MOVE_KEY = 'builddog-layout-templates-to-move'

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>

function setAside(storage: Storage): ChatLayoutTemplate[] {
  try {
    return normalizeLayoutTemplates(JSON.parse(storage.getItem(LAYOUT_TEMPLATES_TO_MOVE_KEY) ?? '[]'))
  } catch {
    return []
  }
}

/**
 * Sets aside the saved templates that a settings envelope from before the
 * move holds (`raw`, as a window kept it), beside any that are set aside
 * already. Answers the envelope to keep in its place, without them, so they
 * are set aside once. It is `raw` itself when there are none, or when they
 * could not be set aside.
 */
export function setAsideLayoutTemplates(raw: string, storage: Storage): string {
  let envelope: { state?: { appSettings?: Record<string, unknown> } }
  try {
    envelope = JSON.parse(raw) as typeof envelope
  } catch {
    return raw
  }
  const appSettings = envelope?.state?.appSettings
  if (!appSettings || typeof appSettings !== 'object' || !('layoutTemplates' in appSettings)) return raw
  const templates = normalizeLayoutTemplates(appSettings.layoutTemplates)
  if (templates.length === 0) return raw
  try {
    storage.setItem(
      LAYOUT_TEMPLATES_TO_MOVE_KEY,
      JSON.stringify(normalizeLayoutTemplates([...setAside(storage), ...templates])),
    )
  } catch {
    // A window that cannot write its storage keeps them where they are, for the next start.
    return raw
  }
  const { layoutTemplates: _moved, ...rest } = appSettings
  return JSON.stringify({ ...envelope, state: { ...envelope.state, appSettings: rest } })
}

/**
 * Moves the templates that are set aside to main, each one that main does not
 * have by its id. `held` is what main has, read once main's settings are in
 * this window. The ones set aside are forgotten once main has kept them.
 */
export async function moveLayoutTemplatesToMain(options: {
  storage: Storage
  held: () => readonly ChatLayoutTemplate[]
  update: (patch: AgentLaunchSettingsPatch) => Promise<boolean>
}): Promise<void> {
  const templates = setAside(options.storage)
  if (templates.length === 0) return
  const held = new Set(options.held().map((template) => template.id))
  const missing = templates.filter((template) => !held.has(template.id))
  const kept =
    missing.length === 0 ||
    (await options.update({
      layoutTemplates: Object.fromEntries(missing.map(({ id, name, layout }) => [id, { name, layout }])),
    }))
  if (!kept) return
  try {
    options.storage.removeItem(LAYOUT_TEMPLATES_TO_MOVE_KEY)
  } catch {
    // Left for the next start, which finds main has them and removes it then.
  }
}
