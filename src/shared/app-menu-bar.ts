import { copy } from './copy'

// The application menu's top-level menus, named by an id that stays the same
// whatever their words say. The native menu carries each id, and the menu
// button that a window draws on Windows and Linux opens a menu by its id, so a
// change of wording cannot stop a menu from opening.
export const APP_MENU_BAR_IDS = ['file', 'edit', 'view', 'window', 'help'] as const

export type AppMenuBarId = (typeof APP_MENU_BAR_IDS)[number]

export function isAppMenuBarId(value: unknown): value is AppMenuBarId {
  return typeof value === 'string' && (APP_MENU_BAR_IDS as readonly string[]).includes(value)
}

/**
 * The command that View ▸ Layout sends for a template: this, then the
 * template's id. The window applies that template to the chat in front.
 */
export const APPLY_LAYOUT_TEMPLATE_MENU_COMMAND = 'layout.template.apply:'

/** What a top-level menu is called, in the menu bar and in the window's menu button alike. */
export function appMenuBarLabel(id: AppMenuBarId): string {
  return copy.main.appMenu[id]
}
