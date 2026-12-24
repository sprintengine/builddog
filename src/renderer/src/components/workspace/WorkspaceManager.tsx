import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { policedSetting, useManagedPolicy } from '../../studio/managedPolicy'
import { createEnvironmentChat } from '../../studio/environmentDiscovery'
import { startingEnvironmentChat } from '../../studio/pendingChatChanges'
import { WINDOW_STUDIO_ROUTE } from '../../studio/environmentStudio'
import { startEnvironmentNewAgent } from './manager/environmentNewAgent'
import { tabLaunchRefused, tabLaunchStarted } from './agentComposer/newAgentTabLaunch'
import { startEnvironmentNewChat, type StartingInFront } from './manager/environmentNewChat'
import type { ChatView, ChatViewKey } from '../../../../shared/chat-views'
import { takeDockedFile } from '../../utils/openFileSurface'
import type { ChatLink } from '../../../../shared/deep-link'
import { workspaceProjectRootOf } from '../../../../shared/worktree-paths'
import { hostIdForFolder, isWslHostId, type ExecutionHostId } from '../../../../shared/execution-host'
import { isPairedPath } from '../../../../shared/machine-paths'
import { isDogChat } from '../../../../shared/dog'
import { isProjectlessChatsRoot, PROJECTLESS_CHATS_LABEL } from '../../../../shared/projectless-chats'
import { nanoid } from 'nanoid'
import { useShallow } from 'zustand/react/shallow'
import {
  isFirstRunCliCardPending,
  shouldAutoOpenNewChat,
  shouldShowConversationImportCard,
  shouldShowFirstRunCliCard,
} from '../../store/onboardingState'
import { useConversationImportScan } from '../onboarding/useConversationImportScan'
import { useFirstRunSetup } from '../setup/firstRunSetup'
import { importableCount } from '../onboarding/conversationImport'
import { planAgentConfigAdoption } from '../onboarding/agentConfigAdoption'
import { EmptyState as KitEmptyState, PrimaryButton } from '../ui'
import { MODAL_SURFACE_SELECTOR, Modal } from '../ui/Modal'
import { SuspenseFallback } from '../ui/SuspenseFallback'
import { useNotificationStore } from '../../store/notificationStore'
import { generatedWorkspaceTitleRequester } from '../../store/generatedWorkspaceTitle'
import { holdWindowOpenWhile, useWorkspaceStore, workspaceRegistryReady } from '../../store/workspaceStore'
import { chatViewToOpen } from '../../../../shared/workspace-sync'
import {
  activeWorkspaceIdOfWindow,
  chatViewOfWorkspace,
  layerIdOfChat,
  layerIdOfChatView,
  memoizedWorkspaceIdsOfWindow,
  windowAddressing,
  windowLeftEmpty,
  workspaceIdsOfWindow,
  windowOfWorkspace,
} from '../../store/windowChatViews'
import type { SoloChatSeed } from '../../store/slices/workspacesSlice'
import { normalizeAgentRuntime } from '../../store/slices/agentsSlice'
import {
  AFTER_SETUP_NEW_CHAT_AGENT,
  DEFAULT_CHECK_CLI_VERSIONS,
  DEFAULT_AGENT_SPAWN_PERMISSION_PRESET,
  normalizeSelectedCli,
  SETTINGS_SURFACE_ID,
  RESIDENTS_SURFACE_ID,
  USAGE_SURFACE_ID,
} from '../../store/slices/settingsSlice'
import {
  isAgentCliAvailable,
  resolveCliReasoning,
  resolveLaunchableAgentCli,
  resolveSurfaceModel,
  resolveTemplateAgentCli,
  selectAgentCliCatalog,
} from './newWorkspace/cliRuntimeOptions'
import { AGENTS_SETTINGS_TAB } from './cliInstallRoute'
import { resumeCapabilitiesForCli, subscribePluginCatalogRefreshOnFocus } from '../../store/slices/pluginsSlice'
import { startCliModelDiscovery } from '../../store/cliModelDiscovery'
import { focusedChatEngine } from './agentComposer/focusedChatEngine'
import { subscribeCliVersionAdvisoryChanges } from '../../store/slices/cliVersionAdvisorySlice'
import { discoveredModelAdditions, newModelsNotice, sourceUpdatesNotice } from '../../utils/feedNotifications'
import { getRendererHost, onThirdPartyRendererModulesLoaded, selectModuleEnabled } from '../../modules'
import { canOpenAnyFile, openAnyFile } from '../../utils/openAnyFile'
import {
  deriveWorkspaceIdleSince,
  deriveWorkspaceLastInputAt,
  deriveWorkspaceTerminalActivity,
  deriveWorkspaceWorkingSince,
  type TerminalSessionsChange,
  reconcileTerminalSessions,
  subscribeLiveTerminalSessionSnapshots,
  useTerminalSessionsOn,
} from '../../hooks/useTerminalSessions'
import { useAgentEditorReveal } from '../../hooks/useAgentEditorReveal'
import { useExtensionOpenRequests } from '../../hooks/useExtensionOpenRequests'
import { extensionOpenScope } from '../../modules/extension-open-plan'
import { useAppTheme } from '../../hooks/useAppTheme'
import {
  groupConversationSessionsByWorkspace,
  useConversationSessions,
  type ConversationSessionEntry,
} from '../../hooks/conversationSessionsStore'
import { useFollowWindowEnvironments } from '../../hooks/useFollowWindowEnvironments'
import { recencyEqual, stableRecord, stableSet, type RowRecency } from './stableRowSlices'
import { conversationSummaryPhase } from '../../../../shared/conversation/phase'
import { newAgentId, newAgentIdSuffix } from '../../../../shared/agent-ids'
import { nextNewChatName } from '../../../../shared/workspace-title'
import { combinedAgentActivity, conversationFinishedAt, conversationLastInputAt } from './sidebar/conversationLines'
import type {
  AgentCli,
  AgentExecution,
  AgentId,
  Workspace,
  WorkspaceId,
  WorkspaceMode,
  WorkspaceWindowId,
  WorkspaceWorktree,
} from '../../../../shared/workspace'
import { useCliModelManifest } from '../../store/cliModelManifestStore'
import { agentWorktreePaths, workspaceProjectRoot, worktreeIdFromPath } from '../../utils/workspaceWorktree'
import { ensureSkillForAgent, skillsSpawnAgentPatch } from '../../utils/skillInvocation'
import { cliPermissionModeLaunch, cliPermissionModePatch, resolveCliPermissionPreset } from '../ui'
import type { RepositoryCloneInput, RepositoryCloneResult, WorkspaceSkill } from '../../../../shared/electron-api'
import type { ConversationSessionSummary } from '../../../../shared/conversation-runtime'
import { pickRandomAgentName } from '../../utils/agentNames'
import { publishDiagnosticSync } from '../../utils/diagnostics'
import { ensureChatWorktree } from '../../utils/chatWorktreeRestore'
import { returnedPromptOf, undeliveredPromptEntry, undeliveredPromptNotice } from '../../utils/undeliveredPrompt'
import { useReturnedPromptStore } from '../../store/returnedPromptStore'
import { useFailureToasts } from './useFailureToasts'
import { logPerfEvent } from '../../utils/perfDiagnostics'
import { initBackgroundModeSync } from '../../utils/backgroundModeSync'
import { initTextGenerationSettingsSync } from '../../utils/textGenerationSettingsSync'
import { initSettledChatsSettingsSync } from '../../utils/settledChatsSettingsSync'
import { initModuleRunStateSync } from '../../utils/moduleRunStateSync'
import {
  addNewAgentTab,
  addTerminalTab,
  convertNewAgentTabToTerminal,
  focusAgentTab,
  focusOrAddAgentTab,
  focusOrAddTerminalTab,
  getModel,
  removeAgentTab,
  removeNewAgentTab,
  revealAgentTabOnMount,
  toggleEditorTab,
  visibleTerminalTabInLayout,
} from '../../utils/modelRegistry'
import { agentCliSupportsConversationResume, agentCliUsesStableSessionIdForResume } from '../../utils/agentCliResume'
import { useConfirmDialog } from '../ui/ConfirmDialog'
import { useDeleteSettledChats } from '../../hooks/useDeleteSettledChats'
import {
  type AgentComposerConfirm,
  type AgentComposerConnector,
  type AgentComposerSelection,
} from './agentComposer/useAgentComposer'
import WorkspaceLayout from './WorkspaceLayout'
import WorkspaceSidebar from './WorkspaceSidebar'
import { goToResidentOfLink } from '../residents/residentsPlace'
import { watchResidentDesktops } from '../../studio/residents'
import { workingChatsReport } from './otherMachines/workingChatsReport'
import { ResidentsRailButton } from '../residents/ResidentsRailButton'
import { AppRail, railDoorsOf, railSurfacesOf, type RailSection, type RailSurface } from './AppRail'
import { useRailBadges } from './useRailBadges'
import {
  EXTENSIONS_PAGE_SURFACE_ID,
  isExtensionsPageSurface,
  surfaceParentOf,
  surfaceTakesSidebarColumn,
} from './extensionsPage'
import SidebarAccountBar, { AccountControl } from './SidebarAccountBar'
import { isHiddenFromRail } from '../../utils/workspaceVisibility'
import { revealAgentTerminalTab } from '../../utils/agentTabReveal'
import { setWorkspaceChatOpener } from '../../modules/chat-opener'
import { composerDraftStore } from '../panels/agentChat/draftStore'
import { focusChatComposer } from '../panels/agentChat/mountedChatViews'
import { layerChatAddress } from '../panels/agentChat/chatMemory'
import { followChatViewPlacement } from '../../store/chatViewPlacement'
import { followForgottenEnvironments } from '../../studio/environmentOwnedData'
import { answerDiffToChat } from '../panels/agentChat/composerHandoff'
import { setBuildExtensionOpener } from '../extensions/buildExtensionHost'
import { DoorNavPeek } from '../extensions/ExtensionDoorPage'
import { clampSidebarWidth } from './sidebarWidth'
import { extensionBriefMarkdown } from '../../../../shared/extension-scaffold'
import { createWorkspaceChatOpener } from './manager/workspaceChatOpener'
import { confirmNewChatWith, type NewChatExtension } from './manager/newChatConfirm'
import { obtainNewChatWorktree, prepareNewChatWorktree, takeReadyNewChatWorktree } from '../../utils/newChatWorktree'
import type { AgentState } from '../../../../shared/agent-state'
import { chatAgentsOfferedIn } from './manager/chatAgentsOffered'
import { chatHereOfRows, openChatLink } from './manager/chatLinkOpener'
import {
  chatOnRoute,
  chatsAtAddress,
  environmentChatSourceViews,
  environmentChatsNow,
  environmentIdOfRoute,
  heldChatOpenSpec,
  windowChatsRead,
} from './otherMachines/environmentChatsNow'
import { setWindowRouteChatOpener } from '../../modules/window-tab-focus'
import { machineNameOfRoute, paneReachNow, paneTerminalsNow, useChatShells } from '../panels/agentChat/paneChat'
import { wakeOnOpening } from './otherMachines/environmentChatWake'
import { openChatInNewWindow } from './manager/chatInNewWindow'
import { useListedChatTitle, useNewAgentPlaceIn, useWorkingLayerIds } from './otherMachines/listedChatAgents'
import { environmentIdsOf } from '../../../../shared/environment-keys'
import { currentEnvironments } from '../../hooks/useEnvironments'
import { setAppCommandRunner } from '../../commands/appCommandRunner'
import { runCommandForWorker, runReplaceable } from '../../modules/extension-replacements'
import {
  markLaunchedAgentProjected,
  retiredLaunchedAgents,
  unrevealedLaunchedAgents,
} from '../../utils/launchedAgentProjection'
import { WORKSPACE_LAYER_REVEAL_EVENT } from '../../utils/terminalFitScheduler'
import { useWindowPageVisible, windowActivity } from '../../utils/windowActivity'
import { startTerminalSessionRecovery } from '../../hooks/terminalSessionRecovery'
import {
  TERMINAL_FOCUS_RETRY_DELAYS_MS,
  focusRequestWouldInterrupt,
  focusTerminalWhenMounted,
  requestTerminalFocus,
} from '../../utils/terminalFocusRequest'
import { AppMenuButton, SidebarChrome } from './SidebarChrome'
import { SidebarRevealFrame, SidebarRevealZones, useFineHover, useSidebarHoverReveal } from './sidebarHoverReveal'
import { useStableCallback } from '../../hooks/useStableCallback'
import { useNarrowViewport } from '../../hooks/useNarrowViewport'
import {
  openSpecOfConversation,
  type RemoteConversation,
  type RemoteSessionOpenSpec,
  type RemoteWindowPlace,
} from './otherMachines/remoteSessionsModel'
import { useSurfaceView } from './surfaceView'
import { useDoorNav } from '../../modules/door-nav'
import type { NewAgentPanelMode, RemoteNewChatLaunch } from './agentComposer/NewAgentPanel'
import type { RemoteSeed } from './agentComposer/newChatMachines'
import { newChatAgentMade } from './agentComposer/recentSetups'
import { useScheduledAgents } from '../../store/scheduledAgentsStore'
import {
  remoteScheduledAgentNow,
  useRemoteScheduledAgent,
  type ScheduledAgentRef,
} from './sidebar/useRemoteScheduledAgents'
import { formatRunTimes } from './agentComposer/schedule/scheduleEditor'
import { scheduledAgentScheduleWords, type ScheduledAgentView } from '../../../../shared/scheduled-agents'
import { scheduledAgentRuns } from '../../utils/scheduledAgentRuns'
import {
  clearNewChatDraft,
  currentNewChatDraftId,
  deleteNewChatDraft,
  newChatBeginsAnotherDraft,
  openDoorIsChatDraft,
  newChatDraftHasContent,
  readNewChatDraft,
  rescopeNewChatDraft,
  resumeNewChatDraft,
  startAnotherNewChatDraft,
  subscribeNewChatDrafts,
  writeNewChatDraft,
} from './agentComposer/newChatDraft'
import { bootComposerLive, dropBootComposerSnapshot, releaseBootComposer } from './agentComposer/bootComposer'
import { showToast, useToastStore } from '../../store/toastStore'
import { requestExtensionPage } from '../settings/extensionPageRequest'
import { MODULES_SETTINGS_TAB } from '../settings/extensionsRoute'
import { chatsWaitingOnYou, nextWaitingChat } from './nextWaitingChat'
import { createNewChatStay, NEW_CHAT_STAY_WATCH_MS, type NewChatStay } from './newChatStay'
import { WorkspaceBand, WorkspaceBandGround } from './WorkspaceBand'
import { CardCover } from './CardCover'
import { isPaneTabOnScreen } from './pane/paneSlots'
import { showChatCard, toggleChatCard } from './pane/panel/chatCardStore'
import {
  activateFocusedPaneTabset,
  closeActiveToolTab,
  focusedPaneTabId,
  maximisePaneTabStrip,
  showChatStrip,
} from './pane/paneDockActions'
import {
  applyLayoutTemplate,
  applyLayoutTemplateToChat,
  rememberLaunchedLayout,
  saveLayoutAsTemplate,
} from './pane/layoutTemplateActions'
import { layoutTemplateChoices } from './pane/layoutTemplates'
import { APPLY_LAYOUT_TEMPLATE_MENU_COMMAND } from '../../../../shared/app-menu-bar'
import { GlobalSurfaceBarSlotContext } from './globalSurface/surfaceBarSlot'
import { ModalSurfaceFrame } from './globalSurface/GlobalSurfaceShell'
import { GlobalSurfaceErrorBoundary } from './globalSurface/surfaceErrorBoundary'
import {
  doorLabelForSurfaceId,
  resolveActiveDoorSurface,
  resolveActiveModalSurface,
} from './globalSurface/absentDoorSurface'
import {
  ContextRailColumn,
  ContextRailSlotContext,
  escapeLeavesSurface,
  SidebarHiddenContext,
  useSurfaceTriggerFocus,
} from './globalSurface/contextRail'
import { SurfaceExitContext, type SurfaceExit } from './globalSurface/surfaceBackNav'
import {
  setExtensionsSurfaceHost,
  type ExtensionsSurfaceHostPorts,
} from './globalSurface/extensions/extensionsSurfaceHost'
import { keepFocusOutOfClosedPane, WORKSPACE_PANE_DATA_ATTRIBUTE } from './pane/paneFocus'
import { FOCUS_AREA_ATTRIBUTE, moveFocusToAdjacentArea } from './focusAreas'
import { undoNewest, useUndoAvailable } from './sidebar/chatUndo'
import { closePaneTabAndItsTerminal } from './pane/paneTerminals'
import { openDiffTab, showPaneTab } from './pane/popout/panePopOutHost'
import { windowPolicyAllows } from '../../studio/policyFeatures'
import { nextThemeInCycle } from '../../../../shared/app-theme'
import { reopenLastClosedTab } from './manager/reopenClosedTab'
import { terminateWorkspaceTerminals } from './workspaceTerminalTermination'
import { clientSupports } from '../../clientCapabilities'
import { WindowControls, windowCaptionReserve } from './WindowControls'
import { WorkspaceFolderReveal } from './WorkspaceFolderReveal'
import { BandActions } from './BandActions'
import { useAccountSurfaces } from './AccountSurfaces'
import type { SessionGroup, SessionItem } from './topbar/SessionsPopover'
import {
  buildSidebarWorkspaceOrder,
  getSessionItems,
  getWorkspaceActivity,
  newChatInheritedScope,
  newChatInheritedRemoteProject,
  newChatInheritedWslProject,
  activeLayerOf,
  newChatProjectOptionsOf,
  showsNoWorkspaceState,
  soloChatRefusal,
  workspaceLayerAccess,
  type WorkspaceActivity,
} from './workspaceManagerHelpers'
import { residentAgentWorkspaceIds } from '../../utils/workspaceResidency'
import {
  navMovesInPlace,
  navSurfaceView,
  showNavLocation,
  surfaceEntryReachable,
  useWindowNavigationHistory,
  windowNavLocation,
} from './windowNavigationHistory'
import { useBoardLocation } from '../panels/agentChat/subagentViewStack'
import {
  conversationAgentRuntimePatch,
  conversationLaunchDraftPatch,
  conversationLaunchEnginePatch,
  conversationNewChatSeed,
} from './conversationSpawnOptions'
import {
  computeRetainedWorkspaceLayoutIds,
  WORKSPACE_LAYOUT_BUSY_RETAINED_LIMIT,
  WORKSPACE_LAYOUT_IDLE_UNLOAD_MS,
  WORKSPACE_LAYOUT_RETAINED_IDLE_CHAT_LIMIT,
  WORKSPACE_LAYOUT_RETAINED_INACTIVE_LIMIT,
  WORKSPACE_LAYOUT_WARM_HIDDEN_LIMIT,
  layerRetentionInputs,
  layersHoldingTerminals,
  workspaceLayers,
  type WorkspaceLayoutRetentionReason,
} from './workspaceLayoutRetention'
import { restoreDetachedWorkspaceWindowsOnStartup } from './workspaceWindowRestore'
import { LAYOUT_TEMPLATES } from '../../layouts/templates'
import { collectWorkspaceTypeSupervisors } from '../../modules/workspace-type-supervisors'
import { WorkspaceTypeSupervisorHost } from '../../modules/WorkspaceTypeSupervisorHost'
import { RendererCommandDispatcher } from '../../commands/commandDispatcher'
import { getCommandDefinition } from '../../commands/commandRegistry'
import { getElectronAccelerator } from '../../commands/effectiveKeybindings'
import { type KeybindingPlatform } from '../../commands/keybindings'
import type { CommandAvailabilityContext } from '../../commands/availability'
import type { CommandScope, ModuleCommandContext } from '../../commands/types'
import { dispatchPanelCommandEvent } from '../../utils/panelCommands'
import {
  closeTerminal,
  onTerminalPromptUndelivered,
  setTerminalVisible,
  suspendTerminal,
  takeUndeliveredPrompts,
  terminalStatus,
} from '../../studio/terminals'
// From the pure search module, not the palette component: the palette is
// React.lazy and importing a type through it would be a needless edge into the
// deferred chunk.
import { paletteScopeForCommand, type PaletteScope } from '../commandPaletteSearch'
import { subscribePaletteOpenRequest, type PaletteAgentTarget } from '../palette/paletteOpenRequest'
import {
  subscribeChatLinkOpenRequest,
  subscribeEnvironmentChatOpenRequest,
} from './otherMachines/environmentChatOpenRequest'
import { isGlobalShortcutSuppressedTarget, isTerminalKeyTarget } from '../../utils/keyboard'
import { cycleFocusedControlTabScope } from '../../utils/controlTab'
import { useHomeMachineToasts } from './useHomeMachineToasts'
import { useModuleNotificationIngest } from './useModuleNotificationIngest'
import { createAppUpdateToastDriver, showAppUpdateOutcomeToast } from './manager/appUpdateToast'
import { AppUpdateRailButton } from './AppUpdateRailButton'
import { retractSettledCliUpdateToasts, showCliUpdateToast } from './manager/cliUpdateToast'
import { showWorktreeInstallToast } from './manager/worktreeInstallToast'
import { subscribeAppUpdateState } from '../../store/appUpdateStore'
import { useSettingsUpdateBadges } from '../settings/useSettingsUpdateBadges'
import { selectSubagentIds, selectWorkspaceManagerWorkspaces } from './manager/workspaceSelector'
import { preloadableLazy } from '../../utils/preloadableLazy'
import { hasTerminalInstance } from '../../utils/diagnostics/terminalInstanceRegistry'
import { clearPaneAttachedHidden, paneAttachedHidden } from '../../utils/terminalPaneVisibility'
import { pairedShellPaints, shouldSendTerminalPaintVisibility } from './manager/terminalPaintVisibility'
import { drawnSidebarChatKeys, numberedChats } from './manager/numberedChats'
import { NO_CHATS_WANTING, railChats, type RailChat } from './sidebar/railChats'
import { shellTakesChordFrom } from '../../commands/keyTargetGate'
import { listenForSwipes, type SwipeDirection } from '../../utils/swipeNavigation'
import {
  closeActiveLayoutTab,
  cycleActiveLayoutTab,
  firstTabset,
  getNextChat,
  placeSpawnedAgentTab,
  stopActiveTerminal,
  workspaceWindowBoundsForDrop,
  type AgentSpawnPlacement,
} from './manager/layoutTabActions'
import { windowChatServices } from '../panels/agentChat/windowChat'
import { agentSettingsApi, windowHasStudio } from '../../studio/agentSettings'
import { agentSetupApi } from '../../studio/agentSetup'
import { agentSkillsApi } from '../../studio/agentSkills'
import { gitApi } from '../../studio/git'
import { hostsApi } from '../../studio/hosts'
import { worktreesApi } from '../../studio/worktrees'
import { extensionsApi } from '../../studio/extensions'
import { workspaceSyncApi } from '../../studio/workspaceSync'
import { APP_MENU_BAR_IDS, type AppMenuBarId } from '../../../../shared/app-menu-bar'
import { copy as appCopy } from '../../../../shared/copy'

// The pre-creation New Chat panel — agent + engine chooser that creates nothing
// until the user starts the chat. Code-split out of the eager boot chunk;
// rendered only when the New chat door or the tab strip's "+" asks for it.
//
// This is the ONE way in (owner, 2026-09-04). The New workspace hub — the
// five-tab creation modal whose Workspace tab minted the old Editor-plus-one-
// agent layout — is gone: New chat searches the projects, browses the disk,
// imports from Git and picks the engine, which is everything the wizard asked
// for.
//
// One surface, two destinations: pressing "+" retypes a tab into the
// agent's terminal; New chat creates a solo workspace in the picked project.
// The panel that used to serve the second — NewChatPanel — is gone rather than
// left beside this one, because two launch surfaces drift.
//
// Preloadable: a window that opens with no chats opens on this panel, and a
// plain lazy mount there would show "Loading new chat" and then hold the panel
// back for React's fallback window, long after its chunk had arrived.
const newAgentPanelChunk = preloadableLazy(() => import('./agentComposer/NewAgentPanel'))
const NewAgentPanel = newAgentPanelChunk.Component
// A chat starting on another machine, drawn where New chat was until that
// machine answers. It lives in the chat view's chunk, which is fetched as the
// chat is sent rather than at boot.
const startingElsewhereChunk = preloadableLazy(async () => ({
  default: (await import('../panels/agentChat/pendingFirstMessage')).StartingElsewhere,
}))
const StartingElsewhere = startingElsewhereChunk.Component

// On-demand overlays kept off the eager boot chunk: each mounts only when the
// user reaches for it (Cmd-K palette, the diagnostics overlay), so its subtree —
// and the diagnostics report formatter it pulls — is fetched at open time, not
// at boot.
const CommandPalette = React.lazy(() => import('../ui/CommandPalette'))
// Settings and Usage are pages, not pop-ups (owner, 2026-12-03): doors in the
// main area, shaped like a registered global surface so the mount path is the
// one every door takes. Both belong to the app, not to a module, so neither can
// be gated off: module enablement is edited inside Settings, and a Settings
// that a module toggle could hide would lock its own key inside. Their ids are
// reserved in the registry.
//
// Settings' sections take the sidebar's column.
//
// Settings is preloadable, and its chunk is fetched once the window has
// settled after launch (see SETTINGS_PRELOAD_DELAY_MS). A plain lazy mount
// showed its loading state on the first open and then held Settings back for
// 300 ms, which people noticed as a pause the first time they opened it.
const settingsPageChunk = preloadableLazy(() => import('../settings/SettingsPage'))
const SettingsPage = settingsPageChunk.Component
// Long enough that the launch and the first chat's mount have finished, so
// that reading the Settings chunk competes with nothing that a person waits on.
const SETTINGS_PRELOAD_DELAY_MS = 3_000
const CORE_SETTINGS_SURFACE = {
  id: SETTINGS_SURFACE_ID,
  moduleId: 'core',
  label: appCopy.workspace.workspaceManager.settings,
  railPlacement: 'sidebar',
  Component: SettingsPage,
} as const
// The usage dashboard (owner ruling 2026-10-10), opened from the account menu
// at the rail's foot. `railPlacement: 'inline'`: it brings no rail, and the
// chats stay in the sidebar beside it.
const UsageDashboard = React.lazy(() => import('../usage/UsageDashboard'))
const CORE_USAGE_SURFACE = {
  id: USAGE_SURFACE_ID,
  moduleId: 'core',
  label: appCopy.workspace.workspaceManager.usage,
  railPlacement: 'inline',
  Component: UsageDashboard,
} as const
// The person's long-lived agents, from the rail's Agents glyph. Their list takes
// the sidebar's column. In a narrow window that column and the page show in
// turns, so a pick from the list has to be told to the window.
const ResidentsPage = React.lazy(() => import('../residents/ResidentsPage'))
const ResidentPickedContext = React.createContext<() => void>(() => undefined)
function ResidentsSurface() {
  return <ResidentsPage onPick={React.useContext(ResidentPickedContext)} />
}
const CORE_RESIDENTS_SURFACE = {
  id: RESIDENTS_SURFACE_ID,
  moduleId: 'core',
  label: appCopy.residents.agents,
  railPlacement: 'sidebar',
  Component: ResidentsSurface,
} as const
// The Diff popout — the pane's Diff tab floated in a workbench modal — was a
// third host for one viewer and is gone. A
// diff opens in its own OS window or in the pane's tab; the `diff` modal
// surface id is unclaimed again.
// The Extensions page (owner, 2026-12-03 and 2026-12-04): what the rail's
// Extensions glyph opens, in the main area, with the chats beside it. It is
// shaped like a registered global surface so the mount path is the same as
// every module's. It belongs to the app, like Settings, so no module may gate
// it, and its id is reserved in the registry the same way.
//
// `railPlacement: 'inline'` because it brings no rail of its own, and the
// chats keep the sidebar's column.
const ExtensionsPage = React.lazy(() => import('../extensions/ExtensionsPage'))
const CORE_EXTENSIONS_PAGE_SURFACE = {
  id: EXTENSIONS_PAGE_SURFACE_ID,
  moduleId: 'core',
  label: appCopy.workspace.workspaceManager.extensions,
  railPlacement: 'inline',
  Component: ExtensionsPage,
} as const
// The workspace pane column (browser-pane epic): the right-edge column that
// hosts Files, Git, Diff and the browser. It renders collapsed to zero
// width until the active workspace's pane is opened, so nothing it draws is on
// screen at first paint — and the tab strip, the browser guest and the pane
// bodies behind it are a large part of the boot graph. Fetched when the column
// mounts; `fallback={null}` because a collapsed column occupies no space and a
// loader there would be a stripe of chrome nobody asked for.
const WorkspacePaneColumn = React.lazy(() =>
  import('./pane/WorkspacePaneColumn').then((m) => ({ default: m.WorkspacePaneColumn })),
)
// The toast region and its app-level producers (pair requests, the tailnet
// listener notice, mesh loss/revocation). Nothing it draws exists at first
// paint — the region is empty until something raises a toast, and its producers
// are subscriptions to events that arrive after boot — so it is fetched with
// the rest of the deferred shell rather than carried through it.
const ToastHost = React.lazy(() => import('./ToastHost').then((m) => ({ default: m.ToastHost })))
const DiagnosticsOverlay = React.lazy(() => import('../diagnostics/DiagnosticsOverlay'))
const UsageLimitsDialog = React.lazy(() =>
  import('../panels/agentChat/usageLimits').then((module) => ({ default: module.UsageLimitsDialog })),
)
// First-run only: the CLI onboarding card (and the CliInstallControl subtree it
// shares with the lazy Settings panel) mounts on machines with no CLI installed,
// so the machines that never show it never evaluate it at boot.
const FirstRunCliCard = React.lazy(() => import('../onboarding/FirstRunCliCard'))
// First-run only too: the offer of the conversations this person already had
// with their agents, on a fresh profile whose scan found some.
const ConversationImportCard = React.lazy(() => import('../onboarding/ConversationImportCard'))

// How long the static New chat box (public/boot-composer.js) waits for New chat
// to open before it gives way to whatever the window shows instead. The splash
// gives boot the same budget (BOOT_REVEAL_TIMEOUT_MS in main/boot-reveal.ts).
const BOOT_COMPOSER_WAIT_MS = 10_000

/** Reads, when called, whether a workspace's pane is open. */
function paneOpenOf(workspaceId: string): () => boolean {
  return () => Boolean(chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState?.open)
}

// Display name for a New Chat project scope: the folder's last path segment.
function newChatFolderLabel(path: string): string {
  if (isProjectlessChatsRoot(path)) return PROJECTLESS_CHATS_LABEL
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path
}

// Automations is a content-area destination (not a modal): it renders inside the
// workspace card in place of workspace content, like the New chat door.
// Lazy so the control center + schema-driven editor stay out of the boot chunk.

// A shell with no app menu (a browser tab) draws no menu button at all.
const NO_MENUBAR_ITEMS: readonly AppMenuBarId[] = []

const PRIMARY_WORKSPACE_WINDOW_ID: WorkspaceWindowId = 'primary'
const NO_CONVERSATION_SESSIONS: readonly ConversationSessionEntry[] = []
const NO_STARTING_CHATS: readonly string[] = []
const NEW_CHAT_STARTED_TOAST_ID = 'new-chat-started-in-background'
const SOLO_CHAT_TEMPLATE = LAYOUT_TEMPLATES.find((template) => template.id === 'solo') ?? null

/** What New chat's door confirms: the launch, the machine it picked, and the layout template it picked. */
type NewChatDoorConfirm = AgentComposerConfirm & { hostId?: ExecutionHostId | null; layoutTemplateId?: string }
const MENU_ACCELERATOR_COMMAND_IDS = [
  'app.settings.open',
  'pane.toggle',
  'panel.files.toggle',
  'panel.editor.toggle',
  'panel.git.toggle',
] as const

// A chat in the middle of a turn, or stopped on a card, holds its layout as a
// live pty does: its view holds what was queued behind the turn, and sends it
// when the turn ends. Unloaded mid-turn, the queued message went with the view
// and nothing ever sent it. A chat has no pty, so the terminal checks miss it.
function addWorkingChatWorkspaces(
  busyWorkspaceIds: Set<string>,
  sessions: readonly Pick<ConversationSessionSummary, 'workspaceId' | 'status' | 'turnStartedAt'>[],
): void {
  for (const session of sessions) {
    if (session.turnStartedAt !== undefined || session.status === 'active' || session.status === 'awaiting_approval')
      busyWorkspaceIds.add(session.workspaceId)
  }
}

export default function WorkspaceManager() {
  useAppTheme()
  // The SSH machines this window has chats on: their sessions join the window's list.
  useFollowWindowEnvironments()
  const dialog = useConfirmDialog()
  // The row menu's Delete chat… on a settled chat, the same flow Settings ▸ Settled chats runs.
  const { deleteChats: deleteSettledChats } = useDeleteSettledChats()
  const sidebarDeleteSettledChat = useCallback(
    (workspaceId: string) => {
      const workspace = useWorkspaceStore.getState().workspaces.find((candidate) => candidate.id === workspaceId)
      const title = workspace?.name ?? appCopy.workspace.workspaceManager.thisChat
      void deleteSettledChats([{ key: workspaceId, chatId: workspaceId, title, environment: null }])
    },
    [deleteSettledChats],
  )
  const workspaceWindowId = useMemo(() => getWorkspaceWindowIdFromLocation(), [])
  // Dock-back from the external editor window (`takeDockedFile`).
  useEffect(() => {
    if (typeof window.api.onDockFileToWorkspace !== 'function') return
    return window.api.onDockFileToWorkspace(takeDockedFile)
  }, [])
  // The same hand-off for a diff: the diff window's
  // "Show in the app" closes itself and broadcasts this. The window that holds
  // the workspace opens its Diff tab — in that tab's own window — on the
  // repository the window was reading, never a root re-derived from the
  // workspace, and brings that workspace forward.
  useEffect(() => {
    if (typeof window.api.onDockDiffToWorkspace !== 'function') return
    return window.api.onDockDiffToWorkspace(
      ({ requestId, workspaceId, repoRoot, focusPath, focusKind, changelistId }) => {
        const state = useWorkspaceStore.getState()
        if (!state.workspaces.some((workspace) => workspace.id === workspaceId)) return
        // Windows that do not hold this workspace no-op, exactly as the docked
        // file does. An unregistered window list (the single-window default)
        // holds everything.
        const holder = state.workspaceWindows.find((entry) => entry.id === workspaceWindowId)
        if (holder && !workspaceIdsOfWindow(state, holder).includes(workspaceId)) return
        const opened = openDiffTab(workspaceId, {
          // The window's changelist filter comes home with it (agent changelists).
          diff: { repoRoot, focusPath, focusKind, ...(changelistId ? { changelistId } : {}) },
        })
        if (!opened) return
        state.setActiveWorkspaceForWindow(workspaceWindowId, workspaceId)
        // The ack is the last thing, and only on the path that actually opened
        // the tab: it is what lets the diff window close itself, so every early
        // return above has to leave it unsaid.
        window.api.ackDockDiffToWorkspace?.(requestId)
      },
    )
  }, [workspaceWindowId])
  // The diff window's "Add to chat": the selected lines, worded as a quote,
  // for the composer of the workspace's chat. The window that holds the
  // workspace sets it there, brings the chat forward so the person lands on
  // it, and acks; one that does not, or whose workspace has no chat, stays
  // silent and main asks the next.
  useEffect(() => {
    if (typeof window.api.onDiffToChat !== 'function') return
    return window.api.onDiffToChat((request) =>
      answerDiffToChat(request, workspaceWindowId, (requestId) => window.api.ackDiffToChat?.(requestId)),
    )
  }, [workspaceWindowId])
  // Background mode is read by main at last-window-close, so it is mirrored
  // to main from here.
  useEffect(() => initBackgroundModeSync(), [])
  // Chats are titled by the process that runs them, which may have no window
  // to ask when one starts (a phone's New chat), so the titles setting is
  // mirrored the same way.
  useEffect(() => initTextGenerationSettingsSync(), [])
  // Settings ▸ Settled chats, which main's rest sweep reads with no window open.
  useEffect(() => initSettledChatsSettingsSync(), [])
  // A module chat's run state, which main's rest sweep cannot ask the module for.
  useEffect(() => initModuleRunStateSync(), [])
  const workspaces = useWorkspaceStore(useShallow((s) => selectWorkspaceManagerWorkspaces(s.workspaces)))
  const workspaceWindows = useWorkspaceStore((s) => s.workspaceWindows)
  const primaryWorkspaceWindowId = useWorkspaceStore((s) => s.primaryWorkspaceWindowId)
  const moduleEnablement = useWorkspaceStore((s) => s.appSettings.modules)
  // One stable predicate for every registry read in this component. The store
  // hands out a new `appSettings.modules` reference only when enablement really
  // changes, so this is one identity per change rather than one per render.
  const moduleEnabled = useCallback(
    (moduleId: string) => selectModuleEnabled(moduleEnablement, moduleId),
    [moduleEnablement],
  )
  const firstRunCliCardDismissed = useWorkspaceStore((s) => s.appSettings.firstRunCliCardDismissed)
  const dismissFirstRunCliCard = useWorkspaceStore((s) => s.dismissFirstRunCliCard)
  const conversationImportOffered = useWorkspaceStore((s) => s.appSettings.conversationImportOffered)
  const markConversationImportOffered = useWorkspaceStore((s) => s.markConversationImportOffered)
  const hasAdoptedAgentConfig = useWorkspaceStore((s) => s.appSettings.hasAdoptedAgentConfig)
  const markAgentConfigAdopted = useWorkspaceStore((s) => s.markAgentConfigAdopted)
  // Silent first-run config adoption: detection and the real adoptAgentConfig
  // IPC both run here, once per profile, against the newly-created workspace
  // root — the earliest moment a real folder exists to write into.
  const setAgentConfigAdoptionResult = useWorkspaceStore((s) => s.setAgentConfigAdoptionResult)
  const setActiveWorkspaceForWindow = useWorkspaceStore((s) => s.setActiveWorkspaceForWindow)
  const registerWorkspaceWindow = useWorkspaceStore((s) => s.registerWorkspaceWindow)
  const updateWorkspaceWindowPlacement = useWorkspaceStore((s) => s.updateWorkspaceWindowPlacement)
  const closeWorkspaceWindow = useWorkspaceStore((s) => s.closeWorkspaceWindow)
  const moveWorkspaceToWindow = useWorkspaceStore((s) => s.moveWorkspaceToWindow)
  const openWorkspaceInWindow = useWorkspaceStore((s) => s.openWorkspaceInWindow)
  const addWorkspace = useWorkspaceStore((s) => s.addWorkspace)
  const sidebarHiddenByPerson = useWorkspaceStore((s) => s.sidebarCollapsed)
  const setSidebarCollapsed = useWorkspaceStore((s) => s.setSidebarCollapsed)
  const sidebarWidth = useWorkspaceStore((s) => s.sidebarWidth)
  const setSidebarWidth = useWorkspaceStore((s) => s.setSidebarWidth)
  const settingsOverlayOpen = useWorkspaceStore((s) => s.activeGlobalSurface === SETTINGS_SURFACE_ID)
  // Settings lists its sections in the sidebar, and nothing else reaches them,
  // so the sidebar is always shown there and cannot be hidden (owner ruling
  // 2026-12-22). The person's own choice is left as it was, and the chat has it
  // again when they leave Settings.
  const sidebarCollapsed = sidebarHiddenByPerson && !settingsOverlayOpen
  // The section the Settings page shows, which is the page's history view.
  const settingsSection = useWorkspaceStore((s) => s.settingsOverlay.initialTab)
  // The Extensions page's filter, which is that page's history view.
  const extensionsFilter = useWorkspaceStore((s) => s.extensionsPage.filter)
  const openSettingsOverlay = useWorkspaceStore((s) => s.openSettingsOverlay)
  const closeSettingsOverlay = useWorkspaceStore((s) => s.closeSettingsOverlay)
  // The modal surface floating over this window (doors→modals, 2026-09-01):
  // its registered id, or null. A float, not a mount kind — the card region
  // keeps whatever owns it underneath.
  const activeModalSurface = useWorkspaceStore((s) => s.activeModalSurface)
  // The workspace the open modal was opened from (the pane strip passes its
  // own). Handed to the surface body below — a modal floats over the window
  // rather than inside a workspace card, so this is the only thing that tells
  // it which workspace it is acting on.
  const activeModalSurfaceWorkspaceId = useWorkspaceStore((s) => s.activeModalSurfaceWorkspaceId)
  const closeModalSurface = useWorkspaceStore((s) => s.closeModalSurface)
  const openModalSurface = useWorkspaceStore((s) => s.openModalSurface)
  // The door-routed full-page surface for this window (global-surfaces epic 1704):
  // its registered id, or null when a workspace owns the card region.
  const activeGlobalSurface = useWorkspaceStore((s) => s.activeGlobalSurface)
  const openGlobalSurface = useWorkspaceStore((s) => s.openGlobalSurface)
  const closeGlobalSurface = useWorkspaceStore((s) => s.closeGlobalSurface)
  const openExtensionsSurface = useWorkspaceStore((s) => s.openExtensionsSurface)
  const openExtensionsPage = useWorkspaceStore((s) => s.openExtensionsPage)
  const forgetFolder = useWorkspaceStore((s) => s.forgetFolder)
  const recordWorkspaceTerminalActivity = useWorkspaceStore((s) => s.recordWorkspaceTerminalActivity)
  const recordWorkspaceUserMessage = useWorkspaceStore((s) => s.recordWorkspaceUserMessage)
  const recordWorkspaceTurnEnd = useWorkspaceStore((s) => s.recordWorkspaceTurnEnd)
  const reconcileWorkspaceAgentLaunchFlags = useWorkspaceStore((s) => s.reconcileWorkspaceAgentLaunchFlags)
  const projectLaunchedAgentSessions = useWorkspaceStore((s) => s.projectLaunchedAgentSessions)
  const updateAgent = useWorkspaceStore((s) => s.updateAgent)
  const lastSelectedCli = useWorkspaceStore((s) => normalizeSelectedCli(s.appSettings.lastSelectedCli))
  const setLastSelectedCli = useWorkspaceStore((s) => s.setLastSelectedCli)
  const recordProjectUse = useWorkspaceStore((s) => s.recordProjectUse)
  const cliRuntimes = useWorkspaceStore((s) => s.appSettings.cliRuntimes)
  const cliModelCatalog = useWorkspaceStore((s) => s.appSettings.cliModelCatalog)
  const pluginCatalogEntries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const pluginCatalogStatus = useWorkspaceStore((s) => s.pluginCatalogStatus)
  const cliAvailability = useWorkspaceStore((s) => s.cliAvailability)
  const cliAvailabilityStatus = useWorkspaceStore((s) => s.cliAvailabilityStatus)
  const lastNewChatAgent = useWorkspaceStore((s) => s.appSettings.lastNewChatAgent)
  const setLastNewChatAgent = useWorkspaceStore((s) => s.setLastNewChatAgent)
  const lastAgentSpawnPermissionPreset = useWorkspaceStore(
    (s) => s.appSettings.lastAgentSpawnPermissionPreset ?? DEFAULT_AGENT_SPAWN_PERMISSION_PRESET,
  )
  const lastSelectedAgentModel = useWorkspaceStore((s) => s.appSettings.lastSelectedAgentModel ?? null)
  const keybindingSettings = useWorkspaceStore((s) => s.appSettings.keybindings)
  // Capability modules' `MainHost.notify` rows land in this window's log.
  useModuleNotificationIngest()

  const currentWorkspaceWindow = useMemo(
    () =>
      workspaceWindows.find((windowState) => windowState.id === workspaceWindowId) ??
      workspaceWindows.find((windowState) => windowState.id === primaryWorkspaceWindowId) ??
      null,
    [primaryWorkspaceWindowId, workspaceWindowId, workspaceWindows],
  )
  // Whether this window's own record is in the registry right now, rather than
  // stood in for by the primary's. A move between windows can drop it for a
  // beat; what this window holds is not known until it is back.
  const ownWorkspaceWindowPresent = useMemo(
    () => workspaceWindows.some((windowState) => windowState.id === workspaceWindowId),
    [workspaceWindowId, workspaceWindows],
  )
  const isPrimaryWorkspaceWindow = workspaceWindowId === (primaryWorkspaceWindowId || PRIMARY_WORKSPACE_WINDOW_ID)
  const openPaneTab = useWorkspaceStore((s) => s.openPaneTab)
  const togglePaneKind = useWorkspaceStore((s) => s.togglePaneKind)
  // The records behind the views this window holds, and behind its active
  // view: read by key off the store (`windowChatViews.ts`), compared by value so
  // a layout write elsewhere re-renders nothing here.
  const windowWorkspaceIdsOf = useMemo(() => memoizedWorkspaceIdsOfWindow(), [])
  const currentWindowWorkspaceIds = useWorkspaceStore(
    useShallow((s) =>
      windowWorkspaceIdsOf(
        s,
        s.workspaceWindows.find((candidate) => candidate.id === workspaceWindowId) ??
          s.workspaceWindows.find((candidate) => candidate.id === primaryWorkspaceWindowId),
      ),
    ),
  )
  const currentWindowActiveWorkspaceId = useWorkspaceStore((s) =>
    activeWorkspaceIdOfWindow(
      s,
      s.workspaceWindows.find((candidate) => candidate.id === workspaceWindowId) ??
        s.workspaceWindows.find((candidate) => candidate.id === primaryWorkspaceWindowId),
    ),
  )
  const visibleWorkspaceIdSet = useMemo(
    () => new Set(currentWindowWorkspaceIds ?? workspaces.map((workspace) => workspace.id)),
    [currentWindowWorkspaceIds, workspaces],
  )
  // The layers whose view has a browser tab open: a live page is a held
  // resource, so their layouts stay mounted (the retention effect below).
  const browserTabWorkspaceIds = useWorkspaceStore(
    useShallow((s) =>
      s.chatViews.flatMap((view) =>
        view.paneState?.tabs?.some((tab) => tab.kind === 'browser') ? (layerIdOfChatView(s, view) ?? []) : [],
      ),
    ),
  )
  // Another machine's chats this window holds that their machine lists as at work.
  const workingLayerIds = useWorkingLayerIds()
  const visibleWorkspaces = useMemo(
    () => workspaces.filter((workspace) => visibleWorkspaceIdSet.has(workspace.id)),
    [visibleWorkspaceIdSet, workspaces],
  )
  // Rail-navigable subset of this window's workspaces: rail-hidden workspaces —
  // the background Automations host, and any workspace type that declares
  // itself hidden — stay assigned and mounted (they are in `visibleWorkspaces`)
  // but are never a rail row, a keyboard switch target, or counted toward "has a
  // workspace". Sequential switching and the empty-state derive from this list so
  // a profile holding only hidden workspaces never strands the user on one.
  // Explicit activation (the T5 reveal path) still works and still renders the
  // workspace whole — see `windowActiveWorkspaceId` below.
  const railWorkspaces = useMemo(
    () => visibleWorkspaces.filter((workspace) => !isHiddenFromRail(workspace, moduleEnablement)),
    [visibleWorkspaces, moduleEnablement],
  )
  // The layers of views no record here stands for: another machine's chats,
  // opened by their address (`layerIdOfChatView`). Drawn as every chat is;
  // they are not records, so the rail's own lists leave them out.
  const viewOnlyLayerIds = useMemo(() => {
    const records = new Set(visibleWorkspaces.map((workspace) => workspace.id))
    return (currentWindowWorkspaceIds ?? []).filter((id) => !records.has(id))
  }, [currentWindowWorkspaceIds, visibleWorkspaces])
  // Every chat this window holds: its records' rail rows, and another machine's chats held by address.
  const windowChatCount = railWorkspaces.length + viewOnlyLayerIds.length
  const windowActiveWorkspaceId =
    currentWindowActiveWorkspaceId && visibleWorkspaceIdSet.has(currentWindowActiveWorkspaceId)
      ? // An explicitly-activated workspace is honored even when it is rail-hidden
        // (the T5 reveal path sets it) — so its terminals render with their whole
        // layout, header, and tabs.
        // Only the implicit fallback refuses to auto-activate a hidden workspace, so
        // a profile holding only hidden ones yields a null active id and the "no
        // workspaces" empty state instead of stranding the user on one.
        currentWindowActiveWorkspaceId
      : (railWorkspaces[0]?.id ?? viewOnlyLayerIds[0] ?? null)
  const activeWorkspace = visibleWorkspaces.find((workspace) => workspace.id === windowActiveWorkspaceId) ?? null
  // What the home machine's copy replaced, and the one suggestion to choose a home machine: the primary window alone.
  useHomeMachineToasts(isPrimaryWorkspaceWindow)
  // An agent's editor.open / open_diff: this window opens it when the
  // workspace is the one it shows, and claims what waited for it otherwise.
  useAgentEditorReveal(windowActiveWorkspaceId)
  // The pre-creation New Chat panel's scope. Present while the panel is open;
  // folderPath is the project the chat lands in (null → inherit active),
  // folderLabel names it in the panel's scoping chip, and connector is the
  // connector the panel opened with attached (null for a plain New chat).
  const [newChatPanelState, setNewChatPanelState] = useState<{
    folderPath: string | null
    folderLabel: string | null
    connector: AgentComposerConnector | null
    forcedSelection: AgentComposerSelection | null
    // Opened on the clock beside New chat: the panel starts switched to
    // Scheduled agent. Absent opens on Chat.
    mode?: NewAgentPanelMode
    // Opened on a scheduled agent's card: the panel edits that one.
    editingScheduledAgentId?: string | null
    // Opened on a paired machine's scheduled agent: the panel edits that one,
    // and saves it there. The record is as its row had it when opened, until
    // the Scheduled section reads that machine again.
    editingRemoteScheduledAgent?: {
      route: string
      connectionId: string | null
      machineName: string
      agent: ScheduledAgentView
    } | null
    // Opened on another machine's project ("New chat in project" on its chat
    // or header): the panel starts on that machine and project. A chat that
    // machine refused reopens it on the folder or on no project it was sent to.
    remoteProject?: RemoteSeed | null
    // Opened over a chat in a WSL distribution, or from its row: the distribution it starts on.
    hostId?: ExecutionHostId
    // Opened by `chat.newWithoutWorktree`: the worktree chip starts off.
    worktreeOff?: boolean
  } | null>(null)
  // A chat starting on another machine, drawn in the card where New chat was
  // until that machine answers (`confirmEnvironmentNewChat`), and again by a
  // click on its row. It is held until the chat's own pane has landed, so the
  // chat behind it never shows in between. Opening anything else lets it go.
  const [startingInFront, setStartingInFront] = useState<StartingInFront | null>(null)
  const startingInFrontRef = useRef(startingInFront)
  startingInFrontRef.current = startingInFront
  const scheduledAgents = useScheduledAgents()
  const newChatPanelOpen = newChatPanelState !== null
  // The New chat door belongs to no workspace yet: the chat it starts lands in
  // a workspace of its own. The "active" workspace behind it is only the one
  // that was showing when the door opened, so its pane — its tabs, its
  // terminals — stays out of view until the door closes, rather than reading
  // as part of the chat about to be made. The pane stays mounted (collapsed,
  // like a closed pane), so cancelling the door brings it back as it was.
  // Below 640px the column floats over the content instead (WorkspacePaneColumn),
  // so the card keeps the edge and the band keeps the corner.
  const narrowViewport = useNarrowViewport()
  // A page over the chats (Settings, Extensions, Usage, a module's page)
  // shows no chat either, as `onScreenWorkspaceId` below already says, so the
  // chat's pane does not stand beside it the way it does not beside New chat.
  // It took the page's width: Settings ▸ General was squeezed to a word a
  // line between the sections and the pane.
  const chatCovered = newChatPanelOpen || startingInFront !== null || Boolean(activeGlobalSurface)
  // At a phone's width (owner decision 5, phase 9 spec 7.2) the sidebar, with
  // the rail, and the content take turns at the full width: the sidebar
  // toggle switches between them, and choosing a chat, New chat, another
  // surface or a section of Settings shows the content again. The desktop's own collapsed state is left
  // as it was, so a phone does not fold the sidebar of the desktop app.
  const [narrowSidebarShown, setNarrowSidebarShown] = useState(false)
  const narrowViewportRef = useRef(narrowViewport)
  narrowViewportRef.current = narrowViewport
  // A row pressed in a door's list in the sidebar shows the door's page, as a
  // section of Settings does.
  const doorNavPresses = useDoorNav(activeGlobalSurface ?? '').presses
  useEffect(() => {
    setNarrowSidebarShown(false)
  }, [narrowViewport, windowActiveWorkspaceId, newChatPanelOpen, activeGlobalSurface, settingsSection, doorNavPresses])
  // The collapsed sidebar shown beside the rail, called from Home or from the
  // window's left edge (Settings ▸ Appearance). It goes away on the same moves
  // that hand a phone's screen back to the content: choosing a chat, New chat,
  // another surface.
  const sidebarHoverRevealSetting = useWorkspaceStore((s) => s.appSettings.sidebarHoverReveal)
  const fineHover = useFineHover()
  const sidebarReveal = useSidebarHoverReveal({
    enabled: sidebarCollapsed && !narrowViewport,
    edge: sidebarHoverRevealSetting && fineHover,
    dismissKey: `${windowActiveWorkspaceId ?? ''}|${newChatPanelOpen ? 'new' : ''}|${activeGlobalSurface ?? ''}`,
  })
  // The chats in the rail's pop-out; a door's list there leaves the sidebar where it is.
  const sidebarRevealed = sidebarReveal.chatsShown
  // Guards the async adoption against a second workspace creation landing before
  // the persisted `hasAdoptedAgentConfig` flag has been written.
  const adoptionInFlightRef = useRef(false)
  const [showPalette, setShowPalette] = useState(false)
  // Which groups the palette opens filtered to. ⌘K and Shift Shift raise the
  // full launcher; ⌘⇧F raises the same overlay narrowed to files and their
  // contents; the terminal pane's star raises it narrowed to skills and
  // plugins. Held here rather than inside the palette because the thing that
  // opens it is what decides it, and the palette is unmounted at that moment.
  const [paletteScope, setPaletteScope] = useState<PaletteScope>('all')
  // The agent a chosen skill should land in without asking. Only a surface that
  // knows which pane the person is looking at can answer that, so only the star
  // sets it; every other way of opening the palette clears it.
  const [paletteTarget, setPaletteTarget] = useState<PaletteAgentTarget | null>(null)
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false)
  const [usageLimitsOpen, setUsageLimitsOpen] = useState(false)
  // The app-wide default preset, straight from settings. It used to be mirrored
  // into local state so a spawn surface could edit it; a preset is remembered
  // per CLI now (ui/cliPermissionPresets), so nothing on a spawn surface writes
  // this any more — it is the fallback a CLI nobody has set resolves to, and
  // Settings is where it is changed.
  const agentSpawnPermissionPreset = lastAgentSpawnPermissionPreset
  const [viewMenuOpen, setViewMenuOpen] = useState(false)
  const [viewMenuTick, setViewMenuTick] = useState(0)
  const [accountOpen, setAccountOpen] = useState(false)
  const [terminalSessions, setTerminalSessions] = useState<TerminalSessionSnapshot[]>([])
  // Conversation (chat) agents live outside the terminal runtime; their
  // session summaries feed the session manager alongside PTY snapshots.
  const conversationSessions = useConversationSessions()
  const [mountedWorkspaceIds, setMountedWorkspaceIds] = useState<string[]>([])
  // Chats ⌘⏎ started from New chat that have not been seen under way yet
  // (newChatStay.ts): never the window's active chat, so they are mounted as
  // warm hidden layers for the agent their view starts to start.
  const [startingInBackgroundIds, setStartingInBackgroundIds] = useState<readonly string[]>(NO_STARTING_CHATS)
  const [workspaceLayoutRetentionTick, setWorkspaceLayoutRetentionTick] = useState(0)
  const [windowState, setWindowState] = useState<WindowState>({
    isMaximized: false,
    isFullScreen: false,
  })
  const viewMenuRef = useRef<HTMLDivElement>(null)
  const reportedTerminalLastInputRef = useRef<Map<string, number>>(new Map())
  const reportedUserMessageRef = useRef<Map<string, number>>(new Map())
  const reportedTurnEndRef = useRef<Map<string, number>>(new Map())
  // Prompt timestamps already offered to the auto-titler, per session. The store
  // action is idempotent, but calling it on every broadcast would run an immer
  // `set` per snapshot and churn subscribers for nothing.
  const titledPromptAtRef = useRef<Map<string, number>>(new Map())
  const reconciledLaunchFlagsRef = useRef(false)
  const workspaceLayoutLastFocusedAtRef = useRef<Record<string, number>>({})
  const workspaceLayoutRetentionReasonsRef = useRef<Record<string, WorkspaceLayoutRetentionReason>>({})
  // Last terminal-visibility we pushed to main per session, so the painting
  // effect only fires an IPC call on an actual transition.
  const appliedTerminalVisibilityRef = useRef<Map<string, boolean>>(new Map())
  // The active chat's shells, on the machine that runs them: what the
  // terminal keys focus, open and stop.
  const activeChatShells = useChatShells(windowActiveWorkspaceId)
  // The layers of other machines' chats whose shells their own server runs,
  // and those servers' sessions, for the paint sweep below.
  const pairedShellLayers = useMemo(
    () =>
      viewOnlyLayerIds.flatMap((layerId) => {
        const server = paneReachNow(layerId).terminal?.server
        return server ? [{ layerId, server }] : []
      }),
    [viewOnlyLayerIds],
  )
  const pairedShellSessions = useTerminalSessionsOn(
    useMemo(() => pairedShellLayers.map((layer) => layer.server.target), [pairedShellLayers]),
  )
  const collapsedStaleDetachedWindowsRef = useRef(false)
  // A full-canvas pre-creation surface owns the window: the workspace under it
  // is not what the chrome is describing any more. The New chat door counts —
  // and the tab strip's "+" does NOT, because that one lives inside a workspace
  // whose header is still true.
  // The chat in front, record or not (another machine's chat held by address).
  const activeLayer = useMemo(
    () =>
      activeLayerOf({
        activeRecord: activeWorkspace,
        activeLayerId: windowActiveWorkspaceId,
        viewOnlyLayerIds,
        newChatPanelOpen,
      }),
    [activeWorkspace, windowActiveWorkspaceId, viewOnlyLayerIds, newChatPanelOpen],
  )
  const workspaceActionsEnabled = activeLayer !== null
  // The chat in front, by its address: New chat over a paired desktop's chat starts in its project there.
  const activeChatRoute = useWorkspaceStore((s) => chatViewOfWorkspace(s, windowActiveWorkspaceId)?.route ?? null)
  const activeChatId = useWorkspaceStore((s) => chatViewOfWorkspace(s, windowActiveWorkspaceId)?.chatId ?? null)
  const commandDispatcherRef = useRef(new RendererCommandDispatcher())
  const disabledCommandIds = useMemo(() => {
    return new Set(
      Object.entries(keybindingSettings?.disabled ?? {})
        .filter(([, isDisabled]) => isDisabled === true)
        .map(([commandId]) => commandId),
    )
  }, [keybindingSettings?.disabled])
  // Third-party renderer modules normally finish loading before the React
  // root renders, but the boot has a timeout race — when a slow load lands
  // after first render, this generation bump recomputes the registry-derived
  // memos so late-registered types still activate scopes and commands.
  const [moduleRegistryGeneration, setModuleRegistryGeneration] = useState(0)
  useEffect(() => onThirdPartyRendererModulesLoaded(() => setModuleRegistryGeneration((n) => n + 1)), [])
  const activeCommandScopes = useMemo((): CommandScope[] => {
    const scopes: CommandScope[] = ['global']
    if (!workspaceActionsEnabled) return scopes
    scopes.push('workspace', 'workspace-navigation')
    // Generic module panel scope: the active mode's owning module (via the
    // workspace-type registry) gets `panel:<moduleId>` — this is how module
    // commands gate on "my workspace is active" without a shell enum arm per
    // module.
    const owningModule = getRendererHost().getWorkspaceTypeModule(activeLayer.mode)
    if (owningModule && selectModuleEnabled(moduleEnablement, owningModule)) {
      scopes.push(`panel:${owningModule}`)
    }
    return scopes
    // moduleRegistryGeneration: a late third-party load re-derives the
    // registry-backed panel scope for the already-active workspace.
    // moduleEnablement: a live module toggle must drop its panel scope
    // without a reload.
  }, [activeLayer, workspaceActionsEnabled, moduleRegistryGeneration, moduleEnablement])
  // The published context view module availability predicates evaluate
  // against — shared by the dispatcher and the palette so both agree.
  const moduleCommandContext = useMemo(
    (): ModuleCommandContext => ({
      activeWorkspaceId: workspaceActionsEnabled ? (windowActiveWorkspaceId ?? null) : null,
      activeWorkspaceMode: activeLayer?.mode ?? null,
    }),
    [workspaceActionsEnabled, windowActiveWorkspaceId, activeLayer?.mode],
  )
  // Runtime preconditions for registry commands, derived from the same active
  // scopes the dispatcher uses plus the panels' own availability predicates.
  // The dispatcher and the command palette both read this context so keyboard
  // dispatch and palette rows agree on which commands are actually runnable.
  // `activeFile` is intentionally omitted: no command declares it yet, and
  // inventing a value here would be a fake precondition.
  const undoAvailable = useUndoAvailable()
  const commandAvailability = useMemo((): CommandAvailabilityContext => {
    const commandView = chatViewOfWorkspace(useWorkspaceStore.getState(), windowActiveWorkspaceId)
    const context: CommandAvailabilityContext = {}
    if (workspaceActionsEnabled) context.activeWorkspace = true
    // What needs this computer's record of the chat (not another machine's chat held by address).
    if (workspaceActionsEnabled && activeWorkspace) context.activeRecord = true
    // A terminal opens on the chat's own machine, wherever that machine runs them.
    if (workspaceActionsEnabled && windowActiveWorkspaceId && paneReachNow(windowActiveWorkspaceId).terminal)
      context.chatTerminal = true
    // The performance diagnostics panel is an engineering tool, offered only in
    // dev or when BUILDDOG_DIAGNOSTICS=1 (matching the View-menu gate).
    if (window.api.isDevelopment || window.api.isDiagnosticsEnabled) context.diagnosticsEnabled = true
    if (undoAvailable) context.undoAvailable = true
    // The Git panel mounts only while its tab is on screen (the pane unmounts
    // a hidden Git tab) and the git module is on — a disabled module renders
    // the unavailable surface, whose handlers cannot act.
    const pane = commandView?.paneState
    if (
      windowActiveWorkspaceId &&
      selectModuleEnabled(moduleEnablement, 'git') &&
      pane?.tabs.some((tab) => tab.kind === 'git' && isPaneTabOnScreen(windowActiveWorkspaceId, tab.id))
    ) {
      context.gitPanelActive = true
    }
    if (activeChatShells.length > 0) context.terminalActive = true
    return context
  }, [
    workspaceActionsEnabled,
    activeWorkspace,
    moduleEnablement,
    activeCommandScopes,
    windowActiveWorkspaceId,
    activeChatShells,
    undoAvailable,
  ])
  // Resolution runs against EVERY workspace, not just this window's, so a session
  // hosted in another window resolves to its real workspace and is filtered out
  // below — only a session no workspace anywhere claims becomes detached. Detached
  // rows belong to no window, so every window lists them: they are stoppable from
  // wherever the user notices them.
  const sessions = getSessionItems(
    useWorkspaceStore.getState().workspaces,
    terminalSessions,
    conversationSessions,
  ).filter((item) => item.group.kind === 'detached' || visibleWorkspaceIdSet.has(item.group.id))
  const sidebarWorkspaceOrder = useMemo(() => buildSidebarWorkspaceOrder(railWorkspaces), [railWorkspaces])
  const accountSurfaces = useAccountSurfaces({
    sessions,
    sessionsOffered: visibleWorkspaces.length > 0,
    accountOpen,
    setAccountOpen,
  })
  const closeTopPopovers = useCallback(() => {
    setAccountOpen(false)
  }, [])
  const settingsOpen = settingsOverlayOpen
  const ownsGlobalSupervisors = isPrimaryWorkspaceWindow
  // Opening a chat whose worktree that cleanup gave back starts bringing it
  // back at once, not when the first of its panels asks for the folder
  // (chatWorktreeRestore.ts); every panel then waits on the same restore. A
  // sweep that started before the chat was opened can mark it while it is
  // open, which asks again.
  const activeWorktreeReclaimedAt = activeWorkspace?.worktree?.reclaimedAt
  useEffect(() => {
    if (windowActiveWorkspaceId) void ensureChatWorktree(windowActiveWorkspaceId)
  }, [windowActiveWorkspaceId, activeWorktreeReclaimedAt])
  // The layers drawn: the active one, the retained ones, and a chat starting
  // in the background; and which hidden ones stay warm (workspaceLayers).
  const { rendered: renderedWorkspaceIds, warm: warmHiddenWorkspaceIdSet } = workspaceLayers({
    visibleWorkspaceIds: [...visibleWorkspaces.map((workspace) => workspace.id), ...viewOnlyLayerIds],
    activeWorkspaceId: windowActiveWorkspaceId,
    mountedWorkspaceIds,
    startingWorkspaceIds: startingInBackgroundIds,
    // Read off the live record: this projection does not follow a change of
    // agents. A chat whose agents are not known yet is taken to start a
    // terminal one: laid out for nothing costs some compositing, not laid out
    // costs a terminal started at the wrong size.
    startsTerminalAgent: (workspaceId) => {
      const record = useWorkspaceStore.getState().workspaces.find((workspace) => workspace.id === workspaceId)
      const agents = Object.values(record?.agents ?? {})
      return agents.length === 0 || agents.some((agent) => normalizeAgentRuntime(agent).runtimeKind === 'terminal')
    },
    lastFocusedAtByWorkspaceId: workspaceLayoutLastFocusedAtRef.current,
    warmLimit: WORKSPACE_LAYOUT_WARM_HIDDEN_LIMIT,
  })
  const workspaceTypeSupervisors = useMemo(
    () => collectWorkspaceTypeSupervisors(getRendererHost().getWorkspaceTypes(moduleEnabled), ownsGlobalSupervisors),
    [moduleEnabled, ownsGlobalSupervisors, moduleRegistryGeneration],
  )
  // The merge point output for keyboard dispatch: shell registry + enabled
  // module commands. Recomputed when enablement changes, so toggling a module
  // adds/removes its keybindings without a reload.
  const commandContributions = useMemo(
    () => getRendererHost().getCommandContributions((moduleId) => selectModuleEnabled(moduleEnablement, moduleId)),
    [moduleEnablement, moduleRegistryGeneration],
  )
  // Resolve the active door-routed full-page surface (global-surfaces epic 1704)
  // to its registered component, gated on the owning module's live enablement.
  // A disabled or unregistered surface id resolves to the explicit not-installed
  // door — the door says its module is absent and links into
  // Extensions, rather than silently dropping the region back to the workspace.
  // The persisted id is deliberately left intact: reinstalling or re-enabling
  // the module lands the user back on the door they were in.
  //
  // Which view the open door is standing on, published by the surface itself
  // (surfaceView.ts). The navigation history reads it so a multi-view door is
  // as many history locations as it has views.
  const activeSurfaceView = useSurfaceView(activeGlobalSurface ?? '')
  const activeGlobalSurfaceEntry = useMemo(() => {
    if (!activeGlobalSurface) return null
    // The Extensions page resolves from the app, never the registry: it is
    // where modules are offered, so a module toggle must not be able to take it
    // away — the same reasoning that keeps Settings out of the modal registry.
    if (activeGlobalSurface === EXTENSIONS_PAGE_SURFACE_ID) return CORE_EXTENSIONS_PAGE_SURFACE
    if (activeGlobalSurface === SETTINGS_SURFACE_ID) return CORE_SETTINGS_SURFACE
    if (activeGlobalSurface === USAGE_SURFACE_ID) return CORE_USAGE_SURFACE
    if (activeGlobalSurface === RESIDENTS_SURFACE_ID) return CORE_RESIDENTS_SURFACE
    return resolveActiveDoorSurface(
      activeGlobalSurface,
      (id) => getRendererHost().getGlobalSurface(id),
      (moduleId) => selectModuleEnabled(moduleEnablement, moduleId),
      (target) => openExtensionsSurface(target),
    )
  }, [activeGlobalSurface, moduleEnablement, moduleRegistryGeneration, openExtensionsSurface])
  // The starting chat shows while nothing else has the card: New chat opened
  // again lets it go, and a door covers it until the door closes.
  const startingShown =
    startingInFront && newChatPanelState === null && activeGlobalSurfaceEntry === null ? startingInFront : null
  // Any way of bringing another chat to the front (a shortcut, Back, the chat
  // that a starting one became landing) lets it go too. Its row brings it back.
  useEffect(() => setStartingInFront(null), [windowActiveWorkspaceId])
  const startingShownRef = useRef(startingShown)
  startingShownRef.current = startingShown

  // `extension.open` and an extension's `openPanel`: a panel or custom editor,
  // in the workspace the ask names when this window holds it, else in the one it shows.
  // Only workspaces recorded here and listed on the rail: another machine's chat held by address has no pane
  // for this machine's panels, and a workspace hidden from the rail is no place for one to wait.
  const extensionOpenWhere = useMemo(
    () =>
      extensionOpenScope({
        activeId: windowActiveWorkspaceId,
        recordIds: new Set(visibleWorkspaces.map((workspace) => workspace.id)),
        railIds: new Set(railWorkspaces.map((workspace) => workspace.id)),
        // Settings, a door or New chat over the workspace: it is held, not shown.
        covered: activeGlobalSurfaceEntry !== null || newChatPanelOpen,
      }),
    [windowActiveWorkspaceId, visibleWorkspaces, railWorkspaces, activeGlobalSurfaceEntry, newChatPanelOpen],
  )
  useExtensionOpenRequests(extensionOpenWhere.activeWorkspaceId, extensionOpenWhere.heldWorkspaceIds)

  // Per-window visit history backing mouse and title-bar Back/Forward
  // (windowNavigationHistory.ts). Transient shell state kept in a ref, not the
  // store, because navigation must not re-render anything on its own, and per
  // renderer because each BrowserWindow tracks only its own activations. The
  // sidebar follows the page, so Back restores both.
  // A workflow's board shown in place of the window's chat is a stop of its own.
  const boardView = useBoardLocation(windowActiveWorkspaceId)
  const currentNavLocation = useMemo(
    () =>
      windowNavLocation({
        surfaceId: activeGlobalSurfaceEntry ? activeGlobalSurface : null,
        surfaceView: navSurfaceView({
          surfaceId: activeGlobalSurface,
          publishedView: activeSurfaceView,
          settingsSection,
          extensionsFilter,
        }),
        newChatOpen: newChatPanelOpen,
        workspaceId: windowActiveWorkspaceId,
        workspaceView: boardView,
      }),
    [
      boardView,
      activeGlobalSurfaceEntry,
      activeGlobalSurface,
      activeSurfaceView,
      settingsSection,
      extensionsFilter,
      newChatPanelOpen,
      windowActiveWorkspaceId,
    ],
  )
  // A Settings section reached with the arrow keys moves the Settings entry
  // rather than adding one (settingsSlice.ts, `sectionMovedInPlace`).
  const settingsSectionInPlace = useWorkspaceStore(navMovesInPlace)
  const stepNavigation = useWindowNavigationHistory(currentNavLocation, { inPlace: settingsSectionInPlace })

  // Resolve the active MODAL surface (doors→modals, 2026-09-01) to its
  // registered entry, gated on the owning module's live enablement. An id
  // whose surface is unregistered or whose module is disabled resolves to the
  // explicit absence explainer inside the modal — a deep-link opener (a run
  // notification for a since-disabled module) must produce feedback, never a
  // silent no-op. The trigger glyphs are enablement-filtered and never hit it.
  const activeModalSurfaceEntry = useMemo(() => {
    if (!activeModalSurface) return null
    return resolveActiveModalSurface(
      activeModalSurface,
      (id) => getRendererHost().getModalSurface(id),
      (moduleId) => selectModuleEnabled(moduleEnablement, moduleId),
      (target) => openExtensionsSurface(target),
    )
  }, [activeModalSurface, moduleEnablement, moduleRegistryGeneration, openExtensionsSurface])

  // The first-run "you have no agent CLI" card. Two halves:
  //   - shouldShowFirstRunCliCard is the honest answer to "does this machine
  //     have any agent CLI", and refuses to answer until the probe resolves;
  //   - the region check keeps it out of the way of whatever the user is
  //     already looking at.
  // Deliberately NOT gated on having a workspace: a user who closes New chat
  // on an empty profile still deserves the answer. New chat does not race it
  // on a fresh profile — the auto-open below waits on the same probe.
  const showFirstRunCliCard =
    shouldShowFirstRunCliCard({ cliAvailabilityStatus, cliAvailability, firstRunCliCardDismissed }) &&
    !activeGlobalSurfaceEntry &&
    !newChatPanelOpen

  // The first-run import offer: read only on a fresh profile that has not
  // answered it, and shown after the CLI question by the same region rule.
  const conversationImportScan = useConversationImportScan(!conversationImportOffered && windowChatCount === 0)
  const conversationImportOffer = {
    workspaceCount: windowChatCount,
    conversationImportOffered,
    scan: conversationImportScan.status,
    importableCount: conversationImportScan.status === 'ready' ? importableCount(conversationImportScan.folders) : 0,
  }
  // Held open from the moment it shows until it is answered: the chats an
  // import makes are the workspaces that would otherwise take it down halfway.
  const [conversationImportCardHeld, setConversationImportCardHeld] = useState(false)
  const showConversationImportCard =
    (conversationImportCardHeld ||
      shouldShowConversationImportCard({
        ...conversationImportOffer,
        firstRunCliCardPending: isFirstRunCliCardPending({
          cliAvailabilityStatus,
          cliAvailability,
          firstRunCliCardDismissed,
        }),
      })) &&
    !conversationImportOffered &&
    !activeGlobalSurfaceEntry &&
    !newChatPanelOpen
  useEffect(() => {
    if (showConversationImportCard) setConversationImportCardHeld(true)
  }, [showConversationImportCard])

  // The open door's human name, for the bar's fallback title, the rail's
  // accessible name and the error boundary's title. The registered label wins
  // over the capitalised id, because the two genuinely differ: the `extensions`
  // surface is called Plugins everywhere a person can read it. Derived once so
  // no two of them can disagree.
  const surfaceLabel = activeGlobalSurfaceEntry
    ? doorLabelForSurfaceId(activeGlobalSurfaceEntry.id, activeGlobalSurfaceEntry.label)
    : ''

  // Destination element for the active door surface's lifted bar. The surface
  // portals its bar (title · status · context · actions) into the band
  // strip via GlobalSurfaceBarSlotContext, collapsing the door's own bar row into
  // the top strip. A fresh object identity only on element change keeps the
  // context stable across unrelated re-renders.
  const [surfaceBarEl, setSurfaceBarEl] = useState<HTMLDivElement | null>(null)
  const surfaceBarSlot = useMemo(() => ({ el: surfaceBarEl }), [surfaceBarEl])

  // Destination for the active surface's lifted RAIL: the scrollport
  // inside the context-rail column, which renders in the app sidebar's own
  // column while a door is open. Same contract as the bar slot above — a fresh
  // object identity only on element change.
  const [surfaceRailEl, setSurfaceRailEl] = useState<HTMLDivElement | null>(null)
  // Whether the open surface actually HAS a rail. The column has to be mounted
  // before the surface can portal into it, so the answer arrives one commit
  // after the question; until then (and for a surface with no rail at all) the
  // workspaces rail stays exactly where it is. Every door on the substrate
  // DECLARES a rail in every load state, so in the product this settles
  // true for the whole visit; the false branch is the one-commit settle and any
  // future canvas-only tenant, which nests no second navigation column and so
  // has nothing to replace.
  const [surfaceHasRail, setSurfaceHasRail] = useState(false)
  // Whether the OPEN door takes the sidebar column at all (Extensions drawer
  // ruling, 2026-09-05). A door that is itself a row of the Extensions drawer
  // declares `railPlacement: 'inline'`: the drawer is the navigation that
  // reached it and has to stay put while the card region swaps, so its rail
  // renders beside its own canvas instead. Withholding the slot is the whole
  // mechanism — with no provider in scope `GlobalSurfaceShell` falls back to
  // its documented inline aside, and the surface never learns which host it
  // got.
  //
  // A hidden sidebar has no column to give: the door's rail then stands
  // beside its page instead. Settings never meets this, because the sidebar is
  // always shown there (`sidebarCollapsed` above). An extension's door draws no rail there, because its rail glyph shows the
  // same list in the pop-out (SidebarHiddenContext, contextRail.tsx). At a
  // phone's width the sidebar and the page show in turns, so the column is
  // still there to take.
  const surfaceLiftsRail = surfaceTakesSidebarColumn(activeGlobalSurfaceEntry) && !(sidebarCollapsed && !narrowViewport)
  const surfaceRailSlot = useMemo(() => ({ el: surfaceRailEl, onRailPresence: setSurfaceHasRail }), [surfaceRailEl])
  // Derived, never trusted on its own: `surfaceHasRail` is reported BY the
  // surface, so it is still true for a commit after the surface has gone. Reading
  // it through the live entry is what puts the workspaces rail back in the same
  // commit that clears the door — which is in turn what makes focus land on the
  // door's own row rather than on a row that is still `display:none`.
  const contextRailActive = activeGlobalSurfaceEntry !== null && surfaceHasRail && surfaceLiftsRail
  // The door's canvas region, for deciding whether an Escape belongs to the door.
  const [surfaceRegionEl, setSurfaceRegionEl] = useState<HTMLDivElement | null>(null)
  const surfaceTrigger = useSurfaceTriggerFocus(activeGlobalSurface)

  // Leaving a door: restore the rail it replaced and hand the keyboard back to
  // the row that opened it. `closeGlobalSurface` is the whole of "back" for a
  // door (globalSurface/surfaceBackNav.ts) — never NavHistory, which would walk
  // to wherever the operator happened to be before instead of out of the door.
  // A page that another page opened as part of itself (the catalogue, from
  // the Extensions page's Browse catalogue) leaves for that page instead of
  // the chat. Which page the open one was opened from is tracked here, beside
  // the store, because only a change of page says it.
  const shownSurfaceRef = useRef<string | null>(activeGlobalSurface)
  const surfaceOpenedFromRef = useRef<string | null>(null)
  if (shownSurfaceRef.current !== activeGlobalSurface) {
    surfaceOpenedFromRef.current = shownSurfaceRef.current
    shownSurfaceRef.current = activeGlobalSurface
  }
  const leaveGlobalSurface = useCallback(() => {
    const parent = surfaceParentOf(activeGlobalSurface, surfaceOpenedFromRef.current)
    if (parent) {
      openGlobalSurface(parent)
      return
    }
    surfaceTrigger.leave(closeGlobalSurface)
  }, [activeGlobalSurface, closeGlobalSurface, openGlobalSurface, surfaceTrigger])

  // The rail's two top glyphs (owner, 2026-12-04, keep the rail). Home leaves
  // any open page for the chat and shows the sidebar if it was hidden, since
  // the chats are what Home is about. Extensions opens the Extensions page in
  // the main area, and the sidebar keeps the chats beside it.
  //
  // Home leaves the open door through the trigger focus, which hands the
  // keyboard back to the row that opened the door.
  const selectRailSection = useCallback(
    (section: RailSection) => {
      if (section === 'extensions') {
        openExtensionsPage()
        return
      }
      // Home goes to the chat from any page, the catalogue included.
      if (activeGlobalSurface) surfaceTrigger.leave(closeGlobalSurface)
      if (sidebarHiddenByPerson) setSidebarCollapsed(false)
    },
    [
      activeGlobalSurface,
      closeGlobalSurface,
      openExtensionsPage,
      setSidebarCollapsed,
      sidebarHiddenByPerson,
      surfaceTrigger,
    ],
  )
  // Which of the rail's two top glyphs is current. Extensions while the page
  // or the catalogue it browses is up; Home while the chat (or New chat) has
  // the main area; neither while another page does (Settings, Usage, an
  // extension that the page opened).
  const railSection: RailSection | null = activeGlobalSurfaceEntry
    ? isExtensionsPageSurface(activeGlobalSurface)
      ? 'extensions'
      : null
    : 'home'

  // The module surfaces that stand on the app rail (Automations, and only
  // Automations since the drawer ruling): the host's enablement-filtered door
  // list, in rail order. Same registry, same gating and same late-loader bump
  // as the Extensions drawer's rows.
  const railSurfaces = useMemo(
    () => railSurfacesOf(getRendererHost().getGlobalSurfaces((id) => selectModuleEnabled(moduleEnablement, id))),
    [moduleEnablement, moduleRegistryGeneration],
  )
  // The extensions' doors that stand on the rail below Dog: every door that
  // names a `railIcon`, from the same registry and gating, so a switched-off
  // or removed extension takes its glyph with it.
  const railDoors = useMemo(
    () => railDoorsOf(getRendererHost().getGlobalSurfaces((id) => selectModuleEnabled(moduleEnablement, id))),
    [moduleEnablement, moduleRegistryGeneration],
  )
  const openRailSurface = useCallback(
    (surface: RailSurface) => {
      // A plain open lands on the surface's default view: the surface discards
      // any stale deep-link latch in `onOpen` first (the drawer's rows do the
      // same).
      surface.onOpen?.()
      openGlobalSurface(surface.id)
    },
    [openGlobalSurface],
  )
  // A door's list in the rail's pop-out. Using it opens the door, which hears
  // what was pressed once its page has loaded, and puts the pop-out away, even
  // when the door was already open and so nothing else changed.
  const hideSidebarReveal = sidebarReveal.hide
  const renderDoorPeek = useCallback(
    (surfaceId: string) => {
      const door = railDoors.find((candidate) => candidate.id === surfaceId)
      if (!door) return null
      return (
        <DoorNavPeek
          surfaceId={door.id}
          title={door.label}
          width={clampSidebarWidth(sidebarWidth)}
          onUse={() => {
            openRailSurface(door)
            hideSidebarReveal()
          }}
        />
      )
    },
    [railDoors, sidebarWidth, openRailSurface, hideSidebarReveal],
  )

  // The same trigger-focus restore, offered to the door itself. The bar chevron
  // is rendered inside the surface's tree by `GlobalSurfaceShell`, so without this
  // it would reach only the store's bare `closeGlobalSurface` and leave the
  // keyboard on `<body>` — the rail row it replaces got the restore for free by
  // being the host's own. `leave` takes an optional close override for a surface
  // that owns extra state; absent one, this HOST closes the door (the modal host
  // below supplies its own default the same way).
  const surfaceExit = useMemo<SurfaceExit>(
    () => ({ leave: (close) => (close ? surfaceTrigger.leave(close) : leaveGlobalSurface()) }),
    [surfaceTrigger, leaveGlobalSurface],
  )

  // The modal host's exit: the same SurfaceExit contract the door host provides,
  // so one surface component (GlobalSurfaceShell's bar chevron included) leaves
  // correctly from either host. No trigger-focus bookkeeping here — Modal itself
  // restores focus to the element that opened it.
  const modalSurfaceExit = useMemo<SurfaceExit>(
    () => ({ leave: (close) => (close ?? closeModalSurface)() }),
    [closeModalSurface],
  )

  // A door has to hold the keyboard to have a keyboard exit at all.
  //
  // `ContextRailColumn` takes focus when it replaces the sidebar, so a door WITH
  // a rail is fine. A door without one left focus on the sidebar row that opened
  // it, which belongs to neither the door's canvas nor its rail, so Escape below
  // never claimed the keystroke and the door had no keyboard exit. This covers
  // the one-commit settle before a swapping surface has answered — and, since
  // the Extensions drawer ruling (2026-09-05), every drawer door: Design and
  // Plugins keep their rail inline so the drawer survives them, which means
  // focus stays on the drawer row they were opened from unless the region takes
  // it. The trigger-focus capture above runs first, so the row is still recorded
  // and Escape hands the keyboard straight back to it.
  // The page region takes the keyboard instead. It is also what makes a click on
  // the door's own empty canvas land INSIDE the door (a click on a non-focusable
  // node focuses its nearest focusable ancestor) rather than dropping focus to
  // `<body>`, which used to disarm Escape for the rest of the visit.
  //
  // Keyed on the surface and on whether the rail took over, exactly as the rail
  // column is, so it can never pull focus out of a control mid-surface.
  useEffect(() => {
    if (!surfaceRegionEl || contextRailActive) return
    if (surfaceRegionEl.contains(document.activeElement)) return
    // An overlay ON the door keeps the keyboard. A door's rail can appear or
    // vanish mid-surface (a door declares no rail until it has content), and that
    // is exactly when a confirm or prompt is likely to be open — deleting a door's
    // last row both empties the rail and holds a dialog. Taking focus to the region
    // behind it would leave that dialog un-dismissable from the keyboard.
    const active = document.activeElement
    if (
      active instanceof HTMLElement &&
      active.closest('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')
    )
      return
    surfaceRegionEl.focus()
  }, [surfaceRegionEl, contextRailActive, activeGlobalSurface])

  // Escape leaves the door: the keyboard twin of the bar's back chevron, and the
  // two affordances have to agree. Deliberately NOT a
  // dialog dismissal — nothing here traps focus, and a keystroke aimed at an
  // overlay ON the door (a context menu, a confirm, a listbox) stays that
  // overlay's, which is what `escapeLeavesSurface` decides.
  useEffect(() => {
    if (!activeGlobalSurfaceEntry) return undefined
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (!escapeLeavesSurface(document.activeElement, surfaceRegionEl)) return
      event.preventDefault()
      leaveGlobalSurface()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeGlobalSurfaceEntry, surfaceRegionEl, leaveGlobalSurface])

  const pickNewChatName = useCallback(
    (folderPath: string | null): string =>
      nextNewChatName(
        workspaces.filter((workspace) => workspace.folderPath === folderPath).map((workspace) => workspace.name),
      ),
    [workspaces],
  )

  // Agent CLIs offered across every renderer picker (sidebar New chat, top-bar
  // spawn menu, New workspace roster). Driven by the installed-plugin catalog
  // from T2 plus any configured cliRuntimes, so the lists scale with installed
  // agents instead of a hardcoded list. While the registry is loading or after a
  // registry error this falls back to the legacy bundled options. Only the ones
  // that run in a terminal, which is what every spawn below starts.
  const cliModelManifest = useCliModelManifest()
  const agentCliCatalog = useMemo(
    () =>
      selectAgentCliCatalog(
        pluginCatalogStatus,
        pluginCatalogEntries,
        cliRuntimes,
        {
          map: cliAvailability,
          status: cliAvailabilityStatus,
        },
        cliModelCatalog,
        Date.now(),
        cliModelManifest,
      ).filter((option) => !option.chatOnly),
    [
      pluginCatalogStatus,
      pluginCatalogEntries,
      cliRuntimes,
      cliAvailability,
      cliAvailabilityStatus,
      cliModelCatalog,
      cliModelManifest,
    ],
  )
  // The CLI a new spawn should launch: the remembered one when it is installed,
  // otherwise the first installed entry — and `null` when this machine has no
  // agent CLI at all. The old rescue answered with the remembered id
  // in that case, seeding an agent against a binary that is not here; a spawn
  // that gets `null` opens the install surface instead.
  const launchableSpawnCli = (cli: AgentCli): AgentCli | null => resolveLaunchableAgentCli(cli, agentCliCatalog)
  const routeToCliInstall = (): void => {
    openSettingsOverlay({ initialTab: AGENTS_SETTINGS_TAB })
  }

  // Conversation spawn is offered only in standard workspaces; a module-owned
  // agents stay terminal/MCP-owned (AgentPanel enforces this too).
  const conversationSpawnEnabled = !activeWorkspace || activeWorkspace.mode === 'standard'
  // A chat's own "+" also leaves it out where the chat's terminals run in a
  // WSL distribution: a chat agent there is the distribution's (`chatAgentsOfferedIn`).
  const chatAgentInTabEnabled = chatAgentsOfferedIn(activeWorkspace)
  // Bring over an existing Claude Code / Codex setup, silently, at the first
  // workspace creation. This used to be a question on the wizard's essentials
  // step — "we found N, adopt them?" — whose answer was replayed here. There is
  // no card now, so it adopts everything it finds, once per profile.
  //
  // It cannot run any earlier: `agent-config-import.ts` requires a real
  // `workspaceRoot` that passes `isDirectory()`, and until this moment there is
  // no folder. The outcome is read out as one line in Settings → Agents — and a
  // failure says so, because silently dropping an adoption is worse than
  // admitting it failed.
  const runFirstRunAgentConfigAdoption = useCallback(
    (workspaceRoot: string | null) => {
      // Early-out before the detect IPC, not just before the write: a profile
      // that already adopted should not probe the user's home directory again on
      // every workspace it ever creates.
      if (hasAdoptedAgentConfig) return
      // No root, nothing to adopt into: a chat started with no project picked
      // (or on a remote machine) is not a failure to report — the flag stays
      // unset and the next rooted creation adopts.
      if (!workspaceRoot) return
      // The persisted flag is only set once the adopt IPC returns, so two creates
      // in quick succession would both pass the check above and adopt twice. The
      // ref closes that window synchronously.
      if (adoptionInFlightRef.current) return
      adoptionInFlightRef.current = true
      void (async () => {
        try {
          let detected: { mcpServerKeys: string[]; skillKeys: string[] } | null = null
          try {
            const detection = await agentSetupApi.detectExistingAgentConfig()
            if (!detection.ok) {
              // Detection itself failed. Report it and leave the profile
              // un-adopted so the next workspace creation tries again — claiming
              // "adopted" here would bury a real failure under a flag.
              setAgentConfigAdoptionResult({ status: 'failed', message: detection.message })
              return
            }
            detected = {
              mcpServerKeys: detection.mcpServers.map((server) => server.key),
              // Non-adoptable skills (custom ones) are visible in Settings but
              // never travel through this path.
              skillKeys: detection.skills.filter((skill) => skill.adoptable).map((skill) => skill.key),
            }
          } catch (error) {
            setAgentConfigAdoptionResult({
              status: 'failed',
              message: error instanceof Error ? error.message : String(error),
            })
            return
          }

          const plan = planAgentConfigAdoption({ hasAdoptedAgentConfig, workspaceRoot, detected })
          if (plan.kind === 'skip') return
          if (plan.kind === 'nothing-detected') {
            // A real answer, and a silent one: a user who never had Claude Code
            // or Codex has nothing to be told about. The profile is still marked
            // so the detect probe never runs again.
            markAgentConfigAdopted()
            return
          }
          if (plan.kind === 'missing-root') {
            setAgentConfigAdoptionResult(plan.result)
            return
          }

          setAgentConfigAdoptionResult({ status: 'adopting' })
          try {
            const result = await agentSetupApi.adoptAgentConfig({
              workspaceRoot: plan.workspaceRoot,
              mcpServerKeys: plan.mcpServerKeys,
              skillKeys: plan.skillKeys,
            })
            if (result.ok) {
              markAgentConfigAdopted()
              setAgentConfigAdoptionResult({
                status: 'adopted',
                mcpServerCount: result.adoptedMcpServers.length,
                skillCount: result.adoptedSkills.length,
                warnings: result.warnings,
              })
            } else {
              setAgentConfigAdoptionResult({ status: 'failed', message: result.message })
            }
          } catch (error) {
            setAgentConfigAdoptionResult({
              status: 'failed',
              message: error instanceof Error ? error.message : String(error),
            })
          }
        } finally {
          adoptionInFlightRef.current = false
        }
      })()
    },
    [hasAdoptedAgentConfig, markAgentConfigAdopted, setAgentConfigAdoptionResult],
  )

  // Create a fresh single-agent "solo chat" workspace. `folderPath === undefined`
  // inherits the active workspace's folder (the plain New chat default); an
  // explicit value (sidebar) targets that folder. `seedAgent` opens a specific
  // agent (terminal/general/conversation) in the new workspace, seeded at
  // creation so it is race-free before first render. Shared by createNewChat and
  // the Open-in-new-chat handlers.
  //
  // `newChatHostRef` is the machine the New chat door stands on while one of
  // its launches is being made (set and cleared by confirmNewChatNow), null
  // at every other moment.
  const newChatHostRef = useRef<ExecutionHostId | null>(null)
  // The layout template that the New chat door's launch opens its chat on,
  // held as `newChatHostRef` is, and null at every other moment: a chat made
  // anywhere else opens on its conversation alone.
  const newChatLayoutTemplateRef = useRef<string | null>(null)
  // ⌘⏎ from New chat (`chat.new.launchInBackground`): the chats it creates
  // out of sight, held mounted until their agent is under way and watched
  // for a failure the person, still on New chat, would not see (newChatStay.ts).
  const newChatStayRef = useRef<NewChatStay | null>(null)
  newChatStayRef.current ??= createNewChatStay()
  const newChatStay = newChatStayRef.current
  const createSoloChatWorkspace = useCallback(
    (opts: {
      folderPath?: string | null
      templateAgentCli?: AgentCli | null
      seedAgent?: SoloChatSeed
      name?: string
      // Marks the new solo chat as worktree-backed (connector chats). `folderPath`
      // must already point at the worktree so resolveWorkspaceWorktree resolves the
      // Git view/glyph to it.
      worktree?: WorkspaceWorktree
      // The machine it runs on. Absent: the New chat door's pick when one is
      // confirming, else the active workspace's when the folder is inherited
      // from it, else the distribution the folder lives in, else this machine.
      hostId?: ExecutionHostId | null
      // ⌘⏎ from New chat: created without coming to the front (newChatStay.ts).
      background?: boolean
    }): WorkspaceId | null => {
      if (!SOLO_CHAT_TEMPLATE) {
        publishDiagnosticSync({
          level: 'error',
          source: 'workspace',
          title: appCopy.workspace.workspaceManager.newChatUnavailable,
          message: appCopy.workspace.workspaceManager.theSoloLayoutTemplateIs,
        })
        return null
      }
      const targetFolderPath = opts.folderPath === undefined ? (activeWorkspace?.folderPath ?? null) : opts.folderPath
      const hostId =
        opts.hostId ??
        newChatHostRef.current ??
        (opts.folderPath === undefined ? activeWorkspace?.hostId : null) ?? // chat-locality-allow: New chat runs its terminals where the chat in front runs them
        hostIdForFolder(targetFolderPath)
      // No chat of this computer seeded with a chat agent its runtime would refuse.
      const refused = soloChatRefusal(hostId, opts.seedAgent)
      if (refused) {
        showToast({ tone: 'error', title: appCopy.workspace.workspaceManager.chatNotStarted, description: refused })
        return null
      }
      // The id is returned so a caller that must reach the agent it just seeded
      // can find it without racing the mount.
      const createdId = addWorkspace(SOLO_CHAT_TEMPLATE, {
        name: opts.name ?? pickNewChatName(targetFolderPath),
        folderPath: targetFolderPath,
        windowId: workspaceWindowId,
        templateAgentCli: opts.templateAgentCli,
        seedAgent: opts.seedAgent,
        ...(opts.worktree ? { worktree: opts.worktree } : {}),
        ...(hostId ? { hostId } : {}),
        ...(opts.background ? { activate: false as const } : {}),
      })
      // The template is laid out now, before the chat's layout is first drawn.
      if (createdId && newChatLayoutTemplateRef.current)
        applyLayoutTemplate(createdId, newChatLayoutTemplateRef.current)
      if (createdId && opts.background) {
        newChatStay.started(createdId)
        setStartingInBackgroundIds(newChatStay.starting())
      }
      // A real workspace root now exists — for a fresh profile this is the first
      // one — which is the earliest point an existing agent config can be
      // adopted. Guarded once-per-profile inside; a chat with no project, or a
      // remote one, has no local root and passes null, which is skipped quietly.
      runFirstRunAgentConfigAdoption(targetFolderPath)
      closeSettingsOverlay()
      return createdId
    },
    [
      activeWorkspace?.folderPath,
      activeWorkspace?.hostId, // chat-locality-allow: New chat's terminal host follows the chat in front
      addWorkspace,
      closeSettingsOverlay,
      newChatStay,
      pickNewChatName,
      runFirstRunAgentConfigAdoption,
      workspaceWindowId,
    ],
  )

  const createNewChat = useCallback(
    (
      folderPath?: string | null,
      cli?: AgentCli,
      skills?: WorkspaceSkill[],
      // What the launch surface typed. A new chat is a solo workspace whose agent
      // starts itself, so the prompt rides its seed patch rather than a tab.
      startupPrompt?: string,
      // The chat lives in a worktree the door just made: `folderPath` IS that
      // worktree, and the marker carries its branch for the Git view and row.
      worktree?: WorkspaceWorktree,
      // The model the composer is standing on. Always handed over from the
      // confirm so the terminal starts on the chip, not on a later re-read of
      // the remembered defaults. `null` is the CLI's own default.
      selectedModel?: string | null,
      // The effort of that same row. Same contract as the model: present on the
      // confirm, `null` for the CLI's own default.
      selectedReasoning?: string | null,
      // A bundled skill the startup prompt already invokes: the launch carries
      // it, and nothing is parked at the prompt the way an attached skill's
      // invocation is.
      promptSkillId?: string,
      // ⌘⏎ from New chat: created without coming to the front.
      background?: boolean,
    ): { workspaceId: WorkspaceId; agentId: AgentId } | null => {
      const chosenCli = cli && cli.trim() ? cli.trim() : null
      // A plain New chat rides the app's remembered CLI unless the caller named
      // one. The result is clamped to an installed catalog entry so a stale value
      // cannot seed a chat with an uninstalled plugin id; explicit picks come
      // from the catalog already.
      const templateAgentCli = resolveTemplateAgentCli(chosenCli, lastSelectedCli, agentCliCatalog)
      // A New chat seeds an agent that starts itself, so on a machine with no
      // agent CLI it would create a workspace around a binary that is not here.
      // The install is the honest answer to "start a chat" instead.
      if (!resolveLaunchableAgentCli(templateAgentCli, agentCliCatalog)) {
        openSettingsOverlay({ initialTab: AGENTS_SETTINGS_TAB })
        return null
      }
      // Ride the remembered model when it belongs to the spawning CLI. Seeded via
      // an agentPatch (no tabName, so the layout is untouched). The patch always
      // carries the composer's permission preset.
      const cliModel =
        selectedModel !== undefined
          ? (selectedModel ?? undefined)
          : resolveSurfaceModel(templateAgentCli, lastSelectedAgentModel ?? undefined)
      const cliReasoning =
        selectedReasoning !== undefined
          ? (selectedReasoning ?? undefined)
          : resolveCliReasoning(templateAgentCli, lastSelectedAgentModel ?? undefined)
      const workspaceId = createSoloChatWorkspace({
        folderPath,
        templateAgentCli,
        ...(worktree ? { worktree } : {}),
        ...(background ? { background } : {}),
        seedAgent: {
          agentPatch: {
            ...(cliModel ? { cliModel } : {}),
            ...(cliReasoning ? { cliReasoning } : {}),
            cliPermissionPreset: resolveCliPermissionPreset(templateAgentCli, agentSpawnPermissionPreset),
            ...cliPermissionModePatch(templateAgentCli),
            ...(startupPrompt ? { cliStartupPrompt: startupPrompt } : {}),
            ...skillsSpawnAgentPatch(
              skills ?? [],
              pluginCatalogEntries.find((entry) => entry.id === templateAgentCli)?.skillIntegration,
            ),
            ...(promptSkillId ? { spawnSkillId: promptSkillId } : {}),
          },
        },
      })
      // Remember an explicit pick as the app-wide default CLI: a New chat is the
      // app's own agent, so the CLI it was started on is the answer every surface
      // without a remembered CLI of its own falls back to.
      if (chosenCli) setLastSelectedCli(chosenCli)
      // The use of its project is counted by the caller (the New chat
      // confirm), once for every kind of chat it starts.
      // The solo template carries exactly one agent tab, and the seed patch above
      // was merged onto it at creation, so the lone agent record IS this chat's
      // agent. Read back rather than guessed: `addWorkspace` minted its id, which
      // is not the template's placeholder.
      if (!workspaceId) return null
      const created = useWorkspaceStore.getState().workspaces.find((workspace) => workspace.id === workspaceId)
      const agentId = Object.keys(created?.agents ?? {})[0]
      return agentId ? { workspaceId, agentId } : null
    },
    [
      agentCliCatalog,
      agentSpawnPermissionPreset,
      createSoloChatWorkspace,
      openSettingsOverlay,
      pluginCatalogEntries,
      lastSelectedAgentModel,
      lastSelectedCli,
      setLastSelectedCli,
    ],
  )

  // The isolated connector-chat runtime (a worktree per connector, single-
  // server MCP) left with the Skills & MCPs picker: MCP picks are synced into
  // the workspace's CLI config on pick and the agent starts in the workspace.

  const openSettings = useCallback(
    (checkForUpdates = false, targetTab: string | null = null) => {
      openSettingsOverlay({ initialTab: targetTab, checkForUpdates })
      setViewMenuOpen(false)
      setAccountOpen(false)
    },
    [openSettingsOverlay],
  )

  useEffect(() => {
    registerWorkspaceWindow(workspaceWindowId, isPrimaryWorkspaceWindow ? 'primary' : 'detached')
  }, [isPrimaryWorkspaceWindow, registerWorkspaceWindow, workspaceWindowId])

  // The plugin catalog loads once at startup (workspaceStore) and on explicit
  // Settings retry. Re-sync it when this window regains focus / becomes visible
  // so plugins installed or removed while the user was away show up without an
  // app reload. Background mode avoids a loading flicker; refreshPluginCatalog
  // dedups concurrent calls during rapid focus changes.
  // Plugin sources: the hourly check says which repositories moved past the commit
  // they were scanned at. Only drift the check DISCOVERED is news — a source
  // already marked stays marked on its rail row and is not announced again.
  // Button-free, like every toast but the CLI update; Sync lives on the source.
  useEffect(() => {
    if (typeof agentSkillsApi.onSkillSourcesUpdated !== 'function') return
    return agentSkillsApi.onSkillSourcesUpdated((check) => {
      const notice = sourceUpdatesNotice(check)
      if (!notice) return
      showToast({ tone: 'accent', title: notice.title, description: notice.description })
    })
  }, [])

  // A first message main could not type into its agent CLI (the CLI exited
  // first, or never showed its message box): say so, and keep the message in
  // its chat, where Copy gives it back (store/returnedPromptStore). The log
  // keeps a row with the message too, for a chat that is gone. The chat goes
  // in first: the message must never be held by the log alone. The toast is
  // button-free; the chat is where the message lives.
  useEffect(() => {
    const take = (): void => {
      void takeUndeliveredPrompts()
        .then((events) => {
          const store = useWorkspaceStore.getState()
          for (const event of events) {
            const notice = undeliveredPromptNotice(
              event,
              (cli) => store.pluginCatalogEntries.find((entry) => entry.id === cli)?.displayName ?? cli,
            )
            const workspaceName = event.workspaceId
              ? store.workspaces.find((workspace) => workspace.id === event.workspaceId)?.name
              : undefined
            const entry = undeliveredPromptEntry(event, notice)
            const returned = returnedPromptOf(event, notice, entry)
            if (returned) useReturnedPromptStore.getState().add(returned)
            useNotificationStore.getState().addNotification({
              ...entry,
              ...(workspaceName ? { workspaceName } : {}),
            })
            showToast({ tone: 'warn', title: notice.title, description: notice.toastDescription })
          }
        })
        .catch(() => {})
    }
    // Anything that went undelivered while no window was open.
    take()
    return onTerminalPromptUndelivered(take)
  }, [])

  // Model discovery: main pushes a CLI's catalog whenever a probe answers (the
  // boot pass, an install through the app, Settings Refresh) and this window
  // stores it; every picker re-derives from `appSettings.cliModelCatalog`. One
  // pass is also asked for from here with what this window holds, so each row's
  // `firstSeenAt` carries forward from the persisted catalogs rather than only
  // from main's cache.
  useEffect(() => {
    const discovery = startCliModelDiscovery(useWorkspaceStore)
    void discovery.refreshCliModels()
    return discovery.stop
  }, [])

  // Models a refresh added. Every picker re-derives its rows from
  // `appSettings.cliModelCatalog` on its own; this only announces the ids a
  // refresh introduced for an installed CLI (see discoveredModelAdditions for
  // what is not news: a first-ever probe, the catalogs arriving at boot, rows
  // without `firstSeenAt`).
  useEffect(() => {
    return useWorkspaceStore.subscribe((state, previousState) => {
      const next = state.appSettings.cliModelCatalog
      const previous = previousState.appSettings.cliModelCatalog
      if (next === previous) return
      const added = newModelsNotice({
        additions: discoveredModelAdditions(previous, next),
        installed: new Set(
          Object.values(state.cliAvailability)
            .filter((entry) => entry?.installed)
            .map((entry) => entry!.cli),
        ),
        userModels: (cli) => state.appSettings.cliRuntimes?.[cli]?.models ?? [],
        removedModels: (cli) => state.appSettings.cliRuntimes?.[cli]?.removedModels ?? [],
        displayName: (cli) => state.pluginCatalogEntries.find((entry) => entry.id === cli)?.displayName ?? cli,
      })
      if (!added) return
      showToast({ tone: 'accent', title: added.title, description: added.description })
    })
  }, [])

  // The app update state, held once for the window: the Settings badges and
  // the General tab's version row read it from here.
  useEffect(() => subscribeAppUpdateState(), [])
  // The updates waiting in Settings, worn on the rail's gear.
  const settingsUpdateBadges = useSettingsUpdateBadges()

  // The app update: its glyph on the rail carries it (AppUpdateRailButton);
  // the toasts say when its download lands and when a step is refused, plus,
  // at the first start after an update, how it went.
  useEffect(() => {
    const api = typeof window === 'undefined' ? null : window.api
    if (!api || typeof api.onUpdateStateChanged !== 'function') return
    const drive = createAppUpdateToastDriver()
    const unsubscribe = api.onUpdateStateChanged(drive)
    let cancelled = false
    if (typeof api.updateGetState === 'function') {
      void api
        .updateGetState()
        .then((state) => {
          if (cancelled) return
          // The boot check often answers before this window subscribes; what it
          // found is shown from here rather than waiting for the next check.
          drive(state)
          if (!state.installOutcome) return
          showAppUpdateOutcomeToast(state.installOutcome)
          void api.updateDismissInstallOutcome?.().catch(() => undefined)
        })
        .catch(() => undefined)
    }
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  // CLI version advisories: the Settings switch is mirrored into main (which
  // runs the hourly check), the first answer is asked for once the window is
  // up, and every later push lands in the store.
  // The organisation's managed policy may lock the switch or only set its
  // default; the server holds a locked value whatever this window sends.
  const managedPolicy = useManagedPolicy()
  const checkCliVersions = policedSetting(
    managedPolicy,
    'checkCliVersions',
    useWorkspaceStore((s) => s.checkCliVersions),
    DEFAULT_CHECK_CLI_VERSIONS,
  ).value
  useEffect(() => {
    if (windowHasStudio()) void agentSettingsApi.cliVersionChecksSetEnabled(checkCliVersions).catch(() => undefined)
    // The read compares what startup detection found; it probes nothing.
    if (checkCliVersions) void useWorkspaceStore.getState().refreshCliVersionAdvisories()
  }, [checkCliVersions])
  useEffect(
    () =>
      subscribeCliVersionAdvisoryChanges((result) => {
        const store = useWorkspaceStore.getState()
        store.applyCliVersionAdvisories(result)
        if (!result.ok) return
        retractSettledCliUpdateToasts(result.advisories)
        if (!result.newlyOutdated?.length) return
        for (const advisory of result.newlyOutdated) showCliUpdateToast(advisory)
      }),
    [],
  )

  // A leased worktree's dependency install (main's worktree-pool/
  // dependency-install.ts): a toast in every window while it runs and as it
  // ends, and one log row, from the primary window, for one that failed.
  const reportsWorktreeInstalls = useRef(isPrimaryWorkspaceWindow)
  reportsWorktreeInstalls.current = isPrimaryWorkspaceWindow
  useEffect(
    () =>
      worktreesApi.onWorktreeInstallChanged((view) =>
        showWorktreeInstallToast(view, { report: reportsWorktreeInstalls.current }),
      ),
    [],
  )

  useEffect(
    () =>
      subscribePluginCatalogRefreshOnFocus(() => {
        const store = useWorkspaceStore.getState()
        void store.refreshPluginCatalog({ background: true })
        // Re-detect installed agent CLIs in lockstep with the catalog so a CLI
        // installed/removed while away updates the deployment pickers too.
        void store.refreshCliAvailability({
          background: true,
          cliRuntimes: store.appSettings.cliRuntimes,
        })
      }),
    [],
  )

  useEffect(() => {
    if (collapsedStaleDetachedWindowsRef.current) return
    collapsedStaleDetachedWindowsRef.current = true
    if (!isPrimaryWorkspaceWindow) return
    // Restore popped-out windows only on the genuine cold-start primary. macOS
    // keeps the app alive with zero windows and `activate` re-creates a primary
    // when the app regains focus; that window carries restoreDetached=0 so it
    // never respawns windows the user just closed (the "won't close / keeps
    // respawning" bug). The main process owns this one-shot per process.
    if (new URL(window.location.href).searchParams.get('restoreDetached') !== '1') return
    void restoreDetachedWorkspaceWindowsOnStartup({
      primaryWorkspaceWindowId: primaryWorkspaceWindowId || PRIMARY_WORKSPACE_WINDOW_ID,
      workspaceWindows: (() => {
        const state = useWorkspaceStore.getState()
        return state.workspaceWindows.map((windowState) => ({
          ...windowState,
          activeWorkspaceId: activeWorkspaceIdOfWindow(state, windowState),
        }))
      })(),
      createWorkspaceWindow: window.api.createWorkspaceWindow,
      closeWorkspaceWindow,
    })
  }, [closeWorkspaceWindow, isPrimaryWorkspaceWindow, primaryWorkspaceWindowId])

  useEffect(() => {
    void window.api
      .getWindowPlacement()
      .then((placement) => {
        if (!placement) return
        updateWorkspaceWindowPlacement(workspaceWindowId, placement)
      })
      .catch(() => {})

    return window.api.onWindowPlacementChanged((placement) => {
      updateWorkspaceWindowPlacement(workspaceWindowId, placement)
    })
  }, [updateWorkspaceWindowPlacement, workspaceWindowId])

  useEffect(() => {
    if (isPrimaryWorkspaceWindow) return
    return window.api.onWindowCloseRequested(() => {
      closeWorkspaceWindow(workspaceWindowId, primaryWorkspaceWindowId || PRIMARY_WORKSPACE_WINDOW_ID)
      void window.api.confirmWindowClose()
    })
  }, [closeWorkspaceWindow, isPrimaryWorkspaceWindow, primaryWorkspaceWindowId, workspaceWindowId])

  // Another machine's chat no record keeps is named as its machine lists it.
  const listedActiveTitle = useListedChatTitle(
    activeWorkspace ? null : activeChatRoute,
    activeWorkspace ? null : activeChatId,
  )
  const activeIsDog = activeWorkspace ? isDogChat(activeWorkspace) : false
  useEffect(() => {
    const windowName = activeWorkspace?.name?.trim() || listedActiveTitle?.trim()
    // Dog's chat names no project: the directory that his CLI runs in is not one.
    const projectName = activeWorkspace?.folderPath && !activeIsDog ? folderName(activeWorkspace.folderPath) : null
    document.title = [windowName, projectName, 'BuildDog'].filter(Boolean).join(' - ')
  }, [activeWorkspace?.folderPath, activeWorkspace?.name, activeIsDog, listedActiveTitle])

  useEffect(() => {
    if (!windowActiveWorkspaceId) return
    workspaceLayoutLastFocusedAtRef.current[windowActiveWorkspaceId] = Date.now()
    // The newly active layer just flipped from visibility:hidden; terminals
    // parked behind it run their deferred fit now (terminalFitScheduler.ts).
    window.dispatchEvent(new Event(WORKSPACE_LAYER_REVEAL_EVENT))
  }, [windowActiveWorkspaceId])

  // Opening a workspace puts the cursor in the terminal you are looking at, so
  // you can type into it without clicking first.
  //
  // Once per workspace per app session, not on every switch: coming back to a
  // workspace you were already using should leave the keyboard wherever you left
  // it (a file editor, a panel), and layers are never unmounted on switch
  // (they go `invisible`, not away), so "opened before" is exactly this latch.
  //
  // A terminal cannot be asked to focus until it is mounted, and AgentPanel
  // lazy-loads TerminalView, so this re-asks on a short schedule until a pane
  // answers — and stops early if the user has already started typing somewhere
  // else, which is the only way this could be an interruption rather than a
  // convenience.
  const terminalFocusSeededWorkspaceIdsRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    const workspaceId = windowActiveWorkspaceId
    if (!workspaceId) return undefined
    if (terminalFocusSeededWorkspaceIdsRef.current.has(workspaceId)) return undefined
    terminalFocusSeededWorkspaceIdsRef.current.add(workspaceId)

    let settled = false
    const attempt = (): void => {
      if (settled) return
      if (focusRequestWouldInterrupt(document.activeElement)) {
        settled = true
        return
      }
      const target = visibleTerminalTabInLayout(getModel(workspaceId)?.toJson())
      // No terminal on screen (a Files-only or panel-only layout, or a layout
      // that has not registered yet) — nothing to focus, and never a reason to
      // change which tab is selected.
      if (!target) return
      const handled = requestTerminalFocus(
        target.kind === 'agent'
          ? { workspaceId, agentId: target.agentId }
          : { workspaceId, terminalId: target.terminalId },
      )
      if (handled) settled = true
    }

    attempt()
    const timers = TERMINAL_FOCUS_RETRY_DELAYS_MS.map((delay) => window.setTimeout(attempt, delay))
    return () => {
      settled = true
      for (const timer of timers) window.clearTimeout(timer)
    }
  }, [windowActiveWorkspaceId])

  // Drive per-terminal paint visibility from what can actually be seen: the
  // active layer of a window that is itself visible. Warm and cold layers are
  // not fed — a warm layer is `visibility: hidden`, which xterm does not notice,
  // so it used to parse and paint every byte its agents printed behind the
  // active one. A hidden window (minimized, hidden, locked screen, or reported
  // hidden by the page) feeds nothing at all, from the moment it is hidden.
  //
  // Both are cheap to undo because a reveal sends the pane only the bytes it
  // missed, as live data, with no reset. That is also why there is no grace
  // period before a hidden window stops being fed: a quick glance away costs a
  // few KB on return, whereas a pane still marked visible is one main waits on
  // for acknowledgements, and a hidden page may parse too rarely to give them —
  // holding the agent's pty back. Marked hidden, the pane is never waited on and
  // the agent runs at full speed while main keeps its output.
  //
  // Only sessions routed to THIS window are touched; a workspace lives in
  // exactly one window, so windows never fight over a session's visibility.
  //
  // What main reports is checked as well as what this effect last sent: a pane
  // mounting states its own visibility, and can leave main believing something
  // else (see `shouldSendTerminalPaintVisibility`).
  const windowShowsTerminals = useWindowPageVisible()
  useEffect(() => {
    const paintingWorkspaceId = windowShowsTerminals ? windowActiveWorkspaceId : null

    const applied = appliedTerminalVisibilityRef.current
    const liveSessionIds = new Set<string>()
    for (const session of terminalSessions) {
      const workspaceId = session.workspaceId
      if (typeof workspaceId !== 'string' || !visibleWorkspaceIdSet.has(workspaceId)) continue
      liveSessionIds.add(session.sessionId)
      const shouldPaint = workspaceId === paintingWorkspaceId
      const send = shouldSendTerminalPaintVisibility({
        shouldPaint,
        lastSent: applied.get(session.sessionId),
        mainVisible: session.visible !== false,
        paneMounted: hasTerminalInstance(session.sessionId),
        paneAttachedHidden: paneAttachedHidden(session.sessionId),
      })
      if (!send) continue
      applied.set(session.sessionId, shouldPaint)
      if (shouldPaint) clearPaneAttachedHidden(session.sessionId)
      void setTerminalVisible(session.sessionId, shouldPaint).catch(() => {})
    }
    // The same for the shells of another machine's chats held here, which
    // that machine's own server runs and is told through.
    const paired = pairedShellPaints({
      layers: pairedShellLayers,
      sessionsByRoute: pairedShellSessions,
      paintingLayerId: paintingWorkspaceId,
      applied,
      paneMounted: hasTerminalInstance,
      paneAttachedHidden,
    })
    for (const key of paired.keys) liveSessionIds.add(key)
    for (const paint of paired.paints) {
      applied.set(paint.key, paint.visible)
      if (paint.visible) clearPaneAttachedHidden(paint.sessionId)
      void paneTerminalsNow(paint.layerId)
        .setTerminalVisible(paint.sessionId, paint.visible)
        .catch(() => {})
    }
    // Forget sessions that unmounted or moved to another window; their own
    // TerminalView teardown already set them hidden on the main side.
    for (const sessionId of [...applied.keys()]) {
      if (!liveSessionIds.has(sessionId)) applied.delete(sessionId)
    }
  }, [
    terminalSessions,
    windowShowsTerminals,
    windowActiveWorkspaceId,
    visibleWorkspaceIdSet,
    pairedShellLayers,
    pairedShellSessions,
  ])

  // What retention weighs: every layer this window holds, records' and views
  // no record stands for, and which are busy (`layerRetentionInputs`).
  const retentionInputsNow = useCallback(() => {
    const sessionLayerIds = new Set<string>()
    for (const session of terminalSessions)
      if (session.processAlive && typeof session.workspaceId === 'string') sessionLayerIds.add(session.workspaceId)
    addWorkingChatWorkspaces(sessionLayerIds, conversationSessions)
    return layerRetentionInputs({
      recordIds: visibleWorkspaces.map((workspace) => workspace.id),
      viewOnlyLayerIds,
      // A live browser tab is a held resource, like a live pty: evicting the
      // layer destroys the <webview> guest and everything the page held.
      activeRecordIds: visibleWorkspaces
        .filter((workspace) => getWorkspaceActivity(workspace, terminalSessions) !== 'idle')
        .map((workspace) => workspace.id),
      browserLayerIds: browserTabWorkspaceIds,
      sessionLayerIds,
      workingLayerIds,
      // A chat starting in the background is held like a busy one.
      startingIds: startingInBackgroundIds,
    })
  }, [
    browserTabWorkspaceIds,
    conversationSessions,
    startingInBackgroundIds,
    terminalSessions,
    viewOnlyLayerIds,
    visibleWorkspaces,
    workingLayerIds,
  ])

  useEffect(() => {
    const now = Date.now()
    const { visibleWorkspaceIds, busyWorkspaceIds } = retentionInputsNow()
    const visibleWorkspaceIdSet = new Set(visibleWorkspaceIds)
    if (windowActiveWorkspaceId && visibleWorkspaceIdSet.has(windowActiveWorkspaceId)) {
      workspaceLayoutLastFocusedAtRef.current[windowActiveWorkspaceId] = now
    }

    const retention = computeRetainedWorkspaceLayoutIds({
      visibleWorkspaceIds,
      activeWorkspaceId: windowActiveWorkspaceId,
      mountedWorkspaceIds: [
        ...mountedWorkspaceIds,
        ...startingInBackgroundIds.filter((workspaceId) => !mountedWorkspaceIds.includes(workspaceId)),
      ],
      busyWorkspaceIds,
      lastFocusedAtByWorkspaceId: workspaceLayoutLastFocusedAtRef.current,
      now,
      idleUnloadMs: WORKSPACE_LAYOUT_IDLE_UNLOAD_MS,
      inactiveLimit: WORKSPACE_LAYOUT_RETAINED_INACTIVE_LIMIT,
      busyLimit: WORKSPACE_LAYOUT_BUSY_RETAINED_LIMIT,
      // Idle chats are kept in greater number than layouts that hold a
      // terminal. Read off the live records, as `startsTerminalAgent` is:
      // this window's projection does not follow a change of agents.
      terminalWorkspaceIds: layersHoldingTerminals({
        records: useWorkspaceStore.getState().workspaces.map((workspace) => ({
          id: workspace.id,
          agentRuntimeKinds: Object.values(workspace.agents ?? {}).map(
            (agent) => normalizeAgentRuntime(agent).runtimeKind,
          ),
        })),
        terminalSessionLayerIds: terminalSessions.flatMap((session) =>
          typeof session.workspaceId === 'string' ? [session.workspaceId] : [],
        ),
      }),
      idleChatLimit: WORKSPACE_LAYOUT_RETAINED_IDLE_CHAT_LIMIT,
    })

    const nextReasons: Record<string, WorkspaceLayoutRetentionReason> = {}
    for (const retained of retention.retained) {
      nextReasons[retained.workspaceId] = retained.reason
      if (workspaceLayoutRetentionReasonsRef.current[retained.workspaceId] === retained.reason) continue
      logPerfEvent('WorkspaceManager', 'workspace-layout-retained', {
        workspaceId: retained.workspaceId,
        activeWorkspaceId: windowActiveWorkspaceId,
        reason: retained.reason,
        busy: retained.busy,
        mountedCount: retention.retainedWorkspaceIds.length,
        visibleWorkspaceCount: visibleWorkspaceIds.length,
        inactiveLimit: WORKSPACE_LAYOUT_RETAINED_INACTIVE_LIMIT,
        busyLimit: WORKSPACE_LAYOUT_BUSY_RETAINED_LIMIT,
        idleUnloadMs: WORKSPACE_LAYOUT_IDLE_UNLOAD_MS,
      })
    }
    for (const evicted of retention.evicted) {
      if (workspaceLayoutRetentionReasonsRef.current[evicted.workspaceId] === undefined) continue
      logPerfEvent('WorkspaceManager', 'workspace-layout-evicted', {
        workspaceId: evicted.workspaceId,
        activeWorkspaceId: windowActiveWorkspaceId,
        reason: evicted.reason,
        busy: evicted.busy,
        mountedCount: retention.retainedWorkspaceIds.length,
        visibleWorkspaceCount: visibleWorkspaceIds.length,
        inactiveLimit: WORKSPACE_LAYOUT_RETAINED_INACTIVE_LIMIT,
        busyLimit: WORKSPACE_LAYOUT_BUSY_RETAINED_LIMIT,
        idleUnloadMs: WORKSPACE_LAYOUT_IDLE_UNLOAD_MS,
      })
    }
    workspaceLayoutRetentionReasonsRef.current = nextReasons

    setMountedWorkspaceIds((current) => {
      const next = retention.retainedWorkspaceIds
      return next.length === current.length && next.every((workspaceId, index) => workspaceId === current[index])
        ? current
        : next
    })
  }, [
    mountedWorkspaceIds,
    retentionInputsNow,
    startingInBackgroundIds,
    terminalSessions,
    windowActiveWorkspaceId,
    workspaceLayoutRetentionTick,
  ])

  useEffect(() => {
    const now = Date.now()
    const inputs = retentionInputsNow()
    const visibleWorkspaceIds = new Set(inputs.visibleWorkspaceIds)
    const busyWorkspaceIds = inputs.busyWorkspaceIds

    let nextDeadline = Number.POSITIVE_INFINITY
    for (const workspaceId of mountedWorkspaceIds) {
      if (workspaceId === windowActiveWorkspaceId) continue
      if (!visibleWorkspaceIds.has(workspaceId)) continue
      if (busyWorkspaceIds.has(workspaceId)) continue
      const lastFocusedAt = workspaceLayoutLastFocusedAtRef.current[workspaceId] ?? 0
      nextDeadline = Math.min(nextDeadline, lastFocusedAt + WORKSPACE_LAYOUT_IDLE_UNLOAD_MS)
    }
    if (!Number.isFinite(nextDeadline)) return
    const timeout = window.setTimeout(
      () => {
        setWorkspaceLayoutRetentionTick(Date.now())
      },
      Math.max(1_000, nextDeadline - now + 50),
    )
    return () => window.clearTimeout(timeout)
  }, [mountedWorkspaceIds, retentionInputsNow, windowActiveWorkspaceId, workspaceLayoutRetentionTick])

  // Auto-open New chat when there are no workspaces — unless the first-run CLI
  // question still owns that window. Precedence lives HERE, at the
  // opener, not on the card: the card's own "don't fight for the region" gate
  // above stays exactly as it is, and it is satisfied because New chat simply
  // has not opened yet. A scalar boolean, not the availability map, is what the
  // effect depends on — a background re-probe hands back a fresh map object
  // every time, and depending on that would re-open a panel the user closed.
  const autoOpenNewChat = shouldAutoOpenNewChat({
    // Another machine's chat this window holds by its address counts as a chat here.
    workspaceCount: windowChatCount,
    cliAvailabilityStatus,
    cliAvailability,
    firstRunCliCardDismissed,
    conversationImport: conversationImportOffer,
  })
  // Read through a ref: the presenter's identity follows the active folder,
  // and the effect must fire on the boolean's transition alone. Present, not
  // open: the auto-open never closes a door or modal the person is in.
  const presentNewChatPanelRef = useRef<(folderPath?: string | null) => void>(() => {})

  useEffect(() => {
    // No explicit folder: a parked draft's project resumes, else no project.
    if (autoOpenNewChat) presentNewChatPanelRef.current()
  }, [autoOpenNewChat])

  // A window with no chats is about to open on New chat, once the CLI probe
  // answers; its chunk is fetched now, while that probe is still out, so the
  // panel mounts the moment it is asked for.
  const opensOnNewChat = windowChatCount === 0
  useEffect(() => {
    if (opensOnNewChat) newAgentPanelChunk.preload()
    // A window with a chat no longer opens on New chat, so the static box
    // captured from its New chat panel must not be drawn at its next launch.
    else dropBootComposerSnapshot()
  }, [opensOnNewChat])

  // Settings is opened from the rail, a shortcut and the command palette, so
  // its chunk is fetched in the background once the launch is over rather
  // than on any one of those.
  useEffect(() => {
    const timer = window.setTimeout(() => settingsPageChunk.preload(), SETTINGS_PRELOAD_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    let disposed = false

    const applyTerminalSessions = (sessions: TerminalSessionSnapshot[], change: TerminalSessionsChange) => {
      if (disposed) return
      // The per-session bookkeeping below only has to look at what changed:
      // every one of these folds is a running maximum or an already-offered
      // check, so a session that did not move has nothing new to say.
      const changed = change.upserted

      // Persist "last typed" recency from lastInputAt, not lastOutputAt: opening a
      // workspace replays scrollback / triggers a TUI repaint, and counting that
      // output made every reopened workspace jump to "now". Only genuine input moves it.
      const lastInputByWorkspace = new Map<string, number>()
      for (const session of changed) {
        if (typeof session.workspaceId !== 'string') continue
        if (typeof session.lastInputAt !== 'number') continue
        const current = lastInputByWorkspace.get(session.workspaceId)
        if (current === undefined || session.lastInputAt > current) {
          lastInputByWorkspace.set(session.workspaceId, session.lastInputAt)
        }
      }
      for (const [workspaceId, lastInputAt] of lastInputByWorkspace) {
        const lastReported = reportedTerminalLastInputRef.current.get(workspaceId)
        if (lastReported !== undefined && lastReported >= lastInputAt) continue
        reportedTerminalLastInputRef.current.set(workspaceId, lastInputAt)
        recordWorkspaceTerminalActivity(workspaceId, lastInputAt)
      }

      // Persist "last message the person sent" the same way, from the
      // `UserPromptSubmit` prompt each session carries. This is what the
      // sidebar orders by: keystrokes above answer "did the person touch this
      // terminal", which reordered the list when someone pressed an arrow key,
      // and a message answers "did the person say something here", which is
      // the event they mean when they expect a chat to move.
      const userMessageByWorkspace = new Map<string, number>()
      for (const session of changed) {
        if (typeof session.workspaceId !== 'string') continue
        const at = session.lastPrompt?.at
        if (typeof at !== 'number') continue
        const current = userMessageByWorkspace.get(session.workspaceId)
        if (current === undefined || at > current) {
          userMessageByWorkspace.set(session.workspaceId, at)
        }
      }
      for (const [workspaceId, at] of userMessageByWorkspace) {
        const lastReported = reportedUserMessageRef.current.get(workspaceId)
        if (lastReported !== undefined && lastReported >= at) continue
        reportedUserMessageRef.current.set(workspaceId, at)
        recordWorkspaceUserMessage(workspaceId, at)
      }

      // Persist "last finished" the same way, from the hook-reported turn end
      // each session carries, so a parked chat still knows when its agent
      // stopped after the session is gone (owner, 2026-09-05).
      const turnEndByWorkspace = new Map<string, number>()
      for (const session of changed) {
        if (typeof session.workspaceId !== 'string') continue
        if (typeof session.lastTurnEndedAt !== 'number') continue
        const current = turnEndByWorkspace.get(session.workspaceId)
        if (current === undefined || session.lastTurnEndedAt > current) {
          turnEndByWorkspace.set(session.workspaceId, session.lastTurnEndedAt)
        }
      }
      for (const [workspaceId, at] of turnEndByWorkspace) {
        const lastReported = reportedTurnEndRef.current.get(workspaceId)
        if (lastReported !== undefined && lastReported >= at) continue
        reportedTurnEndRef.current.set(workspaceId, at)
        recordWorkspaceTurnEnd(workspaceId, at)
      }

      // Name a new chat after the first real prompt sent inside it, so a sidebar
      // of them says what each was for instead of "Chat 44". The requester
      // lands the heuristic title at once and, when the person has it on, lets
      // their own agent's title replace it when it arrives. The store action
      // owns the rules — it no-ops once a workspace's name is locked, and skips a
      // prompt that yields no usable title (an app-injected skill drop, pure
      // filler), leaving the next prompt to try. So this only has to avoid
      // re-offering a prompt it already offered.
      for (const session of changed) {
        const prompt = session.lastPrompt
        if (!prompt || typeof session.workspaceId !== 'string') continue
        const offered = titledPromptAtRef.current.get(session.sessionId)
        if (offered !== undefined && offered >= prompt.at) continue
        titledPromptAtRef.current.set(session.sessionId, prompt.at)
        generatedWorkspaceTitleRequester().titleFromPrompt(session.workspaceId, prompt.text)
      }

      if (!reconciledLaunchFlagsRef.current) {
        reconciledLaunchFlagsRef.current = true
        reconcileWorkspaceAgentLaunchFlags(sessions)
      }

      // Agents the MAIN process launched have no record here until
      // this projects one: main composed and spawned them, possibly with no
      // window open at all. Running on every session tick — not once — is what
      // makes a window opened long after a headless launch show the agent, and
      // what makes a launch into an already-open window appear as a tab. Both
      // arrive the same way, so there is one path to be right.
      //
      // The store is idempotent (an agent it already holds is untouched), so the
      // only per-tick work is revealing the tabs it just created.
      const revealLaunched = (target: { workspaceId: string; agentId: string; name: string }) => {
        markLaunchedAgentProjected(target.workspaceId, target.agentId)
        const host = useWorkspaceStore.getState().workspaces.find((candidate) => candidate.id === target.workspaceId)
        revealAgentTerminalTab(
          target,
          // A launch into a standard workspace is something the operator asked
          // for and gets the view; a launch into a rail-hidden host (Automations,
          // a module's background host) gets its tab without moving anyone into it.
          { activateWorkspace: !host || !isHiddenFromRail(host, moduleEnablement) },
        )
      }
      for (const projected of projectLaunchedAgentSessions(sessions)) {
        revealLaunched({ workspaceId: projected.workspaceId, agentId: projected.agentId, name: projected.agent.name })
      }
      // Main registers a launched agent in the registry itself, so the record
      // often reaches this window on the sync bus before the session does and
      // there is nothing left to project. Its tab still has to appear here.
      const launchState = useWorkspaceStore.getState()
      for (const adopted of unrevealedLaunchedAgents({
        sessions,
        workspaces: launchState.workspaces,
        layoutOf: (workspaceId) => chatViewOfWorkspace(launchState, workspaceId)?.layoutModel,
      })) {
        revealLaunched(adopted)
      }

      // The renderer half of `agent.dispose`. Main kills a finished run's agent
      // session (so a one-shot agent never lingers pointing at a torn-down run
      // worktree); this is what drops the tab and the record that were standing
      // in for it. Only agents THIS projection created are ever candidates — a
      // user-created agent whose terminal exited keeps its tab, exactly as
      // before. Record last, so any tab-close handler still sees the agent.
      for (const retired of retiredLaunchedAgents(sessions)) {
        removeAgentTab(retired.workspaceId, retired.agentId)
        useWorkspaceStore.getState().removeAgent(retired.workspaceId, retired.agentId)
      }

      // The store has already signed every session it applied; nothing rendered
      // moved unless it says so.
      if (!change.semanticChanged) return
      setTerminalSessions(sessions)
    }

    const unsubscribe = subscribeLiveTerminalSessionSnapshots(applyTerminalSessions)
    // Polls only after a missed push (terminalSessionRecovery.ts).
    const stopRecovery = startTerminalSessionRecovery({
      reconcile: reconcileTerminalSessions,
      subscribeReturn: (listener) =>
        windowActivity().subscribe((state) => {
          if (state.visible) listener()
        }),
    })

    return () => {
      disposed = true
      unsubscribe()
      stopRecovery()
    }
  }, [
    recordWorkspaceTerminalActivity,
    recordWorkspaceUserMessage,
    recordWorkspaceTurnEnd,
    reconcileWorkspaceAgentLaunchFlags,
    projectLaunchedAgentSessions,
  ])

  useEffect(() => {
    if (window.api.platform === 'darwin' || !clientSupports('window-controls')) return

    let mounted = true
    void window.api.getWindowState().then((state) => {
      if (mounted && state) setWindowState(state)
    })

    const unsubscribe = window.api.onWindowStateChanged(setWindowState)
    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])

  // Outside-click and Escape for the top-bar menus (sessions, view,
  // account) are owned by the Popover primitive: its surface
  // is portaled to <body>, so a manual `menuRef.contains(target)` guard here would
  // read every click inside the portaled surface as "outside" and close the menu
  // before the row's click lands — which silently broke agent spawning. Each
  // Popover's onOpenChange already drives these open-states, so no handler is
  // needed (mirrors the account menu, which never had one).

  const handleForgetFolder = useCallback(
    (folderPath: string) => {
      const normalize = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/u, '').toLowerCase()
      const targetKey = normalize(folderPath)
      workspaces.forEach((workspace) => {
        // The same predicate the store's forgetFolder uses: the project the
        // workspace files under, so a worktree chat's terminals are terminated
        // along with the parent's rather than outliving the record.
        const projectRoot = workspaceProjectRoot(workspace)
        if (projectRoot && normalize(projectRoot) === targetKey) {
          // Nothing on disk is touched afterwards, so the kills run in the
          // background rather than holding the folder out of the sidebar.
          void terminateWorkspaceTerminals(workspace)
        }
      })
      forgetFolder(folderPath)
    },
    [workspaces, forgetFolder],
  )

  const moveWorkspaceToNewWindow = useCallback(
    async (workspaceId: string, placement?: { screenX: number; screenY: number }) => {
      // A layer of a view no record stands for is its key, which a window id does not carry as it is.
      const targetWindowId = `workspace-${workspaceId.replace(/[^A-Za-z0-9_-]/g, '-')}-${nanoid(6)}`
      registerWorkspaceWindow(targetWindowId, 'detached')
      moveWorkspaceToWindow(workspaceId, targetWindowId, workspaceWindowId, { newWindow: true })
      let result: Awaited<ReturnType<typeof window.api.createWorkspaceWindow>>
      try {
        result = await window.api.createWorkspaceWindow({
          windowId: targetWindowId,
          workspaceId,
          bounds: placement ? workspaceWindowBoundsForDrop(placement, currentWorkspaceWindow?.bounds) : undefined,
        })
      } catch (error) {
        result = {
          ok: false,
          message: error instanceof Error ? error.message : String(error),
        }
      }
      if (!result.ok) {
        moveWorkspaceToWindow(workspaceId, workspaceWindowId, targetWindowId)
        publishDiagnosticSync({
          level: 'error',
          source: 'workspace',
          title: appCopy.workspace.workspaceManager.moveToNewWindowFailed,
          message: result.message,
          workspaceId,
        })
      }
    },
    [currentWorkspaceWindow?.bounds, moveWorkspaceToWindow, registerWorkspaceWindow, workspaceWindowId],
  )

  const moveWorkspaceToPrimaryWindow = useCallback(
    (workspaceId: string) => {
      const primaryWindowId = primaryWorkspaceWindowId || PRIMARY_WORKSPACE_WINDOW_ID
      moveWorkspaceToWindow(workspaceId, primaryWindowId, workspaceWindowId)
      if (!isPrimaryWorkspaceWindow && visibleWorkspaces.length + viewOnlyLayerIds.length <= 1) {
        void window.api.windowClose()
      }
    },
    [
      isPrimaryWorkspaceWindow,
      moveWorkspaceToWindow,
      primaryWorkspaceWindowId,
      visibleWorkspaces.length,
      viewOnlyLayerIds.length,
      workspaceWindowId,
    ],
  )

  const handleRevealFolder = useCallback((folderPath: string) => {
    void window.api.showItemInFolder(folderPath)
  }, [])

  // Each workspace's chats, grouped once. A workspace whose chats did not move
  // keeps its array (the store keeps each unchanged session's object), so the
  // layout layer and the sidebar row handed it hold their memo.
  const conversationSessionsByWorkspaceIdRef = useRef<ReadonlyMap<string, readonly ConversationSessionEntry[]> | null>(
    null,
  )
  const conversationSessionsByWorkspaceId = useMemo(() => {
    const grouped = groupConversationSessionsByWorkspace(
      conversationSessions,
      conversationSessionsByWorkspaceIdRef.current,
    )
    conversationSessionsByWorkspaceIdRef.current = grouped
    return grouped
  }, [conversationSessions])

  // Rebuilt whenever a terminal or a chat moves anywhere, but handed on as the
  // previous object while no workspace's answer changed: the sidebar and its
  // settle sweep are keyed on it.
  // A sub-agent's failure does not mark its chat failed (`combinedAgentActivity`).
  const subagentIdList = useWorkspaceStore(useShallow((s) => selectSubagentIds(s.workspaces)))
  const subagentIds = useMemo(() => new Set(subagentIdList), [subagentIdList])
  const activityByWorkspaceIdRef = useRef<Record<string, WorkspaceActivity> | null>(null)
  const activityByWorkspaceId = useMemo(() => {
    const map: Record<string, WorkspaceActivity> = {}
    for (const workspace of workspaces) {
      map[workspace.id] = combinedAgentActivity(
        getWorkspaceActivity(workspace, terminalSessions),
        conversationSessionsByWorkspaceId.get(workspace.id) ?? NO_CONVERSATION_SESSIONS,
        subagentIds,
      )
    }
    const stable = stableRecord(map, activityByWorkspaceIdRef.current)
    activityByWorkspaceIdRef.current = stable
    return stable
  }, [workspaces, terminalSessions, conversationSessionsByWorkspaceId, subagentIds])

  // Workspaces whose agents are resident (live PTY) right now, so the sidebar can
  // bold them as "hot" — instant to switch into, versus suspended/exited rows that
  // re-launch on open. Derived from the same live `terminalSessions` snapshot as
  // activity, and recomputes the moment the reaper suspends an agent (it disposes
  // the session, and the terminal.sessions broadcast carries the change).
  const residentWorkspaceIdsRef = useRef<ReadonlySet<string> | null>(null)
  const residentWorkspaceIds = useMemo(() => {
    const ids = residentAgentWorkspaceIds(terminalSessions, conversationSessions)
    const stable = stableSet(ids, residentWorkspaceIdsRef.current)
    residentWorkspaceIdsRef.current = stable
    return stable
  }, [terminalSessions, conversationSessions])

  const terminalRecencyByWorkspaceIdRef = useRef<Record<string, RowRecency> | null>(null)
  const terminalRecencyByWorkspaceId = useMemo(() => {
    const map: Record<string, RowRecency> = {}
    // The persisted keystroke clock is read off the store, not the projection:
    // the projection deliberately ignores it so typing does not re-render the
    // manager. It is only the fallback for a workspace with no live session,
    // and a live session's broadcast is what re-runs this memo.
    const liveWorkspaceById = new Map(
      useWorkspaceStore.getState().workspaces.map((workspace) => [workspace.id, workspace] as const),
    )
    for (const workspace of workspaces) {
      const lastTerminalActivityAt = liveWorkspaceById.get(workspace.id)?.lastTerminalActivityAt
      const persistedLastInputAt = typeof lastTerminalActivityAt === 'number' ? lastTerminalActivityAt : null
      const activity = deriveWorkspaceTerminalActivity(workspace.id, terminalSessions, persistedLastInputAt)
      const hasRunning = activity.kind === 'working' || activity.kind === 'failed'
      const persistedTurnEndedAt = typeof workspace.lastTurnEndedAt === 'number' ? workspace.lastTurnEndedAt : null
      const idleSince = deriveWorkspaceIdleSince(
        workspace.id,
        terminalSessions,
        persistedLastInputAt,
        persistedTurnEndedAt,
      )
      const lastInputAt = deriveWorkspaceLastInputAt(workspace.id, terminalSessions, persistedLastInputAt)
      // When the turn started, for the sidebar row's "how long has it been
      // working" counter. NOT `activity.kind === 'working' && activity.since`:
      // that is true of a session merely STARTING, so resuming a suspended
      // terminal started the clock with nothing asked of the agent (owner,
      // 2026-09-04). The dedicated derivation asks the hooks instead.
      const workingSince = deriveWorkspaceWorkingSince(workspace.id, terminalSessions)
      map[workspace.id] = { hasRunning, idleSince, lastInputAt, workingSince }
    }
    for (const session of conversationSessions) {
      const row = map[session.workspaceId]
      if (!row) continue
      const phase = conversationSummaryPhase(session)
      if (phase === 'running' || phase === 'starting') {
        row.hasRunning = true
        // When its work started (main's `workingSince`, which a turn the chat
        // opens by itself does not move, and which a paired machine lists),
        // not `updatedAt`: that also moves when an approval resolves or the
        // model changes, and the counter restarted.
        const startedAt = session.turnStartedAt ?? session.updatedAt
        row.workingSince = Math.min(row.workingSince ?? startedAt, startedAt)
      }
      // When the person last sent it something; `updatedAt` also moves on a
      // model or permission change, which is not the person typing.
      row.lastInputAt = Math.max(row.lastInputAt ?? 0, conversationLastInputAt(session))
      if (phase === 'completed' || phase === 'failed' || phase === 'idle') {
        // When its last turn ended; `updatedAt` also moves on a model or
        // permission change, which is not the chat finishing anything.
        row.idleSince = Math.max(row.idleSince ?? 0, conversationFinishedAt(session) ?? session.updatedAt)
      }
    }
    // Each row's recency keeps its object while its four readings are equal,
    // so a memoized row whose workspace did not move skips its render.
    const stable = stableRecord(map, terminalRecencyByWorkspaceIdRef.current, recencyEqual)
    terminalRecencyByWorkspaceIdRef.current = stable
    return stable
  }, [workspaces, terminalSessions, conversationSessions])

  // The sidebar's "finished while you were away" marks, reported up: the
  // sidebar owns them (it is the layer that knows what the person has looked
  // at), and the rail's Home badge counts them alongside the chats blocked on
  // a prompt. A chat under a door is off screen, so it counts too.
  const [unseenDoneIds, setUnseenDoneIds] = useState<ReadonlySet<string>>(() => new Set())
  // And the chats it is hiding because they are asleep (snooze, 2026-09-10),
  // reported up the same way and for the same reason: the badge counts what
  // the sidebar shows.
  const [snoozedWorkspaceIds, setSnoozedWorkspaceIds] = useState<ReadonlySet<string>>(() => new Set())
  // And how many of the other machines' chats want the person: the sidebar
  // holds those chats, which have no record here.
  const [environmentChatsWanting, setEnvironmentChatsWanting] = useState(NO_CHATS_WANTING)
  // New chat covers the window's chat as a door does.
  const onScreenWorkspaceId = activeGlobalSurface || newChatPanelOpen ? null : windowActiveWorkspaceId
  const railBadges = useRailBadges({
    workspaces: visibleWorkspaces,
    activityByWorkspaceId,
    unseenDoneIds,
    snoozedWorkspaceIds,
    environmentChatsWanting,
    onScreenWorkspaceId,
    activeGlobalSurface,
  })
  // A failure that reaches the log says so in the corner, with Open the log,
  // unless the chat on screen already shows it (utils/logEntries.ts).
  const openLog = useStableCallback(() => openSettings(false, 'log'))
  useFailureToasts({ onScreenWorkspaceId, openLog })

  // A chat ⌘⏎ started from New chat that fails in its first minute gets a
  // toast: the person stayed on New chat and would not see it go wrong. The
  // same reading lets go of the chats whose agent is now under way.
  const [newChatStayReadAt, setNewChatStayReadAt] = useState(0)
  useEffect(() => {
    const { failed, starting } = newChatStay.review(
      activityByWorkspaceId,
      (workspaceId) => workspaceId === windowActiveWorkspaceId && !newChatPanelOpen && !activeGlobalSurface,
    )
    setStartingInBackgroundIds((current) =>
      current.length === starting.length && current.every((workspaceId, index) => workspaceId === starting[index])
        ? current
        : starting.length === 0
          ? NO_STARTING_CHATS
          : starting,
    )
    for (const workspaceId of failed) {
      const name = workspaces.find((workspace) => workspace.id === workspaceId)?.name
      showToast({
        tone: 'error',
        title: name
          ? appCopy.workspace.workspaceManager.stoppedWithAnError(name)
          : appCopy.workspace.workspaceManager.aChatYouStartedStopped,
        description: appCopy.workspace.workspaceManager.itIsInTheSidebar,
      })
    }
  }, [
    newChatStay,
    activityByWorkspaceId,
    windowActiveWorkspaceId,
    newChatPanelOpen,
    activeGlobalSurface,
    workspaces,
    newChatStayReadAt,
  ])
  // A chat that never gets under way is let go when its first minute ends,
  // which no activity announces: read again then.
  useEffect(() => {
    if (startingInBackgroundIds.length === 0) return
    const timer = window.setTimeout(() => setNewChatStayReadAt(Date.now()), NEW_CHAT_STAY_WATCH_MS + 1_000)
    return () => window.clearTimeout(timer)
  }, [startingInBackgroundIds])

  // Create the git worktree an agent spawn requested ("+ Worktree" in the
  // agent composer): placed under the shared worktree container on branch
  // `<prefix>/<slug>` (the person's branch prefix), and registered in the workspace's worktree registry with
  // the new agent as owner. Returns the agent's execution, or null after
  // publishing a diagnostic — the caller aborts the spawn, because silently
  // spawning into the main checkout would drop the isolation the user asked for.
  const createAgentSpawnWorktree = async (
    workspace: Workspace,
    agentId: string,
    tabName: string,
    requestedName: string,
  ): Promise<AgentExecution | null> => {
    const spawnError = (title: string, message: string) =>
      publishDiagnosticSync({
        level: 'error',
        source: 'workspace',
        title,
        message,
        workspaceId: workspace.id,
        workspaceName: workspace.name,
      })

    if (!workspace.folderPath) {
      spawnError(
        appCopy.workspace.workspaceManager.worktreeNeedsAProject,
        appCopy.workspace.workspaceManager.openAProjectFolderBefore,
      )
      return null
    }
    const repoRoot = await gitApi.getGitRepoRoot(workspace.folderPath)
    if (!repoRoot) {
      spawnError(
        appCopy.workspace.workspaceManager.worktreeNeedsAGitRepository,
        appCopy.workspace.workspaceManager.thisProjectIsNotA,
      )
      return null
    }
    // A typed name is used verbatim; an empty one derives from the agent's tab
    // name plus a short uid so repeat spawns never collide on the branch.
    const name = requestedName.trim() || `${tabName}-${nanoid(4).toLowerCase()}`
    const paths = agentWorktreePaths(repoRoot, name, useWorkspaceStore.getState().appSettings.worktreeBranchPrefix)
    if (!paths) {
      spawnError(
        appCopy.workspace.workspaceManager.worktreeNameInvalid,
        appCopy.workspace.workspaceManager.doesNotReduceToA(name),
      )
      return null
    }
    // From the worktree pool, on the default branch (main's git.ts): a
    // reused slot keeps the last agent's installed dependencies.
    const result = await worktreesApi.createGitWorktree({
      repoRoot,
      containerPath: paths.containerPath,
      destinationPath: paths.destinationPath,
      branchName: paths.branchName,
      baseRef: 'HEAD',
      copyIncludedFiles: true,
      agentLockOwner: agentId,
      fromPool: true,
    })
    if (!result.ok) {
      spawnError(appCopy.workspace.workspaceManager.agentWorktreeFailed, result.message)
      return null
    }

    const store = useWorkspaceStore.getState()
    store.setWorkspaceWorktreeState(workspace.id, { containerPath: paths.containerPath })
    const now = Date.now()
    const worktreeId = worktreeIdFromPath(result.data.path, result.data.leaseId)
    store.upsertWorktreeEntry(workspace.id, {
      id: worktreeId,
      path: result.data.path,
      branch: result.data.branch ?? paths.branchName,
      ownerAgentId: agentId,
      status: 'assigned',
      createdAt: now,
      updatedAt: now,
    })
    return { mode: 'worktree', worktreeId, cwd: result.data.path }
  }

  const addNewCliAgent = async (
    cli: AgentCli,
    skills?: WorkspaceSkill[],
    worktree?: { name: string },
    // The model the composer is standing on. Always
    // handed over from the confirm so the terminal starts on the chip.
    selectedModel?: string | null,
    placement?: AgentSpawnPlacement,
    // The rest of that same row. The composer always names the effort; a
    // card's `Go` is the other caller with a row that was never written to
    // the defaults.
    //
    // Model and EFFORT only. The preset is not an axis a caller may hand over —
    // see the `cliPermissionPreset` note below.
    picked?: { reasoning?: string | null },
  ) => {
    if (!windowActiveWorkspaceId) return
    const model = getModel(windowActiveWorkspaceId)
    if (!model) return

    const activeWorkspace = useWorkspaceStore
      .getState()
      .workspaces.find((workspace) => workspace.id === windowActiveWorkspaceId)
    const spawnCli = launchableSpawnCli(cli)
    if (!spawnCli) {
      routeToCliInstall()
      return
    }
    // The clamp above answers with SOME installed runtime — the first in the
    // catalogue when the one asked for is not in it — and a caller that handed
    // over a model row would then launch that row's model, effort and preset on
    // a different runtime's binary. A row is one answer: if its runtime did not
    // survive the clamp, its other three axes go with it and this spawn falls
    // back to what the runtime it CAN launch remembers.
    const askedForSurvived = isAgentCliAvailable(cli, agentCliCatalog)
    const row = askedForSurvived ? picked : undefined
    const rowModel = askedForSurvived ? selectedModel : undefined
    // An agent gets a real first+last name from the shared pool, not a numbered
    // "General Agent 2/3…" placeholder. A launch from a new-agent tab keeps the
    // name that tab is already wearing.
    const tabName =
      placement?.agentName ||
      pickRandomAgentName(Object.values(activeWorkspace?.agents ?? {}).map((agent) => agent.name))
    const newId = newAgentId(spawnCli)
    if (!(model.getActiveTabset() ?? firstTabset(model))) return

    let execution: AgentExecution | undefined
    if (worktree) {
      if (!activeWorkspace) return
      const created = await createAgentSpawnWorktree(activeWorkspace, newId, tabName, worktree.name)
      if (!created) return
      execution = created
    }

    const cliModel =
      rowModel !== undefined
        ? (rowModel ?? undefined)
        : resolveSurfaceModel(spawnCli, lastSelectedAgentModel ?? undefined)
    updateAgent(windowActiveWorkspaceId, newId, {
      name: tabName,
      cli: spawnCli,
      cliModel,
      cliReasoning:
        row?.reasoning !== undefined
          ? (row.reasoning ?? undefined)
          : resolveCliReasoning(spawnCli, lastSelectedAgentModel ?? undefined),
      ...(execution ? { execution } : {}),
      // The preset is a property of the CLI (owner ruling 2026-09-24), so it is
      // read HERE, for the cli this spawn is actually launching — never taken
      // from the caller, not even one that swears it read the preset for this
      // very CLI. The model and the effort above have to be passed in because
      // nothing on this side can recover them; the preset is the axis where
      // that reason does not hold, and accepting it anyway is how a spawn seeds
      // a preset belonging to a CLI other than the one it launches: the caller
      // resolved against its own fallback, at its own moment, against the cli
      // it asked for rather than the one the clamp above answered with. Today
      // those agree, which is exactly why the drift would ship unnoticed.
      // `createNewChat` reads it the same way, for the same reason.
      cliPermissionPreset: resolveCliPermissionPreset(spawnCli, agentSpawnPermissionPreset),
      ...cliPermissionModePatch(spawnCli),
      cliStartupPrompt: placement?.prompt || undefined,
      cliOnboardingPromptSent: false,
      cliHasLaunched: false,
      cliResumeAvailable: false,
      ...skillsSpawnAgentPatch(
        skills ?? [],
        pluginCatalogEntries.find((entry) => entry.id === spawnCli)?.skillIntegration,
      ),
    })
    placeSpawnedAgentTab(windowActiveWorkspaceId, newId, tabName, placement)
  }

  // Spawn a chat agent in the active standard workspace: the CLI the launcher's
  // picker stood on, driven as a chat. AgentPanel routes the new tab to
  // AgentChatView based on `runtimeKind` + `conversation`; no CLI session is
  // created. It is named exactly as a terminal agent is — the name the
  // new-agent tab already wears, else one from the shared pool — never after
  // its model. Missing-key/unavailable states are handled downstream by
  // AgentChatView.
  const spawnConversationAgent = (
    confirm: {
      provider?: { providerId: string; modelId: string }
      cli?: AgentCli
      reasoning?: string | null
      fast?: true
    },
    skills?: WorkspaceSkill[],
    placement?: AgentSpawnPlacement,
  ) => {
    const target = confirm.provider
    if (!target || !windowActiveWorkspaceId) return
    const model = getModel(windowActiveWorkspaceId)
    if (!model) return

    const activeWorkspace = useWorkspaceStore
      .getState()
      .workspaces.find((workspace) => workspace.id === windowActiveWorkspaceId)
    if (!activeWorkspace || activeWorkspace.mode !== 'standard') return

    const tabName =
      placement?.agentName || pickRandomAgentName(Object.values(activeWorkspace.agents).map((agent) => agent.name))
    const newId = `conversation-${target.providerId}-${newAgentIdSuffix()}`
    if (!(model.getActiveTabset() ?? firstTabset(model))) return

    // Keep launch skills as agent state: the chat composer displays them as
    // persistent chips.
    if (activeWorkspace.folderPath) {
      for (const skill of skills ?? []) void ensureSkillForAgent({ workspaceRoot: activeWorkspace.folderPath, skill })
    }
    updateAgent(windowActiveWorkspaceId, newId, {
      name: tabName,
      ...conversationAgentRuntimePatch(target.providerId, target.modelId),
      // The preset the picker's footer showed for this CLI, the same one a
      // terminal launch of it would run on. AgentChatView reads the record
      // field and lets the user change it mid-conversation.
      ...conversationLaunchEnginePatch({
        permissionPreset: resolveCliPermissionPreset(confirm.cli, agentSpawnPermissionPreset),
        ...cliPermissionModeLaunch(confirm.cli),
        reasoning: confirm.reasoning,
        ...(confirm.fast ? { fast: confirm.fast } : {}),
      }),
      // The typed prompt is the chat's first message, sent as soon as the chat
      // is ready — the same promise a terminal agent's startup prompt makes.
      ...conversationLaunchDraftPatch(skills, placement?.prompt, placement?.images, placement?.files),
    })
    newChatAgentMade(newId)
    placeSpawnedAgentTab(windowActiveWorkspaceId, newId, tabName, placement)
  }

  const addNewTerminal = (placement?: AgentSpawnPlacement) => {
    if (!windowActiveWorkspaceId) return
    const newId = `terminal-${nanoid(6)}`
    // From a new-agent tab, the shell opens in that tab rather than beside it.
    if (
      placement?.tabId &&
      convertNewAgentTabToTerminal(
        windowActiveWorkspaceId,
        placement.tabId,
        newId,
        appCopy.workspace.workspaceManager.terminal,
      )
    ) {
      return
    }
    addTerminalTab(windowActiveWorkspaceId, newId, appCopy.workspace.workspaceManager.terminal)
  }

  // Open-in-new-chat: spawn the chosen agent in a fresh solo-chat workspace
  // instead of the active workspace. `folderPath === undefined` inherits the
  // active workspace's folder (the top bar's Open-in-new-chat); the sidebar New
  // chat picker passes the right-clicked folder. Each mirrors its in-workspace
  // spawn counterpart, but seeds the agent at creation time via
  // createSoloChatWorkspace so it lands race-free before the new model mounts.
  const openGeneralInNewChat = (
    cli?: AgentCli,
    folderPath?: string | null,
    skills?: WorkspaceSkill[],
    startupPrompt?: string,
    worktree?: WorkspaceWorktree,
    // The rest of the row the composer is standing on (see `createNewChat`).
    selectedModel?: string | null,
    selectedReasoning?: string | null,
    background?: boolean,
  ) =>
    createNewChat(
      folderPath,
      cli,
      skills,
      startupPrompt,
      worktree,
      selectedModel,
      selectedReasoning,
      undefined,
      background,
    )

  const openTerminalInNewChat = (folderPath?: string | null, background?: boolean): WorkspaceId | null =>
    createSoloChatWorkspace({
      folderPath,
      seedAgent: {
        terminal: { terminalId: `terminal-${nanoid(6)}` },
        tabName: appCopy.workspace.workspaceManager.terminal,
      },
      ...(background ? { background } : {}),
    })

  // A chat agent in a fresh chat: same seed mechanism as the CLI paths, with the
  // conversation runtime patch instead of a CLI. The seed names no tab, so the
  // solo workspace names the agent from the shared pool as it does a terminal
  // agent's. The prompt rides the seed as the chat's first message.
  const openConversationInNewChat = (
    folderPath: string | null | undefined,
    confirm: Parameters<typeof conversationNewChatSeed>[0] & { cli?: AgentCli },
    startupPrompt?: string,
    // The worktree New chat made for it: `folderPath` is already the worktree,
    // and the marker files the chat under the project it was cut from.
    worktree?: WorkspaceWorktree,
    startupImages?: string[],
    // Its files attached by path, sent as the first message's `files`.
    startupFiles?: string[],
    background?: boolean,
    // Opened before its worktree: `folderPath` is null, the marker names the
    // project alone, and the agent waits on this (utils/newChatWorktree.ts).
    pendingWorktree?: NonNullable<AgentState['chatPendingWorktree']>,
  ): WorkspaceId | null => {
    const seed = conversationNewChatSeed(confirm, {
      prompt: startupPrompt,
      images: startupImages,
      files: startupFiles,
      permissionPreset: resolveCliPermissionPreset(confirm.cli, agentSpawnPermissionPreset),
      ...cliPermissionModeLaunch(confirm.cli),
    })
    if (!seed) return null
    return createSoloChatWorkspace({
      folderPath,
      seedAgent: {
        agentPatch: { ...seed.agentPatch, ...(pendingWorktree ? { chatPendingWorktree: pendingWorktree } : {}) },
      },
      ...(worktree ? { worktree } : {}),
      ...(background ? { background } : {}),
      // With no folder yet, the machine is the one the project is on.
      ...(pendingWorktree ? { hostId: pendingWorktree.hostId ?? hostIdForFolder(pendingWorktree.projectFolder) } : {}),
    })
  }

  // New-chat picks: each spawns the chosen agent in a fresh chat AND remembers
  // the choice as the default for a plain "New chat in project" click, so the
  // sidebar can show what will spawn and repeat it without reopening the picker.
  // Shared by the sidebar new-chat picker and the top bar's Open-in-new-chat.
  const pickNewChatTerminal = (folderPath?: string | null, background?: boolean): WorkspaceId | null => {
    setLastNewChatAgent({ kind: 'terminal' })
    return openTerminalInNewChat(folderPath, background)
  }
  const pickNewChatGeneral = (
    cli?: AgentCli,
    folderPath?: string | null,
    skills?: WorkspaceSkill[],
    startupPrompt?: string,
    worktree?: WorkspaceWorktree,
    selectedModel?: string | null,
    selectedReasoning?: string | null,
    background?: boolean,
  ): WorkspaceId | null => {
    setLastNewChatAgent({ kind: 'general' })
    return (
      openGeneralInNewChat(
        cli,
        folderPath,
        skills,
        startupPrompt,
        worktree,
        selectedModel,
        selectedReasoning,
        background,
      )?.workspaceId ?? null
    )
  }

  // Open the pre-creation New Chat panel. `folderPath === undefined` inherits the
  // active workspace's folder (the plain New chat button); an explicit value
  // scopes the chat to that project (folder/workspace-row menus). `connector`
  // opens the composer with that connector attached (the connector "New chat"
  // entry points). Nothing is created here — the panel's confirm does that.
  //
  // A parked draft resumes: with no
  // explicit folder, the door reopens on the project the draft was scoped to,
  // and the panel seeds itself from the draft under `workspaceWindowId`. An
  // explicit folder (a context-menu "New chat in project") wins for the
  // project, and the draft is rescoped onto it — words and images travel,
  // project-bound picks do not.
  //
  // `presentNewChatPanel` is the state half alone — the panel is set, nothing
  // else is disturbed. The first-run auto-open uses it: that fires whenever
  // this window's workspace count reaches zero, and closing the door or modal
  // the person is in at that moment (closing the last project from a
  // door, opening Settings before the CLI probe resolves) is not what an
  // auto-open may do. The panel simply waits under whatever is open.
  const activeFolderPath = activeWorkspace?.folderPath ?? null
  const activeWorktreeRepoRoot = activeWorkspace?.worktree?.repoRoot ?? null
  const presentNewChatPanel = useCallback(
    (
      folderPath?: string | null,
      connector?: AgentComposerConnector | null,
      forcedSelection: AgentComposerSelection | null = null,
    ) => {
      // A draft with nothing in it — no words, no images, no picks — is not a
      // draft, and resuming it would only pin the project and engine of the last
      // open onto every New chat after it. It is dropped here; the reopen scopes
      // to the active workspace like a first open.
      let parked = readNewChatDraft(workspaceWindowId)
      if (parked && !newChatDraftHasContent(parked)) {
        clearNewChatDraft(workspaceWindowId)
        parked = null
      }
      const chatInFront = activeChatId === null ? null : { route: activeChatRoute, chatId: activeChatId }
      // A chat in a WSL distribution hands on its folder, and its distribution with it.
      const wslProject = newChatInheritedWslProject(
        folderPath,
        parked?.folderPath,
        chatInFront,
        activeChatRoute === null ? [] : environmentChatsNow(useWorkspaceStore.getState()),
      )
      // Always a project, never the open chat's worktree (newChatInheritedScope).
      const resolved = wslProject
        ? wslProject.folderPath
        : newChatInheritedScope(folderPath, parked?.folderPath, {
            folderPath: activeFolderPath,
            worktree: activeWorktreeRepoRoot ? { repoRoot: activeWorktreeRepoRoot } : null,
          })
      rescopeNewChatDraft(workspaceWindowId, resolved)
      // A chat on any other machine hands on its project over there instead.
      const remoteProject = newChatInheritedRemoteProject(folderPath, parked?.folderPath, chatInFront)
      setStartingInFront(null)
      setNewChatPanelState({
        folderPath: resolved,
        folderLabel: resolved ? newChatFolderLabel(resolved) : null,
        connector: connector ?? null,
        forcedSelection,
        ...(remoteProject ? { remoteProject } : {}),
        ...(wslProject ? { hostId: wslProject.hostId } : {}),
        // The draft keeps its kind: a scheduled agent's reopens as one, with
        // its schedule chip and its Schedule button.
        ...(parked?.schedule ? { mode: 'scheduled' as const } : {}),
      })
    },
    [activeFolderPath, activeChatRoute, activeChatId, activeWorktreeRepoRoot, workspaceWindowId],
  )
  presentNewChatPanelRef.current = presentNewChatPanel
  // Bumped when this window's New chat changes draft (another begun, a kept
  // one reopened), so the door remounts on it: the panel reads its draft once.
  const [newChatDraftGeneration, setNewChatDraftGeneration] = useState(0)
  const showNewChatPanel = useCallback(
    (
      folderPath?: string | null,
      connector?: AgentComposerConnector | null,
      forcedSelection: AgentComposerSelection | null = null,
    ) => {
      presentNewChatPanel(folderPath, connector, forcedSelection)
      // The panel mounts inside the workspace-card container, which is inert and
      // painted over while a door surface is active — the door closes first or
      // this click is a visible no-op. An
      // open modal (a connector "New chat" comes from the Plugins modal) closes
      // for the same reason: the panel would open behind its scrim.
      // closeModalSurface also clears the settings request.
      closeGlobalSurface()
      closeModalSurface()
    },
    [closeGlobalSurface, closeModalSurface, presentNewChatPanel],
  )
  // New chat always begins a new draft (owner, 2026-12-06). When the window's
  // draft has something in it, whether its door is open or parked behind a
  // chat, that draft is kept in the sidebar's Drafts, where a click reopens
  // it, and the door opens on an empty one. Several drafts can be under way
  // at once. Back and a Drafts row are the ways back to a kept draft, and
  // they go through `showNewChatPanel`, which reopens rather than begins.
  // Over a door making an extension or editing a scheduled agent, the parked
  // draft behind it is kept too, and the new draft does not take that door's
  // folder, which is that work's. A connector's or a forced engine's New chat
  // writes into the window's draft, so those open on it as they always did.
  const newChatPanelStateRef = useRef(newChatPanelState)
  newChatPanelStateRef.current = newChatPanelState
  const openNewChatPanel = useCallback(
    (
      folderPath?: string | null,
      connector?: AgentComposerConnector | null,
      forcedSelection: AgentComposerSelection | null = null,
    ) => {
      const open = newChatPanelStateRef.current
      if (
        newChatBeginsAnotherDraft({
          connector,
          forcedSelection,
          draftHasContent: newChatDraftHasContent(readNewChatDraft(workspaceWindowId)),
        }) &&
        startAnotherNewChatDraft(workspaceWindowId)
      ) {
        setNewChatDraftGeneration((generation) => generation + 1)
        // Pressed over an open chat draft, the new draft starts on the project
        // the kept one was on. Pressed from a chat or over any other door, it
        // scopes as a first open does.
        showNewChatPanel(
          folderPath !== undefined ? folderPath : openDoorIsChatDraft(open) ? open?.folderPath : undefined,
        )
        return
      }
      showNewChatPanel(folderPath, connector, forcedSelection)
    },
    [showNewChatPanel, workspaceWindowId],
  )
  // First-run setup hands the window back on one new chat. The New chat panel
  // may have opened under setup, before setup added any project, so the
  // hand-back starts a fresh draft on the first project that setup added.
  // It opens on Conversation, the chat agent (AFTER_SETUP_NEW_CHAT_AGENT,
  // owner ruling 2026-12-10). The selection is
  // this panel's alone and is not remembered. On a first run the chat list
  // is hidden too (the sidebar's own hide), with the app rail still showing.
  // The list comes back when this window gains a chat after that, which is the
  // first message of the new chat being sent. Chats that setup itself brought
  // in were already counted, so they do not bring it back early (owner ruling
  // 2026-12-09: hidden until the first message). Run setup again leaves the
  // chat list as it was.
  const setupHandBacks = useFirstRunSetup((state) => state.handBacks)
  const chatCountAtSetupHandBack = useRef<number | null>(null)
  const windowChatCountRef = useRef(windowChatCount)
  windowChatCountRef.current = windowChatCount
  // Read through a ref, so the hand-back runs once for each time that setup
  // ends rather than again whenever the opener's identity changes.
  const showNewChatPanelRef = useRef(showNewChatPanel)
  showNewChatPanelRef.current = showNewChatPanel
  useEffect(() => {
    if (setupHandBacks === 0) return
    if (useFirstRunSetup.getState().firstRun) {
      chatCountAtSetupHandBack.current = windowChatCountRef.current
      setSidebarCollapsed(true)
    }
    startAnotherNewChatDraft(workspaceWindowId)
    setNewChatDraftGeneration((generation) => generation + 1)
    showNewChatPanelRef.current(
      useWorkspaceStore.getState().appSettings.recentWorkspaceFolders[0],
      null,
      AFTER_SETUP_NEW_CHAT_AGENT,
    )
  }, [setupHandBacks, setSidebarCollapsed, workspaceWindowId])
  useEffect(() => {
    const before = chatCountAtSetupHandBack.current
    if (before === null || windowChatCount <= before) return
    chatCountAtSetupHandBack.current = null
    setSidebarCollapsed(false)
  }, [windowChatCount, setSidebarCollapsed])
  // Closing ON PURPOSE — ×, Escape, or the chat starting — is the one thing
  // besides launch that forgets the draft. Every other way off the door
  // (Back, a sidebar click, a door) only parks it:
  // `setNewChatPanelState(null)` alone.
  // A door making an extension is not the parked draft (its `draftKey` is
  // unset), so closing it, or picking its project, leaves the draft as it was.
  const newChatPanelIsDraftRef = useRef(true)
  newChatPanelIsDraftRef.current = newChatPanelState?.mode !== 'extension'
  const closeNewChatPanel = useCallback(() => {
    setNewChatPanelState(null)
    if (newChatPanelIsDraftRef.current) clearNewChatDraft(workspaceWindowId)
  }, [workspaceWindowId])
  // The project the door is scoped to rides with the draft, so a reopen lands
  // on the project the person last picked — Browse, the selector, or a clone.
  const newChatPanelFolderPath = newChatPanelState?.mode === 'extension' ? undefined : newChatPanelState?.folderPath
  // The scheduled agent the door is editing, as main last listed it. One
  // closed from elsewhere while it is open closes the door with it.
  const editingScheduledAgentId = newChatPanelState?.editingScheduledAgentId ?? null
  const localEditingScheduledAgent = editingScheduledAgentId
    ? (scheduledAgents.find((agent) => agent.id === editingScheduledAgentId) ?? null)
    : null
  useEffect(() => {
    if (editingScheduledAgentId && !localEditingScheduledAgent) setNewChatPanelState(null)
  }, [editingScheduledAgentId, localEditingScheduledAgent])
  // A paired machine's, as that machine last said it is. One closed there
  // closes the door too; a machine not answering just now leaves it open on
  // what it last said.
  const editingRemote = newChatPanelState?.editingRemoteScheduledAgent ?? null
  const editingRemoteRef = useMemo(
    () => (editingRemote ? { route: editingRemote.route, id: editingRemote.agent.id } : null),
    [editingRemote],
  )
  const remoteEditingRead = useRemoteScheduledAgent(editingRemoteRef)
  // The one the door is editing, whichever machine it runs on, drawn selected.
  const openScheduledAgent = useMemo<ScheduledAgentRef | null>(
    () => (editingScheduledAgentId ? { route: null, id: editingScheduledAgentId } : editingRemoteRef),
    [editingScheduledAgentId, editingRemoteRef],
  )
  const remoteEditingGone = editingRemoteRef !== null && remoteEditingRead.machine !== null && !remoteEditingRead.agent
  useEffect(() => {
    if (remoteEditingGone) setNewChatPanelState(null)
  }, [remoteEditingGone])
  const editingScheduledAgent =
    localEditingScheduledAgent ?? (editingRemote ? (remoteEditingRead.agent ?? editingRemote.agent) : null)
  const editingScheduledAgentRemote = useMemo(
    () =>
      editingRemote
        ? {
            route: editingRemote.route,
            connectionId: editingRemote.connectionId,
            machineName: editingRemote.machineName,
            pausedAll: remoteEditingRead.machine?.pausedAll ?? null,
          }
        : null,
    [editingRemote, remoteEditingRead.machine?.pausedAll],
  )

  // The static New chat box this window booted with (public/boot-composer.js)
  // is taken over by the door's composer as it mounts. Until then it stands
  // while New chat is still what this window opens on; if that stops being
  // so — a chat shows, a door opens, the CLI probe settles on something else —
  // it goes, and whatever was typed into it is parked as the New chat draft,
  // where the next New chat picks it up. Waiting is bounded: a probe that never
  // settles holds the auto-open indefinitely, and the box must not stand over
  // the empty stage, and its own New chat button, for that long.
  const [bootComposerWaitOver, setBootComposerWaitOver] = useState(false)
  useEffect(() => {
    if (!bootComposerLive()) return
    const timer = window.setTimeout(() => setBootComposerWaitOver(true), BOOT_COMPOSER_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [])
  const newChatDoorTakesBootComposer =
    newChatPanelState !== null &&
    (newChatPanelState.mode ?? 'chat') === 'chat' &&
    !newChatPanelState.connector &&
    !newChatPanelState.forcedSelection &&
    !editingScheduledAgent &&
    windowChatCount === 0
  const bootComposerStands =
    windowChatCount === 0 &&
    !activeGlobalSurfaceEntry &&
    (newChatPanelState
      ? newChatDoorTakesBootComposer
      : !bootComposerWaitOver && (cliAvailabilityStatus === 'loading' || autoOpenNewChat))
  useEffect(() => {
    if (bootComposerStands || !bootComposerLive()) return
    const typed = releaseBootComposer()
    if (typed) writeNewChatDraft(workspaceWindowId, { prompt: typed })
  }, [bootComposerStands, workspaceWindowId])
  // Its recent runs, which the editor lists: the chats in this window's list
  // that carry its id, each with the activity its sidebar row shows.
  const editingScheduledAgentRuns = useMemo(
    () =>
      editingScheduledAgentId
        ? scheduledAgentRuns(visibleWorkspaces, editingScheduledAgentId, activityByWorkspaceId)
        : [],
    [editingScheduledAgentId, visibleWorkspaces, activityByWorkspaceId],
  )
  useEffect(() => {
    if (newChatPanelFolderPath === undefined) return
    writeNewChatDraft(workspaceWindowId, { folderPath: newChatPanelFolderPath })
  }, [newChatPanelFolderPath, workspaceWindowId])

  // The Extensions door's host-action seam: the door is a
  // zero-prop registered surface, so the shell's two routes are
  // registered into the extensionsSurfaceHost singleton instead of riding
  // props the way the retired modal's did. Registered once; the delegates read
  // the latest handlers through a render-refreshed ref so they never go stale.
  const extensionsHostRef = useRef<ExtensionsSurfaceHostPorts | null>(null)
  extensionsHostRef.current = {
    onLaunchConnector: (connector) => {
      // "New chat" on a connector opens the composer with it already attached,
      // rather than auto-spawning: the user still picks the agent, CLI, and
      // model. openNewChatPanel closes the door itself (the door's own contract).
      openNewChatPanel(undefined, connector)
    },
    onUseSkillInNewAgent: (skill) => {
      // "Use in agent → New agent…" on an installed skill row: an agent on the
      // remembered default CLI, with the skill ensure-installed and its
      // invocation prefilled. addNewCliAgent targets the active workspace's
      // layout, so the hosting surface — the Plugins modal, or a door in the
      // no-host fallback — must close first or the new tab lands behind it.
      closeGlobalSurface()
      closeModalSurface()
      void addNewCliAgent(resolveTemplateAgentCli(null, lastSelectedCli, agentCliCatalog), [skill])
    },
  }
  useEffect(() => {
    setExtensionsSurfaceHost({
      onLaunchConnector: (connector) => extensionsHostRef.current?.onLaunchConnector(connector),
      onUseSkillInNewAgent: (skill) => extensionsHostRef.current?.onUseSkillInNewAgent(skill),
    })
    return () => setExtensionsSurfaceHost(null)
  }, [])

  // "Build your own extension" (the Extensions home's plate, the palette) is
  // the New chat door in extension mode: the same machine, project, engine and
  // composer, with an Extension tag, a name chip, and ideas
  // for cards. Never through the parked chat draft, which is the person's next
  // chat and not this (see `draftKey` below).
  const openBuildExtensionDoor = useStableCallback(() => {
    showNewChatPanel()
    setNewChatPanelState((prev) =>
      prev ? { ...prev, mode: 'extension', editingScheduledAgentId: null, editingRemoteScheduledAgent: null } : prev,
    )
  })
  useEffect(() => {
    setBuildExtensionOpener(openBuildExtensionDoor)
    return () => setBuildExtensionOpener(null)
  }, [openBuildExtensionDoor])

  // A module's `openChat` (RendererHost): a chat agent it owns, seeded into a
  // workspace that is already open and brought to the front, the prompt left
  // as a draft unless the module asked to send it. Registered while this shell
  // is mounted — until then `openChat` answers `unavailable`, and
  // `supports('chat.open')` says so. Everything is read at call time, so the
  // opener is made once.
  // A view waiting on a machine that had not said its id is placed at its
  // address once the environment list names it (`chatViewPlacement.ts`).
  useEffect(() => followChatViewPlacement(), [])
  useEffect(() => followForgottenEnvironments(), [])

  useEffect(() => {
    setWorkspaceChatOpener(
      createWorkspaceChatOpener({
        getWorkspace: (workspaceId) =>
          useWorkspaceStore.getState().workspaces.find((workspace) => workspace.id === workspaceId) ?? null,
        lastSelectedCli: () => useWorkspaceStore.getState().appSettings.lastSelectedCli,
        permissionPresetFor: (cli) =>
          resolveCliPermissionPreset(
            cli,
            useWorkspaceStore.getState().appSettings.lastAgentSpawnPermissionPreset ??
              DEFAULT_AGENT_SPAWN_PERMISSION_PRESET,
          ),
        permissionModeFor: (cli) => cliPermissionModeLaunch(cli).permissionMode,
        newAgentId: (providerId) => `conversation-${providerId}-${newAgentIdSuffix()}`,
        pickName: pickRandomAgentName,
        writeAgent: (workspaceId, agentId, patch) =>
          useWorkspaceStore.getState().updateAgent(workspaceId, agentId, patch),
        putDraft: (workspaceId, agentId, draft) => {
          const chat = layerChatAddress(workspaceId)
          if (chat)
            composerDraftStore()
              .getState()
              .put(chat, agentId, { ...draft, mentions: [] })
        },
        ensureSkills: (workspaceRoot, skillIds) => {
          for (const id of skillIds) void ensureSkillForAgent({ workspaceRoot, skill: { id } })
        },
        reveal: (workspaceId, agentId, name) => {
          revealAgentTerminalTab({ workspaceId, agentId, name })
        },
      }),
    )
    return () => setWorkspaceChatOpener(null)
  }, [])

  // The terminal pane's star: "find a skill or plugin, for THIS agent". The
  // palette's open state has to live here — the shortcuts that raise it fire
  // while it is unmounted — and the pane is eight components down, so the
  // request arrives as an event rather than as a prop threaded through every
  // pane between them (components/palette/paletteOpenRequest.ts).
  useEffect(
    () =>
      subscribePaletteOpenRequest((request) => {
        setPaletteScope(request.scope ?? 'all')
        setPaletteTarget(request.target ?? null)
        setShowPalette(true)
        setAccountOpen(false)
        setViewMenuOpen(false)
      }),
    [],
  )

  // The panel's project chip: one row per project open here, never a chat's
  // worktree folder (`newChatProjectOptionsOf`). Browse admits a folder the
  // studio doesn't know.
  // The projects of the chats in this computer's WSL distributions are among
  // them, read from those machines' lists as New chat opens.
  const newChatProjectOptions = useMemo(
    () =>
      newChatProjectOptionsOf(workspaces, newChatPanelOpen ? environmentChatsNow(useWorkspaceStore.getState()) : []),
    [workspaces, newChatPanelOpen],
  )
  const selectNewChatProject = (path: string) => {
    setNewChatPanelState((prev) => (prev ? { ...prev, folderPath: path, folderLabel: newChatFolderLabel(path) } : prev))
    rescopeOpenDraft(path)
  }
  // The parked draft is scoped to the project the person picks, not only the
  // one the door opened on: the sidebar's Drafts row names it, and read "No
  // project" beside a composer showing the chosen one. Only while the door is
  // showing the draft (not a scheduled agent being edited, not an extension).
  const rescopeOpenDraft = (path: string) => {
    const open = newChatPanelState
    if (!open || open.mode === 'extension' || open.editingScheduledAgentId || open.editingRemoteScheduledAgent) return
    rescopeNewChatDraft(workspaceWindowId, path)
  }
  // "No project": main makes the root the chats without one live under, and
  // the door scopes to it. Each chat started there gets its own folder in it
  // when it starts (`makeProjectlessFolder` below), not now — a door left
  // without sending makes nothing.
  const projectlessChatsRoot = async (): Promise<string | null> => {
    try {
      return await workspaceSyncApi.projectlessChatsRoot()
    } catch (caught) {
      showToast({
        tone: 'error',
        title: appCopy.workspace.workspaceManager.couldNotStartWithoutA,
        description: caught instanceof Error ? caught.message : String(caught),
      })
      return null
    }
  }
  const selectNewChatWithoutProject = async () => {
    const root = await projectlessChatsRoot()
    if (root) selectNewChatProject(root)
  }
  const openNewChatWithoutProject = useStableCallback(async () => {
    const root = await projectlessChatsRoot()
    if (root) openNewChatPanel(root)
  })
  // The folder picker opens where the machine the door stands on keeps its
  // files: a WSL machine's own (`\\wsl.localhost\<distro>\home\…`, as its
  // Studio says), this machine's usual place otherwise.
  const browseNewChatProject = async (hostId?: ExecutionHostId | null) => {
    let defaultPath: string | undefined
    if (isWslHostId(hostId)) defaultPath = (await hostsApi.hostsHome(hostId).catch(() => null)) ?? undefined
    const dir = await window.api.openDir(defaultPath ? { defaultPath } : undefined)
    if (!dir) return
    // A folder opened here is a project from now on, as a clone is.
    useWorkspaceStore.getState().rememberProjectFolder(workspaceProjectRootOf({ folderPath: dir }) ?? dir, hostId)
    setNewChatPanelState((prev) => (prev ? { ...prev, folderPath: dir, folderLabel: newChatFolderLabel(dir) } : prev))
    rescopeOpenDraft(dir)
  }
  // The New-chat selector's Import-from-Git clone lives HERE, not in the
  // selector: a clone that
  // finishes after the selector closed used to call `onSelect` into an
  // unmounted panel and the project was never adopted. The host outlives the
  // popover, so success always lands — the panel is reopened on that project
  // if it was closed meanwhile — and the toast names what arrived.
  const cloneNewChatProject = useCallback(async (input: RepositoryCloneInput): Promise<RepositoryCloneResult> => {
    const cloned = await gitApi.cloneRepository(input).catch((caught: unknown): RepositoryCloneResult => ({
      ok: false,
      message: caught instanceof Error ? caught.message : appCopy.workspace.workspaceManager.couldNotCloneTheRepository,
    }))
    if (!cloned.ok) return cloned
    // The clone is a project from now on, whether or not a chat is started in
    // it: New chat lists it the next time it opens.
    useWorkspaceStore.getState().rememberProjectFolder(cloned.path)
    setNewChatPanelState((prev) =>
      prev
        ? { ...prev, folderPath: cloned.path, folderLabel: newChatFolderLabel(cloned.path) }
        : {
            folderPath: cloned.path,
            folderLabel: newChatFolderLabel(cloned.path),
            connector: null,
            forcedSelection: null,
          },
    )
    showToast({
      tone: 'good',
      title: appCopy.workspace.workspaceManager.cloned(newChatFolderLabel(cloned.path)),
      description: appCopy.workspace.workspaceManager.selectedInNewChat(cloned.path),
    })
    return { ok: true, path: cloned.path }
  }, [])
  // Switching workspaces parks the pre-creation panel: the user has moved on,
  // and the panel would otherwise sit over the newly revealed workspace. The
  // draft stays parked — Forward, or the next New chat, resumes it. A window
  // that had no workspace and gains one did not switch away from anything: a
  // scheduled run landing in an empty window must not close the editor the
  // person is using, and a workspace they pick themselves parks the panel on
  // its own (`sidebarSelectWorkspace`), as a chat started here closes it.
  const previousWindowActiveWorkspaceIdRef = useRef(windowActiveWorkspaceId)
  useEffect(() => {
    const previous = previousWindowActiveWorkspaceIdRef.current
    previousWindowActiveWorkspaceIdRef.current = windowActiveWorkspaceId
    if (previous === null && windowActiveWorkspaceId !== null) return
    setNewChatPanelState(null)
  }, [windowActiveWorkspaceId])
  // So does opening a door. Left mounted under the door's inert canvas the
  // panel kept its window-level Escape listener, and Escape meant to leave the
  // door closed the panel ON PURPOSE instead — draft gone, door still up.
  // Parked, it comes back through history (Back from the door lands on it).
  useEffect(() => {
    if (activeGlobalSurfaceEntry) setNewChatPanelState(null)
  }, [activeGlobalSurfaceEntry])
  // Map the composer's confirm to the existing new-chat spawn handlers (which
  // persist lastNewChatAgent and seed the solo workspace), then close the panel.
  // `folderPathOverride` is the project the door's own selector picked;
  // omitting it falls back to the panel's scope.
  // One confirm at a time: minting a worktree takes real seconds on a large
  // repo (copyIncludedFiles), and a second Enter during that window used to
  // mint a second worktree and a second chat.
  const newChatConfirmInFlight = useRef(false)
  // Answers the chat it created, or null when it created none: a confirm
  // already running, a worktree or an extension project that could not be
  // made (each says why).
  const confirmNewChat = async (
    confirm: NewChatDoorConfirm,
    folderPathOverride?: string | null,
    startupPrompt?: string,
    extension?: NewChatExtension,
    // A chat's staged images, sent as images with `startupPrompt`.
    startupImages?: string[],
    // A chat's files attached by path, sent as its first message's `files`.
    startupFiles?: string[],
    // ⌘⏎: the chat starts out of sight and New chat stays up for the next one.
    background?: boolean,
  ): Promise<WorkspaceId | null> => {
    if (newChatConfirmInFlight.current) return null
    newChatConfirmInFlight.current = true
    try {
      return await confirmNewChatNow(
        confirm,
        folderPathOverride,
        startupPrompt,
        extension,
        startupImages,
        startupFiles,
        background,
      )
    } finally {
      newChatConfirmInFlight.current = false
    }
  }
  const confirmNewChatNow = async (
    confirm: NewChatDoorConfirm,
    folderPathOverride?: string | null,
    startupPrompt?: string,
    extension?: NewChatExtension,
    startupImages?: string[],
    startupFiles?: string[],
    background?: boolean,
  ): Promise<WorkspaceId | null> => {
    const scopedFolder = folderPathOverride !== undefined ? folderPathOverride : (newChatPanelState?.folderPath ?? null)
    // The machine the door's dropdown stands on, and the layout template it
    // picked, ride every creation below (they all end in
    // createSoloChatWorkspace), then let go.
    newChatHostRef.current = confirm.hostId ?? null
    newChatLayoutTemplateRef.current = confirm.layoutTemplateId ?? null
    try {
      return await confirmNewChatOnHost(
        confirm,
        scopedFolder,
        startupPrompt,
        extension,
        startupImages,
        startupFiles,
        background,
      )
    } finally {
      newChatHostRef.current = null
      newChatLayoutTemplateRef.current = null
    }
  }
  const confirmNewChatOnHost = async (
    confirm: NewChatDoorConfirm,
    scopedFolder: string | null,
    startupPrompt?: string,
    extension?: NewChatExtension,
    startupImages?: string[],
    startupFiles?: string[],
    background?: boolean,
  ): Promise<WorkspaceId | null> =>
    confirmNewChatWith(
      {
        makeExtension: async ({ id, folder }, prompt) => {
          const made = await extensionsApi
            .extensionScaffoldCreate({
              id,
              ...(folder ? { folder } : {}),
              ideaMarkdown: extensionBriefMarkdown(id, prompt),
            })
            .catch((caught: unknown) => ({
              ok: false as const,
              message:
                caught instanceof Error ? caught.message : appCopy.workspace.workspaceManager.theProjectCouldNotBe,
            }))
          if (made.ok) return made.folder
          showToast({
            tone: 'error',
            title: appCopy.workspace.workspaceManager.wasNotCreated(id),
            description: made.message,
          })
          return null
        },
        // The one New chat made while the person typed, when it can be taken.
        makeWorktree: (folder, name) => obtainNewChatWorktree(folder, name, newChatHostRef.current),
        takeReadyWorktree: (folder, name) => takeReadyNewChatWorktree(folder, name, newChatHostRef.current),
        makeProjectlessFolder: async (prompt) => {
          try {
            return await workspaceSyncApi.createProjectlessChatFolder(prompt)
          } catch (caught) {
            showToast({
              tone: 'error',
              title: appCopy.workspace.workspaceManager.theChatWasNotStarted,
              description:
                caught instanceof Error ? caught.message : appCopy.workspace.workspaceManager.itsFolderCouldNotBe,
            })
            return null
          }
        },
        startTerminal: pickNewChatTerminal,
        startGeneral: (general, folderPath, prompt, worktree, inBackground) =>
          pickNewChatGeneral(
            general.cli,
            folderPath,
            general.skills,
            prompt,
            worktree,
            general.model,
            general.reasoning,
            inBackground,
          ),
        startConversation: (conversation, folderPath, prompt, worktree, images, files, inBackground, pending) => {
          setLastNewChatAgent({ kind: 'conversation' })
          const workspaceId = openConversationInNewChat(
            folderPath,
            conversation,
            prompt,
            worktree,
            images,
            files,
            inBackground,
            pending,
          )
          const made = useWorkspaceStore.getState().workspaces.find((workspace) => workspace.id === workspaceId)
          newChatAgentMade(Object.keys(made?.agents ?? {})[0])
          return workspaceId
        },
        prepareWorktree: (workspaceId) => void prepareNewChatWorktree(workspaceId),
        titleFromPrompt: (workspaceId, prompt) =>
          void generatedWorkspaceTitleRequester().titleFromPrompt(workspaceId, prompt),
        recordProjectUse: (folder) => {
          recordProjectUse(folder)
          // Last opened on the machine that New chat stood on.
          if (newChatHostRef.current) useWorkspaceStore.getState().rememberProjectFolder(folder, newChatHostRef.current)
        },
        closePanel: closeNewChatPanel,
        refuseElsewhere: (folder) =>
          showToast({
            tone: 'error',
            title: appCopy.workspace.workspaceManager.chatNotStarted,
            description: isPairedPath(folder)
              ? appCopy.workspace.workspaceManager.thatFolderIsOnAPairedComputer
              : appCopy.workspace.workspaceManager.thatFolderIsOnAnSshMachine,
          }),
        refuseDogFolder: () =>
          showToast({
            tone: 'error',
            title: appCopy.workspace.workspaceManager.chatNotStarted,
            description: appCopy.workspace.workspaceManager.thatFolderIsWhereDogWorks,
          }),
      },
      {
        confirm,
        scopedFolder,
        startupPrompt,
        extension,
        startupImages,
        startupFiles,
        background,
        hostId: newChatHostRef.current,
      },
    )

  // ⌘⏎ from New chat started `workspaceId` out of sight (or did not, and has
  // said why): the toast is the way to it for the person who wants to look
  // after all, as a click on its row would be. Answers whether a chat was
  // created, so the panel can hand the prompt back when none was.
  const reportStartedInBackground = (workspaceId: WorkspaceId | null): boolean => {
    if (!workspaceId) return false
    const name = useWorkspaceStore.getState().workspaces.find((workspace) => workspace.id === workspaceId)?.name
    // One toast for the latest start: the next ⌘⏎ replaces it in place.
    showToast({
      id: NEW_CHAT_STARTED_TOAST_ID,
      tone: 'good',
      title: appCopy.workspace.workspaceManager.startedInTheBackground,
      ...(name ? { description: name } : {}),
      actions: [
        {
          id: 'open',
          label: appCopy.workspace.workspaceManager.open,
          primary: true,
          run: () => {
            useToastStore.getState().dismissToast(NEW_CHAT_STARTED_TOAST_ID)
            sidebarSelectWorkspace(workspaceId)
          },
        },
      ],
    })
    return true
  }

  // Move to New Window for a chat held by its address: the registry opens it
  // in a window made for it, and when that window cannot be made, the chat
  // goes back to this one, behind `sourceActive`, which comes forward again.
  // The row menu and the chat's tab menu both move a chat this way.
  const moveChatViewToNewWindow = useCallback(
    (
      chat: Pick<ChatView, 'chatId' | 'route' | 'environmentId'>,
      sourceActive: ChatViewKey | null | undefined,
      asked?: { agentId: string; name: string },
    ): Promise<string | null> =>
      openChatInNewWindow(chat, {
        sourceWindowId: workspaceWindowId,
        primaryWindowId: primaryWorkspaceWindowId || PRIMARY_WORKSPACE_WINDOW_ID,
        windowKnown: (id) => useWorkspaceStore.getState().workspaceWindows.some((windowState) => windowState.id === id),
        holdSourceOpen: holdWindowOpenWhile,
        newWindowId: `workspace-${nanoid(10)}`,
        ...(asked ? { revealAgent: asked } : {}),
        registerWindow: (id) => registerWorkspaceWindow(id, 'detached'),
        openChatInWindow: (id, target, opened) => useWorkspaceStore.getState().openChatInWindow(id, target, opened),
        createWindow: (id) => window.api.createWorkspaceWindow({ windowId: id }),
        restoreSourceActive: () => {
          const restored = layerIdOfChat(useWorkspaceStore.getState(), sourceActive)
          if (restored) setActiveWorkspaceForWindow(workspaceWindowId, restored)
        },
        reportFailure: (message) => {
          publishDiagnosticSync({
            level: 'error',
            source: 'workspace',
            title: appCopy.workspace.workspaceManager.moveToNewWindowFailed,
            message,
          })
        },
      }),
    [primaryWorkspaceWindowId, registerWorkspaceWindow, setActiveWorkspaceForWindow, workspaceWindowId],
  )

  // A chat on another environment, opened from its row by its address
  // (`chat_view.open`): the registry opens its view in this window, or in the
  // window `place` names (the row menu's Move to New Window or Move to Main
  // Window), whether or not a record here stands for it. Its tabs are its
  // agents (`WorkspaceLayout`); the agent asked for is brought to the front
  // once the view is there. Answers the layer the chat is in now or will be
  // (`layerIdOfChatView`), and when the view has landed, whether it did.
  const openEnvironmentChatAt = useCallback(
    (
      spec: RemoteSessionOpenSpec,
      place?: RemoteWindowPlace,
      options: { revealAgent?: boolean; replacesStarting?: boolean } = {},
    ): { layerId: string; landed: Promise<boolean> } => {
      wakeOnOpening(spec)
      if (!place) setNewChatPanelState(null)
      // The chat that a starting one became keeps the starting pane up until it has landed.
      if (!place && !options.replacesStarting) setStartingInFront(null)
      const chat = { chatId: spec.chatId, route: spec.route, environmentId: spec.environmentId }
      const state = useWorkspaceStore.getState()
      const found = chatViewToOpen(state, chat, windowAddressing(state))
      const layerId =
        layerIdOfChatView(
          state,
          state.chatViews.find((view) => view.key === found.key),
        ) ??
        layerIdOfChatView({ ...state, chatViews: [...state.chatViews, found] }, found) ??
        found.key
      const held = state.chatViews.find((view) => view.key === found.key)
      const holder = held
        ? state.workspaceWindows.find((windowState) => windowState.chats.includes(held.key))
        : undefined
      // Already in this window: brought to the front here, as a click on any row is, with no round trip.
      if (!place && holder?.id === workspaceWindowId) {
        setActiveWorkspaceForWindow(workspaceWindowId, layerId)
        // A chat laid out already keeps its tabs as left; only an agent asked for comes forward.
        if (options.revealAgent && spec.agent && spec.agentAsked)
          revealAgentTabOnMount(layerId, spec.agent.agentId, spec.agent.title, held?.key)
        return { layerId, landed: Promise.resolve(true) }
      }
      // The agent asked for comes forward in the window the chat opens in, which
      // may be another renderer's: it travels with the open (`revealAgent`).
      const asked =
        options.revealAgent && spec.agent && (spec.agentAsked || !held)
          ? { agentId: spec.agent.agentId, name: spec.agent.title }
          : undefined
      const open = async (): Promise<boolean> => {
        const windowId =
          place === 'main-window' ? primaryWorkspaceWindowId || PRIMARY_WORKSPACE_WINDOW_ID : workspaceWindowId
        const sourceActive = state.workspaceWindows.find(
          (windowState) => windowState.id === workspaceWindowId,
        )?.activeChat
        const opening =
          place === 'new-window'
            ? moveChatViewToNewWindow(chat, sourceActive, asked)
            : useWorkspaceStore.getState().openChatInWindow(windowId, chat, asked ? { revealAgent: asked } : {})
        const landed = await opening
        return landed !== null
      }
      return { layerId, landed: open() }
    },
    [
      moveChatViewToNewWindow,
      primaryWorkspaceWindowId,
      setActiveWorkspaceForWindow,
      setNewChatPanelState,
      workspaceWindowId,
    ],
  )
  const openRemoteSession = useCallback(
    (spec: RemoteSessionOpenSpec, place?: RemoteWindowPlace): string | null => {
      // A chat still starting has no pane over there to open yet: its row brings back what was sent.
      const starting = startingEnvironmentChat(spec.route, spec.chatId)
      if (starting) {
        if (place) return null
        setNewChatPanelState(null)
        closeGlobalSurface()
        setStartingInFront({
          route: starting.route,
          commandId: starting.chatId,
          since: starting.sentAt ?? starting.createdAt,
          message: starting.starting,
        })
        return null
      }
      const { layerId, landed } = openEnvironmentChatAt(spec, place, { revealAgent: true })
      void landed
      return layerId
    },
    [openEnvironmentChatAt, closeGlobalSurface],
  )
  // Every other machine's chats as the sidebar draws them, for the commands
  // that go from chat to chat. Kept in a ref: a list that moves on another
  // machine is read when a command runs, and re-renders nothing here.
  const environmentChatsRef = useRef<readonly RemoteConversation[]>([])
  const noteEnvironmentChats = useStableCallback((chats: readonly RemoteConversation[]) => {
    environmentChatsRef.current = chats
    workingChatsReport.chats(chats)
  })
  useEffect(() => watchResidentDesktops(workingChatsReport.residents), [])
  const railChatsNow = useStableCallback(() => railChats(railWorkspaces, environmentChatsRef.current, Date.now()))
  // One chat of the sidebar brought to the front, whichever machine it is on, as a click on its row opens it.
  const openRailChat = useStableCallback((chat: RailChat) => {
    if (chat.conversation) openRemoteSession(openSpecOfConversation(chat.conversation))
    else setActiveWorkspaceForWindow(workspaceWindowId, chat.key)
  })
  // Settings ▸ Settled chats' Open on another environment's chat: Settings
  // has no path to this opener, so it asks by a window event.
  useEffect(() => subscribeEnvironmentChatOpenRequest((spec) => void openRemoteSession(spec)), [openRemoteSession])

  // A chat agent started on another environment (`environmentNewChat.ts`):
  // its row and a pane with its message are drawn at once, and the chat takes
  // their place when that machine answers.
  const confirmEnvironmentNewChat = useCallback(
    (launch: RemoteNewChatLaunch): Promise<void> =>
      startEnvironmentNewChat(launch, {
        draftKey: workspaceWindowId,
        create: createEnvironmentChat,
        closeNewChat: closeNewChatPanel,
        showStarting: (starting) => {
          startingElsewhereChunk.preload()
          setStartingInFront(starting)
        },
        letStartingGo: (commandId) =>
          setStartingInFront((current) => (current?.commandId === commandId ? null : current)),
        startingInFront: (commandId) => startingInFrontRef.current?.commandId === commandId,
        startingShown: (commandId) => startingShownRef.current?.commandId === commandId,
        reopenNewChat: (draftId, remoteProject) => {
          if (draftId && resumeNewChatDraft(workspaceWindowId, draftId))
            setNewChatDraftGeneration((generation) => generation + 1)
          showNewChatPanel()
          if (remoteProject) setNewChatPanelState((prev) => (prev ? { ...prev, remoteProject } : prev))
        },
        openChat: (spec, { replacesStarting }) =>
          openEnvironmentChatAt(spec, undefined, { revealAgent: true, replacesStarting }),
        toast: showToast,
        rememberProject: (folder, hostId) => {
          const project = workspaceProjectRootOf({ folderPath: folder }) ?? folder
          useWorkspaceStore.getState().rememberProjectFolder(project, hostId)
          recordProjectUse(project)
        },
        rememberLayout: rememberLaunchedLayout,
      }),
    [closeNewChatPanel, openEnvironmentChatAt, recordProjectUse, showNewChatPanel, workspaceWindowId],
  )

  // Optional workspaceId targets a single workspace's panel. The mode-scoped
  // panels ignore it, but the Git panel (which can be mounted in several
  // background workspaces at once) uses it so a destructive command like commit
  // only runs in the active workspace's repo, never a stale background one.
  const dispatchPanelCommand = useCallback((id: string, workspaceId?: string) => {
    dispatchPanelCommandEvent(id, workspaceId)
  }, [])

  const runCommand = useCallback(
    (commandId: string): boolean => {
      if (commandId === 'app.settings.open') {
        openSettings(false)
        return true
      }
      if (commandId === 'app.theme.open') {
        // The theme picker is the first thing on the appearance page.
        openSettings(false, 'appearance')
        return true
      }
      if (commandId === 'app.theme.cycle') {
        const { appSettings, setAppearanceTheme } = useWorkspaceStore.getState()
        setAppearanceTheme(nextThemeInCycle(appSettings.appearance))
        return true
      }
      if (commandId === 'app.updates.check') {
        // Updates folded into the General tab; land there and run the check.
        openSettings(true, 'general')
        return true
      }
      // ⌘K, Shift Shift, ⌘P and ⌘⇧F raise the same overlay and dismiss the
      // same competing surfaces; they differ only in the scope it opens
      // filtered to (and, for the first two, not even that — they are separate
      // commands so they are separately rebindable). Sharing the branch is what
      // keeps them from drifting into slightly different "open the palette"
      // behaviours.
      const raisedScope = paletteScopeForCommand(commandId)
      if (raisedScope) {
        setPaletteScope(raisedScope)
        // A keyboard-raised palette belongs to no pane: whatever the star last
        // aimed it at must not silently steer this one.
        setPaletteTarget(null)
        setShowPalette(true)
        setAccountOpen(false)
        setViewMenuOpen(false)
        return true
      }
      if (commandId === 'diagnostics.open') {
        setDiagnosticsOpen(true)
        return true
      }
      if (commandId === 'usage.show') {
        openGlobalSurface(USAGE_SURFACE_ID)
        return true
      }
      if (commandId === 'usage.limits.show') {
        setUsageLimitsOpen(true)
        return true
      }
      if (commandId === 'chat.new' || commandId === 'chat.newConversation' || commandId === 'chat.newTerminalAgent') {
        openNewChatPanel(
          undefined,
          null,
          commandId === 'chat.newConversation'
            ? { kind: 'conversation' }
            : commandId === 'chat.newTerminalAgent'
              ? { kind: 'general' }
              : null,
        )
        return true
      }
      if (commandId === 'chat.newWithoutWorktree') {
        // New chat as ⌘N opens it, then with its worktree chip off. The door
        // remounts on the change, so the chip starts off rather than turning.
        openNewChatPanel()
        setNewChatPanelState((state) => (state ? { ...state, worktreeOff: true } : state))
        return true
      }
      if (commandId === 'chat.newWithoutProject') {
        void openNewChatWithoutProject()
        return true
      }
      if (commandId === 'chat.undo') return undoNewest()
      if (commandId === 'focus.area.next' || commandId === 'focus.area.previous') {
        moveFocusToAdjacentArea(commandId === 'focus.area.next' ? 1 : -1)
        // Taken even where no other area is shown, so the press goes nowhere else.
        return true
      }
      if (commandId === 'workspace.sidebar.toggle') {
        // Collapsing snaps (the rail is display:none, not a narrowed width), so
        // the terminals beside it fit once at the new size straight away. A
        // width that does glide is caught by its own transition events
        // (utils/layoutTransition.ts).
        if (narrowViewportRef.current) setNarrowSidebarShown((shown) => !shown)
        else if (!settingsOverlayOpen) setSidebarCollapsed(!sidebarCollapsed)
        return true
      }
      if (commandId === 'chat.settle' || commandId === 'chat.star' || commandId === 'chat.regenerateTitle') {
        // The chat on screen, which the sidebar settles or renames the way its
        // row would: it owns the hand-off to the next chat and the remote ask.
        if (!windowActiveWorkspaceId || newChatPanelOpen || activeGlobalSurface) return false
        dispatchPanelCommand(commandId, windowActiveWorkspaceId)
        return true
      }
      if (commandId === 'workspace.history.back' || commandId === 'workspace.history.forward') {
        // History semantics (the location I was just in), not sidebar order —
        // sidebar-order cycling stays on workspace.switch.next/previous. The
        // location already showing is skipped by the step itself; so are
        // entries pointing at closed workspaces, workspaces routed to another
        // window, or a door whose module was disabled.
        const entry = stepNavigation(commandId === 'workspace.history.back' ? -1 : 1, (candidate) => {
          if (candidate.kind === 'surface') {
            // The door's module must still be enabled and the surface
            // registered — "mirrors the mount" meaning the mount's OWN
            // resolution, not the registry alone: the Extensions page is core
            // and resolves from the app (CORE_EXTENSIONS_PAGE_SURFACE), so a
            // registry-only predicate found nothing and Back/Forward stepped
            // straight past the one door the rail's own glyph opens.
            return surfaceEntryReachable(
              candidate.id,
              (id) => getRendererHost().getGlobalSurface(id),
              (moduleId) => selectModuleEnabled(moduleEnablement, moduleId),
            )
          }
          // The New chat door is a place:
          // reachable while it is not the one showing AND something is parked
          // there — after × or a launch there is nothing to return to, and an
          // empty New chat is not a place worth a Back. It needs no workspace;
          // it opens over the empty stage too.
          if (candidate.kind === 'new-chat') {
            return !newChatPanelOpen && newChatDraftHasContent(readNewChatDraft(workspaceWindowId))
          }
          // Assignment, not rail membership: history holds places the operator
          // actually visited, and a rail-hidden workspace (the automations
          // host) is reached by explicit activation. Gating on the rail would
          // let Back reach its terminals but never Forward.
          return visibleWorkspaceIdSet.has(candidate.id)
        })
        if (!entry) return false
        // The page and the sidebar beside it, together.
        showNavLocation(entry, {
          windowId: workspaceWindowId,
          // Back to New chat is back to the draft that was left there.
          openNewChat: () => showNewChatPanel(),
          parkNewChat: () => setNewChatPanelState(null),
        })
        return true
      }
      if (commandId === 'chat.nextWaiting') {
        // The chat on screen, or none while New chat or a door covers it.
        const onScreen = newChatPanelOpen || activeGlobalSurface ? null : windowActiveWorkspaceId
        const waiting = chatsWaitingOnYou({
          chats: railChatsNow(),
          activityByWorkspaceId,
          terminalSessions,
          conversationSessions,
        })
        const nextChat = nextWaitingChat(waiting, onScreen)
        if (!nextChat) {
          showToast({
            tone: 'neutral',
            title:
              waiting.length > 0
                ? appCopy.workspace.workspaceManager.noOtherChatsAreWaiting
                : appCopy.workspace.workspaceManager.noChatsAreWaitingOn,
          })
          return true
        }
        // As a sidebar click on its row: New chat parks, a door gives way.
        setNewChatPanelState(null)
        openRailChat(nextChat)
        return true
      }
      if (commandId === 'workspace.switch.next' || commandId === 'workspace.switch.previous') {
        // The same drawn order the number keys count (`numberedChats.ts`).
        const nextChat = getNextChat(
          numberedChats(drawnSidebarChatKeys(document), railChatsNow(), windowActiveWorkspaceId),
          windowActiveWorkspaceId,
          commandId === 'workspace.switch.previous' ? -1 : 1,
        )
        if (!nextChat) return false
        openRailChat(nextChat)
        return true
      }
      if (commandId.startsWith('workspace.switch.')) {
        // The number keys count the rows the sidebar draws, in the order it
        // draws them (`numberedChats.ts`), not the store's order.
        const workspaceIndex = Number(commandId.slice('workspace.switch.'.length)) - 1
        const chat = numberedChats(drawnSidebarChatKeys(document), railChatsNow())[workspaceIndex]
        if (!chat) return false
        openRailChat(chat)
        return true
      }
      if (
        commandId === 'layout.tab.next' ||
        commandId === 'layout.tab.previous' ||
        commandId === 'terminal.tab.next' ||
        commandId === 'terminal.tab.previous'
      ) {
        const step = commandId === 'layout.tab.previous' || commandId === 'terminal.tab.previous' ? -1 : 1
        if (cycleFocusedControlTabScope(document.activeElement, step)) return true
        if (!windowActiveWorkspaceId) return false
        activateFocusedPaneTabset(windowActiveWorkspaceId)
        return cycleActiveLayoutTab(windowActiveWorkspaceId, step)
      }
      if (commandId === 'layout.tab.close') {
        if (!windowActiveWorkspaceId) return false
        // Primary+W closes the pane's active tab while the pane owns focus; the
        // binding keeps its FlexLayout meaning everywhere else. Read live, not
        // from the render closure: this callback is retained across renders and
        // a stale `paneState` would close (and kill) the wrong tab.
        const pane = chatViewOfWorkspace(useWorkspaceStore.getState(), windowActiveWorkspaceId)?.paneState
        // The keyboard in a tool's layer closes that tool's tab: the layer is
        // drawn over its tab's slot, outside the layout's own tree.
        const focusedTabId = focusedPaneTabId()
        if (focusedTabId) {
          const tab = pane?.tabs.find((candidate) => candidate.id === focusedTabId)
          if (tab) closePaneTabAndItsTerminal(windowActiveWorkspaceId, tab)
          return true
        }
        if (closeActiveToolTab(windowActiveWorkspaceId)) return true
        return closeActiveLayoutTab(windowActiveWorkspaceId, terminalSessions)
      }
      if (commandId === 'layout.tab.reopen') {
        if (!windowActiveWorkspaceId) return false
        return reopenLastClosedTab(windowActiveWorkspaceId)
      }
      if (commandId === 'pane.toggle' && windowActiveWorkspaceId) {
        // Behind New chat or a door there is no chat to stand the card on.
        if (newChatPanelOpen || activeGlobalSurface) return false
        toggleChatCard(windowActiveWorkspaceId)
        return true
      }
      if (commandId === 'pane.maximise') {
        // The strip of the tool in front takes the whole layout, and back. Behind New chat or a door there is none.
        if (!windowActiveWorkspaceId || newChatPanelOpen || activeGlobalSurface) return false
        return maximisePaneTabStrip(windowActiveWorkspaceId)
      }
      if (commandId === 'layout.template.save') {
        // The layout in front; behind New chat or a door there is none to save.
        if (!windowActiveWorkspaceId || newChatPanelOpen || activeGlobalSurface) return false
        void saveLayoutAsTemplate(windowActiveWorkspaceId, dialog)
        return true
      }
      if (commandId === 'pane.browser.toggle') {
        if (!windowActiveWorkspaceId || newChatPanelOpen || activeGlobalSurface) return false
        const store = useWorkspaceStore.getState()
        const pane = chatViewOfWorkspace(store, windowActiveWorkspaceId)?.paneState
        const browserTabs = pane?.tabs.filter((tab) => tab.kind === 'browser') ?? []
        const browser = browserTabs.find((tab) => tab.id === pane?.activeTabId) ?? browserTabs[0]
        // On screen already, it stays: the page is where the person can see it.
        if (browser && !browser.poppedOut && isPaneTabOnScreen(windowActiveWorkspaceId, browser.id)) return true
        if (browser) {
          showPaneTab(windowActiveWorkspaceId, browser.id, { focus: true })
          return true
        }
        // A managed policy that turns the browser off opens none.
        if (!windowPolicyAllows('browser')) return false
        return store.openPaneTab(windowActiveWorkspaceId, { kind: 'browser' }) !== null
      }
      if (commandId === 'pane.add') {
        // The pane on screen; behind New chat or a door there is none.
        if (!windowActiveWorkspaceId || newChatPanelOpen || activeGlobalSurface) return false
        // The "+" of the chat's own strip opens its list, once the strip is
        // out from behind a maximised tool.
        if (!showChatStrip(windowActiveWorkspaceId)) return false
        const workspaceId = windowActiveWorkspaceId
        window.requestAnimationFrame(() =>
          window.requestAnimationFrame(() => dispatchPanelCommand(commandId, workspaceId)),
        )
        return true
      }
      if (commandId === 'panel.files.toggle' && windowActiveWorkspaceId) {
        keepFocusOutOfClosedPane(
          () => togglePaneKind(windowActiveWorkspaceId, 'files'),
          paneOpenOf(windowActiveWorkspaceId),
        )
        return true
      }
      if (commandId === 'panel.editor.toggle' && windowActiveWorkspaceId) {
        toggleEditorTab(windowActiveWorkspaceId, appCopy.workspace.workspaceManager.editor)
        return true
      }
      if (commandId === 'panel.git.toggle' && windowActiveWorkspaceId) {
        keepFocusOutOfClosedPane(
          () => togglePaneKind(windowActiveWorkspaceId, 'git'),
          paneOpenOf(windowActiveWorkspaceId),
        )
        return true
      }
      if (commandId === 'panel.subagents.show' && windowActiveWorkspaceId) {
        if (newChatPanelOpen || activeGlobalSurface) return false
        showChatCard(windowActiveWorkspaceId, 'subagents')
        return true
      }
      if (commandId === 'git.worktrees.open' && windowActiveWorkspaceId) {
        // Worktrees live in the Git panel, so reveal (never toggle) its pane tab
        // via the same route the command palette uses. Sharing the route keeps a
        // bound shortcut and the palette row on the same surface instead of
        // silently no-opping (T8 code-review finding A10).
        openPaneTab(windowActiveWorkspaceId, { kind: 'git' })
        return true
      }
      if (commandId === 'terminal.new' || commandId === 'terminal.newFromTerminal') {
        addNewTerminal()
        return true
      }
      if (commandId === 'terminal.focus' && windowActiveWorkspaceId) {
        // A toggle: from a terminal the keyboard goes back to the chat's
        // composer, and from anywhere else to the chat's terminal.
        if (isTerminalKeyTarget(document.activeElement)) {
          const workspaceId = windowActiveWorkspaceId
          return focusChatComposer(workspaceId, (agentId) => focusAgentTab(workspaceId, agentId))
        }
        // The chat's first shell on its machine, which may have been opened
        // there or from another window: its tab here opens and follows it.
        const session = activeChatShells[0]
        if (!session?.terminalId) {
          // No terminal yet: open one, as the new-terminal key does. A new
          // terminal takes the keyboard as it mounts.
          addNewTerminal()
          return true
        }
        if (
          !focusOrAddTerminalTab(
            windowActiveWorkspaceId,
            session.terminalId,
            appCopy.workspace.workspaceManager.terminal,
          )
        )
          return false
        focusTerminalWhenMounted({ workspaceId: windowActiveWorkspaceId, terminalId: session.terminalId })
        return true
      }
      if (commandId === 'terminal.stop' && windowActiveWorkspaceId) {
        return stopActiveTerminal(windowActiveWorkspaceId, activeChatShells, terminalSessions)
      }
      if (commandId === 'file.open') {
        if (!canOpenAnyFile()) return false
        void openAnyFile({ workspaceId: windowActiveWorkspaceId ?? '' })
        return true
      }
      if (commandId === 'workspace.folder.reveal' || commandId === 'workspace.folder.openInEditor') {
        if (!windowActiveWorkspaceId) return false
        // Routed to the identity cluster's open-in-editor control, which owns the
        // worktree resolution and the failure surface. Handling it here instead
        // would be a second path to the same IPC with its own idea of which
        // folder the workspace is checked out in.
        dispatchPanelCommand(commandId, windowActiveWorkspaceId)
        return true
      }
      if (commandId === 'git.refresh' || commandId === 'git.fetch' || commandId === 'git.commit') {
        if (!windowActiveWorkspaceId) return false
        // Routed to the active workspace's mounted Git panel; availability
        // (gitPanelActive) keeps this reachable only while that panel is open, and
        // the workspace target prevents firing in a background repo.
        dispatchPanelCommand(commandId, windowActiveWorkspaceId)
        return true
      }
      // Module-contributed commands carry their handler callback directly; an
      // exact registry hit wins over the panel-command prefix heuristic below.
      // Enablement is re-checked at dispatch so a stale binding cannot fire a
      // command whose module was just toggled off.
      const moduleCommand = getRendererHost().getModuleCommand(commandId)
      if (moduleCommand) {
        if (!selectModuleEnabled(moduleEnablement, moduleCommand.moduleId)) return false
        // The handler hears the context its availability was judged on: which
        // workspace "this" is, in this window.
        void moduleCommand.run(moduleCommandContext)
        return true
      }
      // Registry-backed panel-event commands: the registry names the event, so
      // the palette and a keybinding reach the same panel listener (a module's
      // ids and the chat view's model-picker toggle alike); module-contributed
      // ids were handled above.
      if (getCommandDefinition(commandId)?.handlerPath.kind === 'panel-event') {
        dispatchPanelCommand(commandId)
        return true
      }
      return false
    },
    [
      openSettings,
      openNewChatPanel,
      showNewChatPanel,
      openNewChatWithoutProject,
      newChatPanelOpen,
      sidebarCollapsed,
      setSidebarCollapsed,
      settingsOverlayOpen,
      windowActiveWorkspaceId,
      activeGlobalSurface,
      openModalSurface,
      railChatsNow,
      openRailChat,
      visibleWorkspaceIdSet,
      setActiveWorkspaceForWindow,
      stepNavigation,
      workspaceWindowId,
      terminalSessions,
      activeChatShells,
      moduleEnablement,
      moduleCommandContext,
      dispatchPanelCommand,
      activityByWorkspaceId,
      conversationSessions,
      dialog,
    ],
  )

  // A command the person fired: from a shortcut, the palette or a menu. An
  // extension may take over one of Studio's own actions here, and only here
  // (extension-replacements.ts); `runCommand`, which surfaces and declarative
  // commands reach through `runAppCommand`, always runs Studio's own.
  const runPersonCommand = useCallback(
    (commandId: string): boolean => runReplaceable(commandId, () => runCommand(commandId)),
    [runCommand],
  )

  useEffect(() => {
    const dispatcherContext = (event: KeyboardEvent) => {
      let activeScopes: readonly CommandScope[] | null = null
      return {
        // The `terminal` scope is per-KEYSTROKE, not per-workspace: it is active
        // exactly when this key came from inside a terminal surface. Deriving it
        // from the event rather than from the active tab is what keeps ⌘F inside
        // a Monaco editor as Monaco's own find — the shell never claims a key it
        // did not receive from a terminal. It is worked out only when it is first
        // read, so a key that no shortcut starts with never walks up the tree.
        get activeScopes(): readonly CommandScope[] {
          activeScopes ??= isTerminalKeyTarget(event.target)
            ? [...activeCommandScopes, 'terminal' as const]
            : activeCommandScopes
          return activeScopes
        },
        commands: commandContributions,
        disabledCommandIds,
        keybindingOverrides: keybindingSettings?.overrides,
        availability: commandAvailability,
        moduleContext: moduleCommandContext,
        isSuppressedTarget: isGlobalShortcutSuppressedTarget,
        platform: (window.api.platform === 'darwin'
          ? 'darwin'
          : window.api.platform === 'win32'
            ? 'windows'
            : 'linux') as KeybindingPlatform,
      }
    }

    const onKey = (event: KeyboardEvent) => {
      // First-run setup lies over the app, and its keys are its own.
      if (useFirstRunSetup.getState().open) return
      const context = dispatcherContext(event)
      const result = commandDispatcherRef.current.resolve(event, context)
      if (result.kind === 'unmatched') return
      if (result.kind === 'pending') {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      // A chord an editor or a terminal owns goes on to it (keyTargetGate.ts).
      if (!shellTakesChordFrom(result.commandId, event.target, context.platform, event)) return
      // Ctrl+Tab inside a marked group of tabs (Settings' sections, the
      // conversations tree) steps through that group, as it always did. The
      // chat step's other keys, and every key inside the pane, step the chats.
      if (
        (result.commandId === 'workspace.switch.next' || result.commandId === 'workspace.switch.previous') &&
        event.key === 'Tab' &&
        event.ctrlKey &&
        cycleFocusedControlTabScope(document.activeElement, result.commandId === 'workspace.switch.previous' ? -1 : 1, {
          except: `[${WORKSPACE_PANE_DATA_ATTRIBUTE}]`,
        })
      ) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (runPersonCommand(result.commandId)) {
        event.preventDefault()
        event.stopPropagation()
      }
    }

    // The release half of the lone-modifier double tap (Shift Shift). A tap is
    // only a tap once the key comes back up with nothing pressed in between,
    // so the gesture is decided on keyup; every other keyup falls through.
    const onKeyUp = (event: KeyboardEvent) => {
      if (useFirstRunSetup.getState().open) return
      const result = commandDispatcherRef.current.resolveKeyUp(event, dispatcherContext(event))
      if (result.kind !== 'matched') return
      if (runPersonCommand(result.commandId)) {
        event.preventDefault()
        event.stopPropagation()
      }
    }

    // Losing the window mid-gesture drops it: the keyup for a modifier released
    // while another app has focus never arrives here.
    const onBlur = () => commandDispatcherRef.current.reset()

    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [
    activeCommandScopes,
    commandContributions,
    disabledCommandIds,
    keybindingSettings?.overrides,
    commandAvailability,
    moduleCommandContext,
    runPersonCommand,
  ])

  useEffect(() => {
    const onMouseUp = (event: MouseEvent) => {
      // Chromium reports the mouse back button as 3 and forward as 4.
      if (event.button !== 3 && event.button !== 4) return
      // The New chat door is a history location of its own (its draft parks),
      // so the mouse buttons walk history through it like anywhere else.
      const commandId = event.button === 3 ? 'workspace.history.back' : 'workspace.history.forward'
      // A command disabled through the Shortcuts tab opts the buttons out
      // entirely; the untouched event then reaches whatever surface wants it.
      if (disabledCommandIds.has(commandId)) return
      // Swallow the buttons app-wide (even when history cannot move) so they
      // never reach xterm mouse reporting or Chromium's own session-history
      // navigation — in this shell they mean workspace navigation, full stop.
      event.preventDefault()
      event.stopPropagation()
      runPersonCommand(commandId)
    }
    window.addEventListener('mouseup', onMouseUp, true)
    return () => window.removeEventListener('mouseup', onMouseUp, true)
  }, [runPersonCommand, disabledCommandIds])

  // A two-finger swipe on a Mac's trackpad goes back and forward, as the mouse
  // buttons do. In a browser tab the swipe is the browser's own. Over an open
  // dialog it does nothing, since a swipe across a picture in the viewer would
  // change the chat behind it.
  const onSwipe = useStableCallback((direction: SwipeDirection) => {
    if (useFirstRunSetup.getState().open || document.querySelector(MODAL_SURFACE_SELECTOR)) return
    const commandId = direction === 'back' ? 'workspace.history.back' : 'workspace.history.forward'
    if (!disabledCommandIds.has(commandId)) runPersonCommand(commandId)
  })
  useEffect(() => {
    if (window.api.platform !== 'darwin' || !clientSupports('app-menu')) return
    return listenForSwipes(onSwipe)
  }, [onSwipe])

  // A surface that finishes its own work and then hands on to a shell command
  // (a chat's send-and-new) runs it through this window's runner.
  useEffect(() => setAppCommandRunner(runCommand), [runCommand])

  // A worker's `studio.runCommand`, for a call this window made (a command it
  // ran in place of Studio's action): Studio's own action, never a replacement,
  // and not again when Studio already ran it in that call's place.
  useEffect(() => extensionsApi.onCommandRuns((run) => void runCommandForWorker(run)), [])

  // The chat in front, which View ▸ Layout applies a template to and saves
  // the layout of. Behind New chat or a door there is none.
  const layoutChatInFront =
    windowActiveWorkspaceId && !newChatPanelOpen && !activeGlobalSurface ? windowActiveWorkspaceId : null
  const layoutChatInFrontRef = useRef(layoutChatInFront)
  layoutChatInFrontRef.current = layoutChatInFront
  const savedLayoutTemplates = useWorkspaceStore((s) => s.appSettings.layoutTemplates)
  useEffect(() => {
    const templates = layoutTemplateChoices(savedLayoutTemplates).map(({ id, name }) => ({ id, name }))
    void window.api.setAppMenuLayout({ templates, chatInFront: layoutChatInFront !== null }).catch(() => {})
  }, [layoutChatInFront, savedLayoutTemplates])

  useEffect(() => {
    return window.api.onAppMenuCommand((command) => {
      const definition = getCommandDefinition(command)
      if (definition) {
        runPersonCommand(definition.id)
        return
      }
      if (command.startsWith(APPLY_LAYOUT_TEMPLATE_MENU_COMMAND)) {
        const chat = layoutChatInFrontRef.current
        if (chat)
          void applyLayoutTemplateToChat(chat, command.slice(APPLY_LAYOUT_TEMPLATE_MENU_COMMAND.length), dialog.confirm)
        return
      }
      // Everything the app menu sends is a command id, resolved above. The
      // About item is the one exception: it opens Settings rather than running
      // a command, so it has no id to send.
      if (command === 'show-about') openSettings(false)
    })
  }, [dialog, openSettings, runPersonCommand])

  useEffect(() => {
    const updates = MENU_ACCELERATOR_COMMAND_IDS.map((commandId) => ({
      commandId,
      accelerator: getElectronAccelerator(commandId, keybindingSettings),
    }))
    void window.api.updateAppMenuAccelerators(updates).catch(() => {})
  }, [keybindingSettings])

  // Map a composer confirm to the real spawn into the active workspace.
  // Shared by every spawn-picker host (the launcher, the tab strip's "+");
  // fresh chats are the New Chat panel's job.
  const runComposerSpawn = (confirm: AgentComposerConfirm, placement?: AgentSpawnPlacement) => {
    switch (confirm.kind) {
      case 'terminal':
        addNewTerminal(placement)
        break
      case 'general':
        // MCP picks were synced into the workspace's CLI config on pick; the
        // spawn carries only the skills to prefill. Model and effort ride the
        // confirm so the terminal starts on the chip, not a later defaults read.
        void addNewCliAgent(confirm.cli, confirm.skills, confirm.worktree, confirm.model, placement, {
          reasoning: confirm.reasoning,
        })
        break
      case 'conversation':
        spawnConversationAgent(confirm, confirm.skills, placement)
        break
    }
  }

  // ── The tab strip's "+" ──────────────────────────────────────────
  // Opens the tab the agent will run in. Standard workspaces only: a module's
  // workspace type (the automations host) runs its own agents and would read a
  // hand-spawned terminal in that strip as one of its own.
  // Another machine's chat has no record here, and its new agent is made on
  // that machine (`environmentNewAgent.ts`).
  const newAgentPlace = useNewAgentPlaceIn(activeWorkspace ? null : activeChatRoute, activeChatId)
  const canOpenNewAgentTab = activeWorkspace ? activeWorkspace.mode === 'standard' : newAgentPlace?.allowed === true

  // The spawn paths close over most of this component and are rebuilt every
  // render. The two layout props below reach them through this ref, so their
  // identity changes only with what they render, which is what lets
  // `React.memo(WorkspaceLayout)` skip the active layer on an unrelated render.
  const runComposerSpawnRef = useRef(runComposerSpawn)
  runComposerSpawnRef.current = runComposerSpawn

  const openNewAgentTab = useCallback(
    (hostTabsetId?: string) => {
      if (!canOpenNewAgentTab || !windowActiveWorkspaceId) return
      // Named now, not at spawn: the tab is a terminal-in-waiting and carries the
      // name the agent will take. The strip whose "+" was clicked is the host —
      // a new tab in that panel, not a split beside it. The names come off the
      // store: the manager's projection does not move for an agent change.
      const agents =
        useWorkspaceStore.getState().workspaces.find((workspace) => workspace.id === windowActiveWorkspaceId)?.agents ??
        {}
      const taken = Object.values(agents).map((agent) => agent.name)
      addNewAgentTab(windowActiveWorkspaceId, pickRandomAgentName(taken), hostTabsetId)
    },
    [canOpenNewAgentTab, windowActiveWorkspaceId],
  )

  // The launch surface, rendered inside that tab. It creates nothing: a confirm
  // plus the typed prompt comes back here, and the spawn retypes `tabId` in
  // place so the terminal lands exactly where the surface was.
  const newAgentProject = newAgentPlace?.project ?? null
  const newAgentInChat = useMemo(
    () =>
      activeChatRoute && newAgentProject
        ? { target: { route: activeChatRoute, name: machineNameOfRoute(activeChatRoute) }, project: newAgentProject }
        : null,
    [activeChatRoute, newAgentProject],
  )
  const renderNewAgentPanel = useCallback(
    (tabId: string, agentName?: string) => (
      <React.Suspense fallback={null}>
        <NewAgentPanel
          workspaceId={windowActiveWorkspaceId ?? ''}
          conversationWorkspaceSupported={chatAgentInTabEnabled}
          initialSelection={lastNewChatAgent}
          initialEngine={focusedChatEngine(windowActiveWorkspaceId)}
          permissionPreset={agentSpawnPermissionPreset}
          onLaunch={({ prompt, images, files, ...confirm }) =>
            runComposerSpawnRef.current(confirm, { tabId, prompt, images, files, agentName })
          }
          inChat={newAgentInChat}
          tabId={tabId}
          onLaunchRemote={
            newAgentInChat && windowActiveWorkspaceId
              ? (launch) =>
                  startEnvironmentNewAgent(launch, {
                    create: createEnvironmentChat,
                    placeTab: (agentId, name) => {
                      tabLaunchStarted(tabId)
                      placeSpawnedAgentTab(windowActiveWorkspaceId, agentId, name, { tabId })
                    },
                    refused: () => tabLaunchRefused(tabId),
                    giveBack: (address, agentId, send) =>
                      composerDraftStore().getState().putSend(address, agentId, send),
                    toast: showToast,
                  })
              : undefined
          }
          onClose={() => {
            if (windowActiveWorkspaceId) removeNewAgentTab(windowActiveWorkspaceId, tabId)
          }}
        />
      </React.Suspense>
    ),
    [windowActiveWorkspaceId, chatAgentInTabEnabled, agentSpawnPermissionPreset, lastNewChatAgent, newAgentInChat],
  )

  const openSession = async (item: SessionItem) => {
    // A detached row has no workspace to activate and no pane to focus. The
    // surfaces that list it already withhold their open affordance, so this is
    // the defensive floor, not a silent fallback path.
    if (item.group.kind !== 'workspace') return
    const workspace = item.group.workspace
    // A session row can carry an agentId that has no workspace.agents record;
    // updateAgent would fabricate one and focusOrAddAgentTab would open a pane
    // for it. For those rows activation is plain workspace focus only.
    const agentId = item.agentId && workspace.agents[item.agentId] ? item.agentId : null
    const status = await terminalStatus(item.sessionId)
    if (!status.processAlive) {
      setTerminalSessions((sessions) => sessions.filter((session) => session.sessionId !== item.sessionId))
      if (agentId) {
        updateAgent(workspace.id, agentId, {
          cliStartRequested: false,
          cliHasLaunched: false,
          cliOnboardingPromptSent: false,
        })
      }
      return
    }

    if (agentId) {
      const itemResumeCaps = resumeCapabilitiesForCli(item.cli, pluginCatalogEntries)
      updateAgent(workspace.id, agentId, {
        name: item.label,
        cli: item.cli,
        cliSessionId: item.sessionId,
        cliStartRequested: true,
        cliHasLaunched: true,
        cliResumeAvailable: agentCliSupportsConversationResume(itemResumeCaps) ? true : undefined,
        cliUsesStableSessionId: agentCliUsesStableSessionIdForResume(itemResumeCaps) ? true : undefined,
      })
    }

    setActiveWorkspaceForWindow(workspaceWindowId, workspace.id)
    setAccountOpen(false)

    if (!agentId && !item.terminalId) return
    requestAnimationFrame(() => {
      const opened = agentId
        ? focusOrAddAgentTab(workspace.id, agentId, item.label)
        : item.terminalId
          ? focusOrAddTerminalTab(workspace.id, item.terminalId, item.label)
          : false
      if (opened) return
      window.setTimeout(() => {
        if (agentId) {
          focusOrAddAgentTab(workspace.id, agentId, item.label)
        } else if (item.terminalId) {
          focusOrAddTerminalTab(workspace.id, item.terminalId, item.label)
        }
      }, 0)
    })
  }

  // Kill one session's process and reset its derived agent/automation state, but
  // leave the terminalSessions list to the caller so a batch stop can prune in a
  // single update instead of one render per session.
  const killSessionItem = (item: SessionItem) => {
    // A conversation agent has no PTY behind its sessionId: killing it through
    // the terminal runtime would report nothing and leave the agent running.
    if (item.transport === 'conversation') {
      void windowChatServices()
        .sessions.stop({ sessionId: item.sessionId })
        .catch(() => {})
    } else {
      void closeTerminal(item.sessionId).catch(() => {})
    }
    // Killing the process always works; the derived state resets only exist for
    // a row that has a workspace behind it.
    const workspace = item.group.kind === 'workspace' ? item.group.workspace : null
    if (!workspace) return
    // Guarded like openSession: a detached row's agentId has no
    // workspace.agents record, and updateAgent would fabricate one.
    if (item.agentId && workspace.agents[item.agentId]) {
      updateAgent(workspace.id, item.agentId, {
        cliStartRequested: false,
        cliHasLaunched: false,
        cliOnboardingPromptSent: false,
      })
    }
  }

  const stopSession = (item: SessionItem) => {
    killSessionItem(item)
    setTerminalSessions((sessions) => sessions.filter((session) => session.sessionId !== item.sessionId))
  }

  // Pause = suspend: kill the agent PTY to free memory but keep
  // the painted scrollback and the resume flags, so reopening relaunches the CLI
  // with --resume. Unlike stopSession we do NOT reset launch flags or prune the
  // session — the suspend broadcast (terminal.sessions) flips it to
  // suspended (processAlive=false), which drops it out of the working-sessions
  // list on its own.
  const pauseSession = (item: SessionItem) => {
    void suspendTerminal(item.sessionId).catch(() => {})
  }

  const stopSessionGroup = async (group: SessionGroup, items: SessionItem[]) => {
    if (items.length === 0) return
    const confirmed = await dialog.confirm({
      title:
        items.length === 1
          ? appCopy.workspace.workspaceManager.stopTheSessionIn(group.label)
          : appCopy.workspace.workspaceManager.stopAllSessionsIn(items.length, group.label),
      confirmLabel: appCopy.workspace.workspaceManager.stopAll,
      tone: 'danger',
    })
    if (!confirmed) return
    for (const item of items) killSessionItem(item)
    const stoppedIds = new Set(items.map((item) => item.sessionId))
    setTerminalSessions((sessions) => sessions.filter((session) => !stoppedIds.has(session.sessionId)))
  }

  // The account menu's Sessions page acts through the same handlers.
  const accountSessionActions = {
    workspaceOrder: sidebarWorkspaceOrder,
    onOpen: openSession,
    onPause: pauseSession,
    onStop: stopSession,
    onStopGroup: stopSessionGroup,
  }

  const handleShowMenubarMenu = async (event: React.MouseEvent<HTMLButtonElement>, menuId: AppMenuBarId) => {
    const rect = event.currentTarget.getBoundingClientRect()
    await window.api.showMenubarMenu(menuId, {
      x: rect.left,
      y: rect.bottom + 4,
    })
  }

  // ── The sidebar's props, held still ─────────────────────────────
  // WorkspaceSidebar is memoized, and every row in it re-renders when it
  // does, so nothing handed to it may be rebuilt on a render that changed
  // nothing it shows. Handlers go through `useStableCallback`; the two slots
  // are memoized on what they render.
  const sidebarToggle = useStableCallback(() => runCommand('workspace.sidebar.toggle'))
  const sidebarNavigateBack = useStableCallback(() => runCommand('workspace.history.back'))
  const sidebarNavigateForward = useStableCallback(() => runCommand('workspace.history.forward'))
  const sidebarNewChat = useStableCallback(() => openNewChatPanel())
  // The clock beside New chat: the same panel, switched to Scheduled agent,
  // on a new draft as New chat is. A prompt typed as a chat can still become a
  // scheduled agent's from the door's own switch.
  const sidebarNewScheduledAgent = useStableCallback(() => {
    openNewChatPanel()
    setNewChatPanelState((prev) =>
      prev ? { ...prev, mode: 'scheduled', editingScheduledAgentId: null, editingRemoteScheduledAgent: null } : prev,
    )
  })
  // A scheduled agent's row in the Scheduled section, whichever machine it
  // runs on: the panel, editing it there. Never through the parked chat
  // draft, which is the person's next chat and not this. This computer's is
  // read from this window's list, another machine's as the section last read
  // it (until this computer's Studio is read like any other environment's).
  const sidebarOpenScheduledAgent = useStableCallback(({ route, id }: ScheduledAgentRef) => {
    const local = route === null ? scheduledAgents.find((candidate) => candidate.id === id) : undefined
    const found = route === null ? null : remoteScheduledAgentNow(route, id)
    if (!local && !found) return
    closeGlobalSurface()
    closeModalSurface()
    setNewChatPanelState({
      folderPath: local?.folderPath ?? null,
      folderLabel: local ? newChatFolderLabel(local.folderPath) : null,
      connector: null,
      forcedSelection: null,
      mode: 'scheduled',
      ...(local
        ? { editingScheduledAgentId: id }
        : {
            editingRemoteScheduledAgent: {
              route: route!,
              connectionId: found!.machine.connectionId,
              machineName: found!.machine.machineName,
              agent: found!.agent,
            },
          }),
    })
  })
  // A kept draft from the sidebar's Drafts: made this window's, and New chat
  // opened on it, on its own project. The draft the door had stays kept.
  const sidebarOpenDraft = useStableCallback((id: string) => {
    if (currentNewChatDraftId(workspaceWindowId) !== id) {
      if (!resumeNewChatDraft(workspaceWindowId, id)) return
      setNewChatDraftGeneration((generation) => generation + 1)
    }
    showNewChatPanel()
  })
  // Throwing away the draft the door is showing closes the door, as × does.
  const sidebarDeleteDraft = useStableCallback((id: string) => {
    if (newChatPanelState && newChatPanelIsDraftRef.current && currentNewChatDraftId(workspaceWindowId) === id)
      closeNewChatPanel()
    else deleteNewChatDraft(id)
  })
  const openNewChatDraftId = useSyncExternalStore(subscribeNewChatDrafts, () =>
    currentNewChatDraftId(workspaceWindowId),
  )
  const sidebarNewChatInFolder = useStableCallback((folderPath: string, hostId?: ExecutionHostId) => {
    openNewChatPanel(folderPath)
    if (hostId) setNewChatPanelState((prev) => (prev ? { ...prev, hostId } : prev))
  })
  // A paired machine's project: the panel opens as for any project, then
  // picks that machine and project itself (`NewAgentPanel.remoteProject`).
  const sidebarNewChatOnMachine = useStableCallback((remoteProject: { route: string; workspaceId: string }) => {
    openNewChatPanel(null)
    setNewChatPanelState((prev) => (prev ? { ...prev, remoteProject } : prev))
  })
  const sidebarShowMenu = useStableCallback(
    (event: React.MouseEvent<HTMLButtonElement>, menuId: AppMenuBarId) => void handleShowMenubarMenu(event, menuId),
  )
  const sidebarSelectWorkspace = useStableCallback((id: WorkspaceId) => {
    // Park explicitly: selecting the very workspace New chat sits over
    // changes no workspace id, and the id-keyed park would not fire.
    setNewChatPanelState(null)
    setStartingInFront(null)
    setActiveWorkspaceForWindow(workspaceWindowId, id)
    setNarrowSidebarShown(false)
  })
  // An install link (`builddog://extensions/…`) main handed this window:
  // it opens the extension's page in Settings → Extensions, and never installs.
  // Only where the operating system hands links over: a browser tab has none.
  useEffect(() => {
    if (!clientSupports('deep-links') || typeof window.api.onExtensionLinkOpen !== 'function') return
    return window.api.onExtensionLinkOpen((link) => {
      if (!link.ok) {
        showToast({
          tone: 'error',
          title: appCopy.workspace.workspaceManager.couldNotOpenExtensionLink,
          description: link.message,
        })
        return
      }
      requestExtensionPage({ catalogue: link.catalogue, id: link.id })
      openSettingsOverlay({ initialTab: MODULES_SETTINGS_TAB })
    })
  }, [openSettingsOverlay])
  // A chat that a door on another machine names (SurfaceDoorPane): opened from
  // that machine's row, as a click on it in the sidebar opens it.
  useEffect(() => {
    setWindowRouteChatOpener(({ route, workspaceId, agentId }) => {
      const state = useWorkspaceStore.getState()
      const environmentId = environmentIdOfRoute(currentEnvironments(), environmentChatSourceViews())(route)
      const row = chatOnRoute(environmentChatsNow(state), route, environmentId, workspaceId)
      if (!row) return Promise.resolve(null)
      const { layerId, landed } = openEnvironmentChatAt(openSpecOfConversation(row, agentId), undefined, {
        revealAgent: true,
      })
      return landed.then((shown) => (shown ? layerId : null))
    })
    return () => setWindowRouteChatOpener(null)
  }, [openEnvironmentChatAt])
  // A `builddog://chat/…` link main handed this window (chatLinkOpener.ts).
  // Listening only once the registry has loaded: main holds a link that
  // launched the app until then, and a store that has not loaded yet would
  // answer that every chat is missing.
  // One pressed in a chat here comes the same way (`requestChatLinkOpen`).
  useEffect(() => {
    let unsubscribe: (() => void) | null = null
    let disposed = false
    // This computer's chats are looked for in what its own Studio lists,
    // as every other environment's are: a link that launched the app waits
    // for that list's first answer.
    const openOnceRead = (link: ChatLink) =>
      void windowChatsRead().then(() => {
        if (!disposed) openLink(link)
      })
    const unsubscribePressed = subscribeChatLinkOpenRequest(openOnceRead)
    if (clientSupports('deep-links') && typeof window.api.onChatLinkOpen === 'function')
      void workspaceRegistryReady.then(() => {
        if (!disposed) unsubscribe = window.api.onChatLinkOpen(openOnceRead)
      })
    const openLink = (link: ChatLink) => {
      // An agent's chat is on the Agents page and in no list of chats.
      if (goToResidentOfLink(link)) {
        setNarrowSidebarShown(false)
        openGlobalSurface(RESIDENTS_SURFACE_ID)
        return
      }
      // The machines as this window last read them (the sidebar keeps the
      // list), for which environment is this one and which machine a
      // paired row is on. Before the first read lands, the link is matched
      // by its chat id alone.
      const ids = environmentIdsOf(currentEnvironments())
      const state = useWorkspaceStore.getState()
      // Every environment's chats as their lists hold them now, this
      // computer's included, and the ones each has settled: a link opens a
      // settled chat as Settings ▸ Settled chats' Open does.
      const rows = [...environmentChatsNow(state), ...environmentChatsNow(state, true)]
      void openChatLink(link, {
        localEnvironmentId: ids?.local ?? null,
        getChat: (chatId) =>
          chatHereOfRows(rows, chatId, {
            hidden: (mode) => isHiddenFromRail({ mode: mode as WorkspaceMode }, state.appSettings.modules),
            windowAgents: state.workspaces.find((candidate) => candidate.id === chatId)?.agents,
          }),
        holderOf: (chatId) => windowOfWorkspace(state, chatId)?.id ?? null,
        windowId: workspaceWindowId,
        moveHere: (chatId, fromWindowId) => moveWorkspaceToWindow(chatId, workspaceWindowId, fromWindowId),
        select: sidebarSelectWorkspace,
        heldHere: (chatId) => openWorkspaceInWindow(workspaceWindowId, chatId),
        // A view a window here holds at the address opens even while its machine is away.
        // A view a window here holds at the address opens by that address,
        // as its row would (its snooze spent), even while its machine is away.
        openHeld: (address, agentId) => {
          const spec = heldChatOpenSpec(state.chatViews, rows, address, agentId, (route) => machineNameOfRoute(route))
          return spec ? openEnvironmentChatAt(spec, undefined, { revealAgent: true }).landed : null
        },
        revealAgent: (workspaceId, agentId, name) => revealAgentTerminalTab({ workspaceId, agentId, name }),
        // Another environment's chat, as its row in the environments' rows
        // opens it (`environmentChatsNow.ts`).
        remoteChats: (wanted) =>
          chatsAtAddress(
            rows.filter((row) => row.route !== WINDOW_STUDIO_ROUTE),
            wanted,
          ).map((target) => ({
            environmentId: target.environmentId,
            machineName: target.machineName,
            open: () => openEnvironmentChatAt(target.spec, undefined, { revealAgent: true }).landed,
          })),
        several: (places) =>
          showToast({
            tone: 'warn',
            title: appCopy.workspace.workspaceManager.thatLinkMatchesChatsOn,
            description: appCopy.workspace.workspaceManager.openTheChatFromThe(places.join(', ')),
          }),
        notOnThisMachine: () =>
          showToast({
            tone: 'warn',
            title: appCopy.workspace.workspaceManager.thatChatIsnTOn,
            description: appCopy.workspace.workspaceManager.itWasClosedHereOr,
          }),
      })
    }
    return () => {
      disposed = true
      unsubscribe?.()
      unsubscribePressed()
    }
  }, [
    workspaceWindowId,
    moveWorkspaceToWindow,
    openWorkspaceInWindow,
    sidebarSelectWorkspace,
    openEnvironmentChatAt,
    openGlobalSurface,
  ])
  const sidebarMoveToNewWindow = useStableCallback(
    (id: WorkspaceId, placement: Parameters<typeof moveWorkspaceToNewWindow>[1]) =>
      void moveWorkspaceToNewWindow(id, placement),
  )
  const sidebarMoveToMainWindow = useStableCallback(moveWorkspaceToPrimaryWindow)
  // A chat tab's Move to new window, and a chat tab dragged out of this window,
  // by the layer that the chat is in. Into a new window (`windowId` null) it
  // is the same move that its sidebar row makes, for a chat of this
  // computer's and for one held by its address on another machine. Into a
  // window that is open already, it is the move that every chat makes between
  // windows, and a detached window that it leaves empty closes, as it does
  // when its last chat moves to the main window.
  const layerMoveToWindow = useStableCallback((layerId: string, windowId: string | null) => {
    if (windowId === workspaceWindowId) return
    const state = useWorkspaceStore.getState()
    if (windowId !== null) {
      moveWorkspaceToWindow(layerId, windowId, workspaceWindowId)
      if (windowLeftEmpty(useWorkspaceStore.getState(), workspaceWindowId)) void window.api.windowClose()
      return
    }
    // A detached window that shows this chat alone is its window already.
    const own = state.workspaceWindows.find((entry) => entry.id === workspaceWindowId)
    if (!isPrimaryWorkspaceWindow && own && own.chats.length <= 1) return
    if (visibleWorkspaceIdSet.has(layerId)) {
      void moveWorkspaceToNewWindow(layerId)
      return
    }
    const view = chatViewOfWorkspace(state, layerId)
    if (!view) return
    void moveChatViewToNewWindow(view, own?.activeChat)
  })
  // A chat that has a row in the sidebar: a rail chat, or another machine's
  // chat held here. The sidebar offers Move to New Window in the main window alone.
  const railWorkspaceIdSet = useMemo(() => new Set(railWorkspaces.map((workspace) => workspace.id)), [railWorkspaces])
  const layerHasRow = (layerId: string): boolean =>
    railWorkspaceIdSet.has(layerId) || viewOnlyLayerIds.includes(layerId)
  const sidebarForgetFolder = useStableCallback(handleForgetFolder)
  // The window's own chrome: traffic lights on a Mac window, caption buttons
  // and a menubar elsewhere. A browser tab has none of it (phase 9 spec, 3.4):
  // the browser draws the window, and the palette holds the menu's commands.
  const nativeMacChrome = window.api.platform === 'darwin' && clientSupports('window-controls')
  const captionButtons = window.api.platform !== 'darwin' && clientSupports('window-controls')
  const menubarItems =
    window.api.platform !== 'darwin' && clientSupports('app-menu') ? APP_MENU_BAR_IDS : NO_MENUBAR_ITEMS
  const sidebarRevealFolder = useStableCallback(handleRevealFolder)
  const sidebarOpenRemoteSession = useStableCallback(openRemoteSession)
  const openNewChatFromLayer = useStableCallback(() => openNewChatPanel())
  const isFullScreen = windowState.isFullScreen
  const sidebarChromeSlot = useMemo(
    () => (
      <SidebarChrome
        isMac={nativeMacChrome}
        isFullScreen={isFullScreen}
        {...(settingsOverlayOpen && !narrowViewport ? {} : { onToggleSidebar: sidebarToggle })}
        onNavigateBack={sidebarNavigateBack}
        onNavigateForward={sidebarNavigateForward}
        revealed={sidebarRevealed}
      />
    ),
    [
      isFullScreen,
      settingsOverlayOpen,
      narrowViewport,
      sidebarToggle,
      sidebarNavigateBack,
      sidebarNavigateForward,
      sidebarRevealed,
    ],
  )
  const contextRailSurfaceKey = activeGlobalSurfaceEntry?.id ?? null
  const sidebarContextRail = useMemo(
    () =>
      // Drill-in replaces the rail: while a door with a rail is
      // open, that rail renders in this column and the workspaces rail steps
      // aside. The column carries navigation only — the way OUT is the door's
      // bar chevron, beside the door's name.
      contextRailSurfaceKey !== null ? (
        <ContextRailColumn
          surfaceKey={contextRailSurfaceKey}
          ariaLabel={appCopy.workspace.workspaceManager.rail(surfaceLabel)}
          active={contextRailActive}
          railRef={setSurfaceRailEl}
        />
      ) : undefined,
    [contextRailSurfaceKey, surfaceLabel, contextRailActive],
  )

  // The account stands at the rail's foot, and in the window's band while the
  // rail is hidden. Exactly one place holds it.
  const railHoldsAccount = !narrowViewport || narrowSidebarShown
  // The account menu's Usage row opens the Usage page; it is a row in a menu
  // that closes behind it, so it opens rather than toggles.
  const showNarrowPage = useStableCallback(() => setNarrowSidebarShown(false))
  const openUsageDashboard = useStableCallback(() => openGlobalSurface(USAGE_SURFACE_ID))
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[color:var(--bg-canvas)] text-[color:var(--text-strong)]">
      {workspaceTypeSupervisors.map((supervisor) => (
        <WorkspaceTypeSupervisorHost key={supervisor.key} supervisor={supervisor} />
      ))}
      {/* The one toast region (design-system/components/toast) + its app-level
          producers. Fixed-position; its place in this tree carries no layout. */}
      <React.Suspense fallback={null}>
        <ToastHost />
      </React.Suspense>
      <WorkspaceFolderReveal activeWorkspace={activeWorkspace} activeWorkspaceId={windowActiveWorkspaceId} />

      <div className="relative flex min-h-0 flex-1 flex-row">
        {/* The app rail (app shell, 2026-09-05): the window's far-left
          column of section glyphs. It stays put whether the sidebar beside it
          is expanded, collapsed, or taken over by a door's rail, and it carries
          the account + Settings cluster at its foot. */}
        {/* Kept mounted at a phone's width while the content has the screen,
          so the tree keeps its scroll and folds; `contents` leaves the
          desktop's row exactly as it was. */}
        {/* The rail and the sidebar are one region for the edge reveal: moving
          between them keeps a shown sidebar out, leaving both puts it away. */}
        <div
          className={narrowViewport ? (narrowSidebarShown ? 'flex min-w-0 flex-1' : 'hidden') : 'contents'}
          {...sidebarReveal.regionProps}
        >
          <AppRail
            section={railSection}
            onSelectSection={selectRailSection}
            badges={railBadges}
            surfaces={railSurfaces}
            doors={railDoors}
            activeGlobalSurface={activeGlobalSurface}
            onOpenSurface={openRailSurface}
            // Collapsed, nothing of the left side stands between the rail and
            // the workspace card: the rail takes the chat's ground, and keeps
            // the gap the sidebar's card would (owner ruling 2026-12-09).
            besideChat={sidebarCollapsed && !narrowViewport}
            menuSlot={
              menubarItems.length > 0 ? <AppMenuButton menuItems={menubarItems} onShowMenu={sidebarShowMenu} /> : null
            }
            // The sidebar is hidden and the rail stays: Home brings it out
            // beside the rail (owner ruling 2026-12-09).
            homePeek={sidebarReveal.homePeek}
            // And a door's glyph brings that door's list out the same way
            // (owner ruling 2026-12-18).
            doorPeek={sidebarReveal.doorPeek}
            dogSlot={
              <ResidentsRailButton
                active={activeGlobalSurface === RESIDENTS_SURFACE_ID}
                onOpen={() => openGlobalSurface(RESIDENTS_SURFACE_ID)}
                onSelectDog={sidebarSelectWorkspace}
              />
            }
            accountSlot={
              <SidebarAccountBar
                collapsed
                accountOpen={accountOpen}
                setAccountOpen={setAccountOpen}
                remoteRow={accountSurfaces.remoteRow}
                sessionsRow={accountSurfaces.sessionsRow(accountSessionActions)}
                processesRow={accountSurfaces.processesRow}
                accountBadge={accountSurfaces.badge}
                openAt={accountSurfaces.openAt}
                accountInBand={!railHoldsAccount}
                openSettings={openSettings}
                settingsOpen={settingsOpen}
                settingsBadge={settingsUpdateBadges.rail}
                updateButton={<AppUpdateRailButton />}
                openUsage={openUsageDashboard}
              />
            }
          />
          <SidebarRevealZones reveal={sidebarReveal} />
          <SidebarRevealFrame reveal={sidebarReveal} door={renderDoorPeek}>
            <WorkspaceSidebar
              workspaces={visibleWorkspaces}
              activeWorkspaceId={windowActiveWorkspaceId}
              workspaceWindowId={workspaceWindowId}
              isDetachedWindow={!isPrimaryWorkspaceWindow}
              sidebarCollapsed={narrowViewport ? false : sidebarCollapsed && !sidebarRevealed}
              fillWidth={narrowViewport}
              revealed={sidebarRevealed}
              chromeSlot={sidebarChromeSlot}
              contextRail={sidebarContextRail}
              // Only a surface that brought a rail takes the column over.
              contextRailActive={contextRailActive}
              activityByWorkspaceId={activityByWorkspaceId}
              residentWorkspaceIds={residentWorkspaceIds}
              terminalRecencyByWorkspaceId={terminalRecencyByWorkspaceId}
              conversationSessions={conversationSessions}
              onUnseenDoneChange={setUnseenDoneIds}
              onSnoozedWorkspacesChange={setSnoozedWorkspaceIds}
              onEnvironmentChatsChange={noteEnvironmentChats}
              onEnvironmentChatsWantingChange={setEnvironmentChatsWanting}
              onOpenRemoteSession={sidebarOpenRemoteSession}
              onSelectWorkspace={sidebarSelectWorkspace}
              onMoveWorkspaceToNewWindow={sidebarMoveToNewWindow}
              onMoveWorkspaceToMainWindow={sidebarMoveToMainWindow}
              onForgetFolder={sidebarForgetFolder}
              onNewChat={sidebarNewChat}
              onNewScheduledAgent={sidebarNewScheduledAgent}
              onOpenScheduledAgent={sidebarOpenScheduledAgent}
              openScheduledAgent={openScheduledAgent}
              onOpenDraft={sidebarOpenDraft}
              onDeleteDraft={sidebarDeleteDraft}
              openDraftId={
                newChatPanelState &&
                newChatPanelState.mode !== 'extension' &&
                !newChatPanelState.editingScheduledAgentId &&
                !newChatPanelState.editingRemoteScheduledAgent
                  ? openNewChatDraftId
                  : null
              }
              // The chat behind a starting one is covered as it is behind New chat.
              newChatOpen={newChatPanelState !== null || startingShown !== null}
              onNewChatInFolder={sidebarNewChatInFolder}
              onNewChatOnMachine={sidebarNewChatOnMachine}
              onRevealFolder={sidebarRevealFolder}
              onDeleteSettledChat={sidebarDeleteSettledChat}
              onSetSidebarCollapsed={setSidebarCollapsed}
              canCollapse={!settingsOverlayOpen}
              sidebarWidth={sidebarWidth}
              onSetSidebarWidth={setSidebarWidth}
            />
          </SidebarRevealFrame>
        </div>
        {/* The content column and the workspace pane column share this row so
          the pane can (a) stand beside the band at full height and
          (b) float over the content column when maximised without reflowing
          the terminals underneath. With the chat list hidden, this ground
          takes the chat's colour (assets/index.css), so the gaps around the
          card match the rail beside it. */}
        <div
          {...(sidebarCollapsed && !narrowViewport ? { 'data-rail-joined': '' } : {})}
          className={`window-content-ground relative min-w-0 flex-1 flex-row ${narrowViewport && narrowSidebarShown ? 'hidden' : 'flex'}`}
        >
          {/* Content column: the workspace's card reaches its top, with the band
              over it and the band's ground under it (WorkspaceBand), so the
              layout's top row of tab strips floats on the card as a pill. */}
          <div data-band-column="" className="relative flex min-w-0 flex-1 flex-col">
            <WorkspaceBandGround />
            <div className="relative flex min-h-0 flex-1 flex-row">
              {/* The workspace card: everything inside the rounded surface belongs to
          the active workspace. With the pane column open the pane JOINS the
          card (owner ruling 2026-12-05): it stands on the card's ground, flush
          against its right edge, behind the one hairline the rail draws beside
          the sidebar (WorkspacePane), so the card and the pane read as one
          surface rather than a card beside a card. The card still draws no
          border. The TOP corners round too: the header above no longer paints the card's
          colour under glass, so the card's top edge is real geometry rather than
          a seam inside one slab, and a square corner there reads as a slab
          jammed under the bar. `overflow-hidden` stays — it is what clips the
          door surface to the card.

          It paints NO ground of its own any more. Inside it every FlexLayout
          tabset is its own --bg-surface card, so with one terminal the region
          looks exactly as it did, and with a split the frost shows down the
          splitter between them instead of a dark rule. A ground here would sit
          in that gap and there would be nothing to see through.

          `mb-[--shell-card-gap]` is the bottom inset: the card's bottom corners
          have been rounded for a long time with nothing to show against,
          because the card sat flush on the window's edge. 4px — the same token
          as every other gap in the shell, deliberately NOT an oversized
          band, which is mostly that app's status bar.

          The card owns the window's right edge: it takes the gap and rounds
          its corners there. Every tool is a tab of the chat's layout inside
          it, so nothing stands beside it. */}
              <div
                {...(sidebarCollapsed && !narrowViewport ? { 'data-rail-joined': '' } : {})}
                className="mb-[var(--shell-card-gap)] mr-[var(--shell-card-gap)] flex min-w-0 flex-1 flex-col overflow-hidden rounded-b-[var(--shell-card-radius)]"
              >
                {/* The chat, New chat and a door: the middle of the areas that F6
                    moves between (focusAreas.ts), left out while a maximised
                    pane covers it. */}
                <div className="relative min-h-0 flex-1" {...{ [FOCUS_AREA_ATTRIBUTE]: 'chat' }}>
                  <div
                    className="absolute inset-0"
                    // A door or New chat has the card: the strips in the band go
                    // with what they name. `visibility`, not a change of size,
                    // which would refit every terminal behind the door.
                    {...(activeGlobalSurfaceEntry !== null || newChatPanelState !== null || startingShown !== null
                      ? { 'data-band-covered': '' }
                      : {})}
                    aria-hidden={activeGlobalSurfaceEntry !== null || undefined}
                    // Browser automation inside still works: it reaches each
                    // guest over CDP (verified; see WorkspacePaneBody).
                    inert={activeGlobalSurfaceEntry !== null}
                  >
                    <>
                      {showsNoWorkspaceState({
                        railWorkspaceCount: windowChatCount,
                        hasActiveWorkspace:
                          Boolean(activeWorkspace) ||
                          (windowActiveWorkspaceId !== null && viewOnlyLayerIds.includes(windowActiveWorkspaceId)),
                        newChatPanelOpen: newChatPanelState !== null || startingShown !== null,
                      }) && (
                        <div className="absolute inset-x-0 bottom-0 top-[36px]">
                          <EmptyState onNew={() => openNewChatPanel()} />
                        </div>
                      )}
                      {renderedWorkspaceIds.map((workspaceId) => {
                        const active = workspaceId === windowActiveWorkspaceId
                        // Cold = retained but neither active nor warm. Cold layers keep
                        // their DOM / JS / xterm buffers but render with
                        // content-visibility: hidden, so the compositor skips their
                        // per-frame layout/paint/composite work (the scroll-jank fix).
                        // On reveal they render once and the WORKSPACE_LAYER_REVEAL_EVENT
                        // re-fits their terminals. Active + warm layers stay fully
                        // composited so switching to them is instant.
                        const cold = !active && !warmHiddenWorkspaceIdSet.has(workspaceId)
                        const access = workspaceLayerAccess({
                          active,
                          newChatPanelOpen: newChatPanelOpen || startingShown !== null,
                        })
                        return (
                          <div
                            key={workspaceId}
                            // Read by the terminals' WebGL budget: a cold layer gives
                            // its GPU contexts back (terminalWebglPresence.ts).
                            data-layer-state={active ? 'active' : cold ? 'cold' : 'warm'}
                            className={`absolute inset-0 ${active ? 'z-10 visible' : 'z-0 invisible'}`}
                            style={{
                              pointerEvents: active ? 'auto' : 'none',
                              contentVisibility: cold ? 'hidden' : undefined,
                            }}
                            aria-hidden={access.ariaHidden}
                            inert={access.inert || undefined}
                          >
                            <WorkspaceLayout
                              workspaceId={workspaceId}
                              conversationSessions={
                                conversationSessionsByWorkspaceId.get(workspaceId) ?? NO_CONVERSATION_SESSIONS
                              }
                              offersTools={active}
                              // New agent belongs to the layer the user is actually in:
                              // every spawn handler acts on the ACTIVE workspace, so
                              // offering it on a background layer would open a tab in a
                              // different workspace than the strip it was clicked on.
                              onNewAgentTab={active && canOpenNewAgentTab ? openNewAgentTab : undefined}
                              // Another machine's chat with nothing listed to open on: New chat in its project there.
                              onNewChat={active ? openNewChatFromLayer : undefined}
                              renderNewAgentPanel={active ? renderNewAgentPanel : undefined}
                              onMoveToWindow={layerHasRow(workspaceId) ? layerMoveToWindow : undefined}
                              offerMoveToNewWindow={isPrimaryWorkspaceWindow}
                            />
                          </div>
                        )
                      })}
                      {/* Pre-creation New Chat panel — overlays the workspace canvas as a
                  full-region chooser. Creates nothing until confirmed; Escape or
                  close discards. Sits above the layers so it works whether or not
                  a workspace is active. */}
                      {newChatPanelState ? (
                        // From the window's top, so the chat behind it cannot
                        // show above it (CardCover), on the panel's own ground:
                        // it runs to the top as the chat does.
                        <CardCover
                          data-new-chat-door=""
                          className="z-10 isolate overflow-auto rounded-[var(--shell-card-radius)] bg-[color:var(--agent-surface)]"
                        >
                          <React.Suspense
                            fallback={<SuspenseFallback label={appCopy.workspace.workspaceManager.loadingNewChat} />}
                          >
                            {/* New chat opens the SAME launch surface the tab
                        strip's "+" opens. One shell, two destinations — here it
                        creates a solo workspace in the picked project rather
                        than retyping a tab. The composer seeds its connector
                        attachment on mount, so a connector "New chat" over an
                        open panel must remount; keyed on identity, so removing
                        the chip never does. */}
                            <NewAgentPanel
                              key={`${newChatPanelState.connector?.id ?? 'plain'}:${newChatPanelState.forcedSelection?.kind ?? 'remembered'}:${newChatPanelState.mode ?? 'chat'}:${newChatPanelState.editingScheduledAgentId ?? ''}:${editingRemoteRef ? `${editingRemoteRef.route}/${editingRemoteRef.id}` : ''}:${newChatPanelState.remoteProject ? `${newChatPanelState.remoteProject.route}/${newChatPanelState.remoteProject.workspaceId}` : ''}:${newChatPanelState.hostId ?? ''}:${newChatPanelState.worktreeOff ? 'no-worktree' : ''}:${newChatDraftGeneration}`}
                              remoteProject={newChatPanelState.remoteProject ?? null}
                              initialHostId={newChatPanelState.hostId ?? null}
                              startsWithoutWorktree={newChatPanelState.worktreeOff === true}
                              initialMcpServers={newChatPanelState.connector ? [newChatPanelState.connector] : null}
                              workspaceId={windowActiveWorkspaceId ?? ''}
                              conversationWorkspaceSupported={conversationSpawnEnabled}
                              folderPath={newChatPanelState.folderPath}
                              projectOptions={newChatProjectOptions}
                              onSelectProject={selectNewChatProject}
                              onStartWithoutProject={() => void selectNewChatWithoutProject()}
                              onBrowseProject={(hostId) => void browseNewChatProject(hostId)}
                              initialSelection={newChatPanelState.forcedSelection ?? lastNewChatAgent}
                              forceSelection={newChatPanelState.forcedSelection}
                              permissionPreset={agentSpawnPermissionPreset}
                              launchesInBackground
                              offersLayoutTemplates
                              onLaunch={({ prompt, images, files, extension, stay, ...confirm }) => {
                                // Each closes the panel (and forgets the draft)
                                // itself, unless ⌘⏎ started it out of sight.
                                const background = stay === true
                                const start = async () =>
                                  confirmNewChat(
                                    confirm,
                                    newChatPanelState.folderPath,
                                    prompt,
                                    extension,
                                    images,
                                    files,
                                    background,
                                  )
                                // One confirm at a time, as for ⏎: refused before it
                                // starts, and the panel hands the prompt back.
                                if (background)
                                  return newChatConfirmInFlight.current
                                    ? Promise.resolve(false)
                                    : start().then(reportStartedInBackground)
                                void start()
                                return undefined
                              }}
                              // The promise itself, not a void wrapper: the panel's
                              // one-launch-at-a-time guard waits on it, and a wrapper
                              // returning undefined released the guard a microtask later.
                              onLaunchRemote={confirmEnvironmentNewChat}
                              onCloneProject={cloneNewChatProject}
                              onClose={closeNewChatPanel}
                              // The parked draft lives per window; the panel seeds
                              // from it and writes through, the host clears it. A
                              // scheduled agent being edited is not a draft.
                              // An extension being made is not the next chat either.
                              draftKey={
                                editingScheduledAgent || newChatPanelState.mode === 'extension'
                                  ? undefined
                                  : workspaceWindowId
                              }
                              initialMode={newChatPanelState.mode ?? 'chat'}
                              editingScheduledAgent={editingScheduledAgent}
                              editingScheduledAgentRemote={editingScheduledAgentRemote}
                              scheduledRuns={editingScheduledAgentRuns}
                              // A run's chat opens the way its sidebar row does,
                              // which parks the editor. A paired machine's runs
                              // are its chats, listed under that machine.
                              onOpenScheduledRun={editingRemote ? undefined : sidebarSelectWorkspace}
                              onScheduled={(agent) => {
                                if (editingScheduledAgent) setNewChatPanelState(null)
                                else closeNewChatPanel()
                                const words = scheduledAgentScheduleWords(agent.schedule)
                                showToast({
                                  tone: 'good',
                                  title: editingScheduledAgent
                                    ? appCopy.workspace.workspaceManager.saved
                                    : appCopy.workspace.workspaceManager.scheduled,
                                  description: [
                                    words,
                                    agent.nextRunAt
                                      ? `next ${formatRunTimes([agent.nextRunAt], agent.schedule.timezone, Date.now())[0]}`
                                      : null,
                                  ]
                                    .filter(Boolean)
                                    .join(' · '),
                                })
                              }}
                              // The door has no tab to close, so the surface carries the
                              // control itself.
                              showCloseButton
                              bootComposer={newChatDoorTakesBootComposer}
                            />
                          </React.Suspense>
                        </CardCover>
                      ) : null}
                      {startingShown ? (
                        // Where the chat's pane will be, on the chat's own ground.
                        <CardCover
                          data-starting-chat={startingShown.commandId}
                          className="z-[var(--z-sticky)] isolate overflow-hidden rounded-[var(--shell-card-radius)] bg-[color:var(--agent-surface)]"
                        >
                          <React.Suspense fallback={null}>
                            <StartingElsewhere
                              text={startingShown.message.text}
                              images={startingShown.message.images}
                              files={startingShown.message.files}
                              since={startingShown.since}
                              machineName={startingShown.message.machineName}
                            />
                          </React.Suspense>
                        </CardCover>
                      ) : null}
                    </>
                  </div>
                  {/* Fourth mount kind (global-surfaces epic 1704): a door-routed full-page
            surface pre-empts the workspace card region. It paints OVER the retained
            workspace layers (they stay mounted and inert above, so terminals/tabs
            are intact on return) with an opaque canvas — no scrim and no focus
            trap: this is a page, not a dialog. You leave by the rail's pinned Back
            row, by Escape (the two affordances agree, and neither is
            a dialog dismissal), by opening another door, or by selecting a
            project; all of them clear activeGlobalSurface. Gated on the surface's
            owning module: a stale flag after a module toggle resolves to null and
            the workspace shows through. Automations, Design and Plugins are
            doors again (Extensions drawer ruling, 2026-09-05), and Settings
            and Usage are pages here too (2026-12-03); Reviews stays a modal in
            the mount below. The Diff popout is not on
            that list any more: the diff opens in its own OS window or in the
            pane's Diff tab, and the in-app modal went with the epic. */}
                  {/* Surface, not canvas: a door is a working page, so it paints
            the neutral surface ground — the themed canvas (sage in the green
            themes) stays the sidebar/chrome's identity only. */}
                  {activeGlobalSurfaceEntry ? (
                    <CardCover
                      ref={setSurfaceRegionEl}
                      // Focusable, ring-less: the door's keyboard home when its rail did not
                      // replace the sidebar (see the focus effect above). `tabindex=-1` also
                      // makes a click on the door's own empty canvas land here instead of on
                      // `<body>`, which is what keeps Escape armed for the whole visit.
                      tabIndex={-1}
                      // From the window's top, as New chat is (CardCover).
                      className="z-[var(--z-pane)] overflow-hidden rounded-[var(--shell-card-radius)] bg-[color:var(--bg-surface)] outline-none"
                    >
                      <GlobalSurfaceBarSlotContext.Provider value={surfaceBarSlot}>
                        {/* The rail lifts into the app sidebar's column; the surface just
                  declares a rail and does not know which column it landed in. */}
                        <ContextRailSlotContext.Provider value={surfaceLiftsRail ? surfaceRailSlot : null}>
                          <SidebarHiddenContext.Provider value={sidebarCollapsed && !narrowViewport}>
                            {/* The door's bar chevron leaves through here, so it restores the
                  keyboard to the row that opened the door exactly as Escape does. */}
                            <SurfaceExitContext.Provider value={surfaceExit}>
                              {/* A door failure stays a door failure: render/import
                  throws land in this boundary's contained fallback instead of
                  white-screening the renderer. */}
                              <GlobalSurfaceErrorBoundary
                                surfaceId={activeGlobalSurfaceEntry.id}
                                surfaceLabel={surfaceLabel}
                                onClose={closeGlobalSurface}
                              >
                                <React.Suspense
                                  fallback={
                                    <SuspenseFallback label={appCopy.workspace.workspaceManager.loadingSurface} />
                                  }
                                >
                                  <ResidentPickedContext.Provider value={showNarrowPage}>
                                    <activeGlobalSurfaceEntry.Component />
                                  </ResidentPickedContext.Provider>
                                </React.Suspense>
                              </GlobalSurfaceErrorBoundary>
                            </SurfaceExitContext.Provider>
                          </SidebarHiddenContext.Provider>
                        </ContextRailSlotContext.Provider>
                      </GlobalSurfaceBarSlotContext.Provider>
                    </CardCover>
                  ) : null}
                  {/* The one first-run question the app cannot answer for itself. Held back
            while anything else owns the region — a door, the New chat door, the new
            chat panel — so it lands on a workspace the user has already reached
            rather than competing with the thing they opened. On a fresh profile
            nothing else has the region: the hub's auto-open waits for this
            question to be answered or dismissed first. */}
                  {showFirstRunCliCard ? (
                    <React.Suspense fallback={null}>
                      <FirstRunCliCard onDismiss={dismissFirstRunCliCard} />
                    </React.Suspense>
                  ) : null}
                  {showConversationImportCard && conversationImportScan.status === 'ready' ? (
                    <React.Suspense fallback={null}>
                      <ConversationImportCard scan={conversationImportScan} onDone={markConversationImportOffered} />
                    </React.Suspense>
                  ) : null}
                  {/* Fifth mount kind (doors→modals, 2026-09-01): a modal surface floats
            over whatever owns the region — a workspace, a door, the empty state
            — in the shipped Modal shell: workbench width, panel layout, the
            darkening scrim (blurred only while no terminal is in view —
            terminals render at 60fps behind it), FocusTrap, Escape/scrim close, focus restored to
            the element that opened it. Reviews and a module's own modals live
            here — pick-and-close tasks over work that stays put; every
            destination the shell's own chrome offers is a door in the mount
            above (Extensions drawer ruling, 2026-09-05). With no bar/rail slot providers
            in scope, GlobalSurfaceShell renders its documented inline fallback
            — bar on top, aside rail beside the canvas — which is exactly the
            modal-interior anatomy. */}
                  {activeModalSurfaceEntry ? (
                    <Modal
                      // Keyed by surface id: swapping one modal surface for another must
                      // remount the Modal so its FocusTrap and initial-focus effect
                      // re-run — an in-place body swap dropped focus to <body>, outside
                      // the trap, with the background reachable on Tab.
                      key={activeModalSurfaceEntry.id}
                      open
                      onClose={closeModalSurface}
                      label={activeModalSurfaceEntry.label}
                      size="workbench"
                      layout="panel"
                      // The page recedes behind a workbench (owner ruling
                      // 2026-11-03): blurred as well as dimmed, on the
                      // palette's terms — never over a terminal in view.
                      backdrop="glass"
                    >
                      {/* The frame owns the modal chrome contract (owner, 2026-09-01:
                one close mechanism — an X in the title bar): it provides the
                context the shell's bar claims, and renders the same bar itself
                while nothing claims it — a body loading in Suspense, or a
                third-party body that never renders GlobalSurfaceShell. */}
                      <ModalSurfaceFrame label={activeModalSurfaceEntry.label} close={closeModalSurface}>
                        <SurfaceExitContext.Provider value={modalSurfaceExit}>
                          {/* A modal-surface failure stays contained (same contract as the
                  door boundary): the fallback offers Close/Reload
                  inside the dialog instead of white-screening the renderer. */}
                          <GlobalSurfaceErrorBoundary
                            surfaceId={activeModalSurfaceEntry.id}
                            surfaceLabel={activeModalSurfaceEntry.label}
                            onClose={closeModalSurface}
                          >
                            <React.Suspense
                              fallback={<SuspenseFallback label={appCopy.workspace.workspaceManager.loadingSurface} />}
                            >
                              <activeModalSurfaceEntry.Component
                                workspaceId={activeModalSurfaceWorkspaceId ?? undefined}
                              />
                            </React.Suspense>
                          </GlobalSurfaceErrorBoundary>
                        </SurfaceExitContext.Provider>
                      </ModalSurfaceFrame>
                    </Modal>
                  ) : null}
                </div>
              </div>
            </div>
            <WorkspaceBand
              activeWorkspaceId={windowActiveWorkspaceId}
              isMac={nativeMacChrome}
              captionReserve={!captionButtons ? 0 : windowCaptionReserve(nativeMacChrome)}
              isFullScreen={windowState.isFullScreen}
              sidebarCollapsed={narrowViewport || sidebarCollapsed}
              besideRail={!narrowViewport}
              onToggleSidebar={() => runCommand('workspace.sidebar.toggle')}
              menuItems={menubarItems}
              onShowMenu={(event, menuId) => void handleShowMenubarMenu(event, menuId)}
              globalSurfaceActive={activeGlobalSurfaceEntry !== null || newChatPanelOpen}
              surfaceBarSlotRef={setSurfaceBarEl}
              accountSlot={
                railHoldsAccount ? null : (
                  <AccountControl
                    accountOpen={accountOpen}
                    setAccountOpen={setAccountOpen}
                    remoteRow={accountSurfaces.remoteRow}
                    sessionsRow={accountSurfaces.sessionsRow(accountSessionActions)}
                    processesRow={accountSurfaces.processesRow}
                    accountBadge={accountSurfaces.badge}
                    openAt={accountSurfaces.openAt}
                    openUsage={openUsageDashboard}
                    onRail={false}
                    placement="bottom-end"
                  />
                )
              }
              actionsSlot={
                <BandActions
                  activeWorkspace={activeLayer}
                  workspaceActionsEnabled={workspaceActionsEnabled}
                  viewMenuRef={viewMenuRef}
                  viewMenuOpen={viewMenuOpen}
                  setViewMenuOpen={setViewMenuOpen}
                  viewMenuTick={viewMenuTick}
                  setViewMenuTick={setViewMenuTick}
                  onViewMenuOpened={closeTopPopovers}
                />
              }
            />
          </div>
          <React.Suspense fallback={null}>
            <WorkspacePaneColumn
              activeWorkspaceId={windowActiveWorkspaceId}
              renderedWorkspaceIds={renderedWorkspaceIds}
              suppressed={chatCovered}
              windowWorkspaceIds={ownWorkspaceWindowPresent ? visibleWorkspaceIdSet : null}
            />
          </React.Suspense>
        </div>
        {/* Win/linux caption buttons pin to the window's absolute top-right corner
          (above whatever column owns that edge — content or the aside column),
          since the split chrome has no full-width bar to host them. */}
        {captionButtons ? (
          <div className="app-no-drag absolute right-0 top-0 z-[var(--z-float)] flex h-[36px] items-center">
            <WindowControls isMaximized={windowState.isMaximized} />
          </div>
        ) : null}
      </div>

      {diagnosticsOpen && (
        <React.Suspense fallback={null}>
          <DiagnosticsOverlay onClose={() => setDiagnosticsOpen(false)} />
        </React.Suspense>
      )}

      {usageLimitsOpen && (
        <React.Suspense fallback={null}>
          <UsageLimitsDialog onClose={() => setUsageLimitsOpen(false)} />
        </React.Suspense>
      )}

      {showPalette && (
        <React.Suspense fallback={null}>
          <CommandPalette
            onClose={() => {
              setShowPalette(false)
              setPaletteTarget(null)
            }}
            onRunCommand={runPersonCommand}
            onOpenRemoteConnections={() => openSettings(false, 'remote')}
            onOpenEnvironmentChat={sidebarOpenRemoteSession}
            workspaceWindowId={workspaceWindowId}
            workspaces={visibleWorkspaces}
            activeWorkspaceId={windowActiveWorkspaceId}
            activeScopes={activeCommandScopes}
            commandAvailability={commandAvailability}
            moduleCommandContext={moduleCommandContext}
            initialScope={paletteScope}
            preferredTarget={paletteTarget}
          />
        </React.Suspense>
      )}
    </div>
  )
}

// New chat opens on the General agent, the only agent a plain spawn has. A
// module constant, so the launch surface's props hold still between renders.

function getWorkspaceWindowIdFromLocation(): WorkspaceWindowId {
  try {
    const value = new URL(window.location.href).searchParams.get('windowId')?.trim()
    return value || PRIMARY_WORKSPACE_WINDOW_ID
  } catch {
    return PRIMARY_WORKSPACE_WINDOW_ID
  }
}

function folderName(folderPath: string): string {
  const normalized = folderPath.replace(/\\/g, '/').replace(/\/+$/u, '')
  const slash = normalized.lastIndexOf('/')
  return slash >= 0 ? normalized.slice(slash + 1) || normalized : normalized
}

// The kit's EmptyState. This shipped in `--text-disabled` ink with a
// hand-rolled `rounded bg-…` button — a sentence meant to be read, greyed out as
// if it were a dead control, beside the one thing on screen you can actually do.
function EmptyState({ onNew }: { onNew: () => void }) {
  return (
    <KitEmptyState
      title={appCopy.workspace.workspaceManager.noWorkspaceOpen}
      action={<PrimaryButton onClick={onNew}>{appCopy.workspace.workspaceManager.newChat}</PrimaryButton>}
    />
  )
}
