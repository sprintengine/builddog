import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { runInNewContext } from 'node:vm'

import { describe, test } from 'vitest'

import { HIDDEN_PAGE_PORT_TOKEN } from '../../../shared/hidden-pages'
import { buildHiddenPageDocument, hiddenPageBootstrapScript, hiddenPageHash } from './hidden-page-document'

// The hidden page's document: the frame's policy naming its one script by
// hash, and a bootstrap that takes its port once, before any of the
// extension's code is loaded. The module loading itself needs a browser, and
// is proved by running a development extension in the app.

const input = {
  pageId: 'measure',
  entryPath: 'dist/measure.js',
  modules: [{ path: 'dist/measure.js', code: 'export function mount() {} // </script><script>alert(1)</script>' }],
  token: 'se-module-abc-',
}

function scriptOf(html: string): string {
  const match = /<script>([\s\S]*)<\/script>/u.exec(html)
  assert.ok(match, 'the document has its script')
  return match[1]
}

/** Run the bootstrap against a window that records what it was told. */
function runBootstrap(script: string) {
  const listeners: Record<string, Array<(event: unknown) => void>> = {}
  const fakeWindow = {
    addEventListener: (name: string, listener: (event: unknown) => void) => {
      ;(listeners[name] ??= []).push(listener)
    },
  }
  runInNewContext(script, {
    window: fakeWindow,
    console: { error() {}, warn() {}, log() {} },
    document: { getElementById: () => null },
    URL,
    Blob,
    Map,
    Promise,
  })
  const fire = (name: string, event: unknown): void => {
    for (const listener of listeners[name] ?? []) listener(event)
  }
  const port = () => {
    const posted: unknown[] = []
    const handle: { posted: unknown[]; postMessage(message: unknown): void; onmessage?: (event: unknown) => void } = {
      posted,
      postMessage: (message) => posted.push(JSON.parse(JSON.stringify(message))),
    }
    return handle
  }
  return { fire, port }
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('hidden page document', () => {
  test('names its one script by hash in the frame’s policy', () => {
    const html = buildHiddenPageDocument(input)
    const script = scriptOf(html)
    const hash = createHash('sha256').update(script, 'utf8').digest('base64')
    assert.ok(html.includes(`script-src 'sha256-${hash}'`), 'the policy names the script by its hash')
    assert.doesNotMatch(html, /'unsafe-inline'[^;]*script/u)
    assert.equal(hiddenPageHash(html), createHash('sha256').update(html, 'utf8').digest('hex'))
  })

  test('keeps the extension’s code inside its script', () => {
    const html = buildHiddenPageDocument(input)
    assert.equal(html.match(/<script>/gu)?.length, 1)
    assert.equal(html.match(/<\/script>/gu)?.length, 1)
  })

  test('is the same document for the same code, and another for other code', () => {
    assert.equal(buildHiddenPageDocument(input), buildHiddenPageDocument(input))
    assert.notEqual(
      buildHiddenPageDocument(input),
      buildHiddenPageDocument({
        ...input,
        modules: [{ path: 'dist/measure.js', code: 'export function mount() { 1 }' }],
      }),
    )
  })

  test('takes the first port that it is handed, and reports a page that cannot load', async () => {
    const page = runBootstrap(hiddenPageBootstrapScript({ ...input, problem: 'dist/measure.js:1:1 Unexpected token' }))
    const first = page.port()
    const second = page.port()
    page.fire('message', { data: 'not the token', ports: [second] })
    page.fire('message', { data: HIDDEN_PAGE_PORT_TOKEN, ports: [first] })
    page.fire('message', { data: HIDDEN_PAGE_PORT_TOKEN, ports: [second] })
    await tick()
    assert.deepEqual(first.posted, [{ kind: 'failed', message: 'dist/measure.js:1:1 Unexpected token' }])
    assert.deepEqual(second.posted, [])
    assert.equal(second.onmessage, undefined)

    // A method that nothing serves is refused with its code.
    first.onmessage?.({ data: { kind: 'call', id: 7, method: 'measure', params: {} } })
    await tick()
    assert.deepEqual(first.posted[1], {
      kind: 'answer',
      id: 7,
      ok: false,
      code: 'unknown_method',
      message: 'The hidden page "measure" serves no method "measure".',
    })
  })
})
