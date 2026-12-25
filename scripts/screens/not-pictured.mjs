// The parts of the app that no screen shows, each with the reason. A part that
// can be reached on a throwaway profile gets a screen instead of a line here.
// `npm run lint` refuses a line whose part has a screen or is gone.

export const NOT_PICTURED = {
  'component:WorkspacePaneColumn': 'The column that holds a pane: every pane screen shows it.',
  'component:SettingsPage': 'The page around the sections: every Settings screen shows it.',
  'component:ToastHost': 'Toasts come when they like, so the walk dismisses them before each picture.',
  'component:FolderBrowserDialog': 'Only the web client draws it, and the walk drives the desktop app.',
  'component:BrowseStorefront':
    'Its dialog opens for a skills plugin in the signed index, and the index that we publish lists agent CLIs only.',
  'component:WorkspaceManager':
    'It draws only a dialog given to registerModalSurface, and nothing in the app calls that.',
}
