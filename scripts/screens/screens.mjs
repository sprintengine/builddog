// Every screen that a run captures, in the order that the gallery shows them.
// The screens themselves are in screens/, a file for each part of the app.
//
// A screen is a name, a group, the steps that bring the window to it from
// anywhere, and what it covers. `covers` names the Settings sections, setup
// steps, pane kinds, pages, windows and dialogs that the screen shows.
// `npm run lint` fails while the app has one of those that no screen covers
// (coverage.mjs), so a new screen of the app comes with a screen here.
//
// - `run(ui)` starts from wherever the last screen left the window, so its
//   steps begin by going somewhere: `ui.home()`, `ui.newChat()`,
//   `ui.openChat(key)` or `ui.settings(id)`. The chats are the ones that
//   seed.mjs made. When the screen is a window of its own, `run` returns that
//   window (`ui.openWindow`), and the run closes it afterwards.
// - A step that does not happen fails the screen. End `run` by waiting for
//   something that only this screen shows, so that a picture of the wrong
//   thing cannot pass.
// - `after(ui)` puts back what the steps changed. Escape is pressed after
//   every screen anyway, so a menu or a dialog needs no `after`.
// - `needs: 'docker'` skips a screen when Docker is not running, and
//   `needs: 'ssh'` when the machine has no ssh.

import chat from './screens/chat.mjs'
import extensions from './screens/extensions.mjs'
import git from './screens/git.mjs'
import newChat from './screens/new-chat.mjs'
import pages from './screens/pages.mjs'
import palette from './screens/palette.mjs'
import pane from './screens/pane.mjs'
import settings from './screens/settings.mjs'
import sidebar from './screens/sidebar.mjs'
import windows from './screens/windows.mjs'

export const SCREENS = [
  ...newChat,
  ...chat,
  ...sidebar,
  ...palette,
  ...pane,
  ...git,
  ...pages,
  ...windows,
  ...settings,
  ...extensions,
]
