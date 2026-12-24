// Every extension's hidden pages in the desktop shell: one host for each page
// that a worker called (hidden-page-host.ts), the documents they are loaded
// from, and the lines they print. The Studio server reaches it over the
// control channel (server/extensions/hidden-pages/hidden-page-bridge.ts).
//
// The documents are kept as a window's staged frames are
// (extension-frames/staged-documents.ts), and the pages' session serves
// nothing else.

import type { HiddenPageLogLine, HiddenPageShellAnswer, HiddenPageShellCall } from '../../shared/hidden-pages'
import type { ShellHiddenPages } from '../../server/extensions/hidden-pages/hidden-page-bridge'
import { copy } from '../../shared/copy'
import { createStagedDocuments, type StagedDocuments } from '../extension-frames/staged-documents'
import { createHiddenPageHost, type HiddenPageHost, type HiddenPageHostDeps } from './hidden-page-host'

const words = copy.main.hiddenPages

/** The pages' documents: at most 16, each of at most 32 MiB, as an extension's page may bundle a whole editor. */
export function createHiddenPageDocuments(): StagedDocuments {
  return createStagedDocuments({ maxBytes: 32 * 1024 * 1024, maxDocuments: 16 })
}

export type HiddenPagesShellDeps = {
  documents: StagedDocuments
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
            deps.documents.stage(document.hash, document.html)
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
      if (request.html !== undefined && !deps.documents.stage(request.hash, request.html))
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
