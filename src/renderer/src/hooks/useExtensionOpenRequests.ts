import { useEffect, useRef } from 'react'

import { copy } from '../../../shared/copy'
import type { ExtensionOpenWindowOutcome, ExtensionOpenWindowRequest } from '../../../shared/extension-open-ipc'
import { chooseEditorView, extensionEditorViewId, extensionEditorsFor } from '../modules/extension-editors'
import { planExtensionOpen } from '../modules/extension-open-plan'
import { hasWaitingPanelOpenArgs, offerPanelOpenArgs, prunePanelOpenArgs } from '../modules/extension-panel-args'
import { getExtensionSurfacesOf } from '../modules/extension-surfaces'
import { useWorkspaceStore } from '../store/workspaceStore'
import { isOwnerTyping } from '../utils/agentEditorReveal'
import { isWorkspacePaneFocusedIn } from '../components/workspace/pane/paneFocus'
import { openRevealedFile } from './useAgentEditorReveal'

// The window's half of `extension.open` (src/main/extension-open-broker.ts).
//
// Main asks the workspace windows one at a time; this window opens the
// extension's panel, or the file in its custom editor, in the workspace the
// ask names (or else the one it shows), and says so, or says why not, so main
// can ask the next window. Like an agent's editor reveal, it never raises the
// window or takes the keyboard: a panel comes to the front of the pane unless
// the person is typing in the workspace or working in its pane, or the
// extension's own work asked (extension-open-plan.ts), and a file opens behind
// the person's tab while they are typing in the editor. A panel's argument is
// kept for the tab it opened (extension-panel-args.ts).

/** Whether a pane tab with this id is still open in any pane of this window's store. */
function paneTabOpen(state: ReturnType<typeof useWorkspaceStore.getState>, tabId: string): boolean {
  return state.chatViews.some((view) => view.paneState?.tabs.some((tab) => tab.id === tabId) ?? false)
}

/** Carry out one ask in this window, and say what came of it. */
function performExtensionOpen(
  request: ExtensionOpenWindowRequest,
  activeWorkspaceId: string | null,
  holds: (workspaceId: string) => boolean,
): ExtensionOpenWindowOutcome {
  const plan = planExtensionOpen(request, {
    activeWorkspaceId,
    holds,
    panelsOf: (moduleId) =>
      getExtensionSurfacesOf('panels')
        .filter((surface) => surface.key === moduleId)
        .map((surface) => ({ id: surface.contribution.id, title: surface.contribution.title })),
    editorViewsFor: (file) => extensionEditorsFor(file).map(extensionEditorViewId),
    busyIn: (workspaceId) => isOwnerTyping(workspaceId) || isWorkspacePaneFocusedIn(workspaceId),
  })
  if (plan.kind === 'refuse') return plan.outcome

  if (plan.kind === 'panel') {
    const opened = useWorkspaceStore.getState().openPaneTab(plan.workspaceId, {
      kind: 'extension',
      extension: { key: plan.moduleId, panel: plan.panel },
      title: plan.title,
      activate: plan.activate,
    })
    if (!opened) {
      return {
        ok: false,
        code: 'not_found',
        message: copy.hooks.useExtensionOpenRequests.noRoomForAnotherTab,
      }
    }
    // A panel already open hears the argument now, and a frame that has not
    // started takes it when it does. An open without one clears one still waiting.
    offerPanelOpenArgs(opened, plan.args, (tabId) => paneTabOpen(useWorkspaceStore.getState(), tabId))
    return { ok: true, workspaceId: plan.workspaceId, revealed: plan.revealed }
  }

  // The choice first, so the editor pane draws the file in the extension's
  // editor from its first frame rather than in the text editor.
  chooseEditorView(plan.workspaceId, plan.file, plan.viewId)
  void openRevealedFile(
    plan.workspaceId,
    { path: plan.file, displayPath: plan.file, name: plan.name, range: null },
    { background: isOwnerTyping(plan.workspaceId) },
  ).catch(() => undefined)
  return { ok: true, workspaceId: plan.workspaceId, revealed: plan.revealed }
}

/** Mounted once per workspace window, with the workspace it shows and the ones it holds. */
export function useExtensionOpenRequests(
  activeWorkspaceId: string | null,
  heldWorkspaceIds: ReadonlySet<string>,
): void {
  const activeRef = useRef(activeWorkspaceId)
  activeRef.current = activeWorkspaceId
  const heldRef = useRef(heldWorkspaceIds)
  heldRef.current = heldWorkspaceIds

  // An argument still waiting when its tab closes goes with the tab.
  useEffect(
    () =>
      useWorkspaceStore.subscribe((state) => {
        if (hasWaitingPanelOpenArgs()) prunePanelOpenArgs((tabId) => paneTabOpen(state, tabId))
      }),
    [],
  )

  useEffect(() => {
    if (typeof window.api?.onExtensionOpenRequest !== 'function') return
    return window.api.onExtensionOpenRequest((request) => {
      let outcome: ExtensionOpenWindowOutcome
      try {
        outcome = performExtensionOpen(request, activeRef.current, (id) => heldRef.current.has(id))
      } catch (error) {
        // Answered either way: main waits on this window before asking the next.
        outcome = {
          ok: false,
          code: 'not_found',
          message: copy.hooks.useExtensionOpenRequests.couldNotOpen(
            error instanceof Error ? error.message : String(error),
          ),
        }
      }
      window.api.ackExtensionOpen({ requestId: request.requestId, outcome })
    })
  }, [])
}
