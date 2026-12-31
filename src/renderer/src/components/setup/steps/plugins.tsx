import { useEffect, useMemo, useState } from 'react'

import { copy } from '../../../../../shared/copy'
import { plainError } from '../../../utils/plainError'
import { plainReason } from '../../../utils/reportFailure'
import { describeUnreadPlugin, OFFICIAL_PLUGINS_SKILL_SOURCE_ID } from '../../../../../shared/skills'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { selectActiveWorkspace } from '../../../store/windowChatViews'
import { agentSkillsApi } from '../../../studio/agentSkills'
import { useSkillSourcesPolicy } from '../../../studio/skillSourcesPolicy'
import { installChosenPlugin } from '../../panels/agentChat/pluginOffer/installChosenPlugin'
import { initialSelection, pluginReadWhole } from '../../panels/agentChat/pluginOffer/pluginOfferModel'
import { basename } from '../../../utils/paths'
import { FolderPlusIcon } from '../../AppIcons'
import { InboxSearchInput, SkeletonRows } from '../../ui'
import { ExtensionIcon } from '../../ui/ExtensionIcon'
import { orderCatalogueSources } from '../../workspace/globalSurface/extensions/catalogue/catalogueTabs'
import { extensionIconProps, pluginArtwork } from '../../workspace/globalSurface/extensions/catalogue/pluginArtwork'
import { useSkillSources } from '../../workspace/globalSurface/extensions/skills/useSkillSources'
import { setupPluginRows, type SetupPluginRow } from '../packSetupModel'
import { SetupCard, SetupGlyphTile, SetupNote, SetupOk, SetupProblem, SetupRow, SetupSmallButton } from '../parts'
import { SETUP_NEW_CHAT_WORKTREE_KEY } from '../setupBehave'
import { addSetupProjects } from '../setupProjects'
import { useSetupState, type SetupStep } from '../setupStep'

// The plugins sub-step of the pack: one search over every plugin in the
// plugin catalogues that the app reads (Anthropic's official one and the
// app's own always, and any that the person added), and under it the popular
// ones (popularPlugins.ts). Add installs a plugin the way the install dialog
// that an agent's offer opens does, with the choices that the dialog starts
// with, into the project that the app has open. The catalogues themselves are
// not a choice here.

const words = copy.setup.plugins
const ICON_SIZE = 32

function rowKey(row: Pick<SetupPluginRow, 'sourceId' | 'pluginId'>): string {
  return `${row.sourceId}\u0000${row.pluginId}`
}

function PluginsBody() {
  // A project that setup added has no chat yet, so the app's recent folders
  // are read too: that list is what makes a folder a project.
  const projectRoot = useWorkspaceStore(
    (state) =>
      selectActiveWorkspace(state)?.folderPath ??
      state.workspaces.find((workspace) => workspace.folderPath)?.folderPath ??
      state.appSettings.recentWorkspaceFolders[0] ??
      null,
  )
  const sources = useSkillSources(projectRoot)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [added, setAdded] = useState<ReadonlySet<string>>(() => new Set())
  const [problem, setProblem] = useState<string | null>(null)
  const [newChatWorktree] = useSetupState<boolean | null>(SETUP_NEW_CHAT_WORKTREE_KEY, null)

  // A catalogue is read one at a time (useSkillSources), so ask for the next
  // one only when the last has answered: Anthropic's first, because the
  // popular plugins are in it, and the rest once there is a search to answer.
  const { ensureScan } = sources
  const searching = query.trim() !== ''
  const next = useMemo(() => {
    const wanted = orderCatalogueSources(sources.sources).filter(
      (source) => searching || source.id === OFFICIAL_PLUGINS_SKILL_SOURCE_ID,
    )
    const official = wanted.filter((source) => source.id === OFFICIAL_PLUGINS_SKILL_SOURCE_ID)
    const ordered = [...official, ...wanted.filter((source) => source.id !== OFFICIAL_PLUGINS_SKILL_SOURCE_ID)]
    if (ordered.some((source) => sources.scans[source.id]?.status === 'loading')) return null
    return ordered.find((source) => !sources.scans[source.id]) ?? null
  }, [searching, sources.scans, sources.sources])
  useEffect(() => {
    if (next) ensureScan(next.id)
  }, [ensureScan, next])

  const rows = useMemo(
    () =>
      setupPluginRows({ sources: sources.sources, scans: sources.scans, installed: sources.installedPlugins, query }),
    [query, sources.installedPlugins, sources.scans, sources.sources],
  )

  // With no project yet, the folder is asked for here, in place of a way back
  // through setup to the step that adds them.
  const addFolder = async (): Promise<string | null> => {
    setProblem(null)
    try {
      const path = await window.api.openDir()
      if (path) addSetupProjects([path], newChatWorktree)
      return path
    } catch (error) {
      setProblem(copy.setup.projects.addFolderFailed(plainReason(words.addFolder, error)))
      return null
    }
  }

  const add = async (row: SetupPluginRow): Promise<void> => {
    // Busy from the press on, while the folder is asked for too: a second
    // press would open a second dialog, and install twice.
    setBusy(rowKey(row))
    setProblem(null)
    try {
      const workspaceRoot = projectRoot ?? (await addFolder())
      if (!workspaceRoot) return
      let plugin = row.plugin
      // A plugin that the catalogue only listed is read whole first, as the dialog does.
      if (!pluginReadWhole(plugin)) {
        const read = await agentSkillsApi.skillsScanLinkedPlugin({ sourceId: row.sourceId, pluginId: plugin.id })
        if (!read.ok) throw new Error(read.message)
        if (!read.plugin.componentsKnown) throw new Error(describeUnreadPlugin(read.plugin))
        plugin = read.plugin
      }
      const result = await installChosenPlugin({
        sourceId: row.sourceId,
        plugin,
        workspaceRoot,
        selection: initialSelection(plugin),
      })
      if (!result.ok) throw new Error(result.message)
      setAdded((previous) => new Set(previous).add(rowKey(row)))
      sources.refreshInstalled()
    } catch (cause) {
      setProblem(words.couldNotAdd(row.name, plainReason(words.addName(row.name), cause)))
    } finally {
      setBusy(null)
    }
  }

  const policy = useSkillSourcesPolicy()
  const official = sources.scans[OFFICIAL_PLUGINS_SKILL_SOURCE_ID]
  const failure =
    sources.sourcesLoad.status === 'error'
      ? sources.sourcesLoad.message
      : official?.status === 'error'
        ? official.message
        : null
  const reading = rows.length === 0 && !failure && (!official || official.status === 'loading' || next !== null)

  return (
    <>
      <div className="flex">
        <InboxSearchInput
          size="md"
          value={query}
          onChange={setQuery}
          placeholder={words.search}
          ariaLabel={words.search}
        />
      </div>
      {projectRoot ? (
        <SetupNote>{words.addsTo(basename(projectRoot) || projectRoot)}</SetupNote>
      ) : (
        <SetupCard>
          <SetupRow
            glyph={
              <SetupGlyphTile>
                <FolderPlusIcon />
              </SetupGlyphTile>
            }
            title={words.needsProject}
            description={words.needsProjectWhy}
            trailing={<SetupSmallButton onClick={() => void addFolder()}>{words.addFolder}</SetupSmallButton>}
          />
        </SetupCard>
      )}
      {problem ? <SetupProblem>{problem}</SetupProblem> : null}
      {rows.length > 0 ? (
        <SetupCard>
          {rows.map((row) => {
            const key = rowKey(row)
            return (
              <SetupRow
                key={key}
                glyph={
                  <ExtensionIcon
                    name={row.name}
                    size={ICON_SIZE}
                    {...extensionIconProps(pluginArtwork(row.plugin, row.source, ICON_SIZE))}
                  />
                }
                title={row.name}
                description={row.sentence}
                trailing={
                  row.installed || added.has(key) ? (
                    <SetupOk>{words.added}</SetupOk>
                  ) : (
                    <SetupSmallButton
                      quiet
                      busy={busy === key}
                      disabled={busy !== null && busy !== key}
                      aria-label={words.addName(row.name)}
                      onClick={() => void add(row)}
                    >
                      {words.add}
                    </SetupSmallButton>
                  )
                }
              />
            )
          })}
        </SetupCard>
      ) : policy.words && policy.refuses(OFFICIAL_PLUGINS_SKILL_SOURCE_ID) ? (
        <SetupNote>{policy.words}</SetupNote>
      ) : failure ? (
        <SetupProblem
          onRetry={() =>
            sources.sourcesLoad.status === 'error'
              ? sources.refreshSources()
              : sources.refreshScan(OFFICIAL_PLUGINS_SKILL_SOURCE_ID)
          }
        >
          {words.couldNotRead(plainError(failure).text)}
        </SetupProblem>
      ) : reading ? (
        <SetupCard>
          <SkeletonRows count={3} twoLine leading label={words.reading} />
        </SetupCard>
      ) : searching ? (
        <SetupNote>{words.noMatch}</SetupNote>
      ) : null}
    </>
  )
}

export const step: SetupStep = { words, Body: PluginsBody }
