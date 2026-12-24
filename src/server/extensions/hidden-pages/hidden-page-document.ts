// The one document that an extension's hidden page is drawn from, built by
// the Studio server from the extension's verified files: the frame's policy
// (no network, no storage of the app's, an opaque origin from the sandbox
// that the shell sends with it), an empty root, and the bootstrap below,
// which loads the extension's entry as a frame's is loaded and serves the
// methods that the entry registers with `studio.serve`.
//
// The page speaks to nobody but the shell, over a message port that its
// preload hands it (main/hidden-pages/). The port arrives once, after this
// script has run and before the extension's code is loaded, so nothing of
// the extension's can take it first.
//
// Content-addressed, as a frame's document is: its hash is sha256 of its
// bytes, and a change to the extension's code is another document.

import {
  HIDDEN_PAGE_METHOD_MAX_CHARS,
  type HiddenPageErrorCode,
} from '../../../../packages/extension-sdk/src/hidden-pages'
import { HIDDEN_PAGE_PORT_TOKEN } from '../../../shared/hidden-pages'
import {
  EXTENSION_CODE_SCRIPT,
  FRAME_LOG_LIMIT,
  FRAME_LOG_WINDOW_MS,
  FRAME_PRELUDE,
  FRAME_ROOT_ID,
  inlineJson,
} from '../frames/frame-bootstrap'
import { frameDocumentCsp } from '../frames/frame-document'

export type HiddenPageDocumentInput = {
  /** The page's id in extension.json. */
  pageId: string
  /** The entry's path in extension.json, for the words of a failure. */
  entryPath: string
  /** The entry and every module it imports, the entry last (source-modules.ts). */
  modules: ReadonlyArray<{ path: string; code: string }>
  /** In each module, `<token><n>` stands for the module at index `n`. */
  token: string
  /** Why its code cannot load (`file:line:col message`): the page reports it instead of running it. */
  problem?: string
}

const UNKNOWN_METHOD: HiddenPageErrorCode = 'unknown_method'
const FAILED: HiddenPageErrorCode = 'failed'

/** The page's script, its configuration inlined. Plain ES2019 in a string: it runs in the page, not in the app. */
export function hiddenPageBootstrapScript(input: HiddenPageDocumentInput): string {
  const config = inlineJson({
    pageId: input.pageId,
    entryPath: input.entryPath,
    modules: input.modules,
    token: input.token,
    problem: input.problem ?? null,
    rootId: FRAME_ROOT_ID,
    portToken: HIDDEN_PAGE_PORT_TOKEN,
    methodMaxChars: HIDDEN_PAGE_METHOD_MAX_CHARS,
    unknownMethod: UNKNOWN_METHOD,
    failed: FAILED,
    logLimit: FRAME_LOG_LIMIT,
    logWindowMs: FRAME_LOG_WINDOW_MS,
  })
  return `${FRAME_PRELUDE};(function (C) {
  var port = null
  var handlers = new Map()
${EXTENSION_CODE_SCRIPT}  function describe(value) {
    if (value instanceof Error) return located(String(value.stack || value.message || value))
    if (typeof value === 'string') return value
    try { return JSON.stringify(value) } catch (_) { return String(value) }
  }
  function post(message) {
    if (!port) return
    try { port.postMessage(message) } catch (_) {}
  }
  function sendLog(level, line) { post({ kind: 'log', level: level, message: line }) }
  window.addEventListener('error', function (event) {
    var file = event.filename && sources[event.filename]
    var place = file ? file + ':' + event.lineno + ':' + event.colno + ' ' : ''
    log('error', place + String(event.message || (event.error && event.error.message) || 'An error was thrown.'))
  })
  var studio = Object.freeze({
    api: Object.freeze({ version: 1 }),
    page: Object.freeze({ id: C.pageId }),
    serve: function (served) {
      if (!served || typeof served !== 'object' || Array.isArray(served))
        throw new TypeError('studio.serve takes an object of method names to functions.')
      var added = Object.keys(served).map(function (name) { return [name, served[name]] })
      added.forEach(function (pair) {
        if (!pair[0] || pair[0].length > C.methodMaxChars) throw new TypeError('studio.serve: a method name is 1 to ' + C.methodMaxChars + ' characters.')
        if (typeof pair[1] !== 'function') throw new TypeError('studio.serve: "' + pair[0] + '" is not a function.')
      })
      added.forEach(function (pair) { handlers.set(pair[0], pair[1]) })
      return Object.freeze({
        dispose: function () {
          added.forEach(function (pair) { if (handlers.get(pair[0]) === pair[1]) handlers.delete(pair[0]) })
        }
      })
    }
  })
  function answer(id, value) {
    try {
      port.postMessage({ kind: 'answer', id: id, ok: true, value: value })
    } catch (error) {
      post({ kind: 'answer', id: id, ok: false, code: C.failed, message: 'Its answer cannot be sent to the worker: ' + String(error && error.message || error) })
    }
  }
  function serveCall(message) {
    var id = message.id
    var handler = handlers.get(message.method)
    if (typeof handler !== 'function') {
      post({ kind: 'answer', id: id, ok: false, code: C.unknownMethod, message: 'The hidden page "' + C.pageId + '" serves no method "' + String(message.method) + '".' })
      return
    }
    Promise.resolve().then(function () { return handler(message.params) }).then(function (value) {
      answer(id, value)
    }, function (error) {
      post({ kind: 'answer', id: id, ok: false, code: C.failed, message: located(String(error && error.message || error)).slice(0, 4000) })
    })
  }
  function fail(error) {
    var message = located(error instanceof Error ? describe(error) : String((error && error.message) || error)).slice(0, 2000)
    post({ kind: 'failed', message: message })
  }
  function start() {
    if (C.problem) return fail(C.problem)
    mountEntry(studio).then(function () {
      post({ kind: 'ready' })
    }).catch(fail)
  }
  // The port, from the preload: once, before the extension's code is loaded.
  window.addEventListener('message', function (event) {
    if (port || event.data !== C.portToken || !event.ports || !event.ports[0]) return
    port = event.ports[0]
    port.onmessage = function (incoming) {
      var message = incoming.data
      if (message && message.kind === 'call' && typeof message.id === 'number') serveCall(message)
    }
    start()
  })
})(${config})
`
}

export function buildHiddenPageDocument(input: HiddenPageDocumentInput): string {
  const script = hiddenPageBootstrapScript(input)
  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${frameDocumentCsp(script)}">`,
    '<meta http-equiv="x-dns-prefetch-control" content="off">',
    '<style>html,body{margin:0}</style>',
    '</head>',
    '<body>',
    `<div id="${FRAME_ROOT_ID}"></div>`,
    `<script>${script}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n')
}
