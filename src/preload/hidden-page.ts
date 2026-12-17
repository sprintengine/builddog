import { ipcRenderer } from 'electron'

import { HIDDEN_PAGE_PORT_TOKEN } from '../shared/hidden-pages'

// An extension's hidden page's preload, and all of it: it hands the page the
// one message port that the shell speaks to it over, and nothing else. It
// exposes no API to the page, so the page reaches neither Node nor the app's
// IPC, only that port (main/hidden-pages/hidden-page-window.ts).
//
// It runs sandboxed, in its own world, and imports nothing but Electron: the
// token that it reads from the shared module is inlined by the build. The
// channel is written out, as `HIDDEN_PAGE_PORT_CHANNEL` names it, so that the
// IPC inventory's test finds where it is heard.
//
// The port is posted to the page once its document has been parsed, so the
// page's bootstrap (the last thing in its body) is listening, and before the
// extension's code is loaded, which the bootstrap does only once it has the
// port.
ipcRenderer.once('hidden-page:port', (event) => {
  const hand = (): void => window.postMessage(HIDDEN_PAGE_PORT_TOKEN, '*', event.ports)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hand, { once: true })
  else hand()
})
