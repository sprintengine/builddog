import { useEffect, useMemo, useRef, useState, type JSX } from 'react'

import { environmentStatus } from '../../../../../packages/client-runtime/src/environments/environmentStatus'
import { copy } from '../../../../shared/copy'
import { environmentRouteOf, orderEnvironmentsForPicking } from '../../../../shared/environments'
import { useListedMachines } from '../../hooks/useEnvironments'
import { browseEnvironment, listEnvironmentFolders, type EnvironmentBrowse } from '../../studio/environmentDiscovery'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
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
 * one, and its repository on that machine. The picker is New chat's, which
 * also clones from Git, makes a new folder and takes a typed path.
 */
export function ProjectRepository({
  target,
  browse,
  folder,
  fixedMachine,
  hasChat,
  onMachine,
  onFolder,
}: {
  target: EnvironmentTarget
  browse: EnvironmentBrowse | null
  folder: string | null
  /** The project is made already, so it stays on its machine. */
  fixedMachine: boolean
  /** Its chat has started, in the folder that was first then. */
  hasChat: boolean
  onMachine: (target: EnvironmentTarget) => void
  onFolder: (folder: string) => void
}): JSX.Element {
  const machines = useListedMachines()
  const offered = useMemo(() => orderEnvironmentsForPicking([...machines]), [machines])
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
      <RemoteProjectPicker
        key={route}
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
        browse={walk}
        noProjectOffered={false}
        sources={walk?.fromHome ? sources : null}
        onPick={(project, typed) => onFolder(typed ?? project.folderPath)}
      />
      {hasChat ? <p className="text-meta text-[color:var(--text-muted)]">{words.chatStaysInItsFolder}</p> : null}
    </div>
  )
}
