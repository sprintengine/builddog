import React, { useCallback, useState } from 'react'
import { CursorErrorPopover } from '../ui/CursorErrorPopover'
import { TerminalLinkMenu } from './TerminalLinkMenu'
import type { TerminalLinkTarget } from '../../utils/terminalLinkActions'
import {
  hasCommitDropData,
  hasFileDropData,
  pasteDroppedCommitIntoTerminal,
  pasteDroppedFilesIntoTerminal,
} from '../../utils/terminalDrop'
import { filesApi } from '../../studio/files'
import type { Terminals } from '../../studio/terminals'
import { copy as appCopy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'

type Anchor = { x: number; y: number }

/** The session a drop is typed into, or why this pane takes none. */
type DropDestination =
  { sessionId: string; terminals?: Pick<Terminals, 'listTerminals' | 'writeTerminal'> } | { refused: string }

/**
 * What a link's path is on this computer. `statPath` rejects for a path that is
 * gone or unreadable, and that routes to the error popover, so a dead link never
 * opens a menu of actions that would all fail.
 */
export async function inspectLinkedPath(path: string): Promise<{ exists: boolean; isDirectory: boolean }> {
  try {
    const stat = await filesApi.statPath(path)
    return { exists: true, isDirectory: stat.isDirectory }
  } catch {
    return { exists: false, isDirectory: false }
  }
}

/**
 * What a terminal pane shows over its terminal, for an agent's pane and a shell's
 * alike: the drop highlight, the menu a clicked link opens (it asks where to go
 * rather than firing one hard-wired action), and a failed drop or dead link said
 * at the pointer that raised it, not in a corner toast.
 */
export function useTerminalPaneOverlays(
  workspaceId: string,
  dropDestination: (kind: 'commit' | 'files') => DropDestination,
) {
  const [dragOver, setDragOver] = useState(false)
  const [error, setError] = useState<(Anchor & { message: string }) | null>(null)
  const [linkMenu, setLinkMenu] = useState<
    (Anchor & { target: TerminalLinkTarget; line?: number; column?: number }) | null
  >(null)

  // What the terminal's links do when clicked, for a pane whose paths resolve
  // under `workspaceRoot`. Stable, so the effect that builds the terminal can use it.
  const linkHandlers = useCallback(
    (workspaceRoot: string | null) => ({
      onActivateFile: (
        file: { resolvedPath: string; isDirectory: boolean; line?: number; column?: number },
        { x, y }: Anchor,
      ): void => {
        const { resolvedPath, isDirectory, line, column } = file
        setLinkMenu({ target: { kind: 'file', resolvedPath, isDirectory, workspaceRoot }, x, y, line, column })
      },
      onActivateUrl: (url: string, { x, y }: Anchor): void => setLinkMenu({ target: { kind: 'url', url }, x, y }),
      onOpenError: (message: string, { x, y }: Anchor): void => setError({ message, x, y }),
    }),
    [],
  )

  const drop = async (event: React.DragEvent<HTMLDivElement>): Promise<void> => {
    const { dataTransfer, clientX: x, clientY: y } = event
    const isCommit = hasCommitDropData(dataTransfer)
    if (!hasFileDropData(dataTransfer) && !isCommit) return
    event.preventDefault()
    setDragOver(false)

    const destination = dropDestination(isCommit ? 'commit' : 'files')
    if ('refused' in destination) {
      setError({ message: destination.refused, x, y })
      return
    }
    try {
      const result = isCommit
        ? await pasteDroppedCommitIntoTerminal({ dataTransfer, ...destination })
        : await pasteDroppedFilesIntoTerminal({ dataTransfer, sessionId: destination.sessionId, workspaceId })
      if (!result.ok) setError({ message: result.message, x, y })
    } catch (failure) {
      const { couldNotDropTheCommit, couldNotDropTheFile } = appCopy.panels.terminalView
      setError({ message: errorMessage(failure, isCommit ? couldNotDropTheCommit : couldNotDropTheFile), x, y })
    }
  }

  const dropHandlers = {
    onDragOver: (event: React.DragEvent<HTMLDivElement>) => {
      if (!hasFileDropData(event.dataTransfer) && !hasCommitDropData(event.dataTransfer)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
      setDragOver(true)
    },
    onDragLeave: (event: React.DragEvent<HTMLDivElement>) => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
      setDragOver(false)
    },
    onDrop: (event: React.DragEvent<HTMLDivElement>) => void drop(event),
  }

  const overlays = (
    <>
      {dragOver ? (
        <div className="pointer-events-none absolute inset-2 z-10 rounded-md border border-[color:var(--accent-primary)] bg-[color:var(--accent-primary-soft)]" />
      ) : null}
      {error ? (
        <CursorErrorPopover
          key={`${error.x},${error.y},${error.message}`}
          message={error.message}
          anchor={{ x: error.x, y: error.y }}
          onDismiss={() => setError(null)}
        />
      ) : null}
      {linkMenu ? (
        <TerminalLinkMenu
          workspaceId={workspaceId}
          {...linkMenu}
          onClose={() => setLinkMenu(null)}
          onError={(message) => setError({ message, x: linkMenu.x, y: linkMenu.y })}
        />
      ) : null}
    </>
  )

  return { linkHandlers, dropHandlers, overlays }
}
