import { EXTENSION_FRAME_SCHEME } from './extension-frames'

// The Content-Security-Policy of the desktop app's own windows: the main
// window, the diagnostics window and the other windows that load the renderer,
// and the splash. The build writes it into each page's <head> as a <meta> tag
// (`desktopCspMetaPlugin` in renderer.vite.config.ts), because a window loads
// its page from a `file://` URL, which carries no response headers.
//
// The windows draw agent output as markdown, mermaid diagrams and KaTeX, so the
// policy is the second line of defence behind the renderer drawing no raw HTML.
// It also means that the window itself reaches nothing outside the app:
//
// - Scripts are the app's own files. `'wasm-unsafe-eval'` lets the syntax
//   highlighter compile the regular expression engine that ships with it as
//   WebAssembly. It does not allow `eval`.
// - Pictures are the app's own, or `data:` and `blob:` URLs. A picture that a
//   catalogue names on the web is read by the window's BuildDog and handed to
//   the window as a `data:` URL (`useArtworkSrc`).
// - The window's only network connections are WebSockets to a BuildDog. Its
//   own BuildDog is on this machine's loopback address, but a chat on a paired
//   machine is a socket that the window opens to that machine's tailnet
//   address, which is not known when the page is built. So any `ws:` or
//   `wss:` address is allowed, and no `http:` or `https:` one is. A page whose
//   scripts are all the app's own files is what keeps a socket from going
//   anywhere else.
// - Frames are an extension's document, which the shell serves from its own
//   scheme, and the page that a sealed visual runs in, which the shell serves
//   too (`sealed-visual-host.ts`): a document with no address of its own would
//   take this policy, which allows no inline script. Both are sandboxed and
//   carry stricter policies of their own.
// - Inline styles are allowed, because React's style props, Monaco and
//   mermaid's diagrams write them.
//
// The browser pane is a `<webview>`, a page of its own that this policy does
// not govern, so the sites that a person opens there load as they would in a
// browser. The web client that a BuildDog serves to a browser tab has a policy
// of its own (`contentSecurityPolicy` in src/server/web/web-http.ts).

/**
 * The policy for the built app. `dev` adds what the Vite dev server needs, and
 * is never used in a build. A page's scripts are files of its own, never
 * inline, so no inline script is allowed outside the dev server.
 */
export function desktopWindowCsp(options: { dev?: boolean } = {}): string {
  return [
    "default-src 'self'",
    // The dev server injects an inline module that starts React's fast refresh.
    ["script-src 'self' 'wasm-unsafe-eval'", ...(options.dev ? ["'unsafe-inline'"] : [])].join(' '),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    // The dev server's own socket, for hot reloads, is on the page's origin.
    `connect-src 'self' data: blob: ws: wss:${options.dev ? ' http://localhost:* http://127.0.0.1:*' : ''}`,
    "worker-src 'self' blob:",
    `frame-src 'self' data: blob: ${EXTENSION_FRAME_SCHEME}:`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
}
