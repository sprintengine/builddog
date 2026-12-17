import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

import { describe, test } from 'vitest'

import { createControlRpc, type ControlRpc } from '../../bootstrap/control-rpc'
import type { HiddenPageCallMessage, HiddenPageLogLine, HiddenPagePortMessage } from '../../../shared/hidden-pages'
import { HIDDEN_PAGE_MAX_BYTES } from '../../../shared/hidden-pages'
import type { HiddenPageTransport } from '../../../main/hidden-pages/hidden-page-host'
import { createHiddenPageDocuments, createHiddenPagesShell } from '../../../main/hidden-pages/hidden-pages-shell'
import { serveHiddenPages, shellHiddenPagesOverControl } from './hidden-page-bridge'
import { createServerHiddenPages, type HiddenPageDocumentAnswer, type HiddenPageShell } from './hidden-pages'

// A worker's call to a hidden page, from the server's check of it, over a real
// control channel pair as the server and the shell hold it, to the shell's
// registry of pages. Only the window is a stand-in: a page here is a table of
// methods that answers at once.

function pair(): { server: ControlRpc; shell: ControlRpc } {
  let server: ControlRpc | null = null
  let shell: ControlRpc | null = null
  server = createControlRpc((frame) => queueMicrotask(() => shell?.receive(frame)))
  shell = createControlRpc((frame) => queueMicrotask(() => server?.receive(frame)))
  return { server, shell }
}

const sha = (html: string): string => createHash('sha256').update(html, 'utf8').digest('hex')

type Methods = Record<string, (params: unknown) => unknown>

/** A shell whose pages run `methods`, and what it saw. */
function fakeShell(methods: Methods) {
  const seen = { starts: [] as string[], stops: 0, loaded: [] as string[] }
  const logs: Array<(level: 'error' | 'warn', message: string) => void> = []
  const documents = createHiddenPageDocuments()
  const transport = (extensionId: string, pageId: string): HiddenPageTransport => {
    const listeners = new Set<(message: HiddenPagePortMessage) => void>()
    let running = true
    logs.push((level, message) => {
      for (const listener of listeners) listener({ kind: 'log', level, message })
    })
    return {
      async start(document) {
        seen.starts.push(`${extensionId}/${pageId}`)
        // The window loads its document from the store, by hash.
        const html = documents.get(document.hash)
        assert.equal(html, document.html)
        seen.loaded.push(document.hash)
      },
      post(message: HiddenPageCallMessage) {
        const method = methods[message.method]
        queueMicrotask(() => {
          if (!running) return
          for (const listener of listeners)
            listener(
              method
                ? { kind: 'answer', id: message.id, ok: true, value: method(message.params) }
                : { kind: 'answer', id: message.id, ok: false, code: 'unknown_method', message: message.method },
            )
        })
      },
      onMessage(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      onCrashed: () => () => {},
      stop() {
        running = false
        seen.stops += 1
      },
    }
  }
  const pages = createHiddenPagesShell({ documents, transport })
  return { pages, seen, documents, print: (level: 'error' | 'warn', message: string) => logs.at(-1)?.(level, message) }
}

const PAGE_HTML = '<!doctype html><title>measure</title>'

function documentOf(html = PAGE_HTML) {
  return async (extensionId: string, pageId: string): Promise<HiddenPageDocumentAnswer> =>
    pageId === 'measure'
      ? { ok: true, hash: sha(html), html }
      : { ok: false, code: 'not_declared', message: `${extensionId} declares no page ${pageId}.` }
}

function wire(methods: Methods, document = documentOf()) {
  const { server, shell } = pair()
  const fake = fakeShell(methods)
  const served = serveHiddenPages(shell, fake.pages)
  const port = shellHiddenPagesOverControl(server)
  const shellCalls: Array<{ html: boolean }> = []
  const counting: HiddenPageShell = {
    ...port,
    call: (request) => {
      shellCalls.push({ html: request.html !== undefined })
      return port.call(request)
    },
  }
  const pages = createServerHiddenPages({ shell: counting, document })
  return { pages, fake, served, shellCalls, port }
}

const measure: Methods = {
  measure: (params) => ({ width: String((params as { text: string }).text).length * 7 }),
}

async function rejection(promise: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await promise
  } catch (error) {
    return error as { code: string; message: string }
  }
  assert.fail('the call should have been refused')
}

describe('hidden pages across the control channel', () => {
  test('a call reaches the page, and its answer comes back', async () => {
    const { pages, fake } = wire(measure)
    assert.equal(pages.available(), true)
    const answer = await pages.call({
      extensionId: 'local.canvas',
      pageId: 'measure',
      method: 'measure',
      params: { text: 'hello' },
    })
    assert.deepEqual(answer, { width: 35 })
    assert.deepEqual(fake.seen.starts, ['local.canvas/measure'])
  })

  test('the document crosses once, and again only when it changed', async () => {
    let html = PAGE_HTML
    const { pages, shellCalls, fake } = wire(measure, async () => ({ ok: true, hash: sha(html), html }))
    const ask = () =>
      pages.call({ extensionId: 'local.canvas', pageId: 'measure', method: 'measure', params: { text: 'a' } })
    await ask()
    await ask()
    assert.deepEqual(shellCalls, [{ html: false }, { html: true }, { html: false }])
    html = `${PAGE_HTML}<!-- changed -->`
    await ask()
    assert.deepEqual(shellCalls.slice(3), [{ html: false }, { html: true }])
    assert.equal(fake.seen.starts.length, 2, 'the new document started a new page')
    assert.equal(fake.seen.stops, 1)
  })

  test('the shell keeps no document whose bytes do not match its hash', async () => {
    const { port } = wire(measure)
    const answer = await port.call({
      extensionId: 'local.canvas',
      pageId: 'measure',
      hash: sha('<!doctype html><p>something else</p>'),
      html: PAGE_HTML,
      method: 'measure',
      params: {},
      timeoutMs: 1000,
    })
    assert.equal(answer.ok, false)
    assert.equal(!answer.ok && answer.code, 'unavailable')
  })

  test('the page’s refusal reaches the worker with its code', async () => {
    const { pages } = wire(measure)
    const error = await rejection(
      pages.call({ extensionId: 'local.canvas', pageId: 'measure', method: 'paint', params: {} }),
    )
    assert.equal(error.code, 'unknown_method')
  })

  test('a page that the extension does not declare is refused before the shell is asked', async () => {
    const { pages, shellCalls } = wire(measure)
    const error = await rejection(
      pages.call({ extensionId: 'local.canvas', pageId: 'export', method: 'png', params: {} }),
    )
    assert.equal(error.code, 'not_declared')
    assert.equal(shellCalls.length, 0)
  })

  test('params are checked on the server: their method, their timeout, their size and whether they clone', async () => {
    const { pages, shellCalls } = wire(measure)
    const base = { extensionId: 'local.canvas', pageId: 'measure' }
    assert.equal((await rejection(pages.call({ ...base, method: '', params: {} }))).code, 'invalid_params')
    assert.equal(
      (await rejection(pages.call({ ...base, method: 'measure', params: {}, timeoutMs: -1 }))).code,
      'invalid_params',
    )
    assert.equal(
      (await rejection(pages.call({ ...base, method: 'measure', params: { run: () => 1 } }))).code,
      'invalid_params',
    )
    assert.equal(
      (await rejection(pages.call({ ...base, method: 'measure', params: new Uint8Array(HIDDEN_PAGE_MAX_BYTES + 1) })))
        .code,
      'too_large',
    )
    assert.equal(shellCalls.length, 0)
  })

  test('a server with no shell beside it has no pages, and says so', async () => {
    const pages = createServerHiddenPages({ shell: null, document: documentOf() })
    assert.equal(pages.available(), false)
    const error = await rejection(
      pages.call({ extensionId: 'local.canvas', pageId: 'measure', method: 'measure', params: {} }),
    )
    assert.equal(error.code, 'unavailable')
  })

  test('stopping an extension’s pages reaches the shell, and the next call starts them again', async () => {
    const { pages, fake } = wire(measure)
    const ask = () =>
      pages.call({ extensionId: 'local.canvas', pageId: 'measure', method: 'measure', params: { text: 'a' } })
    await ask()
    pages.stop('local.canvas')
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(fake.seen.stops, 1)
    await ask()
    assert.equal(fake.seen.starts.length, 2)
  })

  test('a server that went away stops every page', async () => {
    const { pages, fake, served } = wire(measure)
    await pages.call({ extensionId: 'local.canvas', pageId: 'measure', method: 'measure', params: { text: 'a' } })
    await pages.call({ extensionId: 'local.other', pageId: 'measure', method: 'measure', params: { text: 'a' } })
    served.reset()
    assert.equal(fake.seen.stops, 2)
  })

  test('what a page prints reaches the server', async () => {
    const { pages, fake, port } = wire(measure)
    const lines: HiddenPageLogLine[] = []
    port.onLog((line) => lines.push(line))
    await pages.call({ extensionId: 'local.canvas', pageId: 'measure', method: 'measure', params: { text: 'a' } })
    fake.print('warn', 'the font fell back')
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.deepEqual(lines, [
      { extensionId: 'local.canvas', pageId: 'measure', level: 'warn', message: 'the font fell back' },
    ])
  })
})
