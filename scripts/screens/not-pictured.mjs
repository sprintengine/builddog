// The parts of the app that no screen shows, each with the reason. A part that
// can be reached on a throwaway profile gets a screen instead of a line here.
// `npm run lint` refuses a line whose part has a screen or is gone.

const NO_MACHINE = 'It is there once another machine is connected, and the walk has one computer.'
const NO_COMPUTER =
  "It is on the page of a dog bot whose computer runs, and the walk's build cannot make that computer."
const NO_EDITOR =
  'It opens for a page or an editor that an extension adds, and the sample extension has only a panel and a page.'

export const NOT_PICTURED = {
  'component:WorkspacePaneColumn': 'The column that holds a pane: every pane screen shows it.',
  'component:SettingsPage': 'The page around the sections: every Settings screen shows it.',
  'component:BrowseStorefront':
    'Its dialog opens for a skills plugin in the signed index, and the index that we publish lists agent CLIs only.',
  'component:WorkspaceManager':
    'It draws only a dialog given to registerModalSurface, and nothing in the app calls that.',
  'component:MachineDiagnosticsDialog': NO_MACHINE,
  'menu:MachineRow': NO_MACHINE,
  'menu:MachineMarkPicker': NO_MACHINE,
  'menu:MachineScopePicker': NO_MACHINE,
  'menu:RemoteProjectPicker': NO_MACHINE,
  'menu:RemoteTailnetSettingsTab': 'Pairing waits for Tailscale, and the walk’s computer does not run it.',
  'menu:RemoteMcpSection': 'It lists clients that signed in over the tailnet, and the walk has no real one.',
  'menu:ContainerChip': 'It is drawn once a chat has a container, which takes minutes to make.',
  'menu:ResidentRoutines': NO_COMPUTER,
  'menu:ResidentView': NO_COMPUTER,
  'menu:EditorViewPicker': NO_EDITOR,
  'menu:ExtensionDoorPage': NO_EDITOR,
  'menu:BandActions': 'It is drawn for a kind of workspace with views of its own, and the app has none now.',
  'menu:TabPromptPeek': 'It shows the last prompt of an agent in a terminal, which the stand-in does not report.',
  'menu:TourMenu': 'It lists the tours of a diff, which an agent writes.',
  'menu:SubagentChatHost':
    'It folds the chats above a sub-agent that a sub-agent started, which the stand-ins do not do.',
  'menu:promptCacheNotice': 'It comes minutes after a long Claude chat was last used.',
  'menu:CatalogueSurface': 'It holds the sources that do not fit in the row, and the walk has too few of them.',
  'menu:LocalServersMenu': 'It lists servers that an agent started and left running, and the stand-ins start none.',
  'menu:PullRequestMark': 'It is on a chat whose branch has a pull request, which only a real forge can tell.',
  'pill:pr': 'It is on a chat whose branch has a pull request, which only a real forge can tell.',
  'pill:running': 'It counts what an agent left running, and the stand-ins start nothing.',
  'pill:workflow': 'It follows a workflow that Claude Code runs, which the stand-in does not do.',
}
