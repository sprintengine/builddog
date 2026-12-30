import React, { useCallback, useEffect, useMemo, useState } from 'react'

import { getRendererHost, onThirdPartyRendererModulesLoaded, selectModuleEnabled } from '../../../modules'
import { selectChatViewOfWorkspace } from '../../../store/windowChatViews'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { WorkspacePaneTabKind } from '../../../../../shared/workspace'
import { extensionPanelRows } from '../../extensions/extensionPanelRows'
import { useMachineSurfacePanelRows } from '../../extensions/surfaces/machinePanelRows'
import { usePaneChat, usePaneReach } from '../../panels/agentChat/paneChat'
import { PANEL_COMMAND_EVENT } from '../../../utils/panelCommands'
import { composePaneKinds, withoutTerminal, type PaneKindDefinition, type PaneLaunchKind } from './paneKinds'
import { openDiffTab } from './popout/panePopOutHost'
import { WorkspacePaneAddMenu } from './WorkspacePaneAddMenu'
import { showChatStrip } from './paneDockActions'
import { registerPaneSlot } from './paneSlots'
import { openPaneTabInStrip } from './usePaneTabDocking'
import { useIsProjectChat } from './useProjectSideLayout'
import { copy } from '../../../../../shared/copy'

/**
 * A tool tab's body in the layout: an empty slot of the tool's ground. The
 * tool itself is drawn by the workspace's pane in a layer over it
 * (paneSlots.ts), so moving the tab, or hiding it behind another, never
 * reloads a page or refits a terminal. It says which tool is over it, because
 * the tab bar above stands on that tool's own ground (`.band-clear` in
 * assets/index.css).
 */
export function PaneTabSlot({ workspaceId, paneTabId }: { workspaceId: string; paneTabId: string }) {
  const ref = useCallback(
    (element: HTMLDivElement | null) => registerPaneSlot(workspaceId, paneTabId, element),
    [paneTabId, workspaceId],
  )
  // One that is out in a window of its own leaves words here, on the ordinary ground.
  const ground = useWorkspaceStore((s) => {
    const tab = selectChatViewOfWorkspace(s, workspaceId)?.paneState?.tabs.find((each) => each.id === paneTabId)
    return tab?.poppedOut ? undefined : tab?.kind
  })
  return <div ref={ref} data-pane-slot={paneTabId} data-pane-ground={ground} className="h-full w-full" />
}

/** The tools a chat can open: the shell's own, then those modules and extensions add. */
function usePaneKinds(workspaceId: string) {
  const moduleOverrides = useWorkspaceStore((s) => s.appSettings.modules)
  // Third-party modules normally finish loading before the React root renders;
  // when a slow one lands after it, this bump recomposes the kinds so its row
  // appears without a reload.
  const [moduleRegistryGeneration, setModuleRegistryGeneration] = useState(0)
  useEffect(() => onThirdPartyRendererModulesLoaded(() => setModuleRegistryGeneration((n) => n + 1)), [])
  // A chat on another machine has that machine's panels beside it.
  const paneChat = usePaneChat(workspaceId)
  const machinePanels = useMachineSurfacePanelRows(paneChat.environment)
  const { noTerminal } = usePaneReach(workspaceId)
  const ofProject = useIsProjectChat(workspaceId)
  const kinds = useMemo(
    () =>
      composePaneKinds(
        // A module's own surface is this window's, and shows nothing of a chat on another machine.
        machinePanels ? [] : getRendererHost().getModalSurfaceLaunchers(),
        (moduleId) => selectModuleEnabled(moduleOverrides, moduleId),
        machinePanels ?? extensionPanelRows(),
        ofProject,
      ),
    // moduleRegistryGeneration: a late third-party load re-derives the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [moduleOverrides, moduleRegistryGeneration, machinePanels, ofProject],
  )
  return useMemo(() => withoutTerminal(kinds, noTerminal), [kinds, noTerminal])
}

/**
 * Opens a tool of one kind. A kind that names a modal surface floats it over
 * the page instead of opening a tab (Reviews). Everything else is a tab of the
 * layout.
 */
function useOpenPaneKind(workspaceId: string, kinds: readonly PaneKindDefinition[]) {
  const openPaneTab = useWorkspaceStore((s) => s.openPaneTab)
  const openModalSurface = useWorkspaceStore((s) => s.openModalSurface)
  return useCallback(
    (kind: PaneLaunchKind) => {
      const definition = kinds.find((candidate) => candidate.kind === kind)
      if (definition?.extensionPanel) {
        openPaneTab(workspaceId, { kind: 'extension', extension: definition.extensionPanel, title: definition.label })
        return
      }
      if (definition?.modalSurfaceId) {
        openModalSurface(definition.modalSurfaceId, { workspaceId })
        return
      }
      if (kind === 'diff') openDiffTab(workspaceId)
      else openPaneTab(workspaceId, { kind: kind as WorkspacePaneTabKind })
    },
    [kinds, openModalSurface, openPaneTab, workspaceId],
  )
}

/**
 * The "+" beside the tabs of a strip. It lists the tools that a chat can open,
 * and the one picked opens in this strip. A tool that is only ever open once
 * (Files, Git) moves here from wherever it was. A strip that holds chats or
 * terminals passes `onNewAgent`, which puts a new agent first. The strip of the
 * chat the person is on opens its list from the keyboard too (`pane.add`).
 */
export function PaneStripAddMenu({
  workspaceId,
  tabsetId,
  onNewAgent,
  inPill = false,
}: {
  workspaceId: string
  tabsetId: string
  onNewAgent?: () => void
  /** It rides in the half pill beside a chat's pill in the window's band. */
  inPill?: boolean
}) {
  const kinds = usePaneKinds(workspaceId)
  const openKind = useOpenPaneKind(workspaceId, kinds)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const onPanelCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; workspaceId?: string }>).detail
      if (detail?.id === 'pane.add' && detail.workspaceId === workspaceId && showChatStrip(workspaceId) === tabsetId)
        setOpen(true)
    }
    window.addEventListener(PANEL_COMMAND_EVENT, onPanelCommand)
    return () => window.removeEventListener(PANEL_COMMAND_EVENT, onPanelCommand)
  }, [tabsetId, workspaceId])
  return (
    // The strip's own click handler would select whatever tab sits under the
    // button. This is a control, not a tab.
    <span className="contents" onClick={(event) => event.stopPropagation()}>
      <WorkspacePaneAddMenu
        kinds={kinds}
        open={open}
        onOpenChange={setOpen}
        label={copy.workspace.pane.workspacePaneAddMenu.openHere}
        // In a strip the quiet ink keeps it from competing with the tab labels.
        // In the half pill it is the only thing there, so it takes the
        // ordinary ink and the pill's smaller step.
        triggerTone={inPill ? 'neutral' : 'quiet'}
        {...(inPill ? { triggerSize: '2xs' as const } : {})}
        {...(onNewAgent ? { onNewAgent } : {})}
        onPick={(kind) => openPaneTabInStrip(workspaceId, tabsetId, () => openKind(kind))}
      />
    </span>
  )
}
