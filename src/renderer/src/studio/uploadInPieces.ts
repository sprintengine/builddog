import type { StudioMethodParams, StudioMethodResult } from '../../../../packages/studio-protocol/src/public'

type UploadMethod = 'uploads.begin' | 'uploads.append' | 'uploads.discard'

/** Asks the server that the upload is for. */
export type UploadAsk = <M extends UploadMethod>(
  method: M,
  params: StudioMethodParams<M>,
) => Promise<StudioMethodResult<M>>

/** The decoded length of base64 text, without decoding it. */
export function base64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  return Math.floor((base64.length * 3) / 4) - padding
}

/**
 * Send bytes up in pieces that each fit in a frame, and answer the upload's id.
 * Pieces are cut on whole base64 quanta, so each is base64 on its own and none
 * is decoded here.
 */
export async function uploadInPieces(
  ask: UploadAsk,
  file: { mediaType: string; dataBase64: string; name?: string },
  purpose?: 'attachment' | 'audio',
): Promise<string> {
  const begun = await ask('uploads.begin', {
    mediaType: file.mediaType,
    byteLength: base64Bytes(file.dataBase64),
    ...(file.name === undefined ? {} : { name: file.name }),
    ...(purpose ? { purpose } : {}),
  })
  const quanta = Math.max(1, Math.floor(begun.chunkBytes / 3))
  const step = quanta * 4
  try {
    for (let at = 0, offset = 0; at < file.dataBase64.length; at += step, offset += quanta * 3) {
      await ask('uploads.append', {
        uploadId: begun.uploadId,
        offset,
        dataBase64: file.dataBase64.slice(at, at + step),
      })
    }
  } catch (error) {
    // Begun but not finished: given back, or the server holds it against
    // this window's budget until it expires.
    void ask('uploads.discard', { uploadIds: [begun.uploadId] }).catch(() => undefined)
    throw error
  }
  return begun.uploadId
}
