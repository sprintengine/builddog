import { isWindowsPath, isWslDriveMountPath, toWslPath, wslToWindowsPath } from '../../../shared/host-paths'
import { powerShellSingleQuoted } from '../../../shared/powershell-quote'
import { listTerminals, writeTerminal, type Terminals } from '../studio/terminals'
import { copy as appCopy } from '../../../shared/copy'
import { outgoingFileDragPayload } from './outgoingFileDrag'

/** The drag type that a file-drop payload is written and read under. */
export const FILE_DROP_MIME = 'application/x-builddog-file-drop'
const BUILDDOG_COMMIT_DROP_MIME = 'application/x-builddog-commit-drop'

export type FileDropPayload = {
  version: 1
  workspaceId: string | null
  rootPath: string
  files: Array<{
    path: string
    name: string
    isDir?: boolean
  }>
}

export type TerminalDropResult = { ok: true; text: string } | { ok: false; message: string }

export function setFileDropData(dataTransfer: DataTransfer, payload: FileDropPayload): void {
  const fileText = payload.files.map((file) => file.path).join('\n')
  dataTransfer.effectAllowed = 'copy'
  dataTransfer.setData(FILE_DROP_MIME, JSON.stringify(payload))
  dataTransfer.setData('text/plain', fileText)
}

export function hasFileDropData(dataTransfer: DataTransfer): boolean {
  const types = Array.from(dataTransfer.types)
  return types.includes(FILE_DROP_MIME) || types.includes('Files')
}

export function setCommitDropData(dataTransfer: DataTransfer, hash: string): void {
  dataTransfer.effectAllowed = 'copy'
  dataTransfer.setData(BUILDDOG_COMMIT_DROP_MIME, hash)
  dataTransfer.setData('text/plain', hash)
}

export function hasCommitDropData(dataTransfer: DataTransfer): boolean {
  return Array.from(dataTransfer.types).includes(BUILDDOG_COMMIT_DROP_MIME)
}

export async function pasteDroppedCommitIntoTerminal(input: {
  dataTransfer: DataTransfer
  sessionId: string
  /** The terminals the session is on: another machine's for a shell there; the window's own unless given. */
  terminals?: Pick<Terminals, 'listTerminals' | 'writeTerminal'>
}): Promise<TerminalDropResult> {
  const hash = parseCommitDropHash(input.dataTransfer)
  if (!hash) return { ok: false, message: appCopy.utils.terminalDrop.noCommitHashWasDropped }

  const terminals = input.terminals ?? { listTerminals, writeTerminal }
  const sessions = await terminals.listTerminals()
  const session = sessions.find((candidate) => candidate.sessionId === input.sessionId && candidate.processAlive)
  if (!session) return { ok: false, message: appCopy.utils.terminalDrop.terminalSessionIsNoLonger }

  await terminals.writeTerminal(input.sessionId, bracketedPaste(hash))
  return { ok: true, text: hash }
}

function parseCommitDropHash(dataTransfer: DataTransfer): string | null {
  const raw = dataTransfer.getData(BUILDDOG_COMMIT_DROP_MIME).trim()
  return /^[0-9a-fA-F]{4,64}$/.test(raw) ? raw : null
}

export async function pasteDroppedFilesIntoTerminal(input: {
  dataTransfer: DataTransfer
  sessionId: string
  workspaceId: string
}): Promise<TerminalDropResult> {
  const payload = parseFileDropPayload(input.dataTransfer)
  if (!payload) return { ok: false, message: appCopy.utils.terminalDrop.thatDropCarriedNoFile }
  return sendFileDropToTerminal({
    payload,
    sessionId: input.sessionId,
    workspaceId: input.workspaceId,
  })
}

// Send a FileDropPayload to a terminal session as the paths it names.
export async function sendFileDropToTerminal(input: {
  payload: FileDropPayload
  sessionId: string
  workspaceId: string
}): Promise<TerminalDropResult> {
  const { payload } = input
  if (payload.workspaceId && payload.workspaceId !== input.workspaceId) {
    return { ok: false, message: appCopy.utils.terminalDrop.dropFilesIntoATerminal }
  }

  const sessions = await listTerminals()
  const session = sessions.find((candidate) => candidate.sessionId === input.sessionId && candidate.processAlive)
  if (!session) return { ok: false, message: appCopy.utils.terminalDrop.terminalSessionIsNoLonger }

  const text = formatDroppedPathsForTerminal(payload, session)
  if (!text) return { ok: false, message: appCopy.utils.terminalDrop.noValidFilePathWas }

  await writeTerminal(input.sessionId, bracketedPaste(text))
  return { ok: true, text }
}

function parseFileDropPayload(dataTransfer: DataTransfer): FileDropPayload | null {
  const raw = dataTransfer.getData(FILE_DROP_MIME)
  // Only fall back to native Files when the studio's MIME entry is entirely
  // absent — a present-but-malformed entry stays a rejection. Files this
  // window is dragging out through the system are the rows they were.
  if (!raw) return outgoingFileDragPayload(dataTransfer) ?? parseNativeFileDropPayload(dataTransfer)
  return parseFileDropJson(raw)
}

/**
 * The published module-facing parse (mirrored verbatim by @builddog/extension-sdk
 * and parity-tested against it): strictly the studio's MIME entry — no
 * native-Files fallback — returning null on a missing entry, unparseable JSON,
 * an unknown version, or an invalid shape. Never throws.
 */
export function readFileDropPayload(dataTransfer: DataTransfer): FileDropPayload | null {
  const raw = dataTransfer.getData(FILE_DROP_MIME)
  if (!raw) return null
  return parseFileDropJson(raw)
}

function parseFileDropJson(raw: string): FileDropPayload | null {
  try {
    const value = JSON.parse(raw) as Partial<FileDropPayload>
    if (
      value.version !== 1 ||
      (value.workspaceId !== null && typeof value.workspaceId !== 'string') ||
      typeof value.rootPath !== 'string'
    ) {
      return null
    }
    if (!Array.isArray(value.files)) return null

    // Entries are rebuilt, never passed through: an invalid or non-boolean
    // isDir is skipped (`file.isDir ?` downstream must never see a truthy
    // non-boolean like 'false'), and unknown extra properties are dropped.
    const files: FileDropPayload['files'] = []
    for (const file of value.files) {
      if (
        !file ||
        typeof file.path !== 'string' ||
        file.path.trim().length === 0 ||
        typeof file.name !== 'string' ||
        (file.isDir !== undefined && typeof file.isDir !== 'boolean')
      ) {
        continue
      }
      files.push({
        path: file.path,
        name: file.name,
        ...(file.isDir === undefined ? {} : { isDir: file.isDir }),
      })
    }

    if (!files.length) return null
    return {
      version: 1,
      workspaceId: value.workspaceId,
      rootPath: value.rootPath,
      files,
    }
  } catch {
    return null
  }
}

function parseNativeFileDropPayload(dataTransfer: DataTransfer): FileDropPayload | null {
  const files = Array.from(dataTransfer.files)
    .map((file) => {
      const path = getNativeFilePath(file)
      return path ? { path, name: file.name } : null
    })
    .filter((file): file is { path: string; name: string } => Boolean(file))

  if (!files.length) return null

  return {
    version: 1,
    workspaceId: null,
    rootPath: '',
    files,
  }
}

function getNativeFilePath(file: File): string | null {
  const path = window.api.getPathForFile(file) || (file as File & { path?: unknown }).path
  return typeof path === 'string' && path.trim() ? path : null
}

export function formatDroppedPathsForTerminal(payload: FileDropPayload, session: TerminalSessionSnapshot): string {
  const style = session.pathStyle ?? inferPathStyle(session.cwd ?? payload.rootPath)
  return payload.files
    .map((file) => {
      const relativeRoot = file.isDir ? payload.rootPath : session.cwd
      return formatDroppedPath(file.path, relativeRoot || payload.rootPath, style)
    })
    .filter(Boolean)
    .map((pathValue) => quotePathForTerminal(pathValue, style))
    .join(' ')
}

function formatDroppedPath(filePath: string, cwd: string, style: TerminalPathStyle): string {
  if (!isSafeDroppedPath(filePath)) return ''
  const relative = getRelativePath(cwd, filePath, style)
  if (relative) return normalizeSeparatorsForStyle(relative, style)
  return normalizeSeparatorsForStyle(toRuntimePath(filePath, style), style)
}

function isSafeDroppedPath(pathValue: string): boolean {
  return !/[\x00-\x1F\x7F]/.test(pathValue)
}

export function bracketedPaste(text: string): string {
  // A paste-end inside the text would close the bracket early and turn the
  // remainder into typed input; nothing a paste carries may contain one.
  return `\x1b[200~${text.replace(/\x1b\[201~/g, '')}\x1b[201~`
}

function quotePathForTerminal(pathValue: string, style: TerminalPathStyle): string {
  if (style === 'windows') {
    return powerShellSingleQuoted(pathValue)
  }

  return `'${pathValue.replace(/'/g, `'"'"'`)}'`
}

function getRelativePath(parentPath: string, childPath: string, style: TerminalPathStyle): string | null {
  const parent = toComparablePath(parentPath, style)
  const child = toComparablePath(childPath, style)
  if (parent === child || !child.startsWith(`${parent}/`)) return null

  const runtimeParent = normalizeComparableShape(toRuntimePath(parentPath, style))
  const runtimeChild = normalizeComparableShape(toRuntimePath(childPath, style))
  return runtimeChild.slice(runtimeParent.length + 1)
}

function toComparablePath(pathValue: string, style: TerminalPathStyle): string {
  const runtimePath = toRuntimePath(pathValue, style)
  const normalized = normalizeComparableShape(runtimePath)
  return style === 'windows' || style === 'wsl' ? normalized.toLowerCase() : normalized
}

function normalizeComparableShape(pathValue: string): string {
  return pathValue.replace(/\\/g, '/').replace(/\/+$/, '')
}

function toRuntimePath(pathValue: string, style: TerminalPathStyle): string {
  if (style === 'wsl') return toWslPath(pathValue)
  if (style === 'windows') return wslToWindowsPath(pathValue)
  return pathValue.replace(/\\/g, '/')
}

function normalizeSeparatorsForStyle(pathValue: string, style: TerminalPathStyle): string {
  return style === 'windows' ? pathValue.replace(/\//g, '\\') : pathValue.replace(/\\/g, '/')
}

function inferPathStyle(pathValue: string): TerminalPathStyle {
  if (isWindowsPath(pathValue)) return 'windows'
  // The shared answer, which also reads a bare drive root (`/mnt/c`) as WSL.
  if (isWslDriveMountPath(pathValue)) return 'wsl'
  return 'posix'
}
