import { useEffect, useMemo, useRef, useState, type JSX } from 'react'

import { environmentStatus } from '../../../../../packages/client-runtime/src/environments/environmentStatus'
import { STUDIO_PROJECT_REPOSITORIES_MAX } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { environmentRouteOf, orderEnvironmentsForPicking } from '../../../../shared/environments'
import { folderNameAmong } from '../../../../shared/paths'
import { useListedMachines } from '../../hooks/useEnvironments'
import { browseEnvironment, listEnvironmentFolders, type EnvironmentBrowse } from '../../studio/environmentDiscovery'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
import { CloseIconButton, GhostButton } from '../ui'
import { MachineScopePicker } from '../workspace/agentComposer/MachineScopePicker'
import { machineProjectSources } from '../workspace/agentComposer/machineProjectSources'
import { rememberBrowse, savedBrowses } from '../workspace/agentComposer/newChatMachineCache'
import { machineFolderBrowseOf, remoteListingOf } from '../workspace/agentComposer/newChatMachines'
import { RemoteProjectPicker } from '../workspace/agentComposer/RemoteProjectPicker'
import {
  isRemoteTypedFolder,
  REMOTE_TYPED_FOLDER,
  remoteProjectOfFolder,
  remoteProjectOfWorkspace,
  type RemoteProject,
} from '../workspace/agentComposer/remoteProjects'

const words = copy.projects

/** What a machine says that it holds, asked each time that the page comes to it. Its last answer shows until then. */
export function useMachineBrowse(target: EnvironmentTarget): EnvironmentBrowse | null {
  const { route, name } = target
  const [answer, setAnswer] = useState<EnvironmentBrowse | null>(null)
  useEffect(() => {
    let current = true
    void browseEnvironment({ route, name }).then((browse) => {
      rememberBrowse(browse, Date.now())
      if (current) setAnswer(browse)
    })
    return () => void (current = false)
  }, [route, name])
  return answer?.route === route ? answer : (savedBrowses().get(route)?.browse ?? null)
}

/** The folder that was worked in last on a machine: what a new project starts in until the person picks another. */
export function lastUsedFolder(browse: EnvironmentBrowse | null): string | null {
  if (!browse) return null
  const listed = remoteListingOf(browse, '').projects
  const recent = [...browse.workspaces].sort((a, b) => (b.row?.recencyAt ?? 0) - (a.row?.recencyAt ?? 0))
  for (const chat of recent) {
    const found = remoteProjectOfWorkspace(listed, browse.workspaces, chat.id)
    if (found) return found.folderPath
  }
  return listed[0]?.folderPath ?? null
}

/**
 * Where a project works: the machine that keeps it, when there is more than
 * one, and its repositories on that machine. Most projects have one, so there
 * is one picker until another is asked for. The picker is New chat's, which
 * also clones from Git, makes a new folder and takes a typed path.
 */
export function ProjectRepository({
  target,
  browse,
  folders,
  fixedMachine,
  hasChat,
  onMachine,
  onFolders,
}: {
  target: EnvironmentTarget
  browse: EnvironmentBrowse | null
  folders: readonly string[]
  /** The project is made already, so it stays on its machine. */
  fixedMachine: boolean
  /** Its chat has started, in the folder that was first then. */
  hasChat: boolean
  onMachine: (target: EnvironmentTarget) => void
  onFolders: (folders: readonly string[]) => void
}): JSX.Element {
  const machines = useListedMachines()
  const offered = useMemo(() => orderEnvironmentsForPicking([...machines]), [machines])
  const { route } = target
  // One more picker, with nothing in it yet. Another machine starts without it.
  const [addingOn, setAddingOn] = useState<string | null>(null)
  const adding = addingOn === route && folders.length > 0
  const latest = useRef(folders)
  latest.current = folders
  /** Put a folder in the place of `before`, or at the end. One that is there already is not listed twice. */
  const put = (before: string | null, path: string): void => {
    if (before === null) setAddingOn(null)
    const now = latest.current
    const at = before === null ? -1 : now.indexOf(before)
    onFolders([...new Set(at < 0 ? [...now, path] : now.with(at, path))])
  }
  const rows: readonly (string | null)[] = folders.length === 0 || adding ? [...folders, null] : folders
  // Each picker keeps its own name while its folder changes. When one goes, the
  // next must not take its place, or a clone it still waits for would land there.
  const [removed, setRemoved] = useState<readonly number[]>([])
  const pickers: number[] = []
  for (let id = 0; pickers.length < rows.length; id++) if (!removed.includes(id)) pickers.push(id)
  const remove = (folder: string | null, index: number): void => {
    setRemoved((ids) => [...ids, pickers[index]!])
    if (folder) onFolders(folders.filter((each) => each !== folder))
    else setAddingOn(null)
  }
  return (
    <div className="flex flex-col items-start gap-3 text-body text-[color:var(--text-default)]">
      <p>{words.repositoryHint}</p>
      {fixedMachine || offered.length < 2 ? null : (
        <MachineScopePicker
          ariaLabel={words.machineOfProject}
          environments={offered}
          selectedRoute={route}
          onSelect={(entry) => onMachine({ route: environmentRouteOf(entry), name: entry.displayName })}
          reasonOf={(entry) => {
            const status = environmentStatus(entry)
            return status.kind === 'offline' || status.kind === 'signed-out' || status.kind === 'incompatible'
              ? status.words
              : null
          }}
        />
      )}
      <div className="flex w-full min-w-0 flex-col items-start gap-1.5" data-project-repositories="">
        {rows.map((folder, index) => (
          <div key={`${route} ${pickers[index]}`} className="flex w-full min-w-0 items-center gap-1">
            <FolderPicker
              target={target}
              browse={browse}
              folder={folder}
              startsOpen={adding && folder === null}
              onFolder={(path) => put(folder, path)}
            />
            {rows.length > 1 ? (
              <CloseIconButton
                size="xs"
                aria-label={folder ? words.removeRepository(folderNameAmong(folders, folder)) : words.cancel}
                onClick={() => remove(folder, index)}
              />
            ) : null}
          </div>
        ))}
      </div>
      {folders.length > 0 && !adding && folders.length < STUDIO_PROJECT_REPOSITORIES_MAX ? (
        <GhostButton size="inline" tone="subtle" align="start" onClick={() => setAddingOn(route)}>
          {words.addRepository}
        </GhostButton>
      ) : null}
      {hasChat ? <p className="text-meta text-[color:var(--text-muted)]">{words.chatStaysInItsFolder}</p> : null}
    </div>
  )
}

function FolderPicker({
  target,
  browse,
  folder,
  startsOpen,
  onFolder,
}: {
  target: EnvironmentTarget
  browse: EnvironmentBrowse | null
  folder: string | null
  startsOpen: boolean
  onFolder: (folder: string) => void
}): JSX.Element {
  // A clone can finish long after its menu closed, and lands in the page as it is then.
  const picked = useRef(onFolder)
  picked.current = onFolder
  const { route, name } = target
  const sources = useMemo(() => machineProjectSources({ route, name }, (path) => picked.current(path)), [route, name])
  const listing = browse && remoteListingOf(browse, name)
  const walk = machineFolderBrowseOf(browse ?? undefined, (path) => listEnvironmentFolders(target, path))
  const known = folder && listing ? remoteProjectOfFolder(listing.projects, folder) : null
  const shown: RemoteProject | null = known?.workspaceId
    ? known
    : folder
      ? { ...REMOTE_TYPED_FOLDER, folderPath: folder }
      : null
  return (
    <RemoteProjectPicker
      target={{
        target,
        workspaces: browse?.workspaces ?? null,
        projects: listing && !listing.error ? listing.projects : null,
        error: listing?.error ?? null,
        picked: shown,
        checkout: null,
        reached: browse !== null,
        takesFolder: listing?.takesFolder ?? false,
      }}
      color={null}
      typedFolder={isRemoteTypedFolder(shown) ? (folder ?? '') : ''}
      startsOpen={startsOpen}
      browse={walk}
      noProjectOffered={false}
      sources={walk?.fromHome ? sources : null}
      onPick={(project, typed) => onFolder(typed ?? project.folderPath)}
    />
  )
}
