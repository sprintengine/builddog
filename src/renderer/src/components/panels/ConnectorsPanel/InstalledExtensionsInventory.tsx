// The Installed tab of the Extensions door's catalogues: MCP servers in the
// Plugins view, skills in the Skills view. Extensions and agent CLIs have their
// own lists in Settings (owner ruling 2026-09-25). Rows render the same
// ConnectorRow as Browse so the whole surface reads as one system. The
// list-building lives in the DOM-free `extensionsInstalled` view-model for unit
// coverage; this component owns the reads and rendering, and its per-row
// actions (launch / remove) only delegate to handlers the host already owns.

import { useCallback, useEffect, useState, type ReactNode } from 'react'

import type { ModuleEnablementOverrides, ThirdPartyModuleListResult } from '../../../../../shared/modules/manifest'
import type { InstalledPluginRecord, WorkspaceSkill } from '../../../../../shared/electron-api'
import type { SkillSource } from '../../../../../shared/skills'
import type { AgentComposerConnector } from '../../workspace/agentComposer/useAgentComposer'
import type { PluginRegistryListEntry } from '../../../../../shared/plugin-manifest'
import type { McpServerConfig } from '../../../../../shared/workspace'
import {
  CloseIconButton,
  EmptyState,
  InlineNotice,
  Pager,
  PrimaryButton,
  SettingCard,
  StatusDot,
  Tooltip,
  UseSkillInAgentMenu,
  SkeletonRows,
} from '../../ui'
import {
  NO_WORKSPACE_FOLDER_MESSAGE,
  resolveWorkspaceSkill,
  skillRestartToast,
  useSkillInAgent,
} from '../../../utils/useSkillInAgent'
import { showToast } from '../../../store/toastStore'
import { ExtensionIcon } from '../../ui/ExtensionIcon'
import { SkillMark } from '../../ui/SkillMark'
import { mcpIconSlug } from '../../ui/mcpIconSlug'
import {
  deriveInstalledExtensions,
  NO_LONGER_IN_SOURCE,
  type ExtensionsInstalledView,
  type InstalledExtension,
  type LoadedSource,
  type SourceNotice,
} from '../../settings/extensionsInstalled'
import {
  CATALOGUE_PAGE_SIZE,
  deriveCataloguePage,
  stepCataloguePage,
} from '../../workspace/globalSurface/extensions/catalogue/cataloguePaging'
import { groupInstalledBySource } from '../../workspace/globalSurface/extensions/catalogue/installedGroups'
import { ConnectorRow, ConnectorSectionHeading } from './ConnectorRow'
import { errorMessage } from '../../../../../shared/errors'
import { agentSkillsApi } from '../../../studio/agentSkills'
import { extensionsApi, windowHasStudio } from '../../../studio/extensions'
import { copy as appCopy } from '../../../../../shared/copy'
import { confirmAction } from '../../actions/confirmAction'

// Per-row actions, all optional: the host wires only the handlers that exist
// today (no new IPC), and rows without a matching handler carry no affordance.
type InventoryActions = {
  onLaunchConnector?: (connector: AgentComposerConnector) => void
  onRemoveMcpServer?: (serverId: string) => void
  // Keyed by the skill's directory name (the inventory row id for skills).
  onRemoveSkill?: (dirName: string) => void
  // "Use in agent → New agent…": spawn a fresh agent with the skill attached
  // (ensure-installed, invocation prefilled). Running-agent inserts are handled
  // inside the row menu itself via the terminal APIs.
  onUseSkillInNewAgent?: (skill: WorkspaceSkill) => void
}

// What one mount lists, and how its rows are grouped and walked.
type InventoryListing = {
  /**
   * Which primitive this mount is the inventory OF. The Extensions door's
   * catalogues each show one — the Plugins view's Installed tab lists MCP
   * servers, Skills lists skills — because a tab that says "Installed" beside
   * "Plugins" must not answer with skills.
   */
  kind: 'mcp' | 'skill'
  /**
   * Rows are grouped by SOURCE rather than by kind (source-tabs ruling,
   * 2026-09-05). The receipts say which source installed what; `sources` gives
   * each one its tab name so the heading and the tab beside it read the same.
   */
  sourceGrouping: { sources: readonly SkillSource[]; records: readonly InstalledPluginRecord[] }
  /** The rows are walked a page at a time, with the shared pager at the foot. */
  paging: { noun: string; query?: string }
}

export function InstalledExtensionsInventory({
  mcpServers,
  moduleOverrides,
  workspaceRoot,
  kind,
  sourceGrouping,
  paging,
  ...actions
}: {
  // MCP servers reflect the store live, so the inventory's MCP group updates
  // without a re-list when a server is added or removed elsewhere on the surface.
  mcpServers: McpServerConfig[]
  moduleOverrides: ModuleEnablementOverrides
  workspaceRoot: string | null
} & InventoryListing &
  InventoryActions) {
  const [modules, setModules] = useState<LoadedSource<ThirdPartyModuleListResult>>({ status: 'loading' })
  const [skills, setSkills] = useState<LoadedSource<WorkspaceSkill[]>>({ status: 'loading' })
  // The CLI plugin list is not a group of rows: it is what a skill row's "Use
  // in agent" reads to render each CLI's own skill invocation.
  const [clis, setClis] = useState<LoadedSource<PluginRegistryListEntry[]>>({ status: 'loading' })

  const loadModules = useCallback(async () => {
    if (!windowHasStudio()) {
      setModules({ status: 'unsupported' })
      return
    }
    try {
      const result = await extensionsApi.listThirdPartyModules()
      // Guard the shape, not just the rejection: a malformed IPC result must
      // degrade to the error notice like every other source, never crash the
      // derive step (the state-matrix rule).
      setModules(
        result && Array.isArray(result.modules) && Array.isArray(result.rejected)
          ? { status: 'ok', value: result }
          : {
              status: 'error',
              message: appCopy.panels.connectorsPanel.installedExtensionsInventory.couldNotListInstalledModules,
            },
      )
    } catch (error) {
      setModules({
        status: 'error',
        message: errorMessage(
          error,
          appCopy.panels.connectorsPanel.installedExtensionsInventory.couldNotListInstalledModules2,
        ),
      })
    }
  }, [])

  const loadClis = useCallback(async () => {
    if (!windowHasStudio()) {
      setClis({ status: 'unsupported' })
      return
    }
    try {
      const result = await extensionsApi.pluginsList()
      setClis(result.ok ? { status: 'ok', value: result.plugins } : { status: 'error', message: result.message })
    } catch (error) {
      setClis({
        status: 'error',
        message: errorMessage(
          error,
          appCopy.panels.connectorsPanel.installedExtensionsInventory.couldNotListInstalledAgent,
        ),
      })
    }
  }, [])

  const loadSkills = useCallback(async () => {
    try {
      // The skills installed for every project are as much "installed" as the
      // folder's: every agent reads them, with or without a folder open.
      const result = await agentSkillsApi.workspaceSkillsList({ workspaceRoot, includeGlobal: true })
      setSkills(result.ok ? { status: 'ok', value: result.skills } : { status: 'error', message: result.message })
    } catch (error) {
      setSkills({
        status: 'error',
        message: errorMessage(
          error,
          appCopy.panels.connectorsPanel.installedExtensionsInventory.couldNotListInstalledSkills,
        ),
      })
    }
  }, [workspaceRoot])

  useEffect(() => {
    void loadModules()
    void loadClis()
  }, [loadModules, loadClis])

  // Skills are workspace-scoped, so re-list when the active workspace changes
  // (loadSkills closes over workspaceRoot).
  useEffect(() => {
    setSkills({ status: 'loading' })
    void loadSkills()
  }, [loadSkills])

  const view = deriveInstalledExtensions({
    mcpServers,
    modules,
    moduleOverrides,
    skills,
  })

  return (
    <InstalledView
      view={view}
      kind={kind}
      sourceGrouping={sourceGrouping}
      paging={paging}
      actions={actions}
      skillUse={{ workspaceRoot, clis: clis.status === 'ok' ? clis.value : [] }}
    />
  )
}

// Context the per-row "Use in agent" menu needs: the workspace whose skill
// inventory resolves the row, and the CLI plugin list whose skillIntegration
// templates render the per-CLI invocation.
type SkillUseContext = {
  workspaceRoot: string | null
  clis: PluginRegistryListEntry[]
}

function NoticeList({ notices }: { notices: SourceNotice[] }) {
  return (
    <div className="space-y-2">
      {notices.map((notice) => (
        <InlineNotice noAction="words-say" key={`${notice.kind}:${notice.message}`} tone={notice.tone}>
          {notice.message}
        </InlineNotice>
      ))}
    </div>
  )
}

function InstalledView({
  view,
  kind,
  sourceGrouping,
  paging,
  actions,
  skillUse,
}: InventoryListing & {
  view: ExtensionsInstalledView
  actions: InventoryActions
  skillUse: SkillUseContext
}) {
  // The page of a paged mount. Held here rather than by the caller because the
  // rows arrive here — over IPC, after the caller has already rendered — and a
  // page number owned by something that cannot see the rows is a number that
  // outlives them.
  const [position, setPosition] = useState({ key: '', page: 1 })
  if (view.status === 'loading') {
    return (
      <SkeletonRows
        label={appCopy.panels.connectorsPanel.installedExtensionsInventory.loadingInstalledExtensions}
        twoLine
        leading
        className="-mx-4"
      />
    )
  }

  if (view.status === 'unsupported') {
    return (
      <InlineNotice tone="warn">
        {appCopy.panels.connectorsPanel.installedExtensionsInventory.updateTheAppAndRestart2}
      </InlineNotice>
    )
  }

  // Degraded: zero rows but a source failed/was unavailable. Show only the
  // notices that explain why — never the "nothing installed" copy beneath them.
  if (view.status === 'degraded') {
    return <NoticeList notices={view.notices} />
  }

  const listed = view.status === 'ready' ? (view.groups.find((group) => group.kind === kind)?.items ?? []) : []
  // The search field in the chrome row says it filters the open tab, and
  // Installed is a tab: a field that visibly narrowed every other tab and left
  // this one alone would be the one place its own label is untrue.
  const query = paging.query ?? ''
  const needle = query.trim().toLowerCase()
  const rows = needle
    ? listed.filter((item) =>
        `${item.name} ${item.summary ?? ''} ${item.chips.join(' ')}`.toLowerCase().includes(needle),
      )
    : listed
  const groups = groupInstalledBySource({ rows, ...sourceGrouping })

  if (groups.length === 0) {
    return needle ? (
      <EmptyState
        density="list"
        title={appCopy.panels.connectorsPanel.installedExtensionsInventory.nothingInstalledMatches(query.trim())}
      />
    ) : (
      <EmptyState
        density="list"
        title={appCopy.panels.connectorsPanel.installedExtensionsInventory.nothingInstalledYet}
        body={appCopy.panels.connectorsPanel.installedExtensionsInventory.mCPServersSkillsAndPlugins}
      />
    )
  }

  const page = deriveCataloguePage({
    groups: groups.map((group) => ({ key: group.key, label: group.label, count: group.items.length })),
    page: stepCataloguePage(position, query).page,
    pageSize: CATALOGUE_PAGE_SIZE,
    query: paging.query,
    noun: paging.noun,
  })

  return (
    <div className="space-y-5">
      {view.status === 'ready' && view.notices.length > 0 ? <NoticeList notices={view.notices} /> : null}
      <div className="space-y-5">
        {page.groups.map((slice) => {
          const label = slice.continued
            ? appCopy.panels.connectorsPanel.installedExtensionsInventory.continued(slice.label)
            : slice.label
          const items = groups.find((group) => group.key === slice.key)?.items ?? []
          return (
            <section key={slice.key} className="space-y-2">
              <ConnectorSectionHeading label={label} count={slice.total} />
              {/* The Browse card, row for row: one two-column list card of the
                same row the marketplace renders, so Installed reads as the
                same surface turned to face what is already here. */}
              <SettingCard as="ul" ariaLabel={label} columns={2}>
                {items.slice(slice.start, slice.end).map((item) => (
                  <li key={item.key}>
                    <InstalledRow item={item} actions={actions} skillUse={skillUse} />
                  </li>
                ))}
              </SettingCard>
            </section>
          )
        })}
      </div>
      <Pager
        page={page.page}
        pageCount={page.pageCount}
        rangeLabel={page.rangeLabel}
        onPageChange={(next) => setPosition({ key: query, page: next })}
        ariaLabel={appCopy.panels.connectorsPanel.installedExtensionsInventory.installedS(paging.noun)}
      />
    </div>
  )
}

// One inventory row on the shared ConnectorRow, exactly as Browse renders its
// entries: 36px icon chip · name + kind chip · human summary · plain-language
// status · actions. The forward actions (New chat, Use in agent) are
// visible, as Browse's Add is; Remove is an icon action withheld until the row
// is pointed at or focused, so a card of installed things does not read as a
// card of delete buttons, and its reserved slot is one control wide rather
// than a word. Actions exist only where a real handler does.
function InstalledRow({
  item,
  actions,
  skillUse,
}: {
  item: InstalledExtension
  actions: InventoryActions
  skillUse: SkillUseContext
}) {
  const rowActions: ReactNode[] = []
  if (item.kind === 'mcp' && item.enabled && actions.onLaunchConnector) {
    rowActions.push(
      <PrimaryButton
        key="launch"
        size="sm"
        onClick={() => actions.onLaunchConnector!({ id: item.id, name: item.name })}
      >
        {appCopy.panels.connectorsPanel.installedExtensionsInventory.newChat}
      </PrimaryButton>,
    )
  }
  if (item.kind === 'skill' && skillUse.workspaceRoot) {
    rowActions.push(
      <UseSkillMenu
        key="use"
        skillId={item.id}
        name={item.name}
        skillUse={skillUse}
        onNewAgent={actions.onUseSkillInNewAgent}
      />,
    )
  }
  const { onRemoveMcpServer } = actions
  // A skill's own remove asks; a server's keys and address go with it, so it asks too.
  const remove =
    item.kind === 'mcp' && onRemoveMcpServer
      ? (id: string) =>
          void confirmAction({
            title: appCopy.panels.connectorsPanel.installedExtensionsInventory.removeServerTitle(item.name),
            body: appCopy.panels.connectorsPanel.installedExtensionsInventory.removeServerBody,
            confirmLabel: appCopy.panels.connectorsPanel.installedExtensionsInventory.remove,
            pendingLabel: appCopy.panels.connectorsPanel.installedExtensionsInventory.removing,
            failed: appCopy.panels.connectorsPanel.installedExtensionsInventory.couldNotRemove(item.name),
            act: async () => onRemoveMcpServer(id),
          })
      : item.kind === 'mcp'
        ? undefined
        : actions.onRemoveSkill
  if (remove) {
    rowActions.push(
      <RevealedAction key="remove">
        <Tooltip content={appCopy.panels.connectorsPanel.installedExtensionsInventory.remove} placement="top">
          <CloseIconButton
            onClick={() => remove(item.id)}
            aria-label={appCopy.panels.connectorsPanel.installedExtensionsInventory.remove2(item.name)}
          />
        </Tooltip>
      </RevealedAction>,
    )
  }

  return (
    <ConnectorRow
      surface="card"
      icon={
        item.kind === 'mcp' ? (
          <ExtensionIcon slug={mcpIconSlug(item.id)} name={item.name} size={36} />
        ) : (
          // The mark a skill wears in every place: its plugin's, else its glyph.
          <SkillMark name={item.name} pluginArtwork={item.pluginArtwork} size={36} />
        )
      }
      name={item.name}
      summary={item.summary}
      chips={item.chips}
      status={item.kind === 'mcp' ? <McpServerStatus item={item} /> : undefined}
      actions={rowActions.length > 0 ? rowActions : undefined}
    />
  )
}

// A row action withheld until the row is pointed at or focused (list-row): the
// slot keeps its width at rest so revealing never reflows, and it appears on
// keyboard focus as well as hover.
function RevealedAction({ children }: { children: ReactNode }) {
  return (
    <span className="flex items-center transition-opacity focus-within:opacity-100 group-hover:opacity-100 opacity-0">
      {children}
    </span>
  )
}

// Whether an MCP server is active, as a StatusDot always paired with its text
// label, so status is never colour-only. Skills have no such axis (presence is
// the only state), so they carry no status.
function McpServerStatus({ item }: { item: InstalledExtension }) {
  return (
    <>
      <StatusDot tone={item.enabled ? 'good' : 'neutral'} />
      {item.enabled
        ? appCopy.panels.connectorsPanel.installedExtensionsInventory.active
        : appCopy.panels.connectorsPanel.installedExtensionsInventory.notActive}
      {/* A server its source has stopped declaring keeps working, so the
          active state still leads; the sentence after it is why Sync will not
          be refreshing it any more. */}
      {item.missingFromSource ? ` · ${NO_LONGER_IN_SOURCE}` : null}
    </>
  )
}

// "Use in agent" on a skill row: the shared kit menu over the shared flow
// (`utils/useSkillInAgent.ts`, `ui/UseSkillInAgentMenu`). What used to be a
// hundred lines of round trip here is now the same round trip every other door
// runs — list the live agents, ensure-install, render the per-CLI invocation,
// bracket-paste it unsubmitted. Worktree agents are excluded by the flow (they
// do not read the main checkout's harness dirs), and a CLI that only re-reads
// its skills directory on restart says so in a toast.
function UseSkillMenu({
  skillId,
  name,
  skillUse,
  onNewAgent,
}: {
  skillId: string
  name: string
  skillUse: SkillUseContext
  onNewAgent?: (skill: WorkspaceSkill) => void
}) {
  // The row is a projection of the inventory record; the invocation machinery
  // needs the record itself (source, harnesses), re-read at click time so a
  // skill installed since the list loaded still resolves.
  const resolve = () => resolveWorkspaceSkill({ workspaceRoot: skillUse.workspaceRoot, skillId })

  return (
    <UseSkillInAgentMenu
      skillName={name}
      unavailableReason={skillUse.workspaceRoot ? null : NO_WORKSPACE_FOLDER_MESSAGE}
      onUse={async (session) => {
        const resolved = await resolve()
        if (!resolved.ok) return resolved.message
        const used = await useSkillInAgent({
          workspaceRoot: skillUse.workspaceRoot,
          skill: resolved.skill,
          session,
          clis: skillUse.clis,
        })
        if (!used.ok) return used.message
        const toast = skillRestartToast(used, resolved.skill.name)
        if (toast) showToast(toast)
        return null
      }}
      onNewAgent={
        onNewAgent
          ? async () => {
              const resolved = await resolve()
              if (!resolved.ok) return resolved.message
              onNewAgent(resolved.skill)
              return null
            }
          : undefined
      }
    />
  )
}
