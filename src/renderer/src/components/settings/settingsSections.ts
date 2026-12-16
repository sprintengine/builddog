// Which section of the Settings page a request names, kept apart from the page
// itself so the window's shell can read it without loading Settings: the
// section is the page's place in the window's history (owner, 2026-12-03: Back
// returns to where you were).

// Contributed sections carry a prefix, so their ids can never collide with
// (or spoof) a built-in section's id.
export const MODULE_SECTION_TAB_PREFIX = 'module-section:'

export function moduleSectionTabId(sectionId: string): string {
  return `${MODULE_SECTION_TAB_PREFIX}${sectionId}`
}

// The pages that a section which no longer exists folded into. Settings was
// regrouped into clearer pages (owner, 2026-12-13): Settled chats became a part
// of Chats, Version control and Ticket trackers became Git and issues, and the
// Log became a part of Advanced. A toast, a menu, an extension or the window's
// history can still name an old id, so each one lands on its new page.
const FOLDED_SECTIONS: Readonly<Record<string, { page: string; part?: string }>> = {
  'settled-chats': { page: 'chats', part: 'settled-chats' },
  github: { page: 'git' },
  trackers: { page: 'git', part: 'trackers' },
  log: { page: 'advanced', part: 'log' },
  // The Updates tab folded into General long before.
  updates: { page: 'general' },
  // The Mobile tab paired a phone through the hosted relay, which was removed
  // (owner ruling 2026-09-27). A phone pairs over the tailnet now, from Remote.
  mobile: { page: 'remote' },
  // Voice dictation was removed (2026-10-09) and came back as Dictation
  // (2026-12-16). A persisted route to its old tab, in either the built-in or
  // the module-section spelling, lands on the new page.
  'voice-dictation': { page: 'dictation' },
  [moduleSectionTabId('voice-dictation')]: { page: 'dictation' },
}

/** The page that a request names, with an old section's id mapped onto the page it folded into. */
export function resolveInitialSettingsTab(initialTab: string | null | undefined): string | null {
  if (!initialTab) return null
  return FOLDED_SECTIONS[initialTab]?.page ?? initialTab
}

/**
 * The part of its new page that an old section became, which the page scrolls
 * to: a toast's "Open the log" should show the log, not the top of Advanced.
 * Null for a request that names a page.
 */
export function settingsPagePart(initialTab: string | null | undefined): string | null {
  if (!initialTab) return null
  return FOLDED_SECTIONS[initialTab]?.part ?? null
}

/** The element id of a part of a page, which `settingsPagePart` names. */
export function settingsPagePartId(part: string): string {
  return `settings-part-${part}`
}

/** The section the Settings page shows for a request: the one it names, else General. */
export function settingsPageView(initialTab: string | null | undefined): string {
  return resolveInitialSettingsTab(initialTab) ?? 'general'
}
