import { createHash } from 'node:crypto'

import { EXTENSION_FRAME_HASH_PATTERN, extensionFrameHeaderCsp } from '../../shared/extension-frames'

// The documents that the shell serves from its own scheme: an extension's
// frame that a window staged (extension-frame-shell.ts), and a hidden page's
// that the Studio server sent (hidden-pages/). A document is kept only when
// its bytes hash to the name that it is staged under.

export type StagedDocuments = {
  /** Keep a document under its hash; false when its bytes do not hash to it, or it is too large. */
  stage(hash: unknown, html: unknown): boolean
  get(hash: string): string | undefined
}

/** A store of at most `maxDocuments`, the oldest going first, each of at most `maxBytes`. */
export function createStagedDocuments(limits: { maxBytes: number; maxDocuments: number }): StagedDocuments {
  const documents = new Map<string, string>()
  return {
    stage(hash, html) {
      if (typeof hash !== 'string' || !EXTENSION_FRAME_HASH_PATTERN.test(hash) || typeof html !== 'string') return false
      // The same text as a document already kept under this hash, whose bytes
      // were hashed when it was kept: equal text is equal bytes, so it is not
      // hashed again. Anything else is hashed below.
      if (documents.get(hash) !== html) {
        if (Buffer.byteLength(html, 'utf8') > limits.maxBytes) return false
        if (createHash('sha256').update(html, 'utf8').digest('hex') !== hash) return false
      }
      documents.delete(hash)
      documents.set(hash, html)
      while (documents.size > limits.maxDocuments) documents.delete(documents.keys().next().value!)
      return true
    },
    get: (hash) => documents.get(hash),
  }
}

/** The scheme's answer: a document with its policy and sandbox as headers, an extension frame's unless told otherwise, or not found. */
export function stagedDocumentResponse(html: string | undefined, policy = extensionFrameHeaderCsp(null)): Response {
  if (html === undefined) return new Response('not_found', { status: 404 })
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // No `frame-ancestors`: the app's windows are `file:` pages, which no
      // source expression names, and nothing but them can reach the scheme.
      'Content-Security-Policy': policy,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  })
}
