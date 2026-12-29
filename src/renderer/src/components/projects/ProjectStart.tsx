import { useMemo, type JSX } from 'react'

import { copy } from '../../../../shared/copy'
import { DEFAULT_AGENT_SPAWN_PERMISSION_PRESET } from '../../../../shared/launch-settings'
import { basename } from '../../../../shared/paths'
import { useWorkspaceStore } from '../../store/workspaceStore'
import NewAgentPanel, {
  type NewAgentPanelInProject,
  type RemoteNewChatLaunch,
} from '../workspace/agentComposer/NewAgentPanel'
import { REMOTE_NO_PROJECT, REMOTE_TYPED_FOLDER } from '../workspace/agentComposer/remoteProjects'
import { targetOfProject, type WindowProject } from './projectsModel'
import { keepProjectDraft, projectDraft } from './projectFirstMessage'
import { ProjectTile } from './ProjectTile'

const words = copy.projects

const GREETING_TILE = 52
// A project's chat is a chat, whatever the last New chat started.
const A_CHAT = { kind: 'conversation' } as const

/**
 * A project that nothing was said in yet: New chat's own page, greeted as the
 * project. The machine and the folder are the project's, so there is nothing
 * to choose but the agent. The first message makes the project's chat.
 */
export function ProjectStart({
  project,
  onStart,
  onClose,
}: {
  project: WindowProject
  onStart: (launch: RemoteNewChatLaunch) => Promise<void>
  onClose: () => void
}): JSX.Element {
  const permissionPreset = useWorkspaceStore(
    (state) => state.appSettings.lastAgentSpawnPermissionPreset ?? DEFAULT_AGENT_SPAWN_PERMISSION_PRESET,
  )
  const { route, id, name, glyph, hue, machineName } = project
  const folder = project.repositories[0] ?? null
  // Held steady, as the panel reads its machine and its draft from these.
  const inChat = useMemo(
    () => ({
      target: targetOfProject({ route, machineName }),
      project: folder
        ? { ...REMOTE_TYPED_FOLDER, name: basename(folder), folderPath: folder }
        : { ...REMOTE_NO_PROJECT, name: '' },
    }),
    [route, machineName, folder],
  )
  const inProject = useMemo(
    (): NewAgentPanelInProject => ({
      greeting: (
        <>
          <ProjectTile glyph={glyph} hue={hue} size={GREETING_TILE} />
          <h1 className="new-chat-greeting-line mt-4 shrink-0 text-center text-title font-semibold tracking-[-0.01em] text-[color:var(--text-strong)]">
            {copy.workspace.agentComposer.newAgentPanel.whatShouldWeBuild}
          </h1>
          <p className="mt-2 shrink-0 text-center text-body text-[color:var(--text-strong)]">{words.sayWhat(name)}</p>
        </>
      ),
      placeholder: words.message(name),
      readDraft: () => projectDraft({ route, id }),
      keepDraft: (draft) => keepProjectDraft({ route, id }, draft),
    }),
    [route, id, name, glyph, hue],
  )
  return (
    <NewAgentPanel
      workspaceId=""
      inChat={inChat}
      inProject={inProject}
      initialSelection={A_CHAT}
      forceSelection={A_CHAT}
      permissionPreset={permissionPreset}
      // Everything here goes to the project's own server, this computer's included.
      onLaunch={() => undefined}
      onLaunchRemote={onStart}
      onClose={onClose}
    />
  )
}
