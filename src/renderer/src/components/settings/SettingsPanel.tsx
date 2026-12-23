import { selectActiveWorkspace } from '../../store/windowChatViews'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { VersionControlProviderId, VersionControlProviderProbe } from '../../../../shared/version-control'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { forceCliModelRefresh } from '../../store/cliModelDiscovery'
import { DEFAULT_CHECK_CLI_VERSIONS, type ChatListView } from '../../store/slices/settingsSlice'
import { ChatRowBuilder } from './ChatRowBuilder'
import { getRendererHost, onThirdPartyRendererModulesLoaded, selectModuleEnabled } from '../../modules'
import type { RegisteredSettingsSection } from '../../modules/renderer-host'
import { AgentBrowserSettings } from './AgentBrowserSettings'
import { AgentNotificationsSetting } from './AgentNotificationsSetting'
import { AutomationServerSettings, McpGatewaySocketSettings } from './AutomationServerSettings'
import { UpdateEverythingCard } from './UpdateEverythingCard'
import { BrowsersSettings } from './BrowsersSettings'
import { LocalAppsSettings } from './LocalAppsSettings'
import { WslGhSection } from './MachineGhRow'
import { QuitConfirmationSetting } from './QuitConfirmationSetting'
import { KeepAwakeSetting } from './KeepAwakeSetting'
import { RunSetupAgainSetting } from './RunSetupAgainSetting'
import { StudioServerSettings } from './StudioServerSettings'
import { ModuleSettingsSectionHost } from './ModuleSettingsSection'
import AppThemePicker from './AppThemePicker'
import { SystemThemeRows } from './SystemThemeRows'
import { ChatLayoutRows, ChatReadingRows } from './ChatAppearanceRows'
import { FontAppearanceRows } from './FontAppearanceRows'
import { effectiveWindowMaterial, type WindowMaterial } from '../../../../shared/app-theme'
import { resolveProjectKnowledgeConfig } from '../../utils/projectKnowledge'
import { formatRelativeMsAgo } from '../../utils/relativeTime'
import { useRelativeNowFor } from '../../hooks/useRelativeNow'
import { ScrollArea } from '../ui/ScrollArea'
import { WorkspacePanel } from '../ui/WorkspacePanel'
import {
  Badge,
  GhostButton,
  IconButton,
  InlineNotice,
  Input,
  OutlineButton,
  PrimaryButton,
  ProviderRow,
  ProviderStateId,
  RefreshIcon,
  RowButton,
  SegmentedControl,
  Spinner,
  Tooltip,
} from '../ui'
import { KeyboardShortcutsTab } from './KeyboardShortcutsTab'
import { RemoteTailnetSettingsTab } from './RemoteTailnetSettingsTab'
import { CommitStyleRows, TextGenerationSettingsSection } from './TextGenerationSettingsSection'
import { BranchPrefixSetting } from './BranchPrefixSetting'
import { ModulesSettingsTab } from './ModulesSettingsTab'
import { MachinesSettingsTab, WslServerConnectionRows } from './MachinesSettingsTab'
import { SettledChatsSection } from './SettledChatsSettingsTab'
import { requestEnvironmentChatOpen } from '../workspace/otherMachines/environmentChatOpenRequest'
import type { RemoteSessionOpenSpec } from '../workspace/otherMachines/remoteSessionsModel'
import { WorktreesSettingsTab } from './WorktreesSettingsTab'
import { LogSection } from './LogSettingsTab'
import { AgentClisSection, AgentsMachineSwitcher, useAgentCliRuns } from './AgentClisSection'
import { CustomAgentsSection, useCustomAgentInstall } from './CustomAgentsSection'
import { AgentSetupChoice } from './AgentSetupChoice'
import { AgentSyncSection } from './AgentSyncSection'
import { ConversationApprovalSettings } from './ConversationApprovalSettings'
import { FollowUpBehaviorSetting } from './FollowUpBehaviorSetting'
import { AutoCompactChatsSetting } from './AutoCompactChatsSetting'
import {
  agentsMachines,
  lastAgentsMachine,
  rememberAgentsMachine,
  resolveAgentsMachine,
  useMachineCliAvailability,
} from './agentsMachine'
import { useExecutionHosts } from '../../hooks/useExecutionHosts'
import { executionHostLabel, LOCAL_HOST_ID, type ExecutionHostId } from '../../../../shared/execution-host'
import {
  SettingCard,
  SettingsBarNamesPageContext,
  SettingsPageHeader,
  SettingsRow,
  SettingsSectionTitle,
  SettingToggle,
} from './SettingsAtoms'
import {
  resolveVersionControlRow,
  versionControlSections,
  type VersionControlProbeStatus,
  type VersionControlRowView,
} from './versionControlProviders'
import { ProjectKnowledgeList } from './ProjectKnowledgeList'
import {
  MODULE_SECTION_TAB_PREFIX,
  moduleSectionTabId,
  resolveInitialSettingsTab,
  settingsPagePart,
  settingsPagePartId,
} from './settingsSections'
import { orderInstalledPlugins } from '../workspace/newWorkspace/cliRuntimeOptions'
import { AgentConfigAdoptionStatus } from '../onboarding/agentConfigAdoption'
import { takeLogEntryReveal } from '../../utils/logEntries'
import { ConversationImportSettings } from './ConversationImportSettings'
import { UsageLimitResumeSettings } from './UsageLimitResumeSettings'
import {
  GeneralSettingsIcon,
  AppearanceSettingsIcon,
  SidebarSettingsIcon,
  ChatsSettingsIcon,
  DictationSettingsIcon,
  ShortcutsSettingsIcon,
  AgentsSettingsIcon,
  BrowserSettingsIcon,
  GithubSettingsIcon,
  KnowledgeSettingsIcon,
  ModulesSettingsIcon,
  RemoteSettingsIcon,
  MachinesSettingsIcon,
  WorktreesSettingsIcon,
  AdvancedSettingsIcon,
  ChevronLeftIcon,
} from '../AppIcons'
import { GlobalSurfaceShell } from '../workspace/globalSurface/GlobalSurfaceShell'
import { useSurfaceBackNav } from '../workspace/globalSurface/surfaceBackNav'
import { getSettingDescriptor, type SettingDescriptor } from './settingsRegistry'
import { buildSettingsSearchIndex, searchSettings, spotlightSettings } from './settingsSearch'
import { SettingsSearchField } from './SettingsSearchField'
import { TicketTrackerSection } from './TicketTrackerSection'
import { UpdateChannelSettings } from './UpdateChannelSettings'
import { AppVersionRow } from './AppVersionRow'
import { useSettingsUpdateBadges } from './useSettingsUpdateBadges'
import { subscribeAppUpdateState, useAppUpdateStore } from '../../store/appUpdateStore'
import type { SettingsUpdateBadge } from '../../utils/settingsUpdateBadges'
import { sourceUpdateCadenceLine, type SkillRepoTransport } from '../../../../shared/skills'
import { clientSupports, hostPlatform } from '../../clientCapabilities'
import { isImeKey } from '../../utils/imeKey'
import { DogSettingsTab } from './DogSettingsTab'
import { ResidentsSettingsTab } from './ResidentsSettingsTab'
import { DictationSettingsTab } from './DictationSettingsTab'
import { DogGlyph } from '../dog/DogGlyph'
import { agentSkillsApi } from '../../studio/agentSkills'
import { gitApi } from '../../studio/git'
import { copy as appCopy } from '../../../../shared/copy'
import { policedSetting, useManagedPolicy } from '../../studio/managedPolicy'

interface Props {
  onClose: () => void
  checkForUpdatesOnOpen?: boolean
  checkForUpdatesRequestId?: number
  initialTab?: string | null
  /**
   * The person moved to another section. The page writes it back to the store,
   * so the window's history names the section and Back returns to it.
   */
  onTabChange?: (tabId: string, how?: { inPlace?: boolean }) => void
  /**
   * Select this machine on the Agents tab — the opener's news is about it (a
   * CLI update is This PC's). A new `requestId` is a new request, so a panel
   * already open on another machine still moves.
   */
  agentsMachineRequest?: { hostId: ExecutionHostId; requestId: number }
  /**
   * `'panel'` (default) wraps the content in `WorkspacePanel` chrome.
   * `'door'` is how Settings opens: a page (owner, 2026-12-03), whose sections
   * take the sidebar's column under a row back to the chats, and whose section
   * fills the main area.
   */
  chrome?: 'panel' | 'door'
}

type GitHubTokenUiStatus = Awaited<ReturnType<typeof gitApi.getGitHubTokenStatus>>

const EMPTY_PROJECT_KNOWLEDGE_ROOTS: Record<string, string | null> = {}
const NO_UPDATE_BADGE_CLIS: ReadonlySet<string> = new Set()

// The pages, in five groups that space alone separates (owner, 2026-12-13:
// Settings was regrouped so that each page holds one subject). An id that a
// page no longer has (`settled-chats`, `github`, `trackers`, `log`) is mapped
// onto its new page by `resolveInitialSettingsTab`, so no old link lands on an
// empty page.
const SETTINGS_TAB_IDS = [
  'general',
  'appearance',
  'sidebar',
  'chats',
  'dictation',
  'shortcuts',
  'agents',
  'dog',
  'residents',
  'browser',
  'worktrees',
  'git',
  'knowledge',
  'modules',
  'machines',
  'remote',
  'advanced',
] as const

type SettingsTabId = (typeof SETTINGS_TAB_IDS)[number]

// Line-weight rail glyph. Built-in tabs carry one from AppIcons; module sections
// reuse their own contributed `moduleSection.icon` (same shape).
type SettingsTabIcon = React.ComponentType<{ className?: string }>

// Declared in rail order: the flat order of this array (filtered to visible
// tabs, then module sections appended) drives index-based roving focus, so it
// must match the grouped visual order in `settingsTabGroups` below. Built-in
// tabs carry no description — the rail label + glyph orient, and each tab body
// self-titles via its own section headings; only module-contributed sections
// take a host-supplied page header (see `bodyContent`).
const settingsTabs: Array<{ id: SettingsTabId; label: string; icon: SettingsTabIcon }> = [
  // Updates, starting and quitting, and keeping the computer awake.
  { id: 'general', label: appCopy.settings.settingsPanel.general, icon: GeneralSettingsIcon },
  // Only what changes how the app looks.
  { id: 'appearance', label: appCopy.settings.settingsPanel.appearance, icon: AppearanceSettingsIcon },
  // The chat list's own settings: how it groups the chats, what each row
  // draws, and how the sidebar shows itself (owner request 2026-12-13).
  { id: 'sidebar', label: appCopy.settings.settingsPanel.sidebar, icon: SidebarSettingsIcon },
  // How a chat behaves, the extras around its message box, and the chats that
  // have come to rest (the Settled chats page folded in here).
  { id: 'chats', label: appCopy.settings.settingsPanel.chats, icon: ChatsSettingsIcon },
  // Dictation: the speech provider, its polish, the language and the
  // dictionary that the composer's microphone uses.
  { id: 'dictation', label: appCopy.settings.dictationSettingsTab.dictation, icon: DictationSettingsIcon },
  { id: 'shortcuts', label: appCopy.settings.settingsPanel.shortcuts, icon: ShortcutsSettingsIcon },
  // The agent CLIs on a machine, each a row that opens in place, and the
  // settings that are about the agents themselves.
  { id: 'agents', label: appCopy.settings.settingsPanel.agents, icon: AgentsSettingsIcon },
  // Dog, the app's orchestrator: whether he shows, his model and his compaction.
  { id: 'dog', label: appCopy.settings.dogSettingsTab.dog, icon: DogGlyph },
  // The long-lived agents: whether they are on, their model and their computer.
  { id: 'residents', label: appCopy.settings.residentsSettingsTab.yourAgents, icon: DogGlyph },
  // The built-in browser that agents use.
  { id: 'browser', label: appCopy.settings.settingsPanel.browser, icon: BrowserSettingsIcon },
  // Every worktree the agents work in and the pool they come from (owner,
  // 2026-10-05): where each is, who has it, what it costs on disk.
  { id: 'worktrees', label: appCopy.settings.settingsPanel.worktrees, icon: WorktreesSettingsIcon },
  // Git and the hosting provider, how commits and branches are named, and the
  // ticket trackers (Version control and Ticket trackers folded in here).
  { id: 'git', label: appCopy.settings.settingsPanel.gitAndIssues, icon: GithubSettingsIcon },
  { id: 'knowledge', label: appCopy.settings.settingsPanel.knowledge, icon: KnowledgeSettingsIcon },
  // Titled for what a person installs; the id stays `modules`, a persisted
  // deep-link target (the Extensions drawer, a disabled door's explainer).
  { id: 'modules', label: appCopy.settings.settingsPanel.extensions, icon: ModulesSettingsIcon },
  // Where agents run: every machine this desktop knows, in one list.
  { id: 'machines', label: appCopy.settings.settingsPanel.machines, icon: MachinesSettingsIcon },
  // Everything that can reach this app: the tailnet and its devices, local
  // apps and MCP clients.
  { id: 'remote', label: appCopy.settings.settingsPanel.remoteAccess, icon: RemoteSettingsIcon },
  // What most people never change, and the log of what went wrong (the Log
  // page folded in here).
  { id: 'advanced', label: appCopy.settings.settingsPanel.advanced, icon: AdvancedSettingsIcon },
]

// Rail groups. Labels are internal keys only — the rail separates groups by
// whitespace rather than printing a header — a printed group label would
// restate the rail's own grouping. Module-contributed
// sections render after these under the trailing 'extensions' group.
const settingsTabGroups: Array<{ label: string; ids: SettingsTabId[] }> = [
  { label: 'app', ids: ['general', 'appearance', 'sidebar', 'chats', 'dictation', 'shortcuts'] },
  { label: 'agents', ids: ['agents', 'dog', 'residents', 'browser', 'worktrees'] },
  { label: 'workspace', ids: ['git', 'knowledge', 'modules'] },
  { label: 'reach', ids: ['machines', 'remote'] },
  { label: 'advanced', ids: ['advanced'] },
]

// A rail entry: a built-in tab, or a module-contributed section rendered after
// the built-ins. Contributed tab ids carry a prefix so they can never collide
// with (or spoof) a built-in tab id.
type SettingsTabDescriptor = {
  id: string
  label: string
  // Rail glyph: built-in tabs carry one directly; module sections fall back to
  // their contributed `moduleSection.icon` at render time.
  icon?: SettingsTabIcon
  // Only module-contributed sections carry a description; the host renders it in
  // the section's page header (built-in tabs self-title and take no header).
  description?: string
  moduleSection?: RegisteredSettingsSection
}

function isSettingsTabId(value: unknown): value is SettingsTabId {
  return (SETTINGS_TAB_IDS as readonly unknown[]).includes(value)
}

// This module used to declare `INPUT_CLASS` and `ROW_INPUT_CLASS` — and so did
// the Providers page that stood here (a copy of the first) and `ProjectKnowledgeList` (a
// DIFFERENT field under the second's name: `--bg-surface` and full-width against
// this one's `--bg-app` and content-sized). All four are `ui/Input` now,
// in its default material, and the settings inset is its `md` step.
//
// What stays here is per-field CONTENT, not chrome. `font-mono` because a row
// input holds an identifier (a command, a model id, a token) rather than prose,
// and the two textarea shapes below, which differ by what the author is writing.
const MONO_FIELD = 'font-mono'
// Row controls are sized to their expected content, never stretched to the panel
// — 240px is the standard row measure. Passed with `fullWidth={false}` because
// Tailwind resolves two width utilities by stylesheet order, not string order.
const ROW_FIELD = 'w-60 max-w-full font-mono'

function RegistrySwitchRow({
  descriptor,
  checked,
  onChange,
  disabled,
}: {
  descriptor: SettingDescriptor
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
}) {
  if (descriptor.field.type !== 'switch') return null
  return <SettingToggle label={descriptor.label} enabled={checked} onChange={onChange} disabled={disabled} />
}

// One number field of a registry setting. Edits live in local string state so
// a half-typed or briefly-empty value isn't clamped/rounded out from under the
// user; the store (which clamps to the field's min/max) is written on blur or
// Enter. A blank/invalid commit reverts to the persisted value. `labelled` names
// the field by its descriptor when no row label points at it.
function CommittedNumberInput({
  descriptor,
  value,
  onCommit,
  labelled = false,
}: {
  descriptor: SettingDescriptor
  value: number
  onCommit: (value: number) => void
  labelled?: boolean
}) {
  const [draft, setDraft] = useState<string>(String(value))
  useEffect(() => {
    setDraft(String(value))
  }, [value])
  if (descriptor.field.type !== 'number') return null
  const { min, max, step } = descriptor.field
  const commit = (): void => {
    // Revert a blank/whitespace field to the persisted value — `Number('')` is 0
    // (finite), which would otherwise clamp to the field floor rather than
    // restore what the user had.
    const parsed = draft.trim() === '' ? NaN : Number(draft)
    if (!Number.isFinite(parsed)) {
      setDraft(String(value))
      return
    }
    // Clamp locally with the field's own bounds (they mirror the store
    // normalizer): when the clamped result equals the stored value the store
    // write is a no-op — no re-render, no sync effect — so the draft must be
    // corrected here or it keeps displaying the out-of-range text.
    const clamped = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, Math.round(parsed)))
    onCommit(clamped)
    setDraft(String(clamped))
  }
  return (
    <Input
      id={descriptor.id}
      aria-label={labelled ? descriptor.label : undefined}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      step={step}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (isImeKey(event)) return
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
      size="md"
      fullWidth={false}
      className={`w-20 text-right ${MONO_FIELD}`}
    />
  )
}

// Terminal memory, read as one sentence: "Pause idle terminals after 30
// minutes, except the 3 most recent". The count of recent terminals that are
// never paused was a row of its own until Settings was regrouped (owner,
// 2026-12-13); it folded into this row and keeps its own stored value, so a
// person who had changed it keeps the same behaviour.
function TerminalMemoryRow({
  minutesDescriptor,
  keepDescriptor,
}: {
  minutesDescriptor: SettingDescriptor
  keepDescriptor: SettingDescriptor
}) {
  const minutes = useWorkspaceStore((s) => s.appSettings.terminalIdleSuspendMinutes)
  const setMinutes = useWorkspaceStore((s) => s.setTerminalIdleSuspendMinutes)
  const count = useWorkspaceStore((s) => s.appSettings.terminalKeepRecentAlive)
  const setCount = useWorkspaceStore((s) => s.setTerminalKeepRecentAlive)
  return (
    <SettingsRow label={minutesDescriptor.label} htmlFor={minutesDescriptor.id}>
      <CommittedNumberInput descriptor={minutesDescriptor} value={minutes} onCommit={setMinutes} />
      <span className="text-body text-[color:var(--text-muted)]">
        {appCopy.settings.settingsRegistry.minutesExceptThe}
      </span>
      <CommittedNumberInput descriptor={keepDescriptor} value={count} onCommit={setCount} labelled />
      <span className="text-body text-[color:var(--text-muted)]">{appCopy.settings.settingsRegistry.mostRecent}</span>
    </SettingsRow>
  )
}

// The Agent CLIs' freshness and their re-check, on the band over the list
// that they refresh (owner, 2026-12-17: a page's controls sit in the page, not
// in the bar). The fact and the control that refreshes it share the band
// rather than stacking a toolbar on a status line.
function AgentCliRecheck({
  checkedAt,
  rechecking,
  onRecheck,
}: {
  checkedAt: number | null
  rechecking: boolean
  onRecheck: () => void
}) {
  // The meta has to age or it lies: "checked just now" would stay on screen
  // for an hour. The band reads the shared clock itself and draws again only
  // when the words change, so the minute stays honest without the whole
  // Agents tab re-rendering on every tick to draw "checked 3h ago" again.
  const now = useRelativeNowFor((at) => formatRelativeMsAgo(checkedAt, at))
  const freshness = formatRelativeMsAgo(checkedAt, now)
  return (
    <span className="flex items-center gap-1.5">
      {freshness ? (
        <span className="mr-1 text-meta text-[color:var(--text-subtle)]">
          {appCopy.settings.settingsPanel.checkedAgo(freshness)}
        </span>
      ) : null}
      <Tooltip content={appCopy.settings.settingsPanel.reCheckEveryCLIAnd}>
        <IconButton
          aria-label={
            rechecking
              ? appCopy.settings.settingsPanel.reCheckingEveryCLI
              : appCopy.settings.settingsPanel.reCheckEveryCLINow
          }
          disabled={rechecking}
          onClick={onRecheck}
        >
          {/* Detection on every machine can take a few seconds, so the
              glyph says it is running rather than the button going quiet. */}
          {rechecking ? <Spinner className="icon-sm" /> : <RefreshIcon />}
        </IconButton>
      </Tooltip>
    </span>
  )
}

// The mono mark for a version-control provider. The repo ships no brand logo for
// either of these — `git` and `gh` are command-line binaries whose identity IS
// their name — so the mark is the binary's name in the same 22px monogram box
// the tracker connections list uses, sized by ProviderRow's slot.
function VersionControlMark({ monogram }: { monogram: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-icon-lg items-center justify-center rounded-[var(--radius-xs)] border border-[color:var(--border-subtle)] bg-[color:var(--bg-app)] font-mono text-micro font-semibold text-[color:var(--text-muted)]"
    >
      {monogram}
    </span>
  )
}

// The state line for one provider row: the words from the view model, with the
// identifiers inside them mono. Every branch is a state the probe can actually
// report — there is no "unknown version" placeholder and no caption explaining
// what the provider is for.
//
// The install and auth lines are the only sentences on this page that carry more
// than a state, and they earn it: the one command that fixes the row is a
// consequence the screen cannot otherwise show.
function VersionControlStateLine({ view }: { view: VersionControlRowView }) {
  switch (view.kind) {
    case 'checking':
      return <>{appCopy.settings.settingsPanel.checking}</>
    case 'available':
      return <>{appCopy.settings.settingsPanel.available}</>
    case 'authenticated':
      return (
        <>
          {appCopy.settings.settingsPanel.authenticatedAs(<ProviderStateId key="login">{view.login}</ProviderStateId>)}
        </>
      )
    case 'unauthenticated':
      return (
        <>
          {appCopy.settings.settingsPanel.notAuthenticatedRun(
            <ProviderStateId key="command">{view.command}</ProviderStateId>,
          )}
        </>
      )
    case 'not-installed':
      return view.command ? (
        <>
          {appCopy.settings.settingsPanel.notInstalledRun(
            <ProviderStateId key="command">{view.command}</ProviderStateId>,
            Boolean(view.thenAuthenticate),
          )}
        </>
      ) : (
        <>
          {appCopy.settings.settingsPanel.notInstalledNoBinaryOnPath(
            <ProviderStateId key="binary">{view.binary}</ProviderStateId>,
          )}
        </>
      )
    case 'probe-failed':
      return <>{appCopy.settings.settingsPanel.availabilityUnknownTheCheckDid}</>
  }
}

// The version-control tab body: two spaced sections of provider rows over the
// read-only probe, and the GitHub access token behind the GitHub row's own
// disclosure.
//
// Its own component so the probe runs when the tab mounts, not when the Settings
// dialog opens: the channel spawns a login shell per provider plus `gh auth
// status` and has no cache in front of it, so it is called on mount and on an
// explicit re-check, never per render.
//
// **No enablement switch, deliberately.** The mockup draws one per row, but this
// product has no git or GitHub enablement to write to: git's backend is
// foundational (always registered, because editor and explorer decorations call
// it unconditionally), the `git` module override governs the Git *panel* — a
// different fact, already owned by the Modules tab — and GitHub has no module at
// all. ProviderRow's contract is explicit that a host with no real enablement
// state passes no switch rather than rendering a dead one, and a switch that
// only looks like it does something is worse than the absence of one. The dot
// and the state line carry health; nothing here pretends to carry enablement.
export function VersionControlSections({ githubToken }: { githubToken: React.ReactNode }) {
  const [probes, setProbes] = useState<Partial<Record<VersionControlProviderId, VersionControlProviderProbe>>>({})
  // Git on the other machines of this computer (the WSL machines turned on in
  // Settings ▸ Machines), each its own row: a WSL workspace's git is its
  // distribution's (owner decision 2026-09-24). Empty on macOS and Linux.
  const [machineProbes, setMachineProbes] = useState<VersionControlProviderProbe[]>([])
  const [probeStatus, setProbeStatus] = useState<VersionControlProbeStatus>('loading')
  const [probeError, setProbeError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [expandedId, setExpandedId] = useState<VersionControlProviderId | null>(null)
  const sections = useMemo(() => versionControlSections(), [])
  const platform = hostPlatform()

  const runProbe = useCallback(async () => {
    if (typeof gitApi.probeVersionControlProviders !== 'function') {
      // An older preload than this renderer. Named as the missing capability it
      // is, rather than letting the call throw a TypeError whose message would
      // reach the screen as "… is not a function".
      setProbeStatus('error')
      setProbeError(null)
      return
    }
    setChecking(true)
    try {
      const results = await gitApi.probeVersionControlProviders()
      // Replace rather than merge: a re-check is a fresh reading of the machine,
      // so a provider that disappeared must not keep its old version line.
      setProbes(Object.fromEntries(results.filter((result) => !result.machine).map((result) => [result.id, result])))
      setMachineProbes(results.filter((result) => result.machine))
      setProbeStatus('ready')
      setProbeError(null)
    } catch (error) {
      // The whole round-trip failed, which is one fact about the list — stated
      // once under the first band rather than repeated down every row. The rows
      // keep whatever they had already resolved; only the ones with no answer
      // read as unknown.
      setProbeStatus('error')
      setProbeError(error instanceof Error ? error.message : String(error))
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    void runProbe()
  }, [runProbe])

  return (
    <div>
      {/* Both sections read from the same round-trip, so the control that
          refreshes it sits on the first section's band, beside what it checks
          (owner, 2026-12-17: a page's controls sit in the page, not in the bar). */}
      <SettingsPageHeader title={appCopy.settings.settingsPanel.gitAndIssues} />
      <div className="space-y-6">
        {sections.map((section, index) => (
          <section key={section.id} aria-labelledby={`version-control-${section.id}`} className="space-y-2">
            <SettingsSectionTitle
              id={`version-control-${section.id}`}
              action={
                index === 0 ? (
                  <Tooltip content={appCopy.settings.settingsPanel.reCheckNow}>
                    <IconButton
                      aria-label={appCopy.settings.settingsPanel.reCheckNow}
                      disabled={checking}
                      onClick={() => void runProbe()}
                    >
                      {checking ? <Spinner className="icon-sm" /> : <RefreshIcon />}
                    </IconButton>
                  </Tooltip>
                ) : undefined
              }
            >
              {section.title}
            </SettingsSectionTitle>

            {/* The app's one error card, not a tone-bar: a 1px hairline, the soft
              tint, and the tone glyph, with the raw message behind "Show
              details" rather than inline. No action of its own — the re-check
              control that would retry it sits on the band above. */}
            {index === 0 && probeStatus === 'error' ? (
              <InlineNotice
                tone="warn"
                title={appCopy.settings.settingsPanel.versionControlCouldNotBe}
                detail={probeError ?? undefined}
              />
            ) : null}

            {/* The list card (setting-row → The list card, 2026-09-15): the band
              above names the group, the card is its one edge, and the rows sit
              full-bleed inside it — as the Remote tab's machines do. */}
            <SettingCard as="ul" ariaLabel={section.title}>
              {section.providers.map((spec) => {
                const view = resolveVersionControlRow(spec, probes[spec.id], probeStatus, platform)
                // Only GitHub has per-instance configuration to reveal (the app's own
                // access token). ProviderRow draws no chevron for a row with nothing
                // behind it, so git renders as a plain row rather than an empty
                // disclosure.
                const detail = spec.id === 'gh' ? githubToken : null
                // One row per machine for git: this one, then each WSL machine.
                const others = spec.id === 'git' ? machineProbes : []
                return (
                  <React.Fragment key={spec.id}>
                    <ProviderRow
                      as="li"
                      surface="card"
                      icon={<VersionControlMark monogram={spec.monogram} />}
                      health={view.tone}
                      name={others.length > 0 ? `${spec.label} — This PC (Windows)` : spec.label}
                      version={view.version}
                      stateLine={<VersionControlStateLine view={view} />}
                      expanded={expandedId === spec.id}
                      onExpandedChange={(next) => setExpandedId(next ? spec.id : null)}
                    >
                      {detail}
                    </ProviderRow>
                    {others.map((probe) => {
                      // A distribution has no install command this app can name
                      // (apt, dnf, pacman…), so a missing git names the binary.
                      const machineView = resolveVersionControlRow(spec, probe, probeStatus, 'linux')
                      return (
                        <ProviderRow
                          key={`${spec.id}:${probe.machine?.hostId}`}
                          as="li"
                          surface="card"
                          icon={<VersionControlMark monogram={spec.monogram} />}
                          health={machineView.tone}
                          name={`${spec.label} — ${probe.machine?.label ?? ''}`}
                          version={machineView.version}
                          stateLine={<VersionControlStateLine view={machineView} />}
                        />
                      )
                    })}
                  </React.Fragment>
                )
              })}
            </SettingCard>
          </section>
        ))}
      </div>
    </div>
  )
}

export default function SettingsPanel({
  onClose,
  checkForUpdatesOnOpen = false,
  checkForUpdatesRequestId,
  initialTab = null,
  onTabChange,
  agentsMachineRequest,
  chrome = 'panel',
}: Props) {
  const activeWorkspace = useWorkspaceStore((s) => selectActiveWorkspace(s) ?? null)
  // The page's way out, the Chats row at the head of its sections. Closes by
  // Settings' own route — the generic one clears the active surface but not the
  // request that opened this page, so the next cog press would reopen on the
  // section you left rather than the one you asked for. Harmless in the panel
  // chrome, which never reads it.
  const doorBack = useSurfaceBackNav(onClose)
  // The row says Chats, and leaving the page shows them: the sidebar lists
  // the chats beside everything but Settings.
  const backToChats = doorBack.onBack
  // Settled chats' Open: the chat becomes the active one and Settings gets out
  // of the way. `setActiveWorkspace` clears the routed surfaces itself; the
  // explicit close is what clears the request that opened this page, so the
  // next cog press does not reopen on this tab.
  const setActiveWorkspace = useWorkspaceStore((s) => s.setActiveWorkspace)
  const openSettledChat = useCallback(
    (id: string) => {
      setActiveWorkspace(id)
      onClose()
    },
    [setActiveWorkspace, onClose],
  )
  // Another environment's settled chat opens where it is, by the opener the
  // sidebar's rows use (a window event: Settings has no path to it).
  const openSettledEnvironmentChat = useCallback(
    (spec: RemoteSessionOpenSpec) => {
      requestEnvironmentChatOpen(spec)
      onClose()
    },
    [onClose],
  )
  const cliRuntimes = useWorkspaceStore((s) => s.appSettings.cliRuntimes)
  const pluginCatalogEntries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const refreshCliAvailability = useWorkspaceStore((s) => s.refreshCliAvailability)
  // Session-scoped: adoption runs at the first workspace creation, and this is
  // where its outcome is reported. Null (and so silent) in every later session.
  const agentConfigAdoptionResult = useWorkspaceStore((s) => s.agentConfigAdoptionResult)
  const cliAvailabilityCheckedAt = useWorkspaceStore((s) => s.cliAvailabilityCheckedAt)
  const refreshCliVersionAdvisories = useWorkspaceStore((s) => s.refreshCliVersionAdvisories)
  const checkCliVersions = useWorkspaceStore((s) => s.checkCliVersions)
  const setCheckCliVersions = useWorkspaceStore((s) => s.setCheckCliVersions)
  // The organisation's managed policy may lock the version check, or only set its default.
  const managedPolicy = useManagedPolicy()
  const cliVersionChecks = policedSetting(
    managedPolicy,
    'checkCliVersions',
    checkCliVersions,
    DEFAULT_CHECK_CLI_VERSIONS,
  )
  const installedPluginRows = useMemo(() => orderInstalledPlugins(pluginCatalogEntries), [pluginCatalogEntries])
  const projectKnowledgeRoots = useWorkspaceStore(
    (s) => s.appSettings.projectKnowledgeRoots ?? EMPTY_PROJECT_KNOWLEDGE_ROOTS,
  )
  const moduleEnablement = useWorkspaceStore((s) => s.appSettings.modules)
  // Module-contributed sections render after every built-in tab, in the
  // registry's stable order (order hint, then id). Disabling a module drops
  // its section reactively; persisted values stay in the module namespace.
  // A batch of extensions landing or leaving (installed, uninstalled, trust
  // granted or revoked) changes what is enabled without changing the switches.
  const [moduleRegistryGeneration, setModuleRegistryGeneration] = useState(0)
  useEffect(() => onThirdPartyRendererModulesLoaded(() => setModuleRegistryGeneration((n) => n + 1)), [])
  const moduleSections = useMemo(
    () => getRendererHost().getSettingsSections((moduleId) => selectModuleEnabled(moduleEnablement, moduleId)),
    // moduleRegistryGeneration is the signal, not an input the body reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [moduleEnablement, moduleRegistryGeneration],
  )
  const visibleSettingsTabs = useMemo(
    (): SettingsTabDescriptor[] => [
      // Machines is on every platform: every machine this desktop knows is
      // listed there, this one and the paired desktops included.
      ...settingsTabs,
      ...moduleSections.map((section) => ({
        id: moduleSectionTabId(section.id),
        label: section.label,
        description: section.description ?? appCopy.settings.settingsPanel.fromTheModule(section.moduleId),
        moduleSection: section,
      })),
    ],
    [moduleSections],
  )
  const appearanceTheme = useWorkspaceStore((s) => s.appSettings.appearance.theme)
  const setAppearanceTheme = useWorkspaceStore((s) => s.setAppearanceTheme)
  const appearanceWindowMaterial = useWorkspaceStore((s) => s.appSettings.appearance.windowMaterial)
  const setAppearanceWindowMaterial = useWorkspaceStore((s) => s.setAppearanceWindowMaterial)
  const agentCharacters = useWorkspaceStore((s) => s.appSettings.appearance.agentCharacters)
  const setAppearanceAgentCharacters = useWorkspaceStore((s) => s.setAppearanceAgentCharacters)
  const usageLimits = useWorkspaceStore((s) => s.appSettings.appearance.usageLimits)
  const setAppearanceUsageLimits = useWorkspaceStore((s) => s.setAppearanceUsageLimits)
  const quietProjectIcons = useWorkspaceStore((s) => s.appSettings.appearance.quietProjectIcons)
  const setAppearanceQuietProjectIcons = useWorkspaceStore((s) => s.setAppearanceQuietProjectIcons)
  const chatPills = useWorkspaceStore((s) => s.appSettings.appearance.chatPills)
  const setAppearanceChatPills = useWorkspaceStore((s) => s.setAppearanceChatPills)
  const isMac = window.api.platform === 'darwin'
  const chatListView = useWorkspaceStore((s) => s.chatListView)
  const sidebarWorkingSection = useWorkspaceStore((s) => s.appSettings.sidebarWorkingSection)
  const setSidebarWorkingSection = useWorkspaceStore((s) => s.setSidebarWorkingSection)
  const sidebarHoverReveal = useWorkspaceStore((s) => s.appSettings.sidebarHoverReveal)
  const setSidebarHoverReveal = useWorkspaceStore((s) => s.setSidebarHoverReveal)
  const openFilesInExternalWindow = useWorkspaceStore((s) => s.openFilesInExternalWindow)
  const setOpenFilesInExternalWindow = useWorkspaceStore((s) => s.setOpenFilesInExternalWindow)
  const setChatListView = useWorkspaceStore((s) => s.setChatListView)
  const keepRunningInBackground = useWorkspaceStore((s) => s.appSettings.keepRunningInBackground)
  const setKeepRunningInBackground = useWorkspaceStore((s) => s.setKeepRunningInBackground)
  const activeKnowledgeConfig = resolveProjectKnowledgeConfig(activeWorkspace?.folderPath, projectKnowledgeRoots)
  const activeProjectRoot = activeKnowledgeConfig?.projectRoot ?? activeWorkspace?.folderPath ?? null
  // The app update as main reports it, shared with the Settings badges
  // (appUpdateStore) so the version row and the badge on General are one answer.
  const updateState = useAppUpdateStore((s) => s.state)
  const setUpdateState = useAppUpdateStore((s) => s.setState)
  const updateBadges = useSettingsUpdateBadges()
  const [updateActionPending, setUpdateActionPending] = useState(false)
  const [githubTokenStatus, setGithubTokenStatus] = useState<GitHubTokenUiStatus | null>(null)
  // Which transport the skills service reads repositories over, because the
  // cadence line below is a different sentence on each (git-transport ruling,
  // owner 2026-09-08). Null until the answer lands: guessing 'api' told a
  // machine with git that it checks once a day, which was simply false
  // (review, 2026-09-09) — the line waits for the fact instead.
  const [skillRepoTransport, setSkillRepoTransport] = useState<SkillRepoTransport | null>(null)
  const [githubTokenDraft, setGithubTokenDraft] = useState('')
  const [githubTokenMessage, setGithubTokenMessage] = useState('')
  const [githubTokenPending, setGithubTokenPending] = useState(false)
  // True while the user is replacing an already-saved token; the write-only
  // input only renders when there is nothing saved or a replace is underway.
  const [githubTokenEditing, setGithubTokenEditing] = useState(false)
  // Built-in tab ids plus `module-section:<id>` for contributed sections. An
  // initialTab may name either; unknown values fall back to the default tab.
  // (Deep-links to the folded MCPs / Skill packs / Extensions tabs are routed to
  // the Connectors surface upstream in the store, so they never reach here.)
  const [activeSettingsTab, setActiveSettingsTab] = useState<string>(() => {
    const resolved = resolveInitialSettingsTab(initialTab)
    if (isSettingsTabId(resolved)) return resolved
    // A deep-link may land on a contributed section; a section that isn't
    // actually visible falls back to the first visible tab via the effect below.
    if (typeof resolved === 'string' && resolved.startsWith(MODULE_SECTION_TAB_PREFIX)) return resolved
    return 'general'
  })

  // The section the person (or a rule of the page) chose, said to the page's
  // host as well, so the window's history holds it. A section that came IN as
  // `initialTab` is not said back: the host already holds it.
  const onTabChangeRef = useRef(onTabChange)
  onTabChangeRef.current = onTabChange
  // `inPlace` is for the arrow keys, where the selection follows focus: the
  // host moves its history entry rather than adding a stop for each section
  // passed. A click or Enter is a choice, and adds one.
  const showSettingsTab = useCallback((tabId: string, how?: { inPlace?: boolean }) => {
    setActiveSettingsTab(tabId)
    onTabChangeRef.current?.(tabId, how)
  }, [])

  const searchingRef = useRef(false)
  useEffect(() => {
    const resolved = resolveInitialSettingsTab(initialTab)
    if (isSettingsTabId(resolved) || (typeof resolved === 'string' && resolved.startsWith(MODULE_SECTION_TAB_PREFIX))) {
      setActiveSettingsTab(resolved)
      // A search moves the page as its words are typed, and the next letter
      // belongs in the field: focus stays there.
      if (!searchingRef.current) window.requestAnimationFrame(() => tabRefs.current[resolved]?.focus())
      // An old page that folded into this one (the Log, Settled chats, Ticket
      // trackers) is shown where it now sits, once the page has drawn. A toast
      // that opens one log entry is the exception: that row scrolls itself
      // into view, and this would move it off screen again.
      const part = settingsPagePart(initialTab)
      if (part && !(part === 'log' && takeLogEntryReveal())) {
        window.requestAnimationFrame(() =>
          document.getElementById(settingsPagePartId(part))?.scrollIntoView?.({ block: 'start' }),
        )
      }
    } else if (resolved === null) {
      // Back to a page that was opened plainly: its first section.
      setActiveSettingsTab('general')
    }
  }, [initialTab])

  // Refresh CLI detection when the Agents tab opens so every row shows current
  // status. Cache-respecting (no force), so it's a cheap no-op when fresh.
  useEffect(() => {
    if (activeSettingsTab !== 'agents') return
    void refreshCliAvailability({ cliRuntimes })
  }, [activeSettingsTab, refreshCliAvailability, cliRuntimes])

  // Which machine's agent CLIs the Agents tab lists (owner ruling 2026-09-24):
  // this one, and each WSL distribution turned on in Settings ▸ Machines. One
  // machine — every macOS and Linux install, and Windows with no distribution
  // on — draws no switcher, and the tab is the one it always was. The pick is
  // the window's last one while that machine is still offered, else this one.
  // Listed only once the Agents tab is shown: on Windows the first listing can
  // start WSL, and opening Settings on General should not.
  const { listing: agentsHostListing } = useExecutionHosts({ enabled: activeSettingsTab === 'agents' })
  const agentsMachineOptions = useMemo(
    () => agentsMachines(agentsHostListing, executionHostLabel(LOCAL_HOST_ID, hostPlatform())),
    [agentsHostListing],
  )
  const [pickedAgentsMachine, setPickedAgentsMachine] = useState<ExecutionHostId | null>(
    () => agentsMachineRequest?.hostId ?? lastAgentsMachine(),
  )
  const agentsMachine = resolveAgentsMachine(agentsMachineOptions, pickedAgentsMachine)
  const selectAgentsMachine = useCallback((id: ExecutionHostId) => {
    rememberAgentsMachine(id)
    setPickedAgentsMachine(id)
  }, [])
  // An opener that knows which machine its news is about (a CLI update toast,
  // its bell row, a card that named the retired Agent CLIs view) selects it —
  // on first mount through the state above, and on every later request here.
  const agentsMachineRequestId = agentsMachineRequest?.requestId
  const agentsMachineRequestHost = agentsMachineRequest?.hostId
  useEffect(() => {
    if (agentsMachineRequestId === undefined || !agentsMachineRequestHost) return
    selectAgentsMachine(agentsMachineRequestHost)
    // A machine request is always about the Agents tab, even when the panel was
    // already open on the same `initialTab` and the person has since moved on.
    showSettingsTab('agents')
  }, [agentsMachineRequestId, agentsMachineRequestHost, selectAgentsMachine, showSettingsTab])
  const agentsCliIds = useMemo(() => installedPluginRows.map((plugin) => plugin.id), [installedPluginRows])
  // A WSL machine is probed only while its list is on screen: asking starts a
  // process inside the distribution.
  const agentsMachineCli = useMachineCliAvailability(
    activeSettingsTab === 'agents' ? agentsMachine.id : LOCAL_HOST_ID,
    agentsCliIds,
  )
  const agentsOnWsl = agentsMachine.id !== LOCAL_HOST_ID
  const agentCliRuns = useAgentCliRuns()
  const customAgentInstall = useCustomAgentInstall()
  // Re-check is the one time after startup that detection runs again: main
  // detects every CLI on every machine the switcher offers, then compares
  // against the registry, and both lists read that answer back. The hourly
  // check never detects, so a CLI installed or removed outside the app shows
  // here once this is pressed.
  const [agentsRechecking, setAgentsRechecking] = useState(false)
  // Re-check asks a WSL machine's `gh` again too.
  const [agentsGhRecheck, setAgentsGhRecheck] = useState(0)
  const reloadAgentsMachine = agentsMachineCli.reload
  const recheckAgentClis = useCallback(async () => {
    setAgentsRechecking(true)
    setAgentsGhRecheck((count) => count + 1)
    try {
      await refreshCliVersionAdvisories({ detect: true, ...(checkCliVersions ? { force: true } : {}) })
      await refreshCliAvailability({ cliRuntimes })
      // After detection, so a CLI updated or signed in since is asked as it is
      // now, and what it lists replaces what the pickers hold.
      await forceCliModelRefresh(useWorkspaceStore)
      reloadAgentsMachine()
    } finally {
      setAgentsRechecking(false)
    }
  }, [checkCliVersions, cliRuntimes, refreshCliAvailability, refreshCliVersionAdvisories, reloadAgentsMachine])

  // If the active tab is no longer visible (e.g. the Mobile module was disabled
  // while its tab was active), fall back to the first visible tab so the panel
  // body never goes blank on a hidden tab. The panel's own state only: written
  // back, the swap would be a history entry of its own, and Back to the hidden
  // section would swap and add it again, so Back could never leave Settings.
  useEffect(() => {
    if (!visibleSettingsTabs.some((tab) => tab.id === activeSettingsTab)) {
      setActiveSettingsTab(visibleSettingsTabs[0]?.id ?? 'general')
    }
  }, [visibleSettingsTabs, activeSettingsTab])
  // Keyed by tab id; contributed `module-section:*` ids join the built-ins, so
  // the map is open-keyed rather than a closed SettingsTabId record.
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const autoCheckStartedRef = useRef(false)
  const lastUpdateRequestIdRef = useRef<number | null>(null)

  useEffect(() => {
    let cancelled = false
    void gitApi.getGitHubTokenStatus().then((status) => {
      if (!cancelled) setGithubTokenStatus(status)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (typeof agentSkillsApi.skillsListSources !== 'function') return
    let cancelled = false
    void agentSkillsApi
      .skillsListSources()
      .then((result) => {
        if (!cancelled && result.ok) setSkillRepoTransport(result.transport ?? 'api')
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  // The window's shell keeps the store current too; subscribing here as well is
  // what a panel mounted on its own (tests, the door chrome) needs.
  useEffect(() => subscribeAppUpdateState(), [])

  const checkForUpdates = useCallback(async () => {
    setUpdateActionPending(true)
    try {
      const result = await window.api.updateCheck()
      setUpdateState(result.state)
    } finally {
      setUpdateActionPending(false)
    }
  }, [setUpdateState])

  useEffect(() => {
    if (typeof checkForUpdatesRequestId === 'number') {
      if (lastUpdateRequestIdRef.current === checkForUpdatesRequestId) return
      lastUpdateRequestIdRef.current = checkForUpdatesRequestId
      void checkForUpdates()
      return
    }

    if (!checkForUpdatesOnOpen || autoCheckStartedRef.current) return
    autoCheckStartedRef.current = true
    void checkForUpdates()
  }, [checkForUpdates, checkForUpdatesOnOpen, checkForUpdatesRequestId])

  const onUpdateChannelResult = useCallback(
    (result: { state: AppUpdateState }) => setUpdateState(result.state),
    [setUpdateState],
  )

  const downloadUpdate = useCallback(async () => {
    setUpdateActionPending(true)
    try {
      const result = await window.api.updateDownload()
      setUpdateState(result.state)
    } finally {
      setUpdateActionPending(false)
    }
  }, [setUpdateState])

  // The press shows at once (the button goes busy before main is asked), and
  // main's `installing` state keeps it busy until the app hands over.
  const restartToInstall = useCallback(async () => {
    setUpdateActionPending(true)
    try {
      const result = await window.api.updateQuitAndInstall()
      setUpdateState(result.state)
    } finally {
      setUpdateActionPending(false)
    }
  }, [setUpdateState])

  const setAutoDownload = useCallback(
    async (enabled: boolean) => {
      setUpdateState(await window.api.updateSetAutoDownload(enabled))
    },
    [setUpdateState],
  )

  const saveGitHubToken = useCallback(async () => {
    const token = githubTokenDraft.trim()
    if (!token) {
      setGithubTokenMessage(appCopy.settings.settingsPanel.pasteATokenBeforeSaving)
      return
    }

    setGithubTokenPending(true)
    setGithubTokenMessage('')
    try {
      const status = await gitApi.setGitHubToken(token)
      setGithubTokenStatus(status)
      setGithubTokenDraft('')
      setGithubTokenEditing(false)
      setGithubTokenMessage(appCopy.settings.settingsPanel.savedBuildDogCanNowRead)
    } catch (error) {
      setGithubTokenMessage(
        error instanceof Error ? error.message : appCopy.settings.settingsPanel.couldNotSaveTheGitHub,
      )
    } finally {
      setGithubTokenPending(false)
    }
  }, [githubTokenDraft])

  const clearGitHubToken = useCallback(async () => {
    setGithubTokenPending(true)
    setGithubTokenMessage('')
    try {
      const status = await gitApi.clearGitHubToken()
      setGithubTokenStatus(status)
      setGithubTokenDraft('')
      setGithubTokenEditing(false)
      setGithubTokenMessage(
        status.configured && status.source === 'environment'
          ? appCopy.settings.settingsPanel.savedTokenClearedGitHubImports
          : appCopy.settings.settingsPanel.gitHubTokenCleared,
      )
    } catch (error) {
      setGithubTokenMessage(
        error instanceof Error ? error.message : appCopy.settings.settingsPanel.couldNotClearTheGitHub,
      )
    } finally {
      setGithubTokenPending(false)
    }
  }, [])

  // Write-only token entry: render the input only when nothing is saved or the
  // user is replacing; a saved token reads as meta text plus Replace/Clear.
  const githubTokenInputVisible = githubTokenStatus !== null && (githubTokenEditing || !githubTokenStatus.configured)
  const cadenceLine = skillRepoTransport
    ? sourceUpdateCadenceLine(githubTokenStatus?.configured === true, skillRepoTransport)
    : null

  const activeTab = visibleSettingsTabs.find((tab) => tab.id === activeSettingsTab) ?? visibleSettingsTabs[0]
  // Search over the settings (settingsSearch.ts), shown by contrast (owner,
  // 2026-12-09): while the field holds words, the sections that hold nothing
  // found drop back, the page moves to the section of the best match, and on
  // the page everything but the found settings is dimmed. No colour is added:
  // what was found keeps its full ink and the rest drops back. Emptying the field puts everything back.
  const [searchQuery, setSearchQuery] = useState('')
  const searchIndex = useMemo(
    () =>
      buildSettingsSearchIndex(
        visibleSettingsTabs.map((tab) => ({ id: tab.id, label: tab.label, terms: tab.description })),
        clientSupports('tailnet-admin') ? 'tailnet' : 'browsers',
      ),
    [visibleSettingsTabs],
  )
  const searchResults = useMemo(() => searchSettings(searchIndex, searchQuery), [searchIndex, searchQuery])
  const searching = searchQuery.trim() !== ''
  searchingRef.current = searching
  // The sections that hold something found, in the order the rail draws them.
  const searchSections = useMemo(() => {
    const found = new Set(searchResults.map((result) => result.tab))
    return visibleSettingsTabs.map((tab) => tab.id).filter((id) => found.has(id))
  }, [searchResults, visibleSettingsTabs])
  // Typing moves the page to the best match, in place: a search is one stop in
  // the window's history, not one for each letter.
  const changeSearchQuery = useCallback(
    (next: string) => {
      setSearchQuery(next)
      const best = searchSettings(searchIndex, next)[0]
      if (best) showSettingsTab(best.tab, { inPlace: true })
    },
    [searchIndex, showSettingsTab],
  )
  const stepSearchSection = useCallback(
    (direction: 1 | -1) => {
      if (searchSections.length === 0) return
      const at = searchSections.indexOf(activeSettingsTab)
      const next = searchSections[(at + direction + searchSections.length) % searchSections.length]
      showSettingsTab(next, { inPlace: true })
    },
    [searchSections, activeSettingsTab, showSettingsTab],
  )
  // What the page lights: the found settings of the section on screen. A
  // section found by its own name is the result as a whole, so nothing on its
  // page drops back.
  const spotlightLabels = useMemo(() => {
    const here = searchResults.filter((result) => result.tab === activeSettingsTab)
    if (here.some((result) => result.section && result.byName)) return []
    return here.filter((result) => !result.section).map((result) => result.label)
  }, [searchResults, activeSettingsTab])
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const spotlightLayerRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (spotlightLabels.length === 0 || !bodyRef.current || !spotlightLayerRef.current) return
    return spotlightSettings(bodyRef.current, spotlightLayerRef.current, spotlightLabels)
  }, [spotlightLabels])

  const idleSuspendDescriptor = getSettingDescriptor('terminal-idle-suspend-minutes')
  const keepRecentAliveDescriptor = getSettingDescriptor('terminal-keep-recent-alive')
  const backgroundModeDescriptor = getSettingDescriptor('keep-running-in-background')

  const onSettingsTabKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
      const keyToIndex: Record<string, number> = {
        ArrowDown: (index + 1) % visibleSettingsTabs.length,
        ArrowRight: (index + 1) % visibleSettingsTabs.length,
        ArrowUp: (index - 1 + visibleSettingsTabs.length) % visibleSettingsTabs.length,
        ArrowLeft: (index - 1 + visibleSettingsTabs.length) % visibleSettingsTabs.length,
        Home: 0,
        End: visibleSettingsTabs.length - 1,
      }
      const nextIndex = keyToIndex[event.key]
      if (nextIndex === undefined) return
      event.preventDefault()
      const nextTab = visibleSettingsTabs[nextIndex]
      showSettingsTab(nextTab.id, { inPlace: true })
      window.requestAnimationFrame(() => tabRefs.current[nextTab.id]?.focus())
    },
    [visibleSettingsTabs, showSettingsTab],
  )

  // Flat index into visibleSettingsTabs for roving focus; the grouped rail
  // renders in the same order, so arrow keys move in visual order.
  const tabIndexById = new Map(visibleSettingsTabs.map((tab, index) => [tab.id, index] as const))
  // Module-contributed sections trail the built-in groups as one final group.
  // (The built-in Extensions tab folded into the Connectors surface — T3.)
  const moduleSectionTabs = visibleSettingsTabs.filter((tab) => tab.moduleSection)
  const railGroups = [
    ...settingsTabGroups
      .map((group) => ({
        label: group.label,
        tabs: group.ids
          .map((id) => visibleSettingsTabs.find((tab) => tab.id === id))
          .filter((tab): tab is SettingsTabDescriptor => tab !== undefined),
      }))
      .filter((group) => group.tabs.length > 0),
    ...(moduleSectionTabs.length > 0 ? [{ label: 'extensions', tabs: moduleSectionTabs }] : []),
  ]

  // Groups carry no printed header — they read as one list separated by a
  // whitespace gap. `label` stays as the React key only.
  //
  // The column is a rail, so it takes the rail's scrollport inset
  // (`--sem-space-2xs`, 4px — design-system/patterns/context-rail.html) rather
  // than sitting flush against the modal's edge: 4 + 8 (row padding) + 16 (icon
  // slot) + 8 (gap) is the 36px title line every other rail in the product puts
  // its labels on, and the inset is what keeps a row's hover fill off the edge.
  // It scrolls here too — the category list outgrows a short window, and the
  // shell's aside does not scroll for it.
  const sectionsNode = (
    <div
      role="tablist"
      aria-label={appCopy.settings.settingsPanel.settingsCategories}
      aria-orientation="vertical"
      className="min-h-0 flex-1 overflow-y-auto px-1 py-2"
    >
      {railGroups.map((group) => (
        <div key={group.label} className="mt-3 first:mt-0">
          <div className="grid grid-cols-2 gap-0.5 md:grid-cols-1">
            {group.tabs.map((tab) => (
              <SettingsTabButton
                key={tab.id}
                ref={(node) => {
                  tabRefs.current[tab.id] = node
                }}
                tab={tab}
                active={activeSettingsTab === tab.id}
                dimmed={searching && !searchSections.includes(tab.id)}
                badge={tab.id === 'general' ? updateBadges.general : tab.id === 'agents' ? updateBadges.agents : null}
                onClick={() => showSettingsTab(tab.id)}
                onKeyDown={(event) => onSettingsTabKeyDown(event, tabIndexById.get(tab.id) ?? 0)}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
  // The search heads the column, outside the scrollport, so it stays put while
  // the sections or the results scroll under it.
  const sidebarNode = (
    <>
      <SettingsSearchField
        query={searchQuery}
        onQueryChange={changeSearchQuery}
        onStep={stepSearchSection}
        nothingFound={searching && searchResults.length === 0}
      />
      {sectionsNode}
    </>
  )

  // Form tabs read in a capped measure; catalog/table tabs (tile grids, the
  // shortcuts editor) keep the full panel width. Worktrees is a form over a
  // table of five columns, which the form's measure cut to a word or two each:
  // it takes a wider one, still capped so its settings rows stay readable.
  const fullWidthTab = activeTab.id === 'shortcuts'
  const measure = fullWidthTab
    ? undefined
    : activeTab.id === 'worktrees'
      ? 'mx-auto max-w-[960px]'
      : 'mx-auto max-w-[720px]'

  const bodyContent = (
    <div className={`relative ${measure ?? ''}`} ref={bodyRef}>
      {/* Built-in tabs self-title via their own section headings and the rail
          orientation, so they take no page header. Module-contributed sections
          render a third-party component with no title of its own, so the host
          supplies the section's heading (icon + label) here. */}
      {activeTab.moduleSection ? <SettingsPageHeader title={activeTab.label} /> : null}

      {activeSettingsTab === 'appearance' ? (
        <div
          role="tabpanel"
          id="settings-panel-appearance"
          aria-labelledby="settings-tab-appearance"
          className="space-y-5"
        >
          <SettingsPageHeader title={appCopy.settings.settingsPanel.appearance} />
          <AppThemePicker value={appearanceTheme} onChange={setAppearanceTheme} />
          <SystemThemeRows />
          {/* Only what changes how the app looks (owner, 2026-12-13). The
              message box's extras moved to Chats, Dog's switch to his own page,
              and the reading rows that few people change to Advanced. */}
          <SettingCard>
            <SettingsRow label={appCopy.settings.settingsPanel.windowMaterial}>
              {/* A value choice, so the kit's segmented control: one tab stop,
                  arrow keys, and a neutral selected segment — not an
                  aria-pressed pair painted with the accent. Glass needs the
                  OS's vibrancy, so it is offered on macOS only, and the value
                  shown is the material the window actually wears (a stored
                  glass reads as tinted elsewhere). */}
              <SegmentedControl<WindowMaterial>
                ariaLabel={appCopy.settings.settingsPanel.windowMaterial}
                items={[
                  ...(isMac ? [{ value: 'glass' as const, label: appCopy.settings.settingsPanel.glass }] : []),
                  { value: 'tinted', label: appCopy.settings.settingsPanel.tinted },
                  { value: 'solid', label: appCopy.settings.settingsPanel.solid },
                ]}
                value={effectiveWindowMaterial(appearanceWindowMaterial, window.api.platform)}
                onChange={setAppearanceWindowMaterial}
              />
            </SettingsRow>
            <ChatLayoutRows />
            <SettingToggle
              label={appCopy.settings.settingsPanel.agentCharacters}
              enabled={agentCharacters}
              onChange={setAppearanceAgentCharacters}
            />
          </SettingCard>
          <SettingCard>
            <FontAppearanceRows />
          </SettingCard>
        </div>
      ) : null}

      {activeSettingsTab === 'sidebar' ? (
        <div role="tabpanel" id="settings-panel-sidebar" aria-labelledby="settings-tab-sidebar" className="space-y-5">
          <SettingsPageHeader title={appCopy.settings.settingsPanel.sidebar} />
          {/* How the chat rail lists conversations by default.
              The default lives here (owner, 2026-09-07): it is how this person
              reads their work — set once, lived with. The grouping menu beside
              New chat changes it too (owner request 2026-11-02). One card, not
              a rule between each row. */}
          <SettingCard>
            <SettingsRow label={appCopy.settings.settingsPanel.chatList}>
              <SegmentedControl<ChatListView>
                ariaLabel={appCopy.settings.settingsPanel.chatList}
                items={[
                  { value: 'projects', label: appCopy.settings.settingsPanel.byProject },
                  { value: 'status', label: appCopy.settings.settingsPanel.byStatus },
                  { value: 'date', label: appCopy.settings.settingsPanel.byDate },
                  { value: 'machines', label: appCopy.settings.settingsPanel.byConnection },
                  { value: 'all', label: appCopy.settings.settingsPanel.allChats },
                ]}
                value={chatListView}
                onChange={setChatListView}
              />
            </SettingsRow>
            {/* The person's own rows: a preset, the same picks as the
                  list's own menu beside New chat, and the builder under it
                  for a row of their own (owner request 2026-12-13). */}
            <SettingsRow label={appCopy.settings.settingsPanel.chatRows} stacked>
              <ChatRowBuilder />
            </SettingsRow>
            {/* The one way a row moves on its own (owner ruling 2026-09-09
                  keeps them still), so it is the person's to turn on. */}
            <SettingToggle
              label={appCopy.settings.settingsPanel.workingSection}
              enabled={sidebarWorkingSection}
              onChange={setSidebarWorkingSection}
            />
            {/* Beside the list it shows: the other way of getting at the
                  sidebar, for someone who keeps it collapsed. */}
            <SettingToggle
              label={appCopy.settings.settingsPanel.showSidebarAtTheEdge}
              enabled={sidebarHoverReveal}
              onChange={setSidebarHoverReveal}
            />
            {/* The hue that marks each project down the list, at rest or only
                on the row in reach. */}
            <SettingToggle
              label={appCopy.settings.settingsPanel.quietProjectIcons}
              enabled={quietProjectIcons}
              onChange={setAppearanceQuietProjectIcons}
            />
          </SettingCard>
        </div>
      ) : null}

      {activeSettingsTab === 'chats' ? (
        <div role="tabpanel" id="settings-panel-chats" aria-labelledby="settings-tab-chats" className="space-y-5">
          <SettingsPageHeader title={appCopy.settings.settingsPanel.chats} />
          {/* How a chat behaves while its agent works and after. */}
          <SettingCard>
            {/* What Enter does while a chat's agent works: queue, or steer. */}
            <FollowUpBehaviorSetting />
            {/* A chat a usage limit stopped, carried on when the limit resets. */}
            <UsageLimitResumeSettings />
            {/* Whether an idle chat compacts by itself before its cache expires,
                for every chat that has not been switched by hand. */}
            <AutoCompactChatsSetting />
            <AgentNotificationsSetting />
          </SettingCard>
          {/* What sits around the message box, and where a file opens. */}
          <SettingCard>
            <SettingToggle
              label={appCopy.settings.settingsPanel.chatPills}
              enabled={chatPills}
              onChange={setAppearanceChatPills}
            />
            <SettingToggle
              label={appCopy.settings.settingsPanel.showSubscriptionUsageLimits}
              enabled={usageLimits}
              onChange={setAppearanceUsageLimits}
            />
            {/* Where a file opens. The editor window is the default: the
                file on its own, with a tree beside it that says where it
                lives. Popping a file out, or bringing one back into the
                app, sets this too, so the row shows where files open now. */}
            <SettingsRow label={appCopy.settings.settingsPanel.openFilesIn}>
              <SegmentedControl<'window' | 'app'>
                ariaLabel={appCopy.settings.settingsPanel.openFilesIn}
                items={[
                  { value: 'window', label: appCopy.settings.settingsPanel.editorWindow },
                  { value: 'app', label: appCopy.settings.settingsPanel.inTheApp },
                ]}
                value={openFilesInExternalWindow ? 'window' : 'app'}
                onChange={(value) => setOpenFilesInExternalWindow(value === 'window')}
              />
            </SettingsRow>
          </SettingCard>
          <SettledChatsSection onOpenChat={openSettledChat} onOpenEnvironmentChat={openSettledEnvironmentChat} />
        </div>
      ) : null}

      {activeSettingsTab === 'general' ? (
        <div role="tabpanel" id="settings-panel-general" aria-labelledby="settings-tab-general">
          <SettingsPageHeader title={appCopy.settings.settingsPanel.general} />
          {/* The version row: identity on the left, the one state-driven action
              on the right — check, then Download, then Restart to update —
              with the download's progress under it (AppVersionRow). */}
          <AppVersionRow
            state={updateState}
            pending={updateActionPending}
            onCheck={() => void checkForUpdates()}
            onDownload={() => void downloadUpdate()}
            onRestart={() => void restartToInstall()}
            onOpenReleaseNotes={() => void window.api.updateOpenReleaseNotes()}
          />

          <SettingCard className="mt-5">
            <UpdateChannelSettings onResult={onUpdateChannelResult} />
            {updateState ? (
              <SettingToggle
                label={appCopy.settings.settingsPanel.downloadUpdatesAutomatically}
                enabled={updateState.autoDownload}
                onChange={(enabled) => void setAutoDownload(enabled)}
              />
            ) : null}
            {backgroundModeDescriptor ? (
              <RegistrySwitchRow
                descriptor={backgroundModeDescriptor}
                checked={keepRunningInBackground}
                onChange={(enabled) => setKeepRunningInBackground(enabled)}
              />
            ) : null}
            <QuitConfirmationSetting />
            <KeepAwakeSetting />
          </SettingCard>
        </div>
      ) : null}

      {activeSettingsTab === 'git' ? (
        <div role="tabpanel" id="settings-panel-git" aria-labelledby="settings-tab-git" className="space-y-6">
          <VersionControlSections
            githubToken={
              <div className="space-y-2">
                <SettingsRow
                  label={appCopy.settings.settingsPanel.accessToken}
                  // No caption: the row above already names the provider and its
                  // state, and what a GitHub token is needs no explaining. The
                  // one line that survives is a consequence the screen cannot
                  // show — that without secure storage the token does not
                  // outlive the session — and it appears only when true.
                  help={
                    githubTokenStatus && !githubTokenStatus.encryptionAvailable
                      ? appCopy.settings.settingsPanel.secureStorageIsUnavailableSo
                      : undefined
                  }
                  htmlFor={githubTokenInputVisible ? 'github-token-input' : undefined}
                >
                  {githubTokenInputVisible ? (
                    <>
                      <Input
                        id="github-token-input"
                        type="password"
                        value={githubTokenDraft}
                        onChange={(event) => setGithubTokenDraft(event.target.value)}
                        placeholder={appCopy.settings.settingsPanel.fineGrainedGitHubToken}
                        autoComplete="off"
                        size="md"
                        fullWidth={false}
                        className={ROW_FIELD}
                      />
                      {/* Cancel before Save — the shared order every other
                          dialog and editor in the app uses (`Modal.Footer`,
                          `ConfirmDialog`). This row was
                          the one place that flipped it, so the confirming
                          button moved under the pointer depending on which
                          surface you were on. */}
                      {githubTokenStatus?.configured ? (
                        <GhostButton
                          size="md"
                          onClick={() => {
                            setGithubTokenEditing(false)
                            setGithubTokenDraft('')
                          }}
                        >
                          {appCopy.settings.settingsPanel.cancel}
                        </GhostButton>
                      ) : null}
                      <PrimaryButton
                        size="md"
                        onClick={() => void saveGitHubToken()}
                        disabled={githubTokenPending || !githubTokenDraft.trim()}
                      >
                        {appCopy.settings.settingsPanel.save}
                      </PrimaryButton>
                    </>
                  ) : (
                    <>
                      <span className="text-body font-medium text-[color:var(--text-default)]">
                        {formatGitHubTokenStatus(githubTokenStatus)}
                      </span>
                      <OutlineButton
                        size="md"
                        onClick={() => setGithubTokenEditing(true)}
                        disabled={githubTokenStatus === null}
                      >
                        {appCopy.settings.settingsPanel.replace}
                      </OutlineButton>
                      <OutlineButton
                        size="md"
                        onClick={() => void clearGitHubToken()}
                        disabled={githubTokenPending || githubTokenStatus?.source !== 'settings'}
                      >
                        {appCopy.settings.settingsPanel.clear}
                      </OutlineButton>
                    </>
                  )}
                </SettingsRow>

                {githubTokenMessage ? (
                  <p role="status" className="text-body leading-5 text-[color:var(--text-muted)]">
                    {githubTokenMessage}
                  </p>
                ) : null}

                {/* The cadence, said where the token that decides it lives, and
                    only when it is slower than hourly: on the API fallback,
                    without a token, plugin sources are checked once a day. Over
                    git the check is hourly whatever this field says (owner
                    ruling, 2026-09-08) — a person who finds updates slow to
                    appear should read why here, not guess. */}
                {cadenceLine ? (
                  <p className="text-meta leading-4 text-[color:var(--text-subtle)]">{cadenceLine}</p>
                ) : null}
              </div>
            }
          />
          {/* How the agents' work is named in git: the style of its commit
              messages and pull requests, and the prefix of its branches. */}
          <SettingCard>
            <CommitStyleRows />
            <BranchPrefixSetting />
          </SettingCard>
          <section id={settingsPagePartId('trackers')} aria-labelledby="ticket-trackers-title" className="space-y-3">
            <SettingsSectionTitle id="ticket-trackers-title">
              {appCopy.settings.ticketTrackersTab.ticketTrackers}
            </SettingsSectionTitle>
            <TicketTrackerSection />
          </section>
        </div>
      ) : null}

      {activeSettingsTab === 'agents' ? (
        <div role="tabpanel" id="settings-panel-agents" aria-labelledby="settings-tab-agents" className="space-y-3">
          <SettingsPageHeader title={appCopy.settings.settingsPanel.agents} />
          <AgentsMachineSwitcher
            machines={agentsMachineOptions}
            value={agentsMachine.id}
            onChange={selectAgentsMachine}
            badges={updateBadges.machines}
          />
          {/* First-run agent-config adoption. It runs silently at the first
              workspace creation — the user is never asked — so this line is the
              only place it is ever reported. Renders nothing unless an adoption
              actually ran this session, and says so plainly when it failed. */}
          <AgentConfigAdoptionStatus adoption={agentConfigAdoptionResult} />
          <AgentClisSection
            runs={agentCliRuns}
            machine={agentsMachine}
            machineAvailability={agentsMachineCli.availability}
            onMachineReload={agentsMachineCli.reload}
            showMachine={agentsMachineOptions.length > 1}
            updateBadgeClis={updateBadges.clis[agentsMachine.id] ?? NO_UPDATE_BADGE_CLIS}
            action={
              <AgentCliRecheck
                checkedAt={agentsOnWsl ? (agentsMachineCli.availability?.checkedAt ?? null) : cliAvailabilityCheckedAt}
                rechecking={agentsRechecking}
                onRecheck={() => void recheckAgentClis()}
              />
            }
          />
          {/* The agents that the person added are this computer's alone. */}
          {agentsOnWsl ? null : <CustomAgentsSection run={customAgentInstall} />}
          {/* A WSL machine's own `gh`, beside its agent CLIs: its chats open
              pull requests with it. This machine's is under Git and issues. */}
          {agentsOnWsl ? (
            <WslGhSection hostId={agentsMachine.id} label={agentsMachine.label} recheck={agentsGhRecheck} />
          ) : null}
          {/* Every outdated CLI in one press, and conversations brought in from
              elsewhere. */}
          <SettingCard>
            <UpdateEverythingCard />
            <ConversationImportSettings />
          </SettingCard>
          {/* Which setup this machine's agents read, and under it, while that
              is BuildDog's own, each agent's setup kept the same on the
              paired machines. Both are this machine's, so neither is drawn
              under a WSL machine's list. */}
          {agentsOnWsl ? null : (
            <AgentSetupChoice>
              <AgentSyncSection />
            </AgentSetupChoice>
          )}
          <TextGenerationSettingsSection />
          <ConversationApprovalSettings />
        </div>
      ) : null}

      {activeSettingsTab === 'browser' ? (
        <div role="tabpanel" id="settings-panel-browser" aria-labelledby="settings-tab-browser">
          <SettingsPageHeader title={appCopy.settings.settingsPanel.browser} />
          <AgentBrowserSettings />
        </div>
      ) : null}

      {activeSettingsTab === 'machines' ? (
        <MachinesSettingsTab
          onShowAgentClis={(id) => {
            selectAgentsMachine(id)
            showSettingsTab('agents')
            window.requestAnimationFrame(() => tabRefs.current.agents?.focus())
          }}
          onOpenRemoteSettings={() => {
            showSettingsTab('remote')
            window.requestAnimationFrame(() => tabRefs.current.remote?.focus())
          }}
        />
      ) : null}

      {activeSettingsTab === 'knowledge' ? (
        <div
          role="tabpanel"
          id="settings-panel-knowledge"
          aria-labelledby="settings-tab-knowledge"
          className="space-y-4"
        >
          {/* No project name beside the title: the list marks the current
              project on its own row. */}
          <SettingsPageHeader title={appCopy.settings.settingsPanel.knowledge} />

          <ProjectKnowledgeList activeProjectRoot={activeProjectRoot} />
        </div>
      ) : null}

      {activeSettingsTab === 'shortcuts' ? <KeyboardShortcutsTab /> : null}

      {activeSettingsTab === 'worktrees' ? <WorktreesSettingsTab onOpenChat={openSettledChat} /> : null}

      {activeSettingsTab === 'dog' ? <DogSettingsTab /> : null}

      {activeSettingsTab === 'residents' ? <ResidentsSettingsTab /> : null}

      {activeSettingsTab === 'dictation' ? <DictationSettingsTab /> : null}

      {activeSettingsTab === 'modules' ? <ModulesSettingsTab /> : null}

      {activeSettingsTab === 'remote' ? (
        <div role="tabpanel" id="settings-panel-remote" aria-labelledby="settings-tab-remote" className="space-y-5">
          {/* The browsers paired with a web listener: only a web tab's server
              answers for them, and a desktop window has the tailnet's own
              Settings instead, so it does not ask a channel main never serves. */}
          {clientSupports('tailnet-admin') ? null : <BrowsersSettings />}
          {clientSupports('tailnet-admin') ? <RemoteTailnetSettingsTab /> : null}
          {/* The applications paired with Studio's owner socket, and the
              gateway that local MCP clients reach: both are doors onto this
              machine's agents, so they sit with everything else that can reach
              this app. */}
          {clientSupports('tailnet-admin') ? <LocalAppsSettings /> : null}
          <AutomationServerSettings />
        </div>
      ) : null}

      {activeSettingsTab === 'advanced' ? (
        <div role="tabpanel" id="settings-panel-advanced" aria-labelledby="settings-tab-advanced" className="space-y-5">
          <SettingsPageHeader title={appCopy.settings.settingsPanel.advanced} />
          {/* What most people never change (owner, 2026-12-13). */}
          <SettingCard>
            {idleSuspendDescriptor && keepRecentAliveDescriptor ? (
              <TerminalMemoryRow minutesDescriptor={idleSuspendDescriptor} keepDescriptor={keepRecentAliveDescriptor} />
            ) : null}
            {/* One switch for every machine: main compares each machine's
                installed CLIs against the registry, and this turns all of it
                off. */}
            <SettingToggle
              label={appCopy.settings.settingsPanel.checkForCLIUpdates}
              enabled={cliVersionChecks.value}
              onChange={setCheckCliVersions}
              disabled={cliVersionChecks.lockedBy !== null}
              description={
                cliVersionChecks.lockedBy !== null
                  ? appCopy.settings.settingsPanel.managedBy(cliVersionChecks.lockedBy)
                  : undefined
              }
            />
            <ChatReadingRows />
            <RunSetupAgainSetting />
          </SettingCard>
          {/* Where the server runs, what it is doing, and the SSH machines
              preview; the MCP gateway's socket that it hosts; then how each WSL
              distribution's server is reached. */}
          <StudioServerSettings />
          <McpGatewaySocketSettings />
          <WslServerConnectionRows />
          <LogSection onLeave={onClose} />
        </div>
      ) : null}

      {activeTab.moduleSection ? (
        <div
          role="tabpanel"
          id={`settings-panel-${activeTab.id}`}
          aria-labelledby={`settings-tab-${activeTab.id}`}
          className="space-y-4"
        >
          <ModuleSettingsSectionHost section={activeTab.moduleSection} />
        </div>
      ) : null}

      {/* What a search found is lit here: settingsSearch.ts draws into it. Last
          in the page, so it paints over the rows without a layer of its own. */}
      <div ref={spotlightLayerRef} aria-hidden="true" className="pointer-events-none absolute inset-0" />

      {chrome === 'panel' ? (
        <div className="mt-6 flex justify-end">
          <GhostButton size="md" onClick={onClose}>
            {appCopy.settings.settingsPanel.done}
          </GhostButton>
        </div>
      ) : null}
    </div>
  )

  // "Settings › <page>": the bar names the page, so the page does not open on
  // a second big title (SettingsPageHeader keeps its heading for a screen
  // reader). The bar carries no page controls: they sit in the page, beside
  // what they act on (owner, 2026-12-17).
  const barFor = (crumb: string) => ({
    title: appCopy.settings.settingsPanel.settings,
    crumb,
  })

  if (chrome === 'door') {
    // The page (owner, 2026-12-03). Its bar rides the window's top strip
    // ("Settings › General"). Its sections take the sidebar's column under one
    // row back to the chats, which is the page's way out. The bar draws no back
    // chevron, so only one control on screen leaves the page; Escape and the
    // window's Back leave it too. The section fills the main area with no frame
    // around it.
    const pageRail = (
      <>
        <div className="shrink-0 px-1 pt-2">
          <RowButton density="nav" onClick={backToChats} className="text-body leading-5">
            <ChevronLeftIcon className="icon-sm shrink-0 text-[color:var(--text-muted)]" />
            <span className="min-w-0 truncate">{appCopy.settings.settingsPanel.chats}</span>
          </RowButton>
        </div>
        {sidebarNode}
      </>
    )
    return (
      <GlobalSurfaceShell
        ariaLabel={appCopy.settings.settingsPanel.settings}
        bar={barFor(activeTab.label)}
        rail={pageRail}
      >
        <SettingsBarNamesPageContext.Provider value>
          <ScrollArea className="h-full px-5 py-4 [scrollbar-gutter:stable]">{bodyContent}</ScrollArea>
        </SettingsBarNamesPageContext.Provider>
      </GlobalSurfaceShell>
    )
  }

  return (
    <WorkspacePanel
      title={appCopy.settings.settingsPanel.settings}
      titleId="settings-panel-title"
      onClose={onClose}
      closeLabel={appCopy.settings.settingsPanel.closeSettings}
      sidebar={sidebarNode}
    >
      {bodyContent}
    </WorkspacePanel>
  )
}

// Single-line rail item — a leading glyph + label, no subtitle. The rail
// orients; tab bodies carry their own section headings. Built-in tabs pass an
// `icon`; module sections fall back to their contributed `moduleSection.icon`.
const SettingsTabButton = React.forwardRef<
  HTMLButtonElement,
  {
    tab: SettingsTabDescriptor
    active: boolean
    /** A search is on and found nothing in this section: the row drops back. */
    dimmed?: boolean
    /** An update waiting on this tab (owner ruling 2026-09-25): General's app
     *  update, Agents' CLI updates. Null or 0 draws nothing. */
    badge?: SettingsUpdateBadge | null
    onClick: () => void
    onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void
  }
>(function SettingsTabButton({ tab, active, dimmed, onClick, badge, onKeyDown }, ref) {
  const Icon = tab.icon ?? tab.moduleSection?.icon
  const shownBadge = badge && badge.count > 0 ? badge : null
  return (
    <RowButton
      ref={ref}
      // `nav`: the rail's navigation rhythm — a `size.control.sm` floor so a
      // one-line door row matches the controls above it.
      density="nav"
      selected={active}
      role="tab"
      id={`settings-tab-${tab.id}`}
      aria-selected={active}
      // The row's own `selected` would also emit `aria-current`; a tab states
      // its state as `aria-selected`, and two would be announced twice.
      aria-current={undefined}
      aria-controls={`settings-panel-${tab.id}`}
      // A badged tab names itself, the way a badged tab in the strip does: the
      // count is a named live region, and inside the button it would land in
      // the name-from-contents as well. The explicit name says it once.
      aria-label={shownBadge ? `${tab.label}, ${shownBadge.detail}` : undefined}
      tabIndex={active ? 0 : -1}
      onClick={onClick}
      onKeyDown={onKeyDown}
      className={`text-body leading-5 transition-opacity ${dimmed ? 'opacity-35' : ''}`}
    >
      {Icon ? (
        <Icon
          // Muted at rest, not subtle: the glyph is how a long list of tabs is
          // scanned, and at the subtle step it read as a disabled row.
          className={`icon-sm shrink-0 ${active ? 'text-[color:var(--text-strong)]' : 'text-[color:var(--text-muted)]'}`}
        />
      ) : null}
      <span className="min-w-0 truncate">{tab.label}</span>
      {shownBadge ? (
        // Trailing the label, as an Extensions drawer row wears its count.
        <span className="ml-auto flex shrink-0 pl-1">
          <Badge tone={shownBadge.tone} count={shownBadge.count} max={99} ariaLabel={shownBadge.detail} />
        </span>
      ) : null}
    </RowButton>
  )
})

function formatGitHubTokenStatus(status: GitHubTokenUiStatus | null): string {
  if (!status) return appCopy.settings.settingsPanel.checking2
  if (status.source === 'settings') return appCopy.settings.settingsPanel.saved
  if (status.source === 'environment') return appCopy.settings.settingsPanel.environment
  return appCopy.settings.settingsPanel.notSet
}
