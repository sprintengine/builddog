import { access, readdir, readFile, stat } from 'fs/promises'
import { extname } from 'path'
import { pathToFileURL } from 'url'
import { imageMimeType, mediaMimeType } from './filesystem-image'
import {
  MAX_ATTACH_IMAGE_READ_BYTES,
  MAX_IMAGE_DATA_URL_BYTES,
  MAX_MEDIA_READ_BYTES,
  MAX_TEXT_FILE_READ_BYTES,
} from './filesystem-read-limits'
import { readConfinedFile } from './confined-file'
import { checkWorkspaceFolder, pathExists } from './filesystem-workspace'
import { expandHomePath } from './home-path'
import { createProjectLogoResolver, readProjectIconFile, type ProjectLogoIo } from './project-logo'
import { namesNetworkLocation } from '../shared/network-paths'
import { copy } from '../shared/copy'

const BINARY_SNIFF_BYTES = 4096
const MAX_CONTROL_CHARACTER_RATIO = 0.05

export { MAX_ATTACH_IMAGE_READ_BYTES, MAX_IMAGE_DATA_URL_BYTES, MAX_TEXT_FILE_READ_BYTES }

/**
 * A picture too large to attach, or a video or sound too large to play. Its message is meant for the person, so the
 * server answers it as a `too_large` refusal in these words, where any other
 * failure of a read is told only as "could not carry that out".
 */
export class FileTooLargeToReadError extends Error {}

/**
 * What the reads that hand a file to the OS need: the shell's file manager and
 * browser. Electron's `shell` in main; absent in the Studio server, which reads
 * files for the chat view and opens nothing on a screen.
 */
export type FileOpener = {
  showItemInFolder(path: string): void
  openExternal(url: string): Promise<void>
}

export function createFilesystemReadHandlers(options: { opener?: FileOpener; projectLogoIo?: ProjectLogoIo } = {}) {
  const { opener } = options
  const os = (): FileOpener => {
    if (!opener) throw new Error(copy.server.filesystemRead.openingAFileOnScreen)
    return opener
  }
  // One resolver per handler set, so the hit cache outlives a single project
  // open and a re-open costs a stat instead of a directory scan.
  // The logo is decoded with the shell's image codec, so only the shell resolves it.
  const projectLogos = options.projectLogoIo ? createProjectLogoResolver(options.projectLogoIo) : null

  return {
    detectProjectLogo(folderPath: string) {
      return projectLogos ? projectLogos.resolve(folderPath) : Promise.resolve(null)
    },
    // Not cached here: a chosen icon is read once per session by the renderer's
    // own store, and re-read when the person picks again.
    readProjectIconFile(filePath: string) {
      const io = options.projectLogoIo
      return io && typeof filePath === 'string' ? readProjectIconFile(filePath, io) : Promise.resolve(null)
    },
    async readDirectory(dirPath: string) {
      const entries = await readdir(dirPath, { withFileTypes: true })
      return entries.map((entry) => ({ name: entry.name, isDir: entry.isDirectory() }))
    },
    /**
     * Read a text file. `confined`: `filePath` is a real path checked to be
     * inside a folder, and is read without following a link put there since.
     */
    async readTextFile(filePath: string, options: { confined?: boolean } = {}) {
      const targetStats = await stat(filePath)
      if (!targetStats.isFile()) {
        throw new Error(copy.server.filesystemRead.onlyFilesCanBeRead)
      }
      if (targetStats.size > MAX_TEXT_FILE_READ_BYTES) {
        throw new Error(
          copy.server.filesystemRead.fileIsTooLargeTo(
            formatBytes(targetStats.size),
            formatBytes(MAX_TEXT_FILE_READ_BYTES),
          ),
        )
      }

      // The stat above may be of a file swapped since: the confined read holds the same limit itself.
      const content = options.confined
        ? await readConfinedFile(filePath, { maxBytes: MAX_TEXT_FILE_READ_BYTES })
        : await readFile(filePath)
      if (looksLikeBinary(content)) {
        throw new Error(copy.server.filesystemRead.fileAppearsToBeBinary)
      }

      return content.toString('utf-8')
    },
    /**
     * Read a picture as a data URL. `purpose: 'attach'` reads it to be attached
     * to a message, under the attachment's own ceiling: the composer shrinks
     * it afterwards, so a screenshot larger than a preview allows still fits.
     * `purpose: 'play'` reads a video or a sound instead, and no picture.
     */
    async readImageDataUrl(requested: string, options: { purpose?: 'attach' | 'play' } = {}) {
      // Refused before the disk is asked: on Windows a stat of a UNC path is a
      // connection to that server offering it the person's credentials.
      if (typeof requested !== 'string' || namesNetworkLocation(requested))
        throw new Error(copy.server.filesystemRead.imagesOnAnotherComputerAre)
      const filePath = expandHomePath(requested)
      const mimeType = options.purpose === 'play' ? mediaMimeType(filePath) : imageMimeType(filePath)
      if (!mimeType) throw new Error(copy.server.filesystemRead.unsupportedImageFileType)
      const targetStats = await stat(filePath)
      if (!targetStats.isFile()) {
        throw new Error(copy.server.filesystemRead.onlyFilesCanBeRead)
      }
      if (options.purpose === 'attach') {
        if (targetStats.size > MAX_ATTACH_IMAGE_READ_BYTES)
          throw new FileTooLargeToReadError(
            copy.server.filesystemRead.imageTooLargeToAttach(
              formatBytes(targetStats.size),
              formatBytes(MAX_ATTACH_IMAGE_READ_BYTES),
            ),
          )
      } else if (options.purpose === 'play') {
        if (targetStats.size > MAX_MEDIA_READ_BYTES)
          throw new FileTooLargeToReadError(
            copy.server.filesystemRead.mediaTooLargeToPlay(
              formatBytes(targetStats.size),
              formatBytes(MAX_MEDIA_READ_BYTES),
            ),
          )
      } else if (targetStats.size > MAX_IMAGE_DATA_URL_BYTES) {
        throw new Error(
          copy.server.filesystemRead.imageIsTooLargeTo(
            formatBytes(targetStats.size),
            formatBytes(MAX_IMAGE_DATA_URL_BYTES),
          ),
        )
      }
      const content = await readFile(filePath)
      return `data:${mimeType};base64,${content.toString('base64')}`
    },
    async statPath(targetPath: string) {
      const targetStats = await stat(expandHomePath(targetPath))
      return {
        isFile: targetStats.isFile(),
        isDirectory: targetStats.isDirectory(),
        sizeBytes: targetStats.size,
        modifiedAt: targetStats.mtime.toISOString(),
        modifiedAtMs: targetStats.mtimeMs,
      }
    },
    pathExists,
    checkWorkspaceFolder,
    async showItemInFolder(targetPath: string) {
      await access(targetPath)
      os().showItemInFolder(targetPath)
    },
    async openHtmlFileInBrowser(targetPath: string) {
      const extension = extname(targetPath).toLowerCase()
      if (extension !== '.html' && extension !== '.htm') {
        throw new Error(copy.server.filesystemRead.onlyHTMLFilesCanBe)
      }

      const targetStats = await stat(targetPath)
      if (!targetStats.isFile()) {
        throw new Error(copy.server.filesystemRead.onlyFilesCanBeOpened)
      }

      await os().openExternal(pathToFileURL(targetPath).toString())
    },
  }
}

export function looksLikeBinary(content: Buffer): boolean {
  if (content.length === 0) return false
  const sample = content.subarray(0, Math.min(content.length, BINARY_SNIFF_BYTES))
  let controlCharacters = 0

  for (const byte of sample) {
    if (byte === 0) return true
    const isAllowedControl = byte === 0x09 || byte === 0x0a || byte === 0x0d || byte === 0x1b
    if (byte < 0x20 && !isAllowedControl) controlCharacters += 1
  }

  return controlCharacters / sample.length > MAX_CONTROL_CHARACTER_RATIO
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kib = bytes / 1024
  // Rounded first, so just under a MiB reads 1.0 MiB, not 1024.0 KiB.
  if (Number(kib.toFixed(1)) < 1024) return `${kib.toFixed(1)} KiB`
  return `${(kib / 1024).toFixed(1)} MiB`
}
