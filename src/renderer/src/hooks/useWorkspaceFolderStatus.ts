import { useCallback, useEffect, useMemo, useState } from 'react'
import { useWorkspaceStore } from '../store/workspaceStore'
import { openWorkspaceIds } from '../utils/agentWorktreeCleanup'
import { ensureChatWorktree } from '../utils/chatWorktreeRestore'
import { filesApi } from '../studio/files'
import { copy } from '../../../shared/copy'
import { usePaneReach } from '../components/panels/agentChat/paneChat'
import { usePaneFolder } from '../components/panels/agentChat/paneFolder'

type FolderCheckState = {
  path: string | null
  status: 'idle' | 'checking' | 'ready' | 'missing' | 'inaccessible' | 'timeout'
  message?: string
  checkedPath?: string
}

export type WorkspaceFolderStatus = {
  folderPath: string | null
  folderReadyPath: string | null
  folderMissing: boolean
  checkingFolder: boolean
  status: FolderCheckState['status']
  message: string | null
  checkedPath: string | null
  recheckFolder: () => Promise<boolean>
}

/**
 * The folder check, after the chat's worktree is brought back when it needs to
 * be. A restore that failed is the answer: something may well sit at the path
 * (a worktree pool slot given to another chat since, a folder put there by
 * hand), but it is not this chat's worktree, and reading it as ready would let
 * the chat's panels work in someone else's checkout.
 */
async function checkAfterRestore(
  workspaceId: string,
  folderPath: string,
  restore: boolean,
): Promise<WorkspaceFolderCheckResult> {
  if (restore && !(await ensureChatWorktree(workspaceId))) {
    return {
      ok: false,
      status: 'missing',
      path: folderPath,
      checkedPath: folderPath,
      message: copy.hooks.useWorkspaceFolderStatus.couldnTRestoreThisChat,
    }
  }
  return filesApi.checkWorkspaceFolder(folderPath)
}

export function useWorkspaceFolderStatus(workspaceId: string): WorkspaceFolderStatus {
  // The folder is looked at where the chat lives: an SSH machine's or a WSL
  // distribution's is asked of that machine's Studio, by its path
  // (`studio/paneStudio.ts`). A paired desktop's is not this window's to look
  // at. A folder on another machine is never marked missing here: not
  // reaching it says only that the machine is away, and its own record is
  // that machine's.
  const reach = usePaneReach(workspaceId)
  // Its record's, or for a chat kept by its address alone, its machine's list's (`usePaneFolder`).
  const paneFolder = usePaneFolder(workspaceId)
  const folderPath = reach.files ? paneFolder.folderPath : null
  const marksMissing = reach.machine === null
  const persistedMissing = useWorkspaceStore(
    (s) => marksMissing && (s.workspaces.find((w) => w.id === workspaceId)?.folderMissing ?? false),
  )
  const markFolderMissing = useWorkspaceStore((s) => s.setFolderMissing)
  const setFolderMissing = useCallback(
    (id: string, missing: boolean) => {
      if (marksMissing) markFolderMissing(id, missing)
    },
    [markFolderMissing, marksMissing],
  )
  // The cleanup's mark on a chat whose worktree it gave back. Arriving while
  // the chat is mounted, it is news about the folder, so the folder is looked
  // at again. Brought back only for a chat open in some window: a chat merely
  // kept mounted behind another would otherwise bring its worktree straight
  // back after every sweep, and does so once it is opened.
  const reclaimedAt = useWorkspaceStore((s) => s.workspaces.find((w) => w.id === workspaceId)?.worktree?.reclaimedAt)
  const openInAWindow = useWorkspaceStore((s) => openWorkspaceIds(s).includes(workspaceId))
  const restoreHere = reclaimedAt === undefined || openInAWindow
  const [checkState, setCheckState] = useState<FolderCheckState>({
    path: null,
    status: 'idle',
  })

  const applyCheckResult = useCallback(
    (path: string, result: WorkspaceFolderCheckResult) => {
      setCheckState({
        path,
        status: result.ok ? 'ready' : result.status,
        message: result.message,
        checkedPath: result.checkedPath,
      })
      setFolderMissing(workspaceId, !result.ok)
    },
    [setFolderMissing, workspaceId],
  )

  const recheckFolder = useCallback(async () => {
    if (!folderPath) {
      setCheckState({ path: null, status: 'idle' })
      setFolderMissing(workspaceId, false)
      return true
    }

    setCheckState({ path: folderPath, status: 'checking' })
    try {
      const result = await checkAfterRestore(workspaceId, folderPath, true)
      applyCheckResult(folderPath, result)
      return result.ok
    } catch (error) {
      applyCheckResult(folderPath, {
        ok: false,
        status: 'inaccessible',
        path: folderPath,
        checkedPath: folderPath,
        message:
          error instanceof Error ? error.message : copy.hooks.useWorkspaceFolderStatus.failedToCheckWorkspaceFolder,
      })
      return false
    }
  }, [applyCheckResult, folderPath, setFolderMissing, workspaceId])

  useEffect(() => {
    let cancelled = false

    if (!folderPath) {
      setCheckState({ path: null, status: 'idle' })
      setFolderMissing(workspaceId, false)
      return
    }

    setCheckState({ path: folderPath, status: 'checking' })
    // A chat whose worktree the cleanup gave back gets it back before the
    // folder is judged: until then the panels wait on 'checking', which is
    // what keeps a terminal from starting in a folder that is not there yet.
    checkAfterRestore(workspaceId, folderPath, restoreHere)
      .then((result) => {
        if (!cancelled) applyCheckResult(folderPath, result)
      })
      .catch((error) => {
        if (!cancelled) {
          applyCheckResult(folderPath, {
            ok: false,
            status: 'inaccessible',
            path: folderPath,
            checkedPath: folderPath,
            message:
              error instanceof Error ? error.message : copy.hooks.useWorkspaceFolderStatus.failedToCheckWorkspaceFolder,
          })
        }
      })

    return () => {
      cancelled = true
    }
  }, [applyCheckResult, folderPath, reclaimedAt, restoreHere, setFolderMissing, workspaceId])

  return useMemo(() => {
    const checkedCurrentPath = checkState.path === folderPath
    const status = checkedCurrentPath ? checkState.status : folderPath ? 'checking' : 'idle'
    const folderMissing =
      Boolean(folderPath) &&
      (status === 'missing' || status === 'inaccessible' || status === 'timeout' || persistedMissing)
    const checkingFolder = Boolean(folderPath) && status === 'checking'
    const folderReadyPath = Boolean(folderPath) && status === 'ready' && !folderMissing ? folderPath : null

    return {
      folderPath,
      folderReadyPath,
      folderMissing,
      checkingFolder,
      status,
      message: checkedCurrentPath ? (checkState.message ?? null) : null,
      checkedPath: checkedCurrentPath ? (checkState.checkedPath ?? null) : null,
      recheckFolder,
    }
  }, [checkState, folderPath, persistedMissing, recheckFolder])
}
