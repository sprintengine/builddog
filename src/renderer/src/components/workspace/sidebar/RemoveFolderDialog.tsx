import React from 'react'
import { copy } from '../../../../../shared/copy'
import type { Workspace, WorkspaceId } from '../../../../../shared/workspace'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import { isHiddenFromRail } from '../../../utils/workspaceVisibility'
import { workspacesFiledUnder } from '../../../utils/workspaceWorktree'
import { projectChatIds, useOwnEnvironmentId, type WindowProject } from '../../projects/projectsModel'
import { InlineNotice } from '../../ui'
import { Modal, ModalBody, ModalButton, ModalFooter, ModalHeader } from '../../ui/Modal'
import { useRemoteSessions } from '../otherMachines/useRemoteSessions'
import { folderDisplayName } from './folderGroups'
import type { Activity } from './rowStyle'

const words = copy.workspace.workspaceSidebar

/** How many of the folder's working chats the question names. */
const NAMED_WORKING_CHATS = 3

/**
 * The question before a folder is removed with its chats. What it counts is
 * what is removed, chat for chat: the folder's chats in every window. The
 * chats that no list of chats shows stay: a project's own, and its threads,
 * which only their project removes, and the ones hidden from the sidebar.
 *
 * Which chats are projects' is what this computer's server says. Until it has
 * said so, nothing is removed, because a project's chat would go with the rest.
 */
export function RemoveFolderDialog({
  folderPath,
  projects,
  activityByWorkspaceId,
  onClose,
  onRemove,
}: {
  folderPath: string
  projects: readonly WindowProject[]
  activityByWorkspaceId: Readonly<Record<WorkspaceId, Activity>>
  onClose: () => void
  onRemove: (folderPath: string, chats: readonly Workspace[]) => void
}): React.JSX.Element {
  const workspaces = useWorkspaceStore((state) => state.workspaces)
  const moduleOverrides = useWorkspaceStore((state) => state.appSettings.modules)
  const ownEnvironmentId = useOwnEnvironmentId()
  const projectsKnown =
    useRemoteSessions().sources.find((source) => source.route === WINDOW_STUDIO_ROUTE)?.entry.projectsHeard === true
  const projectChats = projectChatIds(workspaces, projects, ownEnvironmentId)
  const chats = workspacesFiledUnder(workspaces, folderPath).filter(
    (workspace) => !projectChats.has(workspace.id) && !isHiddenFromRail(workspace, moduleOverrides),
  )
  // Removing the folder ends the chats, so the ones at work are named first.
  const atWork = chats.filter((workspace) => activityByWorkspaceId[workspace.id] === 'working')
  return (
    <Modal open onClose={onClose} labelledBy="ws-forget-title" size="confirm">
      <ModalHeader
        titleId="ws-forget-title"
        title={words.removeProject(folderDisplayName(folderPath))}
        onClose={onClose}
      />
      <ModalBody>
        <p className="text-body leading-5 text-[color:var(--text-default)]">
          {projectsKnown ? words.closesWorkspaceAndRemovesIt(chats.length) : words.projectsNotKnownYet}
        </p>
        {projectsKnown && atWork.length > 0 ? (
          <InlineNotice tone="warn" className="mt-3">
            {words.chatsStillWorking(
              atWork
                .slice(0, NAMED_WORKING_CHATS)
                .map((workspace) => workspace.name)
                .join(', '),
              Math.max(0, atWork.length - NAMED_WORKING_CHATS),
            )}
          </InlineNotice>
        ) : null}
      </ModalBody>
      <ModalFooter>
        <ModalButton onClick={onClose}>{words.cancel}</ModalButton>
        <ModalButton
          variant="danger"
          disabled={!projectsKnown}
          onClick={() => {
            onClose()
            onRemove(folderPath, chats)
          }}
        >
          {words.removeProject2}
        </ModalButton>
      </ModalFooter>
    </Modal>
  )
}
