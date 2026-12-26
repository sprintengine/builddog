// Plugins: Installed, then one tab per source.
//
// Source-tabs ruling (2026-09-05). Two things about this view changed with it,
// beyond the navigation:
//
//   - MCP servers are folded INTO Plugins. They were a rail row of their own,
//     which asked a person to know that a connector is not a plugin before
//     they could look for one. A plugin is a bundle that usually ships an MCP
//     server, so a source's MCP servers are one more group inside it, and the
//     app's own catalogue keeps the registry's categories as its groups.
//   - The Featured facet is gone. It ranked the catalogue by "can this launch
//     right now", which is a fact about the machine rather than about the
//     catalogue, and it hid everything else behind a tab nobody chose.
//
// What did not change: the install flows. A registry entry still goes through
// the storefront's verify/trust/install panel, a source's plugin still opens
// PluginDetailPane as a catalogue of skills and servers, and a catalogue MCP
// server that does not need the plugin's own files is still added to MCP
// settings in place.

import React, { useCallback, useEffect, useMemo, useState, type JSX } from 'react'

import type {
  InstalledPluginRecord,
  McpServerConfig,
  StudioPluginStatus,
} from '../../../../../../../shared/electron-api'
import {
  deriveStudioPluginRow,
  studioPluginRowMatches,
  STUDIO_PLUGIN_ID,
  type StudioPluginRow,
} from '../../../../../../../shared/studio-plugin'
import {
  STUDIO_SKILL_SOURCE_ID,
  findScannedPlugin,
  scanMcpServers,
  scanPlugins,
  pluginNeedsRead,
  scanShape,
  skillDirName,
  type ScanResult,
  type ScannedMcpServer,
  type ScannedPlugin,
  type SkillHarness,
  type SkillSource,
} from '../../../../../../../shared/skills'
import { GhostButton, InlineNotice } from '../../../../ui'
import { ExtensionIcon } from '../../../../ui/ExtensionIcon'
import { PluginDetailPanel } from '../../../../settings/BrowseStorefront'
import { ConnectorEntryRow, ConnectorRow } from '../../../../panels/ConnectorsPanel/ConnectorRow'
import { InstalledExtensionsInventory } from '../../../../panels/ConnectorsPanel/InstalledExtensionsInventory'
import {
  buildConnectorEntries,
  searchConnectors,
  sectionConnectors,
  type ConnectorEntry,
} from '../../../../panels/ConnectorsPanel/connectorsFacets'
import { referencesPluginRoot } from '../../../../../../../shared/mcp/plugin-root'
import { mcpServerConfigFromScanned } from '../../../../../../../shared/mcp/server-from-scanned'
import type { ConnectorSources } from '../../../../panels/ConnectorsPanel/useConnectorSources'
import type { AgentComposerConnector } from '../../../agentComposer/useAgentComposer'
import { useWorkspaceStore } from '../../../../../store/workspaceStore'
import type { CatalogueSection } from '../catalogue/CatalogueSurface'
import {
  CatalogueLoadingLine,
  countSources,
  SourceCatalogueView,
  useSourceCatalogue,
  type SourceActionResult,
  type SourceCatalogueProps,
} from '../catalogue/SourceCatalogue'
import { extensionIconProps, pluginArtwork, sourceArtwork, type ExtensionArtwork } from '../catalogue/pluginArtwork'
import type { CatalogueCount } from '../catalogue/catalogueTabs'
import { searchAcrossSources } from '../catalogue/catalogueSearch'
import { useGitHubTokenConfigured } from '../catalogue/useGitHubToken'
import { PluginDetailPane, pressedIn } from './PluginDetailPane'
import {
  countPluginUpdates,
  derivePluginInstallAvailability,
  derivePluginInstallState,
  derivePluginRows,
  summarizePluginInstall,
  type PluginListItem,
} from './pluginsSurfaceModel'
import { agentSkillsApi } from '../../../../../studio/agentSkills'
import { extensionsApi, windowHasStudio } from '../../../../../studio/extensions'
import { copy } from '../../../../../../../shared/copy'
import { plainReason } from '../../../../../utils/reportFailure'
import { extensionsFailed } from '../../../../extensions/extensionsFailed'

const words = copy.workspace.globalSurface.extensions.plugins.pluginsCatalogue

/** The row's icon slot, in one place: the artwork ladder asks for its size. */
const ROW_ICON_SIZE = 36

/**
 * Every shape a row in this view can take; one union, so one pager walks them
 * all. A scanned plugin or server names its SOURCE: with a query on, the rows
 * come from every source at once, and the one that opens or installs has to
 * be the one the row came from, not the tab that happens to be selected.
 */
type PluginItem =
  | { kind: 'builtin'; row: StudioPluginRow }
  | { kind: 'connector'; entry: ConnectorEntry }
  | { kind: 'plugin'; sourceId: string; item: PluginListItem }
  | { kind: 'server'; sourceId: string; server: ScannedMcpServer }
  /** An MCP server configured on this machine, as the Installed tab lists it. */
  | { kind: 'installed-server'; server: McpServerConfig }

type OpenRow = { kind: 'connector'; key: string } | { kind: 'plugin'; sourceId: string; id: string }

/** One key per (source, plugin): a plugin id is unique only within its source. */
function pluginKey(sourceId: string, pluginId: string): string {
  return `${sourceId}\u0000${pluginId}`
}

/** What names an item to React, for the list item the surface wraps it in. */
function pluginItemKey(item: PluginItem): string {
  switch (item.kind) {
    case 'builtin':
      return 'builddog-builtin'
    case 'connector':
      return item.entry.key
    case 'plugin':
      return pluginKey(item.sourceId, item.item.pluginId)
    case 'installed-server':
      return `installed ${item.server.id}`
    case 'server':
      return `${item.sourceId} ${item.server.id}`
  }
}

/** One list for every render before the registry is read, so nothing derived from it is made again. */
const NO_PLUGINS: never[] = []

export function PluginsCatalogue({
  connectors,
  harnesses,
  onAddMcpServers,
  onRemoveMcpServers,
  onLaunchConnector,
  ...page
}: SourceCatalogueProps & {
  /** The MCP catalogue and the marketplace registry, read once by the page. */
  connectors: ConnectorSources
  harnesses: readonly SkillHarness[]
  onAddMcpServers: (servers: McpServerConfig[]) => void
  onRemoveMcpServers: (serverIds: string[]) => void
  onLaunchConnector: (connector: AgentComposerConnector) => void
}): JSX.Element {
  const { sources, workspaceRoot, query } = page
  const [openRow, setOpenRow] = useState<OpenRow | null>(null)
  const [reading, setReading] = useState<string | null>(null)
  const [readError, setReadError] = useState<{ pluginId: string; message: string } | null>(null)
  const removeMcpServer = useWorkspaceStore((s) => s.removeMcpServer)
  const moduleOverrides = useWorkspaceStore((s) => s.appSettings.modules)
  // The app's own plugin. Read once per workspace: it is installed by main when
  // the workspace opens, so by the time this surface can be looked at the answer
  // is already settled and re-polling it would only cost IPC.
  const [studioPluginStatus, setStudioPluginStatus] = useState<StudioPluginStatus | null>(null)
  useEffect(() => {
    let cancelled = false
    if (!windowHasStudio()) return
    void extensionsApi
      .studioPluginStatus({ workspaceRoot })
      .then((status) => {
        if (!cancelled) setStudioPluginStatus(status)
      })
      // A status that cannot be read leaves the row out rather than rendering a
      // row that claims a version it does not know.
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [workspaceRoot])

  const registry = connectors.registryLoad.status === 'ready' ? connectors.registryLoad.data : NO_PLUGINS

  // The app's own catalogue holds the registry's plugins. Its tab count is what
  // the tab actually lists.
  const appEntries = useMemo(() => buildConnectorEntries(registry), [registry])
  const appCount = useMemo<CatalogueCount>(() => {
    if (connectors.registryLoad.status === 'loading') {
      return { status: 'loading' }
    }
    if (connectors.registryLoad.status === 'error') {
      return {
        status: 'error',
        message: words.theMarketplaceIsUnavailable,
      }
    }
    return { status: 'ready', count: appEntries.length }
  }, [appEntries.length, connectors.registryLoad])

  // Our own plugin still counts — it IS a row, the built-in one. What is not a
  // row is the MCP server it declares: that server is part of that plugin and
  // is disclosed on its row, so listing it again would be one thing counted
  // twice (see `hiddenMcpFor` and the section builder).
  const counts = useMemo(() => {
    const map = countSources(
      { sources: sources.sources, scans: sources.scans },
      (source, scan) =>
        scanPlugins(scan).length +
        scanMcpServers(scan).filter((server) => server.declaredBy !== hiddenMcpFor(source.id)).length,
    )
    // Our own tab holds two populations, and the number on it has to be the
    // number of rows under it: the marketplace repository's plugins and
    // servers (studio-marketplace ruling, 2026-09-06) plus the app's own
    // registry's entries, the agent CLIs it ships, which a Claude
    // marketplace cannot carry. Neither half is spoken while it is still
    // unknown.
    const own = map[STUDIO_SKILL_SOURCE_ID]
    return own ? { ...map, [STUDIO_SKILL_SOURCE_ID]: sumCounts(own, appCount) } : map
  }, [appCount, sources.scans, sources.sources])

  const mcpServers = useMemo(() => Object.values(connectors.mcpSettings.servers), [connectors.mcpSettings.servers])
  // The plugins in each source that are installed at a commit the source has
  // moved past — the number its tab wears, and the number of corner pips under
  // it. Only sources whose scan has ANSWERED are counted: an unread repository
  // has no per-plugin answer, and a tab that draws 0 over an unread source
  // claims "nothing to update here" on no evidence. Such a tab keeps the mark
  // the sync check gives it instead (CatalogueSurface).
  //
  // Installed is not counted here. Its rows come from the inventory's own
  // marketplace update check, which is a different mechanism from this
  // commit comparison; one number over the other list would be two answers to
  // one word.
  const updateCounts = useMemo(() => {
    const map: Record<string, number> = {}
    for (const source of sources.sources) {
      const load = sources.scans[source.id]
      if (!load || load.status !== 'ready') continue
      map[source.id] = countPluginUpdates({
        source,
        scan: load.scan,
        installed: sources.installedPlugins,
      })
    }
    return map
  }, [sources.installedPlugins, sources.scans, sources.sources])
  const catalogue = useSourceCatalogue(page, {
    kind: 'plugins',
    installedCount: mcpServers.length,
    counts,
    updateCounts,
    has: hasPlugin,
    onOpen: (sourceId, pluginId) => openPluginRow(sourceId, pluginId),
  })
  const {
    activeSource,
    scan,
    searching,
    sourceById,
    readyScan,
    report,
    setReport,
    busy: busyItem,
    act,
    remove,
  } = catalogue
  const isApp = activeSource?.id === STUDIO_SKILL_SOURCE_ID
  // Null until the answer lands, and the status line holds its tongue until
  // then rather than telling somebody to add a token they already added.
  const tokenConfigured = useGitHubTokenConfigured()

  // ── Install / read / sync ──────────────────────────────────────────────────

  const readLinked = useCallback(
    async (source: SkillSource, plugin: ScannedPlugin): Promise<void> => {
      setReading(plugin.id)
      setReadError(null)
      try {
        const result = await agentSkillsApi.skillsScanLinkedPlugin({ sourceId: source.id, pluginId: plugin.id })
        if (!result.ok) {
          setReadError({
            pluginId: plugin.id,
            message: plainReason(extensionsFailed.couldNotReadPlugin, result.message),
          })
          return
        }
        sources.applySync(result.source, result.scan)
      } catch (error) {
        setReadError({ pluginId: plugin.id, message: plainReason(extensionsFailed.couldNotReadPlugin, error) })
      } finally {
        setReading((current) => (current === plugin.id ? null : current))
      }
    },
    [sources],
  )

  const openPluginRow = useCallback(
    (sourceId: string, pluginId: string) => {
      setOpenRow({ kind: 'plugin', sourceId, id: pluginId })
      setReadError(null)
      const source = sourceById.get(sourceId)
      const sourceScan = readyScan(sourceId)
      if (!source || !sourceScan) return
      const plugin = findScannedPlugin(sourceScan, pluginId)
      // Only a LINKED plugin has a repository to go and read. An in-tree one
      // that the scan skipped for being past its plugin limit has nothing to
      // fetch, and asking main to read it returned the same unread plugin —
      // a spinner that resolved to no change, forever.
      //
      // A plugin the scan already FOLLOWED is read here too: the follow lists
      // components from the tree and fetches no skill's entry document, so this
      // is where the descriptions come from (linked-plugins review, 2026-09-06).
      if (plugin && pluginNeedsRead(plugin)) void readLinked(source, plugin)
    },
    [sourceById, readyScan, readLinked],
  )

  /** Every install and removal below writes into the open folder, so none runs without one. */
  const actInWorkspace = async (
    source: SkillSource,
    busyKey: string,
    action: (workspaceRoot: string) => Promise<SourceActionResult>,
  ): Promise<void> => {
    if (workspaceRoot) await act(source.id, busyKey, () => action(workspaceRoot))
  }

  const installPluginItems = (
    source: SkillSource,
    plugin: ScannedPlugin,
    selection: { skillIds?: string[]; mcpServerIds?: string[] },
    control: string,
  ): Promise<void> =>
    actInWorkspace(source, pressedIn(plugin.id, control), async (workspaceRoot) => {
      const result = await agentSkillsApi.skillsInstallPlugin({
        sourceId: source.id,
        pluginId: plugin.id,
        workspaceRoot,
        ...selection,
      })
      if (!result.ok) {
        if (result.needsHookAcknowledgement === true) await readLinked(source, plugin)
        return result
      }
      if (result.mcpServers.length > 0) onAddMcpServers(result.mcpServers)
      return { ok: true, text: summarizePluginInstall(result), tone: result.warnings.length > 0 ? 'warn' : 'info' }
    })

  const uninstallPlugin = async (source: SkillSource, record: InstalledPluginRecord): Promise<void> => {
    if (!workspaceRoot) return
    const { sourceId, pluginId, pluginName } = record
    const question = {
      title: words.removePluginTitle(pluginName),
      body: words.removePluginBody(record.skillDirNames.length, record.mcpServerIds.length),
      failed: words.couldNotRemovePlugin(pluginName),
    }
    await remove(source.id, question, async () => {
      const result = await agentSkillsApi.skillsUninstallPlugin({ sourceId, pluginId, workspaceRoot })
      if (!result.ok) return result
      if (result.mcpServerIds.length > 0) onRemoveMcpServers(result.mcpServerIds)
      return {
        ok: true,
        // The copies are gone either way; a settings file that refused its
        // edit is said here rather than swallowed.
        text: [words.removedPlugin(pluginName, result.disabledClaudePluginKey), ...result.warnings].join(' '),
        tone: result.warnings.length > 0 ? 'warn' : 'info',
      }
    })
  }

  const removePluginSkill = (source: SkillSource, pluginId: string, skillId: string): Promise<void> =>
    actInWorkspace(source, pressedIn(pluginId, `skill:${skillId}`), async (workspaceRoot) => {
      const dirName = skillDirName(skillId)
      const result = await agentSkillsApi.skillsUninstall({ workspaceRoot, dirName })
      return result.ok ? { ok: true, text: words.removed(dirName) } : result
    })

  const removePluginMcp = (
    source: SkillSource,
    openPluginId: string,
    record: InstalledPluginRecord | null,
    mcpServerId: string,
  ): Promise<void> =>
    actInWorkspace(source, pressedIn(openPluginId, `mcp:${mcpServerId}`), async (workspaceRoot) => {
      let removed = [mcpServerId]
      if (record) {
        const { sourceId, pluginId } = record
        const result = await agentSkillsApi.skillsUninstallPlugin({ sourceId, pluginId, workspaceRoot, mcpServerId })
        if (!result.ok) return result
        removed = result.mcpServerIds
      }
      if (removed.length > 0) onRemoveMcpServers(removed)
      return { ok: true, text: words.removed(mcpServerId) }
    })

  /**
   * A source's MCP server, added to MCP settings from the row it sits on.
   *
   * Through the same mapping the plugin install uses, and carrying the same
   * provenance: the source, the server's id in its scan, and the commit that
   * scan was taken at. Without it a Sync could not tell this entry from one
   * typed by hand: an MCP install carries where it came from.
   */
  const addScannedServer = useCallback(
    (source: SkillSource, scanned: ScanResult, server: ScannedMcpServer) => {
      onAddMcpServers([
        mcpServerConfigFromScanned(server, ['codex', 'claude-code'], {
          sourceId: source.id,
          itemId: server.id,
          commitSha: scanned.commitSha,
        }),
      ])
    },
    [onAddMcpServers],
  )

  // ── Sections ───────────────────────────────────────────────────────────────

  /**
   * What ONE source's scan holds, filtered by the query — the same rule for
   * the open tab and for every source under a search, so the two never list
   * a source differently.
   *
   * Our own plugin is the built-in row and nothing else. The marketplace lists
   * it like any other, but a second row for it would offer an Install that
   * cannot work: what we PUBLISH is a template, and its `.mcp.json` and
   * `hooks/hooks.json` carry `__BUILDDOG_*` tokens that only the app's own
   * materialise step can fill in. The same goes for the MCP server it
   * declares — added from a row here it would be a server whose command is
   * the literal token (`hiddenMcpFor`).
   */
  const sourceRows = useCallback(
    (source: SkillSource, sourceScan: ScanResult, needle: string): { plugins: PluginItem[]; servers: PluginItem[] } => {
      const mine = source.id === STUDIO_SKILL_SOURCE_ID
      const hiddenMcp = hiddenMcpFor(source.id)
      const lower = needle.trim().toLowerCase()
      const plugins = derivePluginRows({ source, scan: sourceScan, installed: sources.installedPlugins, query: needle })
        // Only the app's own plugin is hidden: what we publish is a template,
        // and the built-in row already represents it. Every other pack we
        // publish is an ordinary row with Install and Remove (owner ruling
        // 2026-09-07).
        .filter((item) => !(mine && item.pluginId === STUDIO_PLUGIN_ID))
        .map((item) => ({ kind: 'plugin' as const, sourceId: source.id, item }))
      const servers = scanMcpServers(sourceScan)
        .filter(
          (server) =>
            server.declaredBy !== hiddenMcp &&
            (lower === '' || `${server.name} ${server.description} ${server.id}`.toLowerCase().includes(lower)),
        )
        .map((server) => ({ kind: 'server' as const, sourceId: source.id, server }))
      return { plugins, servers }
    },
    [sources.installedPlugins],
  )

  // What our own tab holds beyond its repository: the built-in row, which
  // leads it — it is the one plugin every install already has, and burying it
  // under the marketplace's other entries would put the app's own plugin
  // somewhere a person has to search for it — and the signed registry: the
  // agent CLIs and signed modules a Claude marketplace cannot carry.
  const builtinRow = useCallback(
    (needle: string): PluginItem | null => {
      const builtin = deriveStudioPluginRow(studioPluginStatus)
      return builtin && studioPluginRowMatches(builtin, needle) ? { kind: 'builtin', row: builtin } : null
    },
    [studioPluginStatus],
  )

  // With a query on, every source the door holds a scan for, grouped by
  // source; the Installed tab's own rows (the MCP servers configured on this
  // machine) lead, minus any a source's row already lists as added.
  const crossSearch = useMemo(() => {
    if (!searching) return null
    return searchAcrossSources<PluginItem>({
      query,
      sources: sources.sources,
      scans: sources.scans,
      match: (source, sourceScan, needle) => {
        const { plugins, servers } = sourceRows(source, sourceScan, needle)
        if (source.id !== STUDIO_SKILL_SOURCE_ID) return [...plugins, ...servers]
        const builtin = builtinRow(needle)
        const registry = searchConnectors(appEntries, needle).map((entry) => ({ kind: 'connector' as const, entry }))
        return [...(builtin ? [builtin] : []), ...plugins, ...servers, ...registry]
      },
      installed: (hits) => {
        const listed = new Set(hits.flatMap((hit) => (hit.kind === 'server' ? [hit.server.id] : [])))
        const lower = query.trim().toLowerCase()
        return mcpServers
          .filter((server) => !listed.has(server.id))
          .filter((server) =>
            `${server.name} ${server.id} ${server.description ?? ''} ${server.command ?? ''} ${server.url ?? ''}`
              .toLowerCase()
              .includes(lower),
          )
          .map((server) => ({ kind: 'installed-server' as const, server }))
      },
    })
  }, [appEntries, builtinRow, mcpServers, query, searching, sourceRows, sources.scans, sources.sources])

  const sections = useMemo<CatalogueSection<PluginItem>[]>(() => {
    if (searching || !activeSource) return []
    const builtin = isApp ? builtinRow('') : null
    const builtinSection: CatalogueSection<PluginItem>[] = builtin
      ? [
          {
            key: 'built-in',
            label: words.builtIn,
            items: [builtin],
          },
        ]
      : []
    // What the source's REPOSITORY holds. Our own tab reads its marketplace
    // exactly like Anthropic's now, rather than being a registry view with a
    // different backend under Skills (studio-marketplace ruling, 2026-09-06).
    const { plugins, servers } = scan ? sourceRows(activeSource, scan, '') : { plugins: [], servers: [] }
    // …and, on our tab only, the signed registry, under ONE set of headings —
    // the catalogue's own categories — rather than a "Plugins" block and then
    // the categories. Two sets would ask a person to know which half a thing
    // is in before they could look for it.
    const registrySections: CatalogueSection<PluginItem>[] = isApp
      ? sectionConnectors(appEntries).map((section) => ({
          key: section.title,
          label: section.title,
          items: section.entries.map((entry) => ({ kind: 'connector' as const, entry })),
        }))
      : []
    return [
      ...builtinSection,
      ...(plugins.length > 0
        ? [
            {
              key: 'plugins',
              label: words.plugins,
              items: plugins,
            },
          ]
        : []),
      ...(servers.length > 0
        ? [
            {
              key: 'mcp',
              label: words.mCPServers,
              items: servers,
            },
          ]
        : []),
      ...registrySections,
    ]
  }, [activeSource, appEntries, builtinRow, isApp, scan, searching, sourceRows])

  // ── Rows ───────────────────────────────────────────────────────────────────

  // Every plugin's mark, decided once per scan rather than once per row: the
  // ladder is pure, and 292 rows re-deciding it on every keystroke of the
  // search box would be the same answer computed 292 times. Keyed by source
  // and plugin, because under a search the rows come from every scan at once.
  const artworkByPlugin = useMemo(() => {
    const artwork = new Map<string, ExtensionArtwork>()
    for (const source of sources.sources) {
      const load = sources.scans[source.id]
      if (!load || load.status !== 'ready') continue
      for (const plugin of scanPlugins(load.scan)) {
        artwork.set(pluginKey(source.id, plugin.id), pluginArtwork(plugin, source, ROW_ICON_SIZE))
      }
    }
    return artwork
  }, [sources.scans, sources.sources])

  const renderRow = useCallback(
    (item: PluginItem): React.ReactNode => {
      if (item.kind === 'builtin') {
        const row = item.row
        return (
          <ConnectorRow
            surface="card"
            icon={
              <ExtensionIcon
                name={row.name}
                size={ROW_ICON_SIZE}
                // Our own source's face, not the open tab's: under a search
                // this row can sit beside another source's tab.
                {...extensionIconProps(sourceArtwork(sourceById.get(STUDIO_SKILL_SOURCE_ID), row.name, ROW_ICON_SIZE))}
              />
            }
            name={row.name}
            summary={row.summary}
            // "Plugin" says nothing under a Plugins heading; "Built in" does.
            chips={row.chips.filter((chip) => chip !== 'Plugin')}
            // No onOpen, no Install and no Remove: this plugin is not one a
            // person chose, so there is nothing here for them to undo. What the
            // row is for is saying it is there, and which version.
            actions={
              <span className="pr-1 text-meta font-medium text-[color:var(--text-muted)]">
                {row.updateAvailable ? words.refreshesOnReopen : words.alwaysInstalled}
              </span>
            }
          />
        )
      }
      if (item.kind === 'connector') {
        const entry = item.entry
        return (
          <ConnectorEntryRow
            surface="card"
            entry={entry}
            registryUrl={connectors.registryUrl}
            selected={openRow?.kind === 'connector' && openRow.key === entry.key}
            onOpen={() => setOpenRow({ kind: 'connector', key: entry.key })}
          />
        )
      }
      if (item.kind === 'plugin') {
        const row = item.item
        const selected = openRow?.kind === 'plugin' && openRow.sourceId === item.sourceId && openRow.id === row.pluginId
        return (
          <ConnectorRow
            surface="card"
            icon={
              <ExtensionIcon
                name={row.name}
                size={ROW_ICON_SIZE}
                {...extensionIconProps(artworkByPlugin.get(pluginKey(item.sourceId, row.pluginId)))}
              />
            }
            // The pip on the mark, beside the words on the chip: the chip says
            // what, and this is what a person finds when they are scanning a
            // page of thirty rows for the one the notification meant (owner,
            // 2026-09-10).
            badge={
              row.install.kind === 'update-available'
                ? {
                    count: 1,
                    label: words.updateAvailable(row.name),
                  }
                : null
            }
            name={row.name}
            summary={row.description || row.components}
            // Not "Plugin": every row under this heading is one. A chip is for
            // a fact the name does not carry.
            chips={[
              // Said on the row, not only in the pane: the row already shows a
              // description for every linked entry the official marketplace
              // lists, so an unread one is otherwise indistinguishable from a
              // read one (linked-plugins ruling, 2026-09-06).
              ...(row.unread ? [row.unread] : []),
              ...(row.install.kind === 'installed' ? [words.installed] : []),
              ...(row.install.kind === 'update-available' ? [words.updateAvailable2] : []),
            ]}
            selected={selected}
            onOpen={() => openPluginRow(item.sourceId, row.pluginId)}
            actions={
              // "Details", because that is what the button does. It read
              // "Install" and opened the pane, while a skill row's "Install"
              // installs — the same word, two behaviours (skills-everywhere,
              // 2026-09-10). Making it install directly was the other fix, and
              // it was ruled out: a plugin install writes MCP settings and
              // the workspace's Claude settings, copies the plugin's own
              // files when a server runs from them, and — when the plugin
              // declares hooks — must not happen until the person has read
              // the hook commands and said they may run. All of that is
              // disclosed in the pane and nowhere on the row, and an unread
              // linked plugin cannot even say yet whether it has hooks. The
              // pane stays the one way in; the row says so.
              <GhostButton
                size="sm"
                onClick={() => openPluginRow(item.sourceId, row.pluginId)}
                className="border border-[color:var(--border-default)]"
                aria-label={words.detailsFor(row.name)}
              >
                {words.details}
              </GhostButton>
            }
          />
        )
      }
      if (item.kind === 'installed-server') {
        // What the Installed tab holds, under a search: a server configured
        // on this machine that no source's row already lists. It is drawn as
        // the fact it is — added — with no control; the Installed tab is
        // where it is managed.
        const server = item.server
        return (
          <ConnectorRow
            surface="card"
            icon={<ExtensionIcon name={server.name} size={ROW_ICON_SIZE} />}
            name={server.name}
            summary={server.description || server.command || server.url || server.id}
            chips={[words.mCPServer]}
            actions={
              <span className="pr-1 text-meta font-medium text-[color:var(--accent-primary)]">{words.installed}</span>
            }
          />
        )
      }
      const server = item.server
      const rowSource = sourceById.get(item.sourceId)
      const rowScan = readyScan(item.sourceId)
      const installed = connectors.installedServerIds.has(server.id)
      // A server whose command runs out of the plugin's own directory cannot be
      // added on its own: nothing would have copied that directory, so the
      // entry would land and never start. The row sends the person to the
      // plugin, which is the thing that actually installs it.
      const needsPlugin = referencesPluginRoot(server)
      return (
        <ConnectorRow
          surface="card"
          icon={
            <ExtensionIcon
              name={server.name}
              size={ROW_ICON_SIZE}
              // A server a plugin declares wears that plugin's mark; one
              // declared at the repository's root has no plugin to borrow
              // from and wears the account's face.
              {...extensionIconProps(
                artworkByPlugin.get(pluginKey(item.sourceId, server.declaredBy)) ??
                  sourceArtwork(rowSource, server.name, ROW_ICON_SIZE),
              )}
            />
          }
          name={server.name}
          summary={
            needsPlugin
              ? words.runsFromThePluginsOwnDirectory(server.declaredBy)
              : server.description || server.declaredIn
          }
          // Under a search the rows of every kind are in one list, so a server says that it is one.
          chips={[...(searching ? [words.mCPServer] : []), ...(needsPlugin ? [words.partOfAPlugin] : [])]}
          actions={
            installed ? (
              <span className="pr-1 text-meta font-medium text-[color:var(--accent-primary)]">{words.installed}</span>
            ) : needsPlugin ? (
              server.declaredBy ? (
                <GhostButton
                  size="sm"
                  onClick={() => openPluginRow(item.sourceId, server.declaredBy)}
                  className="border border-[color:var(--border-default)]"
                  aria-label={words.open(server.declaredBy)}
                >
                  {words.openPlugin}
                </GhostButton>
              ) : null
            ) : (
              <GhostButton
                size="sm"
                onClick={() => rowSource && rowScan && addScannedServer(rowSource, rowScan, server)}
                className="border border-[color:var(--border-default)]"
                aria-label={words.install(server.name)}
              >
                {words.install2}
              </GhostButton>
            )
          }
        />
      )
    },
    [addScannedServer, artworkByPlugin, connectors, openPluginRow, openRow, readyScan, searching, sourceById],
  )

  // ── What a row opens ───────────────────────────────────────────────────────

  const openConnector =
    openRow?.kind === 'connector' ? (appEntries.find((entry) => entry.key === openRow.key) ?? null) : null
  // The open plugin's OWN source and scan — the row's, which under a search
  // need not be the tab's.
  const openSource = openRow?.kind === 'plugin' ? (sourceById.get(openRow.sourceId) ?? null) : null
  const openScan = openRow?.kind === 'plugin' ? readyScan(openRow.sourceId) : null
  const openPlugin = openScan && openRow?.kind === 'plugin' ? findScannedPlugin(openScan, openRow.id) : null
  const openInstall =
    openSource && openScan && openPlugin
      ? derivePluginInstallState(sources.installedPlugins, openSource, openScan, openPlugin)
      : { kind: 'not-installed' as const }
  const openInstallRecord = openInstall.kind === 'not-installed' ? null : openInstall.record

  const detail = openConnector ? (
    openConnector.plugin ? (
      <PluginDetailPanel
        key={openConnector.plugin.id}
        plugin={openConnector.plugin}
        registryUrl={connectors.registryUrl}
        workspaceRoot={workspaceRoot}
        onInstalled={() => void connectors.loadRegistry(true)}
        onClose={() => setOpenRow(null)}
      />
    ) : null
  ) : openSource && openScan && openPlugin ? (
    <PluginDetailPane
      source={openSource}
      shape={scanShape(openScan)}
      plugin={openPlugin}
      reading={reading === openPlugin.id}
      readError={readError?.pluginId === openPlugin.id ? readError.message : null}
      onRetryRead={() => void readLinked(openSource, openPlugin)}
      harnesses={harnesses}
      workspaceRoot={workspaceRoot}
      install={openInstall}
      availability={derivePluginInstallAvailability(workspaceRoot, openPlugin, harnesses)}
      installedDirNames={sources.installedDirNames}
      installedMcpIds={connectors.installedServerIds}
      busyItem={busyItem}
      onInstallSkill={(skillId) =>
        void installPluginItems(openSource, openPlugin, { skillIds: [skillId] }, `skill:${skillId}`)
      }
      onRemoveSkill={(skillId) => void removePluginSkill(openSource, openPlugin.id, skillId)}
      onInstallMcp={(serverId) =>
        void installPluginItems(openSource, openPlugin, { mcpServerIds: [serverId] }, `mcp:${serverId}`)
      }
      onRemoveMcp={(serverId) => void removePluginMcp(openSource, openPlugin.id, openInstallRecord, serverId)}
      onInstall={(selection) => void installPluginItems(openSource, openPlugin, selection, 'install')}
      report={report?.sourceId === openSource.id ? report : null}
      onUpdateInstalled={() => {
        if (!openInstallRecord) return
        const skillIds = openPlugin.components.skills
          .filter((skill) => openInstallRecord.skillDirNames.includes(skillDirName(skill.id)))
          .map((skill) => skill.id)
        const mcpServerIds = openPlugin.components.mcpServers
          .filter((server) => openInstallRecord.mcpServerIds.includes(server.id))
          .map((server) => server.id)
        if (skillIds.length === 0 && mcpServerIds.length === 0) return
        void installPluginItems(openSource, openPlugin, { skillIds, mcpServerIds }, 'update')
      }}
      onUninstall={(record) => void uninstallPlugin(openSource, record)}
      onClose={() => {
        // The panel showed what its install did, so the next plugin opens without it.
        setReport(null)
        setOpenRow(null)
      }}
    />
  ) : null

  // Our own tab lists the registry too, so its loading and error states are the
  // registry's, and its repository's own never blank the rows it holds.
  const ownBody =
    appCount.status === 'loading' ? (
      <CatalogueLoadingLine label={words.readingTheMarketplace} />
    ) : appCount.status === 'error' ? (
      <InlineNotice
        tone="error"
        title={words.theMarketplaceIsUnavailable}
        hint={words.itsPluginsAndMCPServers}
        action={<GhostButton onClick={() => void connectors.loadRegistry(true)}>{words.tryAgain}</GhostButton>}
      />
    ) : null

  return (
    <SourceCatalogueView<PluginItem>
      catalogue={catalogue}
      title={words.plugins}
      crossSearch={crossSearch}
      sections={sections}
      statusScan={isApp ? null : scan}
      tokenConfigured={tokenConfigured}
      installed={
        <InstalledExtensionsInventory
          mcpServers={mcpServers}
          moduleOverrides={moduleOverrides}
          workspaceRoot={workspaceRoot}
          kind="mcp"
          sourceGrouping={{ sources: sources.sources, records: sources.installedPlugins }}
          paging={{ noun: words.mCPServer, query }}
          onLaunchConnector={onLaunchConnector}
          onRemoveMcpServer={removeMcpServer}
        />
      }
      installedStateLine={workspaceRoot ? undefined : words.toInstallAnMCPServerOpenAWorkspace}
      ownBody={isApp ? ownBody : undefined}
      notices={
        sources.installedPluginsRead.status === 'error' ? (
          <InlineNotice tone="warn">
            {words.couldntReadInstalledPluginsSo(sources.installedPluginsRead.message)}
          </InlineNotice>
        ) : null
      }
      tabAfterRemove={STUDIO_SKILL_SOURCE_ID}
      onLeaveTab={() => setOpenRow(null)}
      renderRow={renderRow}
      rowKey={pluginItemKey}
      detail={detail}
    />
  )
}

function hasPlugin(scan: ScanResult, pluginId: string): boolean {
  return findScannedPlugin(scan, pluginId) !== null
}

/**
 * Two counts of the same tab's rows, added — and honest about not knowing yet.
 * A tab that speaks a total while half of it is still loading would count up
 * under the person as the second half arrived; a half that failed is stated as
 * the failure, because the number would otherwise be short by an unknown
 * amount and read as complete.
 */
function sumCounts(left: CatalogueCount, right: CatalogueCount): CatalogueCount {
  if (left.status === 'loading' || right.status === 'loading') return { status: 'loading' }
  if (left.status === 'error') return left
  if (right.status === 'error') return right
  return { status: 'ready', count: left.count + right.count }
}

/**
 * The plugin whose declared MCP servers this tab does NOT draw as rows of their
 * own, or '' when every server is drawn.
 *
 * Only ever our own plugin, on our own tab. Its server is the bridge to this
 * running app: it is disclosed on the built-in row, it cannot be "added"
 * (the published `.mcp.json` is a template carrying `__BUILDDOG_*` tokens
 * only the app's install can fill in), and drawing it would be the same thing
 * counted twice — once as the plugin, once as its contents.
 */
function hiddenMcpFor(sourceId: string): string {
  return sourceId === STUDIO_SKILL_SOURCE_ID ? STUDIO_PLUGIN_ID : ''
}
