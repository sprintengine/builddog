import { useState } from 'react'

import { copy } from '../../../../../shared/copy'
import { plainError } from '../../../utils/plainError'
import { plainReason } from '../../../utils/reportFailure'
import { normalizeFolderKey } from '../../../../../shared/project-hue'
import { normalizeRecentWorkspaceFolders } from '../../../store/slices/settingsSlice'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { basename } from '../../../utils/paths'
import { FolderPlusIcon, GitBranchGlyph } from '../../AppIcons'
import { CardButton } from '../../ui/CardButton'
import { Chevron, Disclosure } from '../../ui/Disclosure'
import { LinkButton } from '../../ui/LinkButton'
import { RowButton } from '../../ui/RowButton'
import { SetupCard, SetupGlyphTile, SetupProblem, SetupRow, SetupTick } from '../parts'
import { SETUP_NEW_CHAT_WORKTREE_KEY, rememberSetupNewChatWorktree } from '../setupBehave'
import { useSetupContinue, useSetupNavigation, useSetupState, type SetupStep } from '../setupStep'
import { lastUsedPhrase } from './importedChats'
import { useSetupImportScan } from './useSetupImportScan'

// The projects step. Clone a repository (the `clone` sub-step) and Add a
// folder lead, the folders chosen so far sit under them, and under those, in
// one closed row, are the folders where the person has already used an agent,
// none of them ticked. Continue makes every chosen folder a project.
//
// A project here is what New chat's project picker lists: a folder among the
// app's recent folders, which is also what first-run setup counts as a
// project when it decides whether to show itself.

/** A folder chosen as a project. The clone sub-step writes the ones it cloned under `clonedProjects`. */
export type SetupChosenFolder = { name: string; path: string }

/** Make the folders projects, the way that a chat started in one does. */
function addProjectFolders(paths: readonly string[]): void {
  if (paths.length === 0) return
  useWorkspaceStore.setState((state) => {
    state.appSettings.recentWorkspaceFolders = normalizeRecentWorkspaceFolders(
      paths,
      state.appSettings.recentWorkspaceFolders,
    )
  })
}

const words = copy.setup.projects

function ProjectsBody() {
  const { openSubStep } = useSetupNavigation()
  const [cloned, setCloned] = useSetupState<SetupChosenFolder[]>('clonedProjects', [])
  const [added, setAdded] = useSetupState<SetupChosenFolder[]>('projects.added', [])
  const [ticked, setTicked] = useSetupState<string[]>('projects.found', [])
  const [showFound, setShowFound] = useSetupState('projects.showFound', false)
  // The behaviour step's answer to "every chat gets its own copy of the code".
  // That setting is kept for each project, and these projects did not exist then.
  const [newChatWorktree] = useSetupState<boolean | null>(SETUP_NEW_CHAT_WORKTREE_KEY, null)
  const [addError, setAddError] = useState<string | null>(null)
  const { scan, retry } = useSetupImportScan()
  const found = scan.status === 'ready' ? scan.folders : []
  const now = Date.now()

  useSetupContinue(() => {
    const paths = [...cloned.map((folder) => folder.path), ...added.map((folder) => folder.path), ...ticked]
    addProjectFolders(paths)
    // A project with no entry starts with the switch on, so only "off" needs writing.
    if (newChatWorktree === false) rememberSetupNewChatWorktree(paths, false)
  })

  const tickFound = (path: string, on: boolean) =>
    setTicked((previous) => [...previous.filter((other) => other !== path), ...(on ? [path] : [])])

  const addFolder = async () => {
    setAddError(null)
    let path: string | null
    try {
      path = await window.api.openDir()
    } catch (error) {
      setAddError(words.addFolderFailed(plainReason(words.addFolder, error)))
      return
    }
    if (!path) return
    const picked = path
    const key = normalizeFolderKey(picked)
    // A folder that is already among the agents' folders is ticked there, so it is not listed twice.
    const among = found.find((folder) => normalizeFolderKey(folder.folderPath) === key)
    if (among) {
      tickFound(among.folderPath, true)
      return
    }
    setAdded((previous) =>
      previous.some((folder) => normalizeFolderKey(folder.path) === key)
        ? previous
        : [...previous, { name: basename(picked) || picked, path: picked }],
    )
  }

  const chosen = [
    ...cloned.map((folder) => ({
      ...folder,
      remove: () => setCloned((previous) => previous.filter((other) => other.path !== folder.path)),
    })),
    ...added.map((folder) => ({
      ...folder,
      remove: () => setAdded((previous) => previous.filter((other) => other.path !== folder.path)),
    })),
    ...ticked.map((path) => ({
      name: found.find((folder) => folder.folderPath === path)?.name ?? (basename(path) || path),
      path,
      remove: () => tickFound(path, false),
    })),
  ]

  return (
    <>
      <div className="setup-pick">
        <CardButton variant="bordered" className="setup-option" onClick={() => openSubStep('clone')}>
          <SetupGlyphTile tone="brand">
            <GitBranchGlyph />
          </SetupGlyphTile>
          <span className="setup-row-title">{words.clone}</span>
          <span className="setup-row-description">{words.cloneDescription}</span>
        </CardButton>
        <CardButton variant="bordered" className="setup-option" onClick={() => void addFolder()}>
          <SetupGlyphTile>
            <FolderPlusIcon />
          </SetupGlyphTile>
          <span className="setup-row-title">{words.addFolder}</span>
          <span className="setup-row-description">{words.addFolderDescription}</span>
        </CardButton>
      </div>

      {addError ? <SetupProblem>{addError}</SetupProblem> : null}

      {chosen.length > 0 ? (
        <SetupCard>
          {chosen.map((folder) => (
            <SetupRow
              key={folder.path}
              title={folder.name}
              description={folder.path}
              trailing={
                <LinkButton ink="quiet" underline="never" size="inherit" onClick={folder.remove}>
                  {words.remove}
                </LinkButton>
              }
            />
          ))}
        </SetupCard>
      ) : null}

      {scan.status === 'error' ? (
        <SetupProblem onRetry={retry}>{words.foundFailed(plainError(scan.message).text)}</SetupProblem>
      ) : null}

      {scan.status === 'loading' || found.length > 0 ? (
        <SetupCard>
          <RowButton
            density="bleed"
            className="setup-row"
            aria-expanded={showFound}
            onClick={() => setShowFound(!showFound)}
          >
            <span className="setup-row-text">
              <span className="setup-row-title">{words.found}</span>
              <span className="setup-row-description">
                {scan.status === 'loading' ? words.foundLooking : words.foundCount(found.length)}
              </span>
            </span>
            <Chevron open={showFound} rest="down" className="size-icon-sm" />
          </RowButton>
          <Disclosure open={showFound} className="setup-row-group">
            {found.map((folder) => {
              const on = ticked.includes(folder.folderPath)
              return (
                <SetupRow
                  key={folder.folderPath}
                  title={folder.name}
                  description={
                    <>
                      {words.folderDetail(folder.sessions.length, lastUsedPhrase(folder.lastActiveAt, now))}
                      <span className="ml-3 font-mono">{folder.folderPath}</span>
                    </>
                  }
                  trailing={<SetupTick checked={on} />}
                  checked={on}
                  onClick={() => tickFound(folder.folderPath, !on)}
                />
              )
            })}
          </Disclosure>
        </SetupCard>
      ) : null}
    </>
  )
}

export const step: SetupStep = { words: copy.setup.projects, Body: ProjectsBody }
