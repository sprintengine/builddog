// Skills: Installed, then one tab per source, the repository's folders as the
// groups inside it.
//
// Source-tabs ruling (2026-09-05). What went with the nested Sources rail:
//
//   - The per-source layout shapes (solo / flat / grouped / search-first).
//     Deciding how much of a source to put on screen at once is the pager's
//     job now. Grouping by the folders the repository actually keeps its
//     skills in survives, in `deriveSkillCatalogueGroups`.
//   - Batch selection. The row idiom the ruling names carries ONE control, so
//     a row installs itself; a checkbox column and a footer "Install 6" is a
//     second interaction model on the same rows.
//
// Reading a skill: the row opens `SkillPage` as a dialog over the list, which
// is where Install lives for the skill in hand.

import React, { useCallback, useMemo, useState, type JSX } from 'react'

import {
  scanPlugins,
  skillDirName,
  type ScanResult,
  type ScannedPlugin,
  type SkillSource,
} from '../../../../../../../shared/skills'
import { GhostButton, StatusDot, Tooltip, TruncatedText } from '../../../../ui'
import { SkillMark } from '../../../../ui/SkillMark'
import { ConnectorRow } from '../../../../panels/ConnectorsPanel/ConnectorRow'
import { InstalledExtensionsInventory } from '../../../../panels/ConnectorsPanel/InstalledExtensionsInventory'
import { useWorkspaceStore } from '../../../../../store/workspaceStore'
import type { SkillInstallScope, WorkspaceSkill } from '../../../../../../../shared/electron-api'
import type { CatalogueSection } from '../catalogue/CatalogueSurface'
import {
  countSources,
  NO_SOURCE,
  PressedFailure,
  SourceCatalogueView,
  useSourceCatalogue,
  type SourceCatalogueProps,
} from '../catalogue/SourceCatalogue'
import { INSTALLED_TAB_ID } from '../catalogue/catalogueTabs'
import { searchAcrossSources } from '../catalogue/catalogueSearch'
import { extensionIconProps, skillArtwork } from '../catalogue/pluginArtwork'
import { skillPluginFinder } from '../../../../../../../shared/skill-plugin-artwork'
import { SkillPage } from './SkillPage'
import { deriveSkillCatalogueGroups, findSkill, type SkillListItem } from './skillsSurfaceModel'
import { agentSkillsApi } from '../../../../../studio/agentSkills'
import { copy } from '../../../../../../../shared/copy'

const words = copy.workspace.globalSurface.extensions.skills.skillsCatalogue

/** The row's icon slot, in one place: the artwork ladder asks for its size. */
const ROW_ICON_SIZE = 36

/**
 * A row names its SOURCE: with a query on, the rows come from every source at
 * once, and the one that opens or installs has to be the one the row came
 * from, not the tab that happens to be selected. '' is a skill the workspace
 * holds that no source in the list accounts for — written by hand, or from a
 * source since removed — which under a search lists as installed and nothing
 * more, because there is no scan to read it from.
 */
type SkillRow = { sourceId: string; item: SkillListItem }

/** What names a row to React, for the list item the surface wraps it in. */
function skillRowKey(row: SkillRow): string {
  return `${row.sourceId} ${row.item.skillId}`
}

export function SkillsCatalogue({
  onUseSkillInNewAgent,
  ...page
}: SourceCatalogueProps & { onUseSkillInNewAgent: (skill: WorkspaceSkill) => void }): JSX.Element {
  const { sources, workspaceRoot, query } = page
  // The open skill, by the source it came from and its id within it.
  const [openSkill, setOpenSkill] = useState<{ sourceId: string; skillId: string } | null>(null)
  const [inventoryNonce, setInventoryNonce] = useState(0)
  const moduleOverrides = useWorkspaceStore((s) => s.appSettings.modules)

  const counts = useMemo(
    () => countSources({ sources: sources.sources, scans: sources.scans }, (_, scan) => scan.skills.length),
    [sources.scans, sources.sources],
  )
  const catalogue = useSourceCatalogue(page, {
    kind: 'skills',
    // Installed skills are workspace-scoped and read over IPC by the inventory
    // below; this is the count the same read already gave the page.
    installedCount: sources.installedRead.status === 'ready' ? sources.installedDirNames.size : null,
    counts,
    has: hasSkill,
    onOpen: (sourceId, skillId) => setOpenSkill({ sourceId, skillId }),
  })
  const {
    activeSource,
    scan,
    searching,
    sourceById,
    readyScan,
    report,
    setReport,
    busy: installing,
    act,
    remove,
  } = catalogue

  const installSkill = useCallback(
    // Reports whether the skill landed, so the page's one "Install and use"
    // action can go on to hand it to an agent — and stop when it did not.
    // `global` (the default) installs for every agent in every chat and
    // project; `workspace` installs into the open folder only.
    (source: SkillSource, skillId: string, scope: SkillInstallScope = 'global'): Promise<boolean> =>
      act(source.id, skillId, async () => {
        const result = await agentSkillsApi.skillsInstall({ sourceId: source.id, skillId, workspaceRoot, scope })
        return result.ok
          ? { ok: true, text: words.installedOneSkill }
          : { ...result, say: (reason) => words.didNotInstall(skillDirName(skillId), reason) }
      }),
    [act, workspaceRoot],
  )

  // Removing an installed skill takes its directory back out of every harness
  // dir that holds a copy. The outcome is stated: a removal that failed must
  // never leave the row looking gone.
  const removeSkill = (sourceId: string, dirName: string): Promise<boolean> => {
    const question = {
      title: words.removeTitle(dirName),
      body: words.removeBody,
      failed: words.couldNotRemove(dirName),
    }
    return remove(sourceId, question, async () => {
      const result = await agentSkillsApi.skillsUninstall({ workspaceRoot, dirName })
      if (!result.ok) return result
      setInventoryNonce((count) => count + 1)
      return { ok: true, text: words.removed(dirName) }
    })
  }

  // With a query on, every source the door holds a scan for, grouped by
  // source and flat within it (the folder groups are a source's own shape,
  // and across sources the source IS the group). The Installed tab's own
  // rows lead: the skill directories the workspace holds that no source's
  // hit already accounts for, by name — a scan is where a description comes
  // from, and these have none.
  const crossSearch = useMemo(() => {
    if (!searching) return null
    const needle = query.trim().toLowerCase()
    return searchAcrossSources<SkillRow>({
      query,
      sources: sources.sources,
      scans: sources.scans,
      match: (source, sourceScan, q) =>
        deriveSkillCatalogueGroups({ scan: sourceScan, installedDirNames: sources.installedDirNames, query: q })
          .flatMap((group) => group.items)
          .map((item) => ({ sourceId: source.id, item })),
      installed: (hits) => {
        const listed = new Set(hits.map((hit) => skillDirName(hit.item.skillId)))
        return [...sources.installedDirNames]
          .filter((dirName) => !listed.has(dirName) && dirName.toLowerCase().includes(needle))
          .sort()
          .map((dirName) => ({
            sourceId: NO_SOURCE,
            item: {
              skillId: dirName,
              name: dirName,
              description: '',
              group: '',
              plugin: '',
              fileCount: 0,
              hasExecutables: false,
              installed: true,
              nameWarning: '',
            },
          }))
      },
    })
  }, [query, searching, sources.installedDirNames, sources.scans, sources.sources])

  const sections = useMemo<CatalogueSection<SkillRow>[]>(() => {
    if (searching || !activeSource || !scan) return []
    return deriveSkillCatalogueGroups({ scan, installedDirNames: sources.installedDirNames, query: '' }).map(
      (group) => ({
        key: group.key,
        label: group.label,
        items: group.items.map((item) => ({ sourceId: activeSource.id, item })),
      }),
    )
  }, [activeSource, scan, searching, sources.installedDirNames])

  // A skill wears its plugin's mark when it ships inside one, so each scan's
  // plugins are indexed by the skills they hold (`skillPluginFinder`), once
  // per scan rather than once per row, and per source because under a search
  // the rows come from every scan at once. Not the row's `plugin`: that only
  // labels rows, and is blank when a source holds one plugin.
  const pluginsBySource = useMemo(() => {
    const bySource = new Map<string, (skillId: string) => ScannedPlugin | undefined>()
    for (const source of sources.sources) {
      const sourceScan = readyScan(source.id)
      if (sourceScan) bySource.set(source.id, skillPluginFinder(scanPlugins(sourceScan)))
    }
    return bySource
  }, [readyScan, sources.sources])

  const renderRow = useCallback(
    (row: SkillRow): React.ReactNode => {
      const { item } = row
      const rowSource = sourceById.get(row.sourceId)
      // Installed and unaccounted for: a name, and the fact. No page to open —
      // there is no scan to read it from — and no Install, because it is.
      const orphan = row.sourceId === NO_SOURCE
      return (
        <>
          <ConnectorRow
            surface="card"
            icon={
              <SkillMark
                name={item.name}
                size={ROW_ICON_SIZE}
                logo={extensionIconProps(skillArtwork(pluginsBySource.get(row.sourceId)?.(item.skillId)))}
              />
            }
            name={item.name}
            // The plugin it ships inside, when that is what tells it apart from
            // the row above it: "access · discord", "access · telegram".
            meta={item.plugin || undefined}
            summary={orphan ? words.installedInThisWorkspace : item.description || words.fileCount(item.fileCount)}
            // Not "Skill": every row in the Skills door is one. What a chip is for
            // is a fact the name does not carry.
            chips={item.hasExecutables ? [words.runsScripts] : []}
            // A name the Agent Skills specification would reject is stated on the
            // row: the skill still lists, and still installs. Truncated like the
            // summary above it, because a row is one line per fact — the detail
            // pane has the room to say it in full.
            status={
              item.nameWarning ? (
                <>
                  <StatusDot tone="warn" />
                  <TruncatedText as="span" text={item.nameWarning} className="min-w-0 flex-1" />
                </>
              ) : undefined
            }
            selected={openSkill?.sourceId === row.sourceId && openSkill.skillId === item.skillId}
            onOpen={orphan ? undefined : () => setOpenSkill({ sourceId: row.sourceId, skillId: item.skillId })}
            actions={
              item.installed ? (
                <span className="pr-1 text-meta font-medium text-[color:var(--accent-primary)]">{words.installed}</span>
              ) : installing !== null && installing !== item.skillId ? (
                // A disabled Install says why rather than leaving a blocked cursor to guess at.
                <Tooltip content={words.waitForTheOtherInstall}>
                  <GhostButton
                    size="sm"
                    disabled
                    className="border border-[color:var(--border-default)]"
                    aria-label={words.install(item.name)}
                  >
                    {words.install2}
                  </GhostButton>
                </Tooltip>
              ) : (
                <GhostButton
                  size="sm"
                  busy={installing === item.skillId}
                  onClick={() => rowSource && void installSkill(rowSource, item.skillId)}
                  className="border border-[color:var(--border-default)]"
                  aria-label={words.install(item.name)}
                >
                  {installing === item.skillId ? words.installing : words.install2}
                </GhostButton>
              )
            }
          />
          <PressedFailure report={report} sourceId={row.sourceId} pressed={item.skillId} />
        </>
      )
    },
    [installSkill, installing, openSkill, pluginsBySource, report, sourceById],
  )

  // The open skill's OWN source and scan — the row's, which under a search
  // need not be the tab's.
  const openSource = openSkill ? (sourceById.get(openSkill.sourceId) ?? null) : null
  const openScan = openSkill ? readyScan(openSkill.sourceId) : null
  const opened = openScan && openSkill ? findSkill(openScan, openSkill.skillId) : null
  const detail =
    openSource && opened ? (
      <SkillPage
        key={`${openSource.id}::${opened.id}`}
        source={openSource}
        skill={opened}
        plugin={pluginsBySource.get(openSource.id)?.(opened.id)}
        installed={sources.installedDirNames.has(skillDirName(opened.id))}
        installing={installing !== null}
        workspaceRoot={workspaceRoot}
        onInstall={() => void installSkill(openSource, opened.id)}
        onInstallInWorkspace={workspaceRoot ? () => void installSkill(openSource, opened.id, 'workspace') : undefined}
        onInstallForUse={() => installSkill(openSource, opened.id)}
        onRemove={
          sources.installedDirNames.has(skillDirName(opened.id))
            ? () => void removeSkill(openSource.id, skillDirName(opened.id))
            : undefined
        }
        failure={<PressedFailure report={report} sourceId={openSource.id} pressed={opened.id} className="px-0" />}
        onClose={() => {
          // The page showed its own failure, so the list under it does not repeat it.
          if (report?.tone === 'error') setReport(null)
          setOpenSkill(null)
        }}
      />
    ) : null

  return (
    <SourceCatalogueView<SkillRow>
      catalogue={catalogue}
      title={words.skills}
      crossSearch={crossSearch}
      sections={sections}
      // The Skills tab says only whether the listing is the build's own copy;
      // how much of a marketplace's plugins were read is the Plugins tab's to
      // say, so no advice here turns on the token.
      statusScan={scan ? { bundled: scan.bundled } : null}
      tokenConfigured={false}
      installed={
        <InstalledExtensionsInventory
          key={inventoryNonce}
          mcpServers={[]}
          moduleOverrides={moduleOverrides}
          workspaceRoot={workspaceRoot}
          kind="skill"
          sourceGrouping={{ sources: sources.sources, records: sources.installedPlugins }}
          paging={{ noun: 'skill', query }}
          onRemoveSkill={(dirName) => void removeSkill(NO_SOURCE, dirName)}
          onUseSkillInNewAgent={onUseSkillInNewAgent}
        />
      }
      tabAfterRemove={INSTALLED_TAB_ID}
      onLeaveTab={() => setOpenSkill(null)}
      renderRow={renderRow}
      rowKey={skillRowKey}
      detail={detail}
    />
  )
}

function hasSkill(scan: ScanResult, skillId: string): boolean {
  return findSkill(scan, skillId) !== null
}
