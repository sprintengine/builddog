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
import { machineProjectSources, type MachineProjectSources } from '../workspace/agentComposer/machineProjectSources'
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

/** One of a project's repositories on the page that makes it. */
export type RepositoryRow = {
  /** Its own name on the page, which stays while its folder changes. */
  key: number
  /** Its folder; null until there is one. While another is on its way, the one that it takes the place of. */
  path: string | null
  /** A folder that is being cloned or made for it. */
  coming: { id: number; name: string; how: 'clone' | 'make' } | null
  /** The person did not pick its folder: the page put forward the one that was worked in last. */
  suggested?: true
}

/** How a clone or a new folder ended. */
export type FolderAnswer = { ok: true; path: string } | { ok: false; reason?: string; message: string }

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
  rows,
  fixedMachine,
  hasChat,
  onMachine,
  onRows,
  onComing,
  nextKey,
}: {
  target: EnvironmentTarget
  browse: EnvironmentBrowse | null
  /** Its repositories; at least one row, which may have no folder yet. */
  rows: readonly RepositoryRow[]
  /** The project is made already, so it stays on its machine. */
  fixedMachine: boolean
  /** Its chat has started, in the folder that was first then. */
  hasChat: boolean
  onMachine: (target: EnvironmentTarget) => void
  onRows: (change: (rows: readonly RepositoryRow[]) => readonly RepositoryRow[]) => void
  /** A clone or a new folder was started for a row. */
  onComing: (key: number, what: { name: string; how: 'clone' | 'make' }, answer: Promise<FolderAnswer>) => void
  /** A name for a new row, that no other row had. */
  nextKey: () => number
}): JSX.Element {
  const machines = useListedMachines()
  const offered = useMemo(() => orderEnvironmentsForPicking([...machines]), [machines])
  const { route } = target
  // The row that was just asked for, whose menu opens with it.
  const [added, setAdded] = useState<number | null>(null)
  const folders = rows.flatMap((row) => row.path ?? [])
  /** Put a folder in a row. One that is there already is not listed twice. */
  const put = (key: number, path: string): void =>
    onRows((all) =>
      all
        .filter((row) => row.key === key || row.coming || row.path !== path)
        .map((row) => (row.key === key ? { key, path, coming: null } : row)),
    )
  const add = (): void => {
    const key = nextKey()
    setAdded(key)
    onRows((all) => [...all, { key, path: null, coming: null }])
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
        {rows.map(({ key, path, coming }) => (
          <div key={`${route} ${key}`} className="flex w-full min-w-0 items-center gap-1">
            <FolderPicker
              target={target}
              browse={browse}
              folder={path}
              coming={coming}
              startsOpen={key === added}
              onFolder={(folder) => put(key, folder)}
              onComing={(what, answer) => onComing(key, what, answer)}
            />
            {rows.length > 1 ? (
              <CloseIconButton
                size="xs"
                aria-label={
                  coming
                    ? words.removeRepository(coming.name)
                    : path
                      ? words.removeRepository(folderNameAmong(folders, path))
                      : words.cancel
                }
                onClick={() => onRows((all) => all.filter((row) => row.key !== key))}
              />
            ) : null}
          </div>
        ))}
      </div>
      {rows.every((row) => row.path || row.coming) && rows.length < STUDIO_PROJECT_REPOSITORIES_MAX ? (
        <GhostButton size="inline" tone="subtle" align="start" onClick={add}>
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
  coming,
  startsOpen,
  onFolder,
  onComing,
}: {
  target: EnvironmentTarget
  browse: EnvironmentBrowse | null
  folder: string | null
  coming: RepositoryRow['coming']
  startsOpen: boolean
  onFolder: (folder: string) => void
  onComing: (what: { name: string; how: 'clone' | 'make' }, answer: Promise<FolderAnswer>) => void
}): JSX.Element {
  const started = useRef(onComing)
  started.current = onComing
  const { route, name } = target
  const sources = useMemo((): MachineProjectSources => {
    // The page takes the folder from the answer, which it waits for from the start.
    const machine = machineProjectSources({ route, name }, () => undefined)
    return {
      ...machine,
      clone: (request) => {
        const answer = machine.clone(request)
        started.current({ name: request.folderName, how: 'clone' }, answer)
        return answer
      },
      createProject: (request) => {
        const answer = machine.createProject(request)
        started.current({ name: request.name, how: 'make' }, answer)
        return answer
      },
    }
  }, [route, name])
  const listing = browse && remoteListingOf(browse, name)
  const walk = machineFolderBrowseOf(browse ?? undefined, (path) => listEnvironmentFolders(target, path))
  const known = folder && listing ? remoteProjectOfFolder(listing.projects, folder) : null
  const shown: RemoteProject | null = coming
    ? { ...REMOTE_TYPED_FOLDER, key: 'coming', name: words.coming[coming.how].row(coming.name) }
    : known?.workspaceId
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
