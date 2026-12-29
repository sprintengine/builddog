import { useContext, useEffect, useRef, type JSX, type ReactNode } from 'react'

import { copy } from '../../../../shared/copy'
import { createEnvironmentChat } from '../../studio/environmentDiscovery'
import { showToast } from '../../store/toastStore'
import { StartingElsewhere } from '../panels/agentChat/pendingFirstMessage'
import { composerDraftStore } from '../panels/agentChat/draftStore'
import { GlobalSurfaceShell } from '../workspace/globalSurface/GlobalSurfaceShell'
import { openSpecOfProject, targetOfProject, useWindowProjects, type WindowProject } from './projectsModel'
import { goToProjectsPlace, ProjectsOpenersContext, useProjectsPlace, type ProjectsOpeners } from './projectsPlace'
import { ProjectMaker } from './ProjectMaker'
import { ProjectStart } from './ProjectStart'
import { startProjectChat, useProjectStarting } from './projectFirstMessage'

/** How long the page waits for a project that is not on any machine's list. */
const NEVER_CAME_MS = 5_000

// Making a project, changing one, and one that nothing was said in yet, all on
// New chat's ground: the theme's painting. The list of projects is the
// sidebar's, which stays beside this page.
export default function ProjectsPage(): JSX.Element {
  const openers = useContext(ProjectsOpenersContext)
  const projects = useWindowProjects()
  const place = useProjectsPlace()
  const project =
    place && place.kind !== 'new'
      ? (projects.find((each) => each.route === place.route && each.id === place.id) ?? null)
      : null
  // One that was just made is on the list a moment later. One that was there
  // and has gone was deleted, here or on another device.
  const seen = useRef<string | null>(null)
  const placed = place && place.kind !== 'new' ? `${place.route} ${place.id}` : null
  const gone = place === null || (placed !== null && project === null && seen.current === placed)
  useEffect(() => {
    if (project) seen.current = placed
  }, [project, placed])
  useEffect(() => {
    if (gone) openers?.leave()
  }, [gone, openers])
  // One that never comes would leave an empty page with no way on.
  const waiting = placed !== null && project === null && !gone
  useEffect(() => {
    if (!waiting || !openers) return
    const timer = setTimeout(openers.leave, NEVER_CAME_MS)
    return () => clearTimeout(timer)
  }, [waiting, placed, openers])

  return (
    <GlobalSurfaceShell ariaLabel={copy.projects.projects} ground="clear">
      {!openers || gone ? null : place?.kind === 'new' ? (
        <Ground>
          <ProjectMaker
            onDone={(made, { route }) => goToProjectsPlace({ kind: 'project', route, id: made.id }, { inPlace: true })}
            onCancel={openers.leave}
          />
        </Ground>
      ) : !project ? (
        <Ground />
      ) : place?.kind === 'edit' ? (
        <Ground>
          <ProjectMaker
            key={project.key}
            project={project}
            onDone={() => leaveEdit(project, openers)}
            onCancel={() => leaveEdit(project, openers)}
          />
        </Ground>
      ) : (
        <Unstarted key={project.key} project={project} openers={openers} />
      )}
    </GlobalSurfaceShell>
  )
}

/** Back to the project where it was: its empty page, or, for one with a chat, whatever is behind this page. */
function leaveEdit(project: WindowProject, openers: ProjectsOpeners): void {
  if (project.chatId) openers.leave()
  else goToProjectsPlace({ kind: 'project', route: project.route, id: project.id }, { inPlace: true })
}

function Ground({ children }: { children?: ReactNode }): JSX.Element {
  return <div className="new-chat-ground flex h-full min-h-0 flex-col bg-[color:var(--agent-surface)]">{children}</div>
}

/** A project with no chat yet: the box for its first message, then that message while its chat is made. */
function Unstarted({ project, openers }: { project: WindowProject; openers: ProjectsOpeners }): JSX.Element {
  const starting = useProjectStarting(project)
  const shown = useRef(true)
  useEffect(() => {
    shown.current = true
    return () => void (shown.current = false)
  }, [])
  // Its first message was sent from somewhere else, such as the phone.
  const startedElsewhere = project.chatId !== undefined && !starting
  useEffect(() => {
    const chat = startedElsewhere ? openSpecOfProject(project) : null
    if (chat) void openers.openChat(chat)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when its chat is there
  }, [startedElsewhere])
  if (starting)
    return (
      // The painting goes as the conversation starts, as New chat's does.
      <div className="h-full bg-[color:var(--agent-surface)]">
        <StartingElsewhere {...starting} machineName={targetOfProject(project).name} />
      </div>
    )
  if (startedElsewhere) return <div className="h-full bg-[color:var(--agent-surface)]" />
  return (
    <ProjectStart
      project={project}
      onStart={(launch) =>
        startProjectChat(project, launch, {
          create: createEnvironmentChat,
          stillShown: () => shown.current,
          openChat: openers.openChat,
          giveBack: (address, agentId, send) => composerDraftStore().getState().putSend(address, agentId, send),
          toast: showToast,
        })
      }
      onClose={openers.leave}
    />
  )
}
