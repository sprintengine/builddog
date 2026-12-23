import type { LayoutTemplateSetting, LayoutTemplateSettings } from '../../packages/studio-protocol/src/agent-settings'
import { parseStudioChatLayout } from '../../packages/studio-protocol/src/chat-layout'

// The chat layouts that the owner saved as templates, as the launch settings
// keep them (`AgentLaunchSettings.layoutTemplates`): by id, each with its name
// and its layout. The owner's desktops keep them the same through the home
// machine (`server/home-machine/items.ts`).

// A saved template's id, as `nanoid` makes them. The templates that ship with
// the app use words, so an id from settings can never take the place of one.
const SAVED_LAYOUT_TEMPLATE_ID = /^[A-Za-z0-9_-]{1,64}$/u
const MAX_LAYOUT_TEMPLATE_NAME_LENGTH = 80

/** Whether an id can be a saved template's. */
export function isSavedLayoutTemplateId(value: unknown): value is string {
  return typeof value === 'string' && SAVED_LAYOUT_TEMPLATE_ID.test(value)
}

/** A template's name as it is kept: trimmed and not too long, or null for none. */
export function normalizeLayoutTemplateName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.trim().slice(0, MAX_LAYOUT_TEMPLATE_NAME_LENGTH).trim()
  return name.length > 0 ? name : null
}

/** One saved template, read with care: null when it has no name or no layout that reads. */
export function normalizeLayoutTemplateSetting(value: unknown): LayoutTemplateSetting | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const name = normalizeLayoutTemplateName(raw.name)
  const layout = parseStudioChatLayout(raw.layout)
  return name && layout ? { name, layout } : null
}

/**
 * The saved templates, keeping only the well-formed ones. There is no limit to
 * how many: a template that a desktop took from another is never dropped when
 * the settings are read again.
 */
export function normalizeLayoutTemplateSettings(value: unknown): LayoutTemplateSettings {
  const templates: LayoutTemplateSettings = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return templates
  for (const [id, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!isSavedLayoutTemplateId(id)) continue
    const template = normalizeLayoutTemplateSetting(entry)
    if (template) templates[id] = template
  }
  return templates
}
