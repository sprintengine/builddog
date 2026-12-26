import { MAX_ATTACHED_FILE_READ_BYTES, type AttachedFileBytes } from '../../../shared/attached-files'
import { copy } from '../../../shared/copy'
import { attachedFileName } from '../../../shared/conversation/attachedFiles'
import { randomId } from '../../../shared/random-id'
import { readFileAsBase64 } from './imageFileTransfer'

// Files attached in a browser tab to a chat on another machine. A browser gives
// a file no path, and the path that an upload answers is on the server that the
// tab came from, which that chat's agent cannot read. So the tab holds the file
// under a name of its own, the draft carries that name as it carries a path in
// a desktop window, and the send reads the bytes and sends them up to the
// chat's machine. The name leads nowhere after a reload, and is never typed.

const PREFIX = 'tab-file:'
const held = new Map<string, File>()

/** Keep a file for this tab's life, and answer the name that a draft carries it by. */
export function holdTabFile(file: File): string {
  const path = `${PREFIX}/${randomId()}/${file.name.replace(/[\\/\u0000-\u001f]/gu, '_') || 'file'}`
  held.set(path, file)
  return path
}

export function isHeldTabFile(path: string): boolean {
  return path.startsWith(`${PREFIX}/`)
}

/** A held file's bytes, or why it cannot go, in words. */
export async function readHeldTabFile(path: string): Promise<AttachedFileBytes> {
  const words = copy.web.webUploads
  const name = attachedFileName(path)
  const file = held.get(path)
  if (!file) return { ok: false, message: words.attachItAgain(name) }
  if (file.size > MAX_ATTACHED_FILE_READ_BYTES)
    return { ok: false, message: copy.main.attachedFiles.isLargerThan25MB(name) }
  try {
    // An empty file, or one of a kind that the browser does not know, is a file too.
    const { dataBase64 } = await readFileAsBase64(new File([file], name, { type: 'application/octet-stream' }))
    return { ok: true, name, dataBase64 }
  } catch {
    // The browser reads it off the disk now, where it may have moved or changed.
    return { ok: false, message: words.attachItAgain(name) }
  }
}
