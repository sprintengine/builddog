// The page that a sealed visual (`shared/sealed-visual-document.ts`) runs in.
//
// A visual's scripts are inline, and the app's own pages allow no inline script
// (`app-window-csp.ts`, `web-http.ts`). A frame that has no address of its own (a
// `srcdoc`, a `data:` or a `blob:` one) takes the policy of the page that made
// it as well as its own, so a visual framed straight into the app drew but never
// ran. This page has an address, so it answers with a policy of its own: a
// desktop window loads it from the shell's scheme
// (`main/extension-frames/extension-frame-shell.ts`), and a browser tab from the
// server that served the app (`server/web/visual-host-route.ts`).
//
// It is one fixed document. It holds a frame, waits for the app to send the
// visual to draw, and passes messages between the two, which the app checks as
// it always has. The visual gets no more than before:
//
// - Both frames are sandboxed to scripts alone, and so is this answer's policy,
//   so each has an opaque origin.
// - The policy loads nothing, and the visual's frame inherits it. That covers
//   frames too, so a visual cannot take its own frame to another address.

import { EXTENSION_FRAME_SCHEME } from './extension-frames'
import { SEALED_VISUAL_CHANNEL } from './sealed-visual'
import { SEALED_VISUAL_POLICY } from './sealed-visual-document'

/** Its path on the server's web listener. */
export const VISUAL_HOST_PATH = '/visual-frame'

/** Its name on the desktop shell's scheme, which no staged document can have. */
export const VISUAL_HOST_NAME = 'visual'

/** Its address in a desktop window. */
export const DESKTOP_VISUAL_HOST_URL = `${EXTENSION_FRAME_SCHEME}://frame/${VISUAL_HOST_NAME}`

// not-copy: a content security policy, which the browser reads.
export const VISUAL_HOST_POLICY = `${SEALED_VISUAL_POLICY}; sandbox allow-scripts`

// A theme that comes while the visual loads is kept until it can hear it, and
// so is whether the app wants its right-clicks. The
// page takes the theme's colour scheme too: a frame whose scheme is not that of
// the page around it is painted opaque.
const HOST_SCRIPT = `(function () {
  var app = window.parent, channel = ${JSON.stringify(SEALED_VISUAL_CHANNEL)}, frame = null, ready = false, theme = null, rightClicks = null;
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (!data || typeof data !== 'object' || data.channel !== channel) return;
    if (frame && event.source === frame.contentWindow) { app.postMessage(data, '*'); return; }
    if (event.source !== app) return;
    if (data.type === 'draw') {
      if (frame || typeof data.html !== 'string') return;
      frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('title', String(data.title || ''));
      frame.addEventListener('load', function () {
        ready = true;
        if (theme) frame.contentWindow.postMessage(theme, '*');
        if (rightClicks) frame.contentWindow.postMessage(rightClicks, '*');
      });
      frame.srcdoc = data.html;
      document.body.appendChild(frame);
      return;
    }
    if (data.type === 'theme') {
      theme = data;
      if (typeof data.colorScheme === 'string') document.documentElement.style.colorScheme = data.colorScheme;
    }
    if (data.type === 'right-clicks') rightClicks = data;
    if (ready) frame.contentWindow.postMessage(data, '*');
  });
})();`

export const VISUAL_HOST_DOCUMENT =
  '<!doctype html><html><head><meta charset="utf-8">' +
  '<style>html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; } iframe { display: block; width: 100%; height: 100%; border: 0; }</style>' +
  `</head><body><script>${HOST_SCRIPT}</script></body></html>`
