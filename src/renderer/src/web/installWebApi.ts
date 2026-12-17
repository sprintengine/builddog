import { configureWindowStudio } from '../studio/windowStudioClient'
import { createWebApi } from './createWebApi'
import { refusedChannels } from './unsupported'
import { WEB_STUDIO_SETUP } from './webStudio'

// Installed before anything else in a web tab runs (main.tsx), in the place a
// desktop window's preload puts its own. Nothing in the renderer reads
// `window.api` while its modules load, only once React mounts, so this runs
// in time.

const api = createWebApi()
;(window as unknown as { api: typeof api }).api = api
// Its Studio is the server that served it, not this device.
configureWindowStudio(api, WEB_STUDIO_SETUP)

// The missing-member report, for a person or a test driving the tab.
;(window as unknown as { __studioWebRefusals?: () => string[] }).__studioWebRefusals = refusedChannels

// A file dropped anywhere but a drop target would navigate the tab away from
// the app; the desktop's main process stops that with `will-navigate`.
for (const type of ['dragover', 'drop'] as const) {
  window.addEventListener(type, (event) => {
    if (!event.defaultPrevented) event.preventDefault()
  })
}

// Once the app has loaded, the tab says when the server has moved on to a
// newer bundle than its own. Loaded then, not with this module: it is no part
// of what the tab needs before it first paints.
window.addEventListener(
  'load',
  () => {
    void import('./webBuildWatch').then((module) => module.startWebBuildWatch())
  },
  { once: true },
)
