import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'

import { STUDIO_EXTENSION_ARCHIVE_LIMITS } from '../../../packages/studio-protocol/src/modules'
import { copy } from '../../shared/copy'
import { buildTar } from '../hosts/wsl-install'

// An extension's folder sent over the BuildDog protocol (`extension-upload`):
// a gzip-compressed tar with extension.json at its root, which a server
// unpacks into a fresh folder of its own and then installs as it installs any
// folder (module-lifecycle.ts). This is a new way to put code on a machine, so
// the unpacking trusts nothing in the archive. It writes only regular files
// and folders, each at a relative path that stays inside the folder that it
// was given, never over a file that is already there, and it stops at the
// limits that `STUDIO_EXTENSION_ARCHIVE_LIMITS` holds. A link, a device or any
// other kind of entry refuses the whole archive. Every file is created here,
// so no link inside the folder can carry a write elsewhere.

const BLOCK = 512
const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

export type ExtensionArchiveLimits = { archiveBytes: number; unpackedBytes: number; entries: number }

/** Every regular file of an extension's folder, by its path inside the folder. Links are left out, as an install leaves them out. */
export async function extensionFolderFiles(
  folder: string,
): Promise<Array<{ path: string; data: Buffer; mode: number }>> {
  const out: Array<{ path: string; data: Buffer; mode: number }> = []
  const walk = async (at: string): Promise<void> => {
    for (const entry of await readdir(at, { withFileTypes: true })) {
      const path = join(at, entry.name)
      if (entry.isDirectory()) await walk(path)
      else if (entry.isFile())
        out.push({
          path: relative(folder, path).split(sep).join('/'),
          data: await readFile(path),
          // A script that a local MCP server runs keeps being one.
          mode: ((await stat(path)).mode & 0o111) !== 0 ? 0o755 : 0o644,
        })
    }
  }
  await walk(folder)
  return out
}

/** An extension's folder as the archive that `extension.install` takes by its `uploadId`. */
export async function packExtensionFolder(folder: string): Promise<Buffer> {
  return gzipAsync(buildTar(await extensionFolderFiles(folder)))
}

/** A NUL-ended text field of a tar header. */
function text(header: Buffer, start: number, length: number): string {
  const raw = header.subarray(start, start + length)
  const end = raw.indexOf(0)
  return raw.subarray(0, end === -1 ? length : end).toString('utf8')
}

/** An octal number field of a tar header, or null when it is not one (the base-256 form included). */
function octal(header: Buffer, start: number, length: number): number | null {
  const value = text(header, start, length).trim()
  return /^[0-7]{0,12}$/u.test(value) ? (value === '' ? 0 : Number.parseInt(value, 8)) : null
}

/** Whether a header's checksum is the sum of its bytes, with the checksum field read as spaces. */
function checksumHolds(header: Buffer): boolean {
  let sum = 0
  for (let index = 0; index < BLOCK; index += 1) sum += index >= 148 && index < 156 ? 0x20 : header[index]!
  return octal(header, 148, 8) === sum
}

/**
 * The segments of a path inside the folder, or null for any path that could
 * reach outside it or that reads otherwise on another system: an absolute
 * path, `..` or `.`, an empty segment, a backslash, a colon or a NUL.
 */
function segmentsOf(name: string): string[] | null {
  const path = name.endsWith('/') ? name.slice(0, -1) : name
  if (path === '' || path.startsWith('/') || /[\\:\0]/u.test(path)) return null
  const segments = path.split('/')
  return segments.some((segment) => segment === '' || segment === '.' || segment === '..') ? null : segments
}

export type UnpackedArchive = { ok: true; files: number; bytes: number } | { ok: false; message: string }

/**
 * Unpack an extension's archive into `into`, a fresh empty folder that the
 * caller made and removes. Refused in words when the archive is larger than
 * the limits, damaged, or holds anything but files and folders inside the
 * extension's folder. What a refused archive wrote before it was refused is
 * left for the caller to remove with the folder.
 */
export async function unpackExtensionArchive(
  archive: Buffer,
  into: string,
  limits: ExtensionArchiveLimits = STUDIO_EXTENSION_ARCHIVE_LIMITS,
): Promise<UnpackedArchive> {
  const words = copy.main.modules.extensionArchive
  const mib = (bytes: number) => Math.round(bytes / (1024 * 1024))
  if (archive.length > limits.archiveBytes)
    return { ok: false, message: words.archiveTooLarge(mib(limits.archiveBytes)) }
  if (archive.length < 2 || archive[0] !== 0x1f || archive[1] !== 0x8b)
    return { ok: false, message: words.notAnArchive }
  let tar: Buffer
  try {
    // A header and its padding take at most two blocks for each entry, and the end takes a record.
    tar = await gunzipAsync(archive, { maxOutputLength: limits.unpackedBytes + (limits.entries + 20) * 2 * BLOCK })
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE'
      ? { ok: false, message: words.unpackedTooLarge(mib(limits.unpackedBytes)) }
      : { ok: false, message: words.notAnArchive }
  }
  let offset = 0
  let entries = 0
  let bytes = 0
  let files = 0
  for (;;) {
    if (offset + BLOCK > tar.length) return { ok: false, message: words.damaged }
    const header = tar.subarray(offset, offset + BLOCK)
    // The archive's end: a block of zeros.
    if (header.every((byte) => byte === 0)) break
    if (!checksumHolds(header)) return { ok: false, message: words.damaged }
    const size = octal(header, 124, 12)
    if (size === null) return { ok: false, message: words.damaged }
    const prefix = text(header, 345, 155)
    const name = prefix ? `${prefix}/${text(header, 0, 100)}` : text(header, 0, 100)
    entries += 1
    if (entries > limits.entries) return { ok: false, message: words.tooManyEntries(limits.entries) }
    const type = String.fromCharCode(header[156]!)
    if (type !== '0' && type !== '\0' && type !== '5') return { ok: false, message: words.notAFileOrFolder(name) }
    const segments = segmentsOf(name)
    if (!segments) return { ok: false, message: words.pathEscapes(name) }
    const target = join(into, ...segments)
    const inside = relative(into, target)
    if (inside === '' || inside.startsWith('..') || isAbsolute(inside))
      return { ok: false, message: words.pathEscapes(name) }
    const start = offset + BLOCK
    const padded = Math.ceil(size / BLOCK) * BLOCK
    if (start + padded > tar.length) return { ok: false, message: words.damaged }
    try {
      if (type === '5') await mkdir(target, { recursive: true })
      else {
        bytes += size
        if (bytes > limits.unpackedBytes)
          return { ok: false, message: words.unpackedTooLarge(mib(limits.unpackedBytes)) }
        await mkdir(dirname(target), { recursive: true })
        const mode = ((octal(header, 100, 8) ?? 0) & 0o111) !== 0 ? 0o755 : 0o644
        // `wx`: never over something already there, so a path given twice is refused.
        await writeFile(target, tar.subarray(start, start + size), { flag: 'wx', mode })
        files += 1
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EEXIST' || code === 'ENOTDIR' || code === 'EISDIR') return { ok: false, message: words.twice(name) }
      throw error
    }
    offset = start + padded
  }
  return { ok: true, files, bytes }
}
