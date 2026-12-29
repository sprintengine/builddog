import { useSyncExternalStore } from 'react'

import type { ConversationImageAttachment } from '../../../../shared/conversation-runtime'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import type { createEnvironmentChat } from '../../studio/environmentDiscovery'
import { environmentCommandId } from '../../studio/environmentStudio'
import type { ShowToastInput } from '../../store/toastStore'
import type { RemoteNewChatLaunch } from '../workspace/agentComposer/NewAgentPanel'
import type { NewChatDraft } from '../workspace/agentComposer/newChatDraft'
import { rememberLaunchedSetup } from '../workspace/agentComposer/recentSetups'
import { giveBackFirstMessage, launchedWith, type GiveBack } from '../workspace/manager/environmentNewAgent'
import type { RemoteSessionOpenSpec } from '../workspace/otherMachines/remoteSessionsModel'
import { openSpecOfProject, targetOfProject, type WindowProject } from './projectsModel'

// The first message of a project, which makes its one chat. The chat is made
// by the server that keeps the project, this computer's own among them, so
// that every machine's projects start the same way.
//
// What was typed and what was sent are kept here, outside the page: a person
// can turn to a chat while their project starts, or while a message is half
// written, and find it as it was. They are kept for this session of the window.

/** A first message that its machine has not answered yet, as its page draws it. */
export type ProjectStarting = {
  since: number
  text: string
  images: readonly ConversationImageAttachment[]
  files: readonly string[]
}

type Placed = Pick<WindowProject, 'route' | 'id'>
const placeOf = (project: Placed): string => `${project.route} ${project.id}`

const drafts = new Map<string, NewChatDraft>()
const starting = new Map<string, ProjectStarting>()
const listeners = new Set<() => void>()

export const projectDraft = (project: Placed): NewChatDraft | null => drafts.get(placeOf(project)) ?? null
export const keepProjectDraft = (project: Placed, draft: NewChatDraft): void => void drafts.set(placeOf(project), draft)

function setStarting(project: Placed, next: ProjectStarting | null): void {
  if (next) starting.set(placeOf(project), next)
  else starting.delete(placeOf(project))
  for (const listener of [...listeners]) listener()
}

/** What the project's first message was, while its chat is being made. */
export function useProjectStarting(project: Placed | null): ProjectStarting | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => (project && starting.get(placeOf(project))) ?? null,
  )
}

/** What starting a project's chat reaches of the window. */
export type ProjectStartDeps = {
  create: typeof createEnvironmentChat
  /** Whether the person is still on this project's page: one who moved on is left where they are. */
  stillShown: () => boolean
  openChat: (chat: RemoteSessionOpenSpec) => Promise<boolean>
  giveBack: GiveBack
  toast: (toast: ShowToastInput) => void
}

export async function startProjectChat(
  project: WindowProject,
  launch: RemoteNewChatLaunch,
  deps: ProjectStartDeps,
): Promise<void> {
  if (starting.has(placeOf(project))) return
  const words = copy.projects
  setStarting(project, {
    since: Date.now(),
    text: launch.prompt,
    images: launch.images ?? [],
    files: launch.files ?? [],
  })
  try {
    const created = await deps
      .create(targetOfProject(project), {
        commandId: environmentCommandId(),
        projectId: project.id,
        ...launchedWith(launch),
      })
      // An ask that threw is a refusal too.
      .catch((error: unknown) => ({ ok: false as const, message: errorMessage(error) }))
    if (!created.ok) {
      // The page opens again on what was typed, which is still kept.
      deps.toast({ tone: 'error', title: words.couldNotStart(project.name), description: created.message })
      return
    }
    drafts.delete(placeOf(project))
    if (created.firstMessageFailed !== undefined) {
      giveBackFirstMessage(created, launch, deps.giveBack)
      deps.toast({ tone: 'error', title: words.startedWithoutMessage, description: created.firstMessageFailed })
    } else rememberLaunchedSetup(launch)
    const chat = openSpecOfProject({ ...project, chatId: created.workspaceId, agentId: created.agentId })
    if (chat && deps.stillShown()) await deps.openChat(chat)
  } finally {
    setStarting(project, null)
  }
}

export function resetProjectStartsForTests(): void {
  drafts.clear()
  starting.clear()
}
