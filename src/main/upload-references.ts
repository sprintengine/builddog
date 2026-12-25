import { appendFile, readdir, readFile, rename, stat, utimes, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'

// Which chats a file uploaded from a phone or a browser was sent in. The agent
// reads such a file by its path, in the turn it came with or any later one,
// so it has to outlive the week an upload is otherwise kept for as long as a
// chat that was sent it is kept. Each upload's folder
// (`<root>/<owner>/<upload>/<name>`, tailnet-file-uploads.ts and
// web-uploads.ts) gets a `.sent` file with a line for every chat it was sent
// in: the path that names the chat's log (`<store>/<chat>/<agent>.jsonl`).
//
// No file is at that path, since chats are kept in the database, and pruning
// cannot ask the database because it does not wait. So a line stands for a
// chat that is kept, and deleting the chat takes its line out
// (`forgetUploadsSent`). Pruning keeps a folder while a line is left. A line
// that is left behind by mistake keeps a file too long, which is the safe way
// to be wrong.

const SENT_MARK = '.sent'

/** The upload folder `path` is a file in, under one of `roots`; null for any other path. */
function uploadFolderOf(roots: readonly string[], path: string): string | null {
  for (const root of roots) {
    const inside = relative(root, path)
    if (!inside || isAbsolute(inside)) continue
    const parts = inside.split(sep)
    if (parts.length !== 3 || parts.some((part) => !part || part === '..' || part === '.')) continue
    return join(root, parts[0]!, parts[1]!)
  }
  return null
}

// One change of the marks at a time, so that none is written over by another.
let changes: Promise<unknown> = Promise.resolve()
function inTurn(work: () => Promise<void>): Promise<void> {
  const done = changes.then(work)
  changes = done.catch(() => undefined)
  return done
}

/** A chat's log whichever project's store it is in, since a chat may have moved to another project after the send. */
const chatOf = (transcriptPath: string) => join(basename(dirname(transcriptPath)), basename(transcriptPath))

/** Note that the uploads among `paths` were sent in the chat whose transcript is `transcriptPath`. */
export async function noteUploadsSent(
  roots: readonly string[],
  paths: readonly string[],
  transcriptPath: string,
): Promise<void> {
  if (roots.length === 0 || !transcriptPath) return
  const folders = new Set(paths.flatMap((path) => uploadFolderOf(roots, path) ?? []))
  if (folders.size > 0) await inTurn(() => note(folders, transcriptPath))
}

async function note(folders: ReadonlySet<string>, transcriptPath: string): Promise<void> {
  for (const folder of folders) {
    const mark = join(folder, SENT_MARK)
    try {
      const known = await readFile(mark, 'utf8').catch(() => '')
      if (known.split('\n').includes(transcriptPath)) continue
      await appendFile(mark, `${transcriptPath}\n`, { mode: 0o600 })
    } catch {
      // The upload is gone already, or not ours to write to: nothing to keep.
    }
  }
}

const namesIn = (dir: string) => readdir(dir).catch(() => [])

/** The chat whose log is named by `transcriptPath` was deleted: no upload is kept for it any more. */
export async function forgetUploadsSent(roots: readonly string[], transcriptPath: string): Promise<void> {
  const gone = chatOf(transcriptPath)
  await inTurn(async () => {
    for (const root of roots)
      for (const owner of await namesIn(root))
        for (const upload of await namesIn(join(root, owner)))
          // One that cannot be changed keeps its line, and so its file.
          await forget(join(root, owner, upload), gone).catch(() => undefined)
  })
}

async function forget(folder: string, gone: string): Promise<void> {
  const mark = join(folder, SENT_MARK)
  const known = (await readFile(mark, 'utf8')).split('\n').filter(Boolean)
  const left = known.filter((line) => chatOf(line) !== gone)
  if (left.length === known.length) return
  // Replaced whole, so that a stop halfway loses no other chat's line. The
  // folder keeps its age, which is what pruning goes by.
  const { atime, mtime } = await stat(folder)
  await writeFile(`${mark}.new`, left.map((line) => `${line}\n`).join(''), { mode: 0o600 })
  await rename(`${mark}.new`, mark)
  await utimes(folder, atime, mtime)
}

/** Whether a chat the upload in `folder` was sent in is still kept. */
export function uploadStillSent(folder: string): boolean {
  try {
    return readFileSync(join(folder, SENT_MARK), 'utf8').trim().length > 0
  } catch (error) {
    // Never sent. A mark that is there and cannot be read may name a chat.
    return (error as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}
