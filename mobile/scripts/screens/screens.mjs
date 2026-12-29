// Every picture that a run takes, in the order that the gallery shows them. The
// screens themselves are in screens/, a file for each part of the app.
//
// - `path` is the screen's link in the verify harness, which opens on a fixture
//   desktop (`src/__verify__/VerifyHarness.tsx` lists the links), and `env` is
//   the harness's own settings. `app: 'real'` starts the app itself, with what
//   `keychain` says the phone had stored.
// - `shows` is something that only this screen shows. The picture waits for it,
//   so that a picture of the wrong thing cannot pass.
// - `run(phone)` taps on from there, with the words of phone.mjs; `opens` is
//   then what the screen it starts from shows.
// - `covers` names the routes (`src/navigation/types.ts`) that it shows. A new
//   route comes with a screen, or with a line in NOT_PICTURED that says why not:
//   `npm run lint` at the root fails without one.

import chat from './screens/chat.mjs'
import composer from './screens/composer.mjs'
import gate from './screens/gate.mjs'
import home from './screens/home.mjs'
import newChat from './screens/new-chat.mjs'
import projects from './screens/projects.mjs'
import residents from './screens/residents.mjs'
import settings from './screens/settings.mjs'

export const SCREENS = [...gate, ...home, ...newChat, ...chat, ...composer, ...projects, ...residents, ...settings]

export const NOT_PICTURED = {
  ConversationLink: 'It turns into the chat that it names, as the chat link screens show.',
  ConversationWorkflow: "The fixture desktop's chats run no workflow.",
  ConversationEditorFiles: "The fixture desktop's chats have no editor open.",
  ResidentBrowser: "It shows a live picture of an agent's browser, which nothing here sends.",
  SurfacePanel: 'An extension on a real desktop draws it.',
}
