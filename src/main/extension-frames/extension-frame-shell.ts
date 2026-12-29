// The desktop shell's container for extension frames: a desktop window, on
// its own Studio or a paired one, draws a panel, door or settings section in
// a sandboxed iframe whose document the shell serves from
// `studio-ext://frame/<hash>`.
//
// The window gets the document from its Studio (`extension.frame`) and stages
// it here (`extension-frames:stage`); the shell keeps it only when its bytes
// hash to the name it is staged under, and answers it with the frame's policy
// and sandbox as headers (shared/extension-frames.ts). It also serves the one
// fixed page that a chat's sealed visual runs in (shared/sealed-visual-host.ts),
// and nothing else: no file, no folder of the extension's, nothing it was not
// handed by a window of this app. It is handled on the app windows' session
// only, so no other page this app shows can load it.

import type { IpcMain, IpcMainInvokeEvent, Protocol } from 'electron'

import { EXTENSION_FRAME_SCHEME } from '../../shared/extension-frames'
import { VISUAL_HOST_DOCUMENT, VISUAL_HOST_NAME, VISUAL_HOST_POLICY } from '../../shared/sealed-visual-host'
import { assertAppSender } from '../ipc/ipc-sender'
import { createStagedDocuments, stagedDocumentResponse, type StagedDocuments } from './staged-documents'

/** The documents that windows stage: at most 32, each of at most 16 MiB. */
export function createStagedFrames(): StagedDocuments {
  return createStagedDocuments({ maxBytes: 16 * 1024 * 1024, maxDocuments: 32 })
}

/** The scheme's privileges, registered before the app is ready. */
export const EXTENSION_FRAME_SCHEME_PRIVILEGES = {
  scheme: EXTENSION_FRAME_SCHEME,
  privileges: { standard: true, secure: true },
} as const

/** Answer `studio-ext://frame/<hash>` from what the windows staged. */
export function handleExtensionFrameScheme(protocol: Pick<Protocol, 'handle'>, staged: StagedDocuments): void {
  protocol.handle(EXTENSION_FRAME_SCHEME, (request) => {
    let hash = ''
    try {
      const url = new URL(request.url)
      if (url.host === 'frame') hash = url.pathname.replace(/^\//u, '')
    } catch {
      // Not a URL this scheme names: not found below.
    }
    if (request.method === 'GET' && hash === VISUAL_HOST_NAME)
      return stagedDocumentResponse(VISUAL_HOST_DOCUMENT, VISUAL_HOST_POLICY)
    return stagedDocumentResponse(request.method === 'GET' ? staged.get(hash) : undefined)
  })
}

/** A window stages a frame document it got from its Studio. */
export function registerExtensionFrameIpc(ipcMain: Pick<IpcMain, 'handle'>, staged: StagedDocuments): void {
  ipcMain.handle('extension-frames:stage', (event: IpcMainInvokeEvent, hash: unknown, html: unknown): boolean => {
    assertAppSender(event)
    return staged.stage(hash, html)
  })
}

/** The process's staged documents. */
export const stagedExtensionFrames = createStagedFrames()
