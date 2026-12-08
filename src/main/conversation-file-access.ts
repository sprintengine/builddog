import { constants } from 'node:fs'
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { copy } from '../shared/copy'

/** Preserve the selected root's spelling (for example a platform directory alias)
 * without resolving any untrusted descendant symlinks away before inspection. */
export async function resolveConversationPath(workspaceRoot: string, requestedPath: string) {
  const lexicalRoot = resolve(workspaceRoot)
  const root = await realpath(lexicalRoot)
  const inside = (suffix: string) =>
    !!suffix && suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix)
  let suffix = relative(lexicalRoot, resolve(lexicalRoot, requestedPath))
  if (!inside(suffix) && isAbsolute(requestedPath)) suffix = relative(root, requestedPath)
  if (!inside(suffix)) throw new Error(copy.main.conversationFileAccess.filePathIsOutsideThe)
  return { root, target: resolve(root, suffix), suffix }
}

/** Open an existing regular file, then verify the descriptor before any I/O.
 * O_NOFOLLOW protects the leaf; checking ancestors and inode again detects
 * directory replacement during open. Creation requires a native anchored open
 * primitive and deliberately is not exposed through this helper.
 * This is descriptor verification, not a kernel sandbox: repeated malicious
 * ancestor rename/restore races require native openat traversal to eliminate.
 */
export async function openConfinedExistingFile(
  workspaceRoot: string,
  requestedPath: string,
  access: 'read' | 'write' | 'append' = 'read',
): Promise<FileHandle> {
  const { root, target, suffix } = await resolveConversationPath(workspaceRoot, requestedPath)
  const inspect = async () => {
    let path = root
    const parents: Array<{ dev: number; ino: number }> = []
    const rootInfo = await lstat(root)
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory())
      throw new Error(copy.main.conversationFileAccess.workspaceDirectoryChanged)
    parents.push({ dev: rootInfo.dev, ino: rootInfo.ino })
    const parts = suffix.split(sep)
    for (let index = 0; index < parts.length; index++) {
      path = resolve(path, parts[index])
      const info = await lstat(path)
      if (info.isSymbolicLink()) throw new Error(copy.main.conversationFileAccess.symbolicLinksAreNotAvailable)
      if (index === parts.length - 1) {
        if (!info.isFile() || info.nlink !== 1)
          throw new Error(copy.main.conversationFileAccess.onlyExistingRegularFilesAre)
        return { info, parents }
      }
      if (!info.isDirectory()) throw new Error(copy.main.conversationFileAccess.fileParentIsNotA)
      parents.push({ dev: info.dev, ino: info.ino })
    }
    // not-copy: the loop above always returns or throws first, so only a programming mistake reaches this line.
    throw new Error('File path is invalid.')
  }
  const before = await inspect()
  const file = await open(
    target,
    (access === 'read' ? constants.O_RDONLY : constants.O_WRONLY) |
      (access === 'append' ? constants.O_APPEND : 0) |
      constants.O_NOFOLLOW |
      constants.O_NONBLOCK,
  )
  try {
    const opened = await file.stat()
    const after = await inspect()
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.dev !== before.info.dev ||
      opened.ino !== before.info.ino ||
      opened.dev !== after.info.dev ||
      opened.ino !== after.info.ino ||
      JSON.stringify(before.parents) !== JSON.stringify(after.parents) ||
      (await realpath(target)) !== target
    )
      throw new Error(copy.main.conversationFileAccess.filePathChangedWhileOpening)
    return file
  } catch (error) {
    await file.close()
    throw error
  }
}

/** Read the file as it stood when the read began, through short reads.
 *
 * Transcripts are append-only and a streaming turn appends to one every few
 * tens of milliseconds, so growth during the read is the normal case, not a
 * race to refuse: the bytes up to the size observed first are complete and
 * stay put, and whatever lands after them belongs to the next read. What is
 * still refused is a file that shrank or was rewritten in place (same size, new
 * mtime) while it was read — then the bytes already read may be mixed. The
 * descriptor cannot follow a path swap, and openConfinedExistingFile has
 * already refused inode and parent swaps at open.
 */
export async function readBoundedConversationFile(file: FileHandle, limit: number): Promise<Buffer> {
  const before = await file.stat()
  if (!before.isFile() || before.size > limit)
    throw new Error(copy.main.conversationFileAccess.fileExceedsTheConversationRead)
  const buffer = Buffer.alloc(before.size)
  let offset = 0
  while (offset < buffer.length) {
    const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset)
    if (!bytesRead) break
    offset += bytesRead
  }
  const after = await file.stat()
  if (
    offset !== before.size ||
    after.size < before.size ||
    (after.size === before.size && after.mtimeMs !== before.mtimeMs)
  )
    throw new Error(copy.main.conversationFileAccess.fileChangedWhileReadingIt)
  return buffer
}
