// Pure settings-routing constants, kept free of any component imports so callers
// (first-run onboarding, the store) can reference them without
// pulling the lazy SettingsPanel/Browse component graph into their bundle.

// The settings-overlay `initialTab` value that opens the Extensions catalogue
// on its Plugins view, because Extensions is a catalogue page and not a
// Settings tab.
export const EXTENSIONS_BROWSE_DEEPLINK = 'extensions:browse'

// The Settings tab that lists every module with its on/off switch. A module
// that is installed but turned off is a toggle away, not an install, so the
// absence surfaces route there rather than to the marketplace grid.
export const MODULES_SETTINGS_TAB = 'modules'

// True when a settings-overlay `initialTab` names the Extensions catalogue,
// which callers route to that page rather than a Settings tab.
export function isConnectorsFoldedSettingsTab(initialTab: string | null | undefined): boolean {
  return initialTab === EXTENSIONS_BROWSE_DEEPLINK
}
