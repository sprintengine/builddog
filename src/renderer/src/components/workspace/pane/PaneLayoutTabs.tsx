import React, { useCallback, useEffect, useMemo, useState } from 'react'

import { getRendererHost, onThirdPartyRendererModulesLoaded, selectModuleEnabled } from '../../../modules'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import type { WorkspacePaneTab, WorkspacePaneTabKind } from '../../../../../shared/workspace'
import { ContextMenu, MenuItem } from '../../ui'
import { extensionPanelRows } from '../../extensions/extensionPanelRows'
import { useMachineSurfacePanelRows } from '../../extensions/surfaces/machinePanelRows'
import { usePaneChat } from '../../panels/agentChat/paneChat'
import { PANEL_COMMAND_EVENT } from '../../../utils/panelCommands'
import { composePaneKinds, type PaneKindDefinition, type PaneLaunchKind } from './paneKinds'
import { paneTabItem } from './paneTabItem'
import { useAgentPresentTabIds } from './agentPresence'
import { closePaneTabAndItsTerminal } from './paneTerminals'
import { openDiffTab } from './popout/panePopOutHost'
import { WorkspacePaneAddMenu } from './WorkspacePaneAddMenu'
import { ChatPanel } from './panel/ChatPanel'
import { registerPaneSlot } from './paneSlots'
import { openPaneTabInStrip } from './usePaneTabDocking'
import { usePaneDiffCount } from './paneDiffCount'
import { PaneTabWindowMenuItems } from './PaneTabMenuItems'
import { copy } from '../../../../../shared/copy'

const NO_TABS: WorkspacePaneTab[] = []

/**
 * A tool tab's body in the layout: an empty slot of the tool's ground. The
 * tool itself is drawn by the workspace's pane in a layer over it
 * (paneSlots.ts), so moving the tab, or hiding it behind another, never
 * reloads a page or refits a terminal.
 */
export function PaneTabSlot({ workspaceId, paneTabId }: { workspaceId: string; paneTabId: string }) {
  const ref = useCallback(
    (element: HTMLDivElement | null) => registerPaneSlot(workspaceId, paneTabId, element),
    [paneTabId, workspaceId],
  )
  return <div ref={ref} data-pane-slot={paneTabId} className="h-full w-full bg-[color:var(--bg-surface)]" />
}

/** The tools a chat can open: the shell's own, then those modules and extensions add. */
export function usePaneKinds(workspaceId: string) {
  const moduleOverrides = useWorkspaceStore((s) => s.appSettings.modules)
  // Third-party modules normally finish loading before the React root renders;
  // when a slow one lands after it, this bump recomposes the kinds so its row
  // appears without a reload.
  const [moduleRegistryGeneration, setModuleRegistryGeneration] = useState(0)
  useEffect(() => onThirdPartyRendererModulesLoaded(() => setModuleRegistryGeneration((n) => n + 1)), [])
  // A chat on another machine has that machine's panels beside it.
  const paneChat = usePaneChat(workspaceId)
  const machinePanels = useMachineSurfacePanelRows(paneChat.environment)
  return useMemo(
    () =>
      composePaneKinds(
        getRendererHost().getModalSurfaceLaunchers(),
        (moduleId) => selectModuleEnabled(moduleOverrides, moduleId),
        machinePanels ?? extensionPanelRows(),
      ),
    // moduleRegistryGeneration: a late third-party load re-derives the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [moduleOverrides, moduleRegistryGeneration, machinePanels],
  )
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
 * The "+" beside the tabs of a strip. It lists the same tools as the agent's
 * summary does, and the one picked opens in this strip. A tool that is only
 * ever open once (Files, Git) moves here from wherever it was. A strip that
 * holds chats or terminals passes `onNewAgent`, which puts a new agent first.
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
  return (
    // The strip's own click handler would select whatever tab sits under the
    // button. This is a control, not a tab.
    <span className="contents" onClick={(event) => event.stopPropagation()}>
      <WorkspacePaneAddMenu
        kinds={kinds}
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

/**
 * The agent's summary, as a tab of the layout: what the agent in view is and
 * where it runs, its subagents, the tools open beside it, this chat, its
 * session and the project. On the right by default; it docks anywhere a tool
 * does. The band's panel toggle and a press on the chat's pill bring it up or
 * put it away.
 */
export function AgentCardTab({ workspaceId }: { workspaceId: string }) {
  const tabs = useWorkspaceStore((s) => chatViewOfWorkspace(s, workspaceId)?.paneState?.tabs ?? NO_TABS)
  const activeTabId = useWorkspaceStore((s) => chatViewOfWorkspace(s, workspaceId)?.paneState?.activeTabId ?? null)
  const setActivePaneTab = useWorkspaceStore((s) => s.setActivePaneTab)
  const kinds = usePaneKinds(workspaceId)
  const diffCount = usePaneDiffCount(workspaceId)
  const agentPresentTabIds = useAgentPresentTabIds(workspaceId, tabs)
  const items = tabs.map((tab) => paneTabItem(tab, { diffCount, agentPresent: agentPresentTabIds.has(tab.id) }))
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; tabId: string } | null>(null)

  // `pane.add` (the shortcut for a new tool) opens this card's list.
  useEffect(() => {
    const onPanelCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; workspaceId?: string }>).detail
      if (detail?.id === 'pane.add' && detail.workspaceId === workspaceId) setAddMenuOpen(true)
    }
    window.addEventListener(PANEL_COMMAND_EVENT, onPanelCommand)
    return () => window.removeEventListener(PANEL_COMMAND_EVENT, onPanelCommand)
  }, [workspaceId])

  const closeTab = useCallback(
    (tabId: string) => {
      const tab = tabs.find((candidate) => candidate.id === tabId)
      if (tab) closePaneTabAndItsTerminal(workspaceId, tab)
    },
    [tabs, workspaceId],
  )

  const openKind = useOpenPaneKind(workspaceId, kinds)

  const menuTab = tabMenu ? tabs.find((tab) => tab.id === tabMenu.tabId) : undefined

  return (
    <div className="h-full min-h-0 bg-[color:var(--agent-surface)]">
      <ChatPanel
        workspaceId={workspaceId}
        tabs={tabs}
        items={items}
        currentTabId={activeTabId}
        onOpenTab={(tabId) => setActivePaneTab(workspaceId, tabId)}
        onCloseTab={closeTab}
        onTabContextMenu={(tabId, event) => setTabMenu({ x: event.clientX, y: event.clientY, tabId })}
        addControl={
          <WorkspacePaneAddMenu kinds={kinds} onPick={openKind} open={addMenuOpen} onOpenChange={setAddMenuOpen} />
        }
      />
      {tabMenu && menuTab ? (
        <ContextMenu
          x={tabMenu.x}
          y={tabMenu.y}
          ariaLabel={copy.workspace.pane.workspacePane.paneTabActions}
          onClose={() => setTabMenu(null)}
          surfaceClassName="min-w-[180px]"
        >
          <MenuItem
            onClick={() => {
              setTabMenu(null)
              closeTab(menuTab.id)
            }}
          >
            {copy.workspace.pane.workspacePane.close}
          </MenuItem>
          <PaneTabWindowMenuItems workspaceId={workspaceId} tab={menuTab} onDone={() => setTabMenu(null)} />
        </ContextMenu>
      ) : null}
    </div>
  )
}
