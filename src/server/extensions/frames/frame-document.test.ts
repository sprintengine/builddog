import assert from 'node:assert/strict'

import { test } from 'vitest'

import { EXTENSION_FRAME_CSP } from '../../../shared/extension-frames'
import { EXTENSION_FRAME_THEMES } from '../../../shared/extension-frame-themes.generated'
import { buildExtensionFrameDocument, extensionFrameHash } from './frame-document'
import { frameBootstrapScript } from './frame-bootstrap'

// The one document that the desktop's own window draws a surface from.

const ENTRY = "export function mount(root) { root.textContent = '</script><script>alert(1)</script>' }\n"

function documentFor(theme = EXTENSION_FRAME_THEMES.dark!) {
  return buildExtensionFrameDocument({
    surface: { point: 'doors', id: 'deck' },
    entryPath: 'dist/door.js',
    modules: [{ path: 'dist/panel.js', code: ENTRY }],
    token: 'se-module-test-',
    theme,
  })
}

test('the document carries its policy first, the theme’s tokens, and the entry only as data', () => {
  const html = documentFor()
  assert.ok(html.indexOf(EXTENSION_FRAME_CSP) < html.indexOf('<style'), 'the policy comes before anything else')
  assert.match(html, /<html class="dark">/)
  assert.ok(html.includes(`--bg-app:${EXTENSION_FRAME_THEMES.dark!.tokens['--bg-app']};`))
  // The entry cannot close the bootstrap's script: its markup is escaped inside a JSON string.
  assert.equal(html.split('</script>').length - 1, 1)
  assert.ok(!html.includes('<script>alert(1)'))
  assert.match(html, /\\u003c\/script\\u003e/)
})

test('a theme this server does not know keeps the body hidden until the window sends its own', () => {
  const html = buildExtensionFrameDocument({
    surface: { point: 'panels', id: 'p' },
    entryPath: 'p.js',
    modules: [{ path: 'dist/panel.js', code: ENTRY }],
    token: 'se-module-test-',
    theme: null,
  })
  assert.match(html, /<html class="dark" data-se-waiting>/)
  assert.match(html, /<style id="se-tokens">:root\{\}<\/style>/)
})

test('another theme or another entry is another document', () => {
  const dark = documentFor()
  assert.equal(extensionFrameHash(dark), extensionFrameHash(documentFor()))
  assert.notEqual(extensionFrameHash(dark), extensionFrameHash(documentFor(EXTENSION_FRAME_THEMES.light!)))
  assert.match(extensionFrameHash(dark), /^[0-9a-f]{64}$/)
})

test('the frame’s bootstrap answers the window that drew it, and says when its document unloads', () => {
  const html = documentFor()
  assert.match(html, /var host = window\.top/)
  assert.ok(
    html.indexOf("addEventListener('pagehide'") < html.indexOf('event: E.ready'),
    'before the extension can run',
  )
})

test('only a custom editor’s document carries `studio.document`, and its script cannot close the bootstrap', () => {
  const editor = buildExtensionFrameDocument({
    surface: { point: 'customEditors', id: 'todo' },
    entryPath: 'editor.js',
    modules: [{ path: 'dist/panel.js', code: ENTRY }],
    token: 'se-module-test-',
    theme: EXTENSION_FRAME_THEMES.dark!,
  })
  const panel = buildExtensionFrameDocument({
    surface: { point: 'panels', id: 'p' },
    entryPath: 'p.js',
    modules: [{ path: 'dist/panel.js', code: ENTRY }],
    token: 'se-module-test-',
    theme: EXTENSION_FRAME_THEMES.dark!,
  })
  assert.ok(editor.includes("port.call('document.applyEdit'"))
  assert.equal(editor.split('</script>').length - 1, 1)
  assert.ok(!panel.includes('document.applyEdit'), 'another surface carries none of it')
  assert.match(editor, /"point":"customEditors"/)
})

test('the bootstrap is a script that parses, and loads every module, each by its own token', () => {
  const script = frameBootstrapScript({
    entryPath: 'src/panel.ts',
    modules: [
      { path: 'src/dom.ts', code: 'export const h = 1\n' },
      { path: 'src/panel.ts', code: "import { h } from 'se-module-abc-0'\nexport function mount() {}\n" },
    ],
    token: 'se-module-abc-',
    surface: { point: 'panels', id: 'p' },
    colorScheme: 'dark',
  })
  // Throws on a syntax error: an escape lost between this file and the frame.
  assert.doesNotThrow(() => new Function(script))
  assert.match(script, /new RegExp\(C\.token \+ '\(\[0-9\]\+\)', 'g'\)/)
  assert.match(script, /stack\.split\('\\n'\)/)
})

test('a surface whose code cannot load says so at its file and line, in the frame', () => {
  const html = buildExtensionFrameDocument({
    surface: { point: 'panels', id: 'p' },
    entryPath: 'src/panel.ts',
    modules: [],
    token: 'se-module-none-',
    problem: 'src/panel.ts:3:7 Unexpected token',
    theme: null,
  })
  assert.match(html, /src\/panel\.ts:3:7 Unexpected token/)
})
