import { createReadStream, createWriteStream } from 'node:fs'
import { constants, lstat, open, realpath, writeFile, type FileHandle } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'

import {
  createTailnetFileUploads,
  MOVED_FILES_OWNER,
  type TailnetFilePlace,
} from '../../main/automation/tailnet/tailnet-file-uploads'
import { thePersonsWords, withoutRewound } from '../../main/conversation-history'
import { runGitCommand } from '../../main/git-run'
import { attachedFileName, parseConversationAttachedFiles } from '../../shared/conversation/attachedFiles'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import { safeUploadName, uploadOwnerDir } from '../web/web-uploads'
import {
  isInsideWork,
  MAX_MOVED_FILE_BYTES,
  MAX_MOVED_FILES,
  MAX_MOVED_FILES_BYTES,
  type TransferManifest,
} from './transfer-package'

// The files that a person attached to a chat's messages, when the chat moves
// to another machine. A message names such a file by its path, so its bytes
// have to come along and the path has to change.
//
// A file that is in the work which the git bundle carries is not sent again:
// its path is changed to the one in the new checkout. Git leaves an ignored
// file behind, so that one is sent like a file from anywhere else.
//
// Where the chat arrives, a file goes where a device's files go
// (tailnet-file-uploads.ts), which names it, keeps it for as long as the chat is
// kept, and removes it afterwards. Nothing in the package chooses the place.

/** The paths that messages attached, each once, in the order in which they were first attached. */
function attachedPaths(events: readonly ConversationEvent[]): string[] {
  const paths = new Set<string>()
  for (const event of events)
    if (event.type === 'user_message')
      for (const file of parseConversationAttachedFiles(event.payload?.files) ?? []) paths.add(file.path)
  return [...paths]
}

/** Where `path` is inside `root`, both resolved, or null when it is not in it. */
function insideOf(root: string, path: string): string | null {
  const inside = relative(root, path)
  return !inside || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside) ? null : inside
}

/** Where a file is in the work that the bundle carries, with forward slashes, or null when the bundle lacks it. */
async function placeInWork(root: string, tree: string, path: string): Promise<string | null> {
  const inside = insideOf(root, await realpath(path))
  if (inside === null) return null
  const place = inside.split(sep).join('/')
  const listed = await runGitCommand(root, ['ls-tree', '-z', tree, '--', place])
  return listed.ok && /^100(?:644|755) blob /u.test(listed.stdout) ? place : null
}

/** Copy a file to `at` in `out`. Its size, or null when it is larger than `limit`. */
async function append(out: FileHandle, at: number, path: string, limit: number): Promise<number | null> {
  // Never through a link: only the path that the message names is read.
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const found = await file.stat()
    if (!found.isFile() || found.size > limit) return null
    const buffer = Buffer.alloc(1024 * 1024)
    let copied = 0
    for (;;) {
      const { bytesRead } = await file.read(buffer, 0, buffer.length, copied)
      if (bytesRead === 0) return copied
      // It may be growing while it is read.
      if (copied + bytesRead > limit) return null
      await out.write(buffer, 0, bytesRead, at + copied)
      copied += bytesRead
    }
  } finally {
    await file.close()
  }
}

/**
 * Write the files that the person's messages attached into `outFile`, one
 * after the other, and say which they are. The newest come first, since they
 * matter most when not all of them fit. One that is gone, is not a regular
 * file or does not fit is left out: the machine that takes the chat sees that
 * it is missing.
 */
export async function packFiles(input: {
  events: ConversationEvent[]
  root: string
  tree: string
  outFile: string
}): Promise<Pick<TransferManifest, 'files' | 'inWork'>> {
  const theirs = withoutRewound(input.events).filter((event) => thePersonsWords(event.payload?.origin))
  const root = await realpath(input.root)
  const files: TransferManifest['files'] = []
  const inWork: TransferManifest['inWork'] = []
  let total = 0
  const out = await open(input.outFile, 'w', 0o600)
  try {
    for (const path of attachedPaths(theirs).reverse()) {
      try {
        // A path of another system is relative here, and would be looked for in this process's folder.
        if (!isAbsolute(path) || !(await lstat(path)).isFile()) continue
        const place = await placeInWork(root, input.tree, path)
        if (place !== null) {
          inWork.push({ path, place })
          continue
        }
        if (files.length >= MAX_MOVED_FILES) continue
        const limit = Math.min(MAX_MOVED_FILE_BYTES, MAX_MOVED_FILES_BYTES - total)
        const bytes = await append(out, total, path, limit)
        if (bytes === null) continue
        files.push({ path, bytes })
        total += bytes
      } catch {
        // It is gone, or it cannot be read.
      }
    }
    // What was copied of a last file that turned out not to fit.
    await out.truncate(total)
  } finally {
    await out.close()
  }
  return { files, inWork }
}

export type PlacedFiles = {
  /** The chat's events, with each attached file at its path on this machine. */
  events: ConversationEvent[]
  /** The names of the attached files that are not here. */
  missing: string[]
  /** Remove what was placed, for a caller that fails after it. */
  discard(): void
}

/**
 * Keep the files of a received package on this machine, and name them in its
 * messages by where they are now. A file that did not come gets a path at
 * which nothing is, because its old path may be another file's here.
 */
export async function placeFiles(input: {
  packageFile: string
  /** Where the first file starts in the package. */
  filesAt: number
  manifest: TransferManifest
  /** The checkout that the work arrived in. */
  checkout: string
  uploadsRoot: string
}): Promise<PlacedFiles> {
  const { manifest, uploadsRoot } = input
  const attached = attachedPaths(manifest.events)
  const wanted = new Set(attached)
  const here = new Map<string, string>()
  const placed: TailnetFilePlace[] = []
  const discard = () => {
    for (const spot of placed.splice(0))
      try {
        spot.remove()
      } catch {
        // It goes when the store is next cleaned up.
      }
  }

  const uploads = createTailnetFileUploads({ root: uploadsRoot })
  let start = input.filesAt
  for (const { path, bytes } of manifest.files) {
    const from = start
    start += bytes
    if (!wanted.has(path)) continue
    let spot: TailnetFilePlace | null = null
    try {
      spot = uploads.place(MOVED_FILES_OWNER, attachedFileName(path))
      const created = { flags: 'wx', mode: 0o600 }
      if (bytes === 0) await writeFile(spot.path, '', { flag: created.flags, mode: created.mode })
      else
        await pipeline(
          createReadStream(input.packageFile, { start: from, end: start - 1 }),
          createWriteStream(spot.path, created),
        )
      placed.push(spot)
      here.set(path, spot.path)
    } catch {
      // It could not be kept, so it is one of the missing.
      if (spot) placed.push(spot)
    }
  }

  const checkout = await realpath(input.checkout)
  for (const { path, place } of manifest.inWork) {
    if (!wanted.has(path) || here.has(path) || !isInsideWork(place)) continue
    const at = join(checkout, ...place.split('/'))
    try {
      // A link in the work could lead out of it.
      if ((await lstat(at)).isFile() && insideOf(checkout, await realpath(at)) !== null) here.set(path, at)
    } catch {
      // It is not in the checkout after all, so it is one of the missing.
    }
  }

  const nowhere = new Map<string, string>()
  for (const path of attached)
    if (!here.has(path))
      nowhere.set(
        path,
        join(
          uploadsRoot,
          uploadOwnerDir(MOVED_FILES_OWNER),
          `not-moved-${nowhere.size + 1}`,
          safeUploadName(attachedFileName(path)),
        ),
      )
  const events = manifest.events.map((event) => {
    if (event.type !== 'user_message' || event.payload?.files === undefined) return event
    const { files, ...payload } = event.payload
    const moved = (parseConversationAttachedFiles(files) ?? []).map(({ path }) => ({
      path: here.get(path) ?? nowhere.get(path)!,
    }))
    return { ...event, payload: { ...payload, ...(moved.length ? { files: moved } : {}) } }
  })
  const missing = attachedPaths(withoutRewound(manifest.events))
    .filter((path) => nowhere.has(path))
    .map(attachedFileName)
  return { events, missing, discard }
}
