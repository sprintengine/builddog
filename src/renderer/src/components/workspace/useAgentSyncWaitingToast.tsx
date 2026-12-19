import { useEffect } from 'react'

import type { AgentSyncState } from '../../../../../packages/studio-protocol/src/public'
import { agentSyncRuntimeName } from '../../../../shared/agent-sync-words'
import { copy } from '../../../../shared/copy'
import { clientSupports } from '../../clientCapabilities'
import { machineNameOf, resolveMachineIdentity } from '../../../../shared/machine-identity'
import { openSetupCompareWindow } from '../auxWindows/openSetupCompareWindow'
import { showToast, useToastStore } from '../../store/toastStore'
import { LinkButton } from '../ui/LinkButton'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { holdAgentSync, type AgentSyncHold } from '../../studio/agentSync'
import { WINDOW_STUDIO_ROUTE, type EnvironmentTarget } from '../../studio/environmentStudio'

// When a setup on this machine waits on the person with a paired machine,
// because the two first met with different setups or both changed it apart,
// the primary window says so in a toast that stays until it is answered
// (owner ruling 2026-12-19). It names the agent and the other machine, and
// offers the answers: keep this machine's, take the other's, or compare the
// two in the app's diff window. The same answers are in Settings, under
// Agents, so a toast that the person dismissed loses nothing, and it is not
// shown again in this window for the same wait. The toast goes once sync no
// longer waits, whichever machine the person answered on. The phone has no
// agent setup, so it is not told.

const THIS_MACHINE: EnvironmentTarget = { route: WINDOW_STUDIO_ROUTE, name: '' }

/** The toast's id for one setup waiting on one machine, for one reason. */
export function agentSyncWaitingToastId(item: string, machineName: string, waiting: string): string {
  return `agent-sync-waiting:${item}:${machineName}:${waiting}`
}

/** What the toasts that this window shows remember: the ones showing, and the ones that the person dismissed. */
export type AgentSyncWaitingToasts = { showing: Set<string>; dismissed: Set<string> }

/** Show a toast for each setup that waits on the person in `state`, and take down each one that no longer waits. */
export function showAgentSyncWaitingToasts(
  state: AgentSyncState,
  toasts: AgentSyncWaitingToasts,
  answer: (item: string, machineName: string, keep: 'mine' | 'theirs', toastId: string) => void,
): void {
  const words = copy.workspace.useAgentSyncWaitingToast
  const marks = useWorkspaceStore.getState().appSettings.machineMarks
  const waitingNow = new Set<string>()
  if (state.enabled)
    for (const item of state.items) {
      // A problem on the item does not hide the wait: an answer that failed leaves the item with one, and the
      // person must still be able to answer again. A setup past the limits waits on no one.
      if (item.tooLarge) continue
      for (const peer of item.peers) {
        if (!peer.waiting) continue
        const id = agentSyncWaitingToastId(item.item, peer.machineName, peer.waiting)
        waitingNow.add(id)
        if (toasts.dismissed.has(id) || toasts.showing.has(id)) continue
        const machine = machineNameOf(
          resolveMachineIdentity({ kind: 'paired', name: peer.machineName }, marks),
          peer.machineName,
        )
        const runtime = agentSyncRuntimeName(item.runtime)
        toasts.showing.add(id)
        showToast({
          id,
          tone: 'warn',
          title:
            peer.waiting === 'source' ? words.sourceTitle(runtime, machine) : words.conflictTitle(runtime, machine),
          description: words.description,
          autoDismissMs: false,
          onDismissPressed: () => {
            toasts.showing.delete(id)
            toasts.dismissed.add(id)
          },
          // Compare is a look before the choice, not an answer, so it is a link under the description. The two
          // answers are the buttons, and neither is primary: neither side is the safe default.
          // The diff window is a desktop window of its own, which a browser tab cannot open, so a tab has no link.
          content: clientSupports('aux-windows') ? (
            <div className="mt-1">
              <LinkButton
                onClick={() =>
                  void openSetupCompareWindow({ target: THIS_MACHINE, item: item.item, machineName: peer.machineName })
                }
              >
                {words.compare}
              </LinkButton>
            </div>
          ) : undefined,
          actions: [
            {
              id: 'mine',
              label: words.keepThisMachines,
              run: () => answer(item.item, peer.machineName, 'mine', id),
            },
            {
              id: 'theirs',
              label: words.takeMachines(machine),
              run: () => answer(item.item, peer.machineName, 'theirs', id),
            },
          ],
        })
      }
    }
  for (const id of [...toasts.showing])
    if (!waitingNow.has(id)) {
      toasts.showing.delete(id)
      useToastStore.getState().dismissToast(id)
    }
  // A wait that the person dismissed and that has ended is forgotten, so that a later wait shows again.
  for (const id of [...toasts.dismissed]) if (!waitingNow.has(id)) toasts.dismissed.delete(id)
}

/** Mark the answer `keep` on a waiting toast as busy, or with null make every answer on it pressable again. */
export function markAgentSyncAnswer(toastId: string, keep: 'mine' | 'theirs' | null): void {
  useToastStore.setState((store) => ({
    toasts: store.toasts.map((toast) =>
      toast.id === toastId
        ? { ...toast, actions: toast.actions?.map((action) => ({ ...action, busy: action.id === keep })) }
        : toast,
    ),
  }))
}

/** Follow sync on this window's own machine while `enabled`, and show a toast for each setup that waits on the person. */
export function useAgentSyncWaitingToast(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return
    let alive = true
    const toasts: AgentSyncWaitingToasts = { showing: new Set(), dismissed: new Set() }
    const hold: AgentSyncHold = holdAgentSync(THIS_MACHINE)
    const show = (state: AgentSyncState) => {
      if (alive) showAgentSyncWaitingToasts(state, toasts, answer)
    }
    const answer = (item: string, machineName: string, keep: 'mine' | 'theirs', toastId: string) => {
      markAgentSyncAnswer(toastId, keep)
      void hold.settle({ item, machineName, keep }).then(show, (error: unknown) => {
        // The toast stays, and its answers can be pressed again. The reason is shown beside it.
        markAgentSyncAnswer(toastId, null)
        showToast({
          tone: 'error',
          title: copy.workspace.useAgentSyncWaitingToast.couldNotSettle,
          description: error instanceof Error ? error.message : String(error),
        })
      })
    }
    void hold.read().then(
      (state) => state && show(state),
      () => undefined,
    )
    const stop = hold.follow(show)
    return () => {
      alive = false
      stop()
      hold.release()
      for (const id of toasts.showing) useToastStore.getState().dismissToast(id)
    }
  }, [enabled])
}
