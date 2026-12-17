// Every extension's hidden pages in the desktop shell: one host for each page
// that a worker called (hidden-page-host.ts), the documents they are loaded
// from, and the lines they print. The Studio server reaches it over the
// control channel (server/extensions/hidden-pages/hidden-page-bridge.ts).
//
// A document is kept here only when its bytes hash to the name that the
// server sent it under, as a window's staged frame is, and the pages' session
// serves nothing else.

import { createHash } from 'node:crypto'

import { EXTENSION_FRAME_HASH_PATTERN } from '../../shared/extension-frames'
import type { HiddenPageLogLine, HiddenPageShellAnswer, HiddenPageShellCall } from '../../shared/hidden-pages'
import type { ShellHiddenPages } from '../../server/extensions/hidden-pages/hidden-page-bridge'
import { copy } from '../../shared/copy'
import { createHiddenPageHost, type HiddenPageHost, type HiddenPageHostDeps } from './hidden-page-host'

const words = copy.main.hiddenPages

/** The largest document that the shell keeps: an extension's page may bundle a whole editor. */
const MAX_DOCUMENT_BYTES = 32 * 1024 * 1024
/** The documents kept, newest last. */
const MAX_DOCUMENTS = 16

export type HiddenPageDocuments = {
  /** Keep a document under its hash; false when its bytes do not hash to it, or it is too large. */
  put(hash: string, html: string): boolean
  get(hash: string): string | undefined
}

export function createHiddenPageDocuments(): HiddenPageDocuments {
  const documents = new Map<string, string>()
  return {
    put(hash, html) {
      if (!EXTENSION_FRAME_HASH_PATTERN.test(hash)) return false
      if (documents.get(hash) === html) {
        documents.delete(hash)
        documents.set(hash, html)
        return true
      }
      if (Buffer.byteLength(html, 'utf8') > MAX_DOCUMENT_BYTES) return false
      if (createHash('sha256').update(html, 'utf8').digest('hex') !== hash) return false
      documents.delete(hash)
      documents.set(hash, html)
      while (documents.size > MAX_DOCUMENTS) documents.delete(documents.keys().next().value!)
      return true
    },
    get: (hash) => documents.get(hash),
  }
}

export type HiddenPagesShellDeps = {
  documents: HiddenPageDocuments
  /** A fresh transport for one start of one page. */
  transport: (extensionId: string, pageId: string) => ReturnType<HiddenPageHostDeps['transport']>
  setTimer?: HiddenPageHostDeps['setTimer']
  measure?: HiddenPageHostDeps['measure']
  log?: HiddenPageHostDeps['log']
}

export function createHiddenPagesShell(deps: HiddenPagesShellDeps): ShellHiddenPages {
  const hosts = new Map<string, { extensionId: string; host: HiddenPageHost }>()
  const logListeners = new Set<(line: HiddenPageLogLine) => void>()
  const keyOf = (extensionId: string, pageId: string): string => JSON.stringify([extensionId, pageId])

  function hostFor(extensionId: string, pageId: string): HiddenPageHost {
    const key = keyOf(extensionId, pageId)
    const known = hosts.get(key)
    if (known) return known.host
    const host = createHiddenPageHost({
      pageId,
      transport: () => {
        const transport = deps.transport(extensionId, pageId)
        return {
          ...transport,
          // A page that starts again after a crash loads the document that it
          // ran before, which other pages' documents may have pushed out of
          // the store since: put it back first.
          start: (document) => {
            deps.documents.put(document.hash, document.html)
            return transport.start(document)
          },
        }
      },
      ...(deps.setTimer ? { setTimer: deps.setTimer } : {}),
      ...(deps.measure ? { measure: deps.measure } : {}),
      ...(deps.log ? { log: deps.log } : {}),
      onLog: (level, message) => {
        for (const listener of [...logListeners]) listener({ extensionId, pageId, level, message })
      },
    })
    hosts.set(key, { extensionId, host })
    return host
  }

  return {
    async call(request: HiddenPageShellCall): Promise<HiddenPageShellAnswer> {
      if (request.html !== undefined && !deps.documents.put(request.hash, request.html))
        return { ok: false, code: 'unavailable', message: words.documentMissing }
      const html = deps.documents.get(request.hash)
      if (html === undefined) return { ok: false, code: 'document_missing', message: words.documentMissing }
      return hostFor(request.extensionId, request.pageId).call({
        document: { hash: request.hash, html },
        method: request.method,
        params: request.params,
        timeoutMs: request.timeoutMs,
      })
    },
    stop(extensionId) {
      for (const [key, entry] of hosts) {
        if (entry.extensionId !== extensionId) continue
        hosts.delete(key)
        entry.host.stop()
      }
    },
    stopAll() {
      const all = [...hosts.values()]
      hosts.clear()
      for (const entry of all) entry.host.stop()
    },
    onLog(listener) {
      logListeners.add(listener)
      return () => logListeners.delete(listener)
    },
  }
}
