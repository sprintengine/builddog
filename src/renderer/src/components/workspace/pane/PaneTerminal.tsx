import React, { useEffect, useState } from 'react'

import { copy } from '../../../../../shared/copy'
import type { WorkspacePaneTab } from '../../../../../shared/workspace'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { terminalsOfReach, usePaneReach } from '../../panels/agentChat/paneChat'
import { EmptyState, OutlineButton } from '../../ui'
import { SuspenseFallback } from '../../ui/SuspenseFallback'
import { paneTerminalSessionId } from './paneTerminals'

const PlainTerminalPanel = React.lazy(() => import('../../panels/PlainTerminalPanel'))

const ASK_AGAIN_MS = 3_000

type PaneTerminalProps = { workspaceId: string; tab: WorkspacePaneTab; terminalId: string }

/**
 * A terminal tab's body. The terminal panel starts a shell when none runs,
 * which is right for a tab that the person just opened. A tab that was read
 * back from storage (`attachOnly`) asks the chat's machine first: it shows a
 * shell that still runs, and otherwise says that it ended and lets the person
 * start another.
 */
export function PaneTerminal({ workspaceId, tab, terminalId }: PaneTerminalProps) {
  return tab.attachOnly ? (
    <KeptTerminal key={terminalId} workspaceId={workspaceId} tab={tab} terminalId={terminalId} />
  ) : (
    <PlainTerminalPanel workspaceId={workspaceId} terminalId={terminalId} />
  )
}

function KeptTerminal({ workspaceId, tab, terminalId }: PaneTerminalProps) {
  const reach = usePaneReach(workspaceId)
  const terminals = terminalsOfReach(reach.terminal)
  const [shell, setShell] = useState<'asking' | 'runs' | 'ended' | 'unreached'>('asking')
  // Settled once: a shell that ends while it is on screen says so in the terminal itself.
  const asks = reach.terminal !== null && (shell === 'asking' || shell === 'unreached')

  useEffect(() => {
    if (!asks) return
    let gone = false
    let retry: ReturnType<typeof setTimeout> | null = null
    const ask = () => {
      terminals.terminalStatus(paneTerminalSessionId(terminalId)).then(
        (status) => {
          if (!gone) setShell(status.processAlive ? 'runs' : 'ended')
        },
        () => {
          if (gone) return
          setShell('unreached')
          retry = setTimeout(ask, ASK_AGAIN_MS)
        },
      )
    }
    ask()
    return () => {
      gone = true
      if (retry) clearTimeout(retry)
    }
  }, [asks, terminalId, terminals])

  // With no terminal to reach there, the panel says so and starts nothing.
  if (shell === 'runs' || reach.terminal === null)
    return <PlainTerminalPanel workspaceId={workspaceId} terminalId={terminalId} />
  if (shell === 'asking') return <SuspenseFallback label={copy.workspace.pane.paneTerminal.checking} />
  if (shell === 'unreached') return <EmptyState title={copy.workspace.pane.paneTerminal.notReached} />
  return (
    <EmptyState
      title={copy.workspace.pane.paneTerminal.ended}
      action={
        <OutlineButton
          size="sm"
          onClick={() => useWorkspaceStore.getState().updatePaneTab(workspaceId, tab.id, { attachOnly: false })}
        >
          {copy.workspace.pane.paneTerminal.startAgain}
        </OutlineButton>
      }
    />
  )
}
