import { access } from 'fs/promises'
import type { WorkspaceFolderCheckResult } from '../shared/electron-api'
import { wslToWindowsPath } from '../shared/host-paths'
import { copy } from '../shared/copy'

export function isMissingPathError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
}

export async function pathExists(targetPath: string): Promise<boolean> {
  const result = await checkWorkspaceFolder(targetPath)
  return result.ok
}

function getFsErrorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined
}

async function checkPathAccess(targetPath: string): Promise<{ ok: true } | { ok: false; code?: string }> {
  try {
    await access(targetPath)
    return { ok: true }
  } catch (error) {
    return { ok: false, code: getFsErrorCode(error) }
  }
}

async function accessWithTimeout(targetPath: string, timeoutMs = 5000): Promise<WorkspaceFolderCheckResult> {
  let timeoutId: NodeJS.Timeout | null = null
  try {
    const result = await Promise.race([
      checkPathAccess(targetPath),
      new Promise<'timeout'>((resolve) => {
        timeoutId = setTimeout(() => resolve('timeout'), timeoutMs)
      }),
    ])

    if (result === 'timeout') {
      return {
        ok: false,
        status: 'timeout',
        path: targetPath,
        checkedPath: targetPath,
        message: copy.main.filesystemWorkspace.timedOutCheckingWorkspaceFolder(targetPath),
      }
    }

    if (result.ok) {
      return {
        ok: true,
        status: 'ready',
        path: targetPath,
        checkedPath: targetPath,
        message: copy.main.filesystemWorkspace.workspaceFolderIsReady(targetPath),
      }
    }

    return {
      ok: false,
      status: result.code === 'EACCES' || result.code === 'EPERM' ? 'inaccessible' : 'missing',
      path: targetPath,
      checkedPath: targetPath,
      message:
        result.code === 'EACCES' || result.code === 'EPERM'
          ? copy.main.filesystemWorkspace.workspaceFolderIsNotAccessible(targetPath)
          : copy.main.filesystemWorkspace.workspaceFolderDoesNotExist(targetPath),
      code: result.code,
    }
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}

export async function checkWorkspaceFolder(targetPath: string): Promise<WorkspaceFolderCheckResult> {
  const trimmedPath = targetPath?.trim()
  if (!trimmedPath) {
    return {
      ok: false,
      status: 'missing',
      path: '',
      checkedPath: '',
      message: copy.main.filesystemWorkspace.workspaceFolderPathIsEmpty,
    }
  }

  const direct = await accessWithTimeout(trimmedPath)
  if (direct.ok || process.platform !== 'win32') return direct

  const windowsPath = wslToWindowsPath(trimmedPath)
  if (windowsPath === trimmedPath) return direct

  const normalized = await accessWithTimeout(windowsPath)
  return {
    ...normalized,
    path: trimmedPath,
    checkedPath: windowsPath,
    message: normalized.ok ? copy.main.filesystemWorkspace.workspaceFolderIsReady2(trimmedPath) : normalized.message,
  }
}
