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

// The 'updates' tab folded into 'general' (its content now renders as a section
// on the General page). Map any legacy deep-link that named the old tab onto
// its new home so bookmarked/menu routes still land correctly.
//
// 'telemetry' was listed here too until 2026-09-08. It named a tab
// this app never shipped a route to — no menu item, no deep-link, no caller
// anywhere in the tree — so it aliased nothing to nothing.
export function resolveInitialSettingsTab(initialTab: string | null | undefined): string | null {
  if (initialTab === 'updates') return 'general'
  // The Mobile tab paired a phone through the hosted relay, which was removed
  // (owner ruling 2026-09-27). A phone pairs over the tailnet now, from Remote.
  if (initialTab === 'mobile') return 'remote'
  // Voice dictation was removed (2026-10-09). A persisted route to its tab, in
  // either the built-in or the module-section spelling, lands on General.
  if (initialTab === 'voice-dictation' || initialTab === moduleSectionTabId('voice-dictation')) return 'general'
  return initialTab ?? null
}

/** The section the Settings page shows for a request: the one it names, else General. */
export function settingsPageView(initialTab: string | null | undefined): string {
  return resolveInitialSettingsTab(initialTab) ?? 'general'
}
