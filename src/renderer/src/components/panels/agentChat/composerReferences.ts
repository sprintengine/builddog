import { useEffect, useMemo, useState } from 'react'
import {
  chatReferenceMarkdown,
  modelReferenceRows,
  pullRequestReferenceRows,
  type ReferenceRow,
} from '../../../../../shared/chat-reference'
import type { ComposerTrigger } from '../../../../../shared/conversation/composerTrigger'
import type { ChatAddress } from '../../../../../../packages/studio-protocol/src/environment'
import { STUDIO_WORKSPACES_CAPABILITY } from '../../../../../../packages/studio-protocol/src/public'
import { askEnvironment, WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { basename } from '../../../../../shared/paths'
import { PROJECTLESS_CHATS_LABEL, projectlessScopeOf } from '../../../../../shared/projectless-chats'
import { sameRepository } from '../../../../../shared/repository-identity'
import { isHiddenFromRail } from '../../../utils/workspaceVisibility'
import { environmentChatsNow } from '../../workspace/otherMachines/environmentChatsNow'
import type { RemoteConversation } from '../../workspace/otherMachines/remoteSessionsModel'
import { useConversationTransport } from './conversationTransport'

// What the composer's `@` finds beside files (chats and models) and what its
// `#` finds (pull requests), read when the menu opens from the lists that the
// sidebar draws and from the chat's own Studio.

/** The chat a composer writes in, by its id where it lives and the agent it is. */
export type ComposerChat = { chatId: string; agentId: string }

const NONE: ReferenceRow[] = []

/**
 * The chats that a chat on `route` may name: every one that this window lists,
 * on any machine. The ones that its agent can read come first: those of the
 * Studio that runs it, and for this window's own Studio also those of each
 * machine that it reaches. An agent asked about one of the rest is told why it
 * cannot read it, and says so. A chat whose machine is away now is left out.
 */
export function nameableChats(rows: readonly RemoteConversation[], route: string, chatId: string) {
  const readable = (row: RemoteConversation) => row.route === route || route === WINDOW_STUDIO_ROUTE
  return rows
    .filter((row) => !row.stale && row.lastKnown === null && !(row.route === route && row.workspaceId === chatId))
    .sort((a, b) => Number(readable(b)) - Number(readable(a)) || b.recencyAt - a.recencyAt)
}

export function chatReferenceRows(rows: readonly RemoteConversation[], route: string): ReferenceRow[] {
  return rows.flatMap((row) => {
    const markdown =
      row.environmentId &&
      chatReferenceMarkdown(row.title, { environmentId: row.environmentId, chatId: row.workspaceId } as ChatAddress)
    if (!markdown) return []
    // A chat with no project works in a folder of the app's own, whose name says nothing to a person.
    const project = projectlessScopeOf(row.workspaceRoot)
      ? PROJECTLESS_CHATS_LABEL
      : row.projectFolder && basename(row.projectFolder)
    const detail = row.route === route ? project : row.machineName
    const cli = row.agents[0]?.cli
    const mark = { kind: 'chat' as const, ...(cli ? { cli } : {}) }
    return [{ key: row.key, mark, label: row.title, ...(detail ? { detail } : {}), markdown }]
  })
}

/** The pull requests of the chat's project where it runs, the ones that the chat itself opened first. */
export function projectPullRequestRows(
  rows: readonly RemoteConversation[],
  route: string,
  chat: ComposerChat,
): ReferenceRow[] {
  const here = rows.filter((row) => row.route === route)
  const own = here.find((row) => row.workspaceId === chat.chatId)
  if (!own) return []
  const project = here.filter(
    (row) =>
      row === own ||
      (own.projectFolder !== null && row.projectFolder === own.projectFolder) ||
      sameRepository(own.repository, row.repository),
  )
  return pullRequestReferenceRows(
    own.agents.filter((agent) => agent.remoteAgentId === chat.agentId).flatMap((agent) => agent.pullRequests),
    project.flatMap((row) => row.agents.flatMap((agent) => agent.pullRequests)),
  )
}

/** The rows for the open menu: null while no menu that lists any is open. */
export function useComposerReferences(
  kind: ComposerTrigger['kind'] | null,
  chat: ComposerChat | null,
  /** Whether the chat's agent can start a sub-agent, which a sub-agent cannot. */
  delegates: boolean,
): { chats: ReferenceRow[]; models: ReferenceRow[]; pullRequests: ReferenceRow[] } {
  const { environment } = useConversationTransport()
  const route = environment.route ?? WINDOW_STUDIO_ROUTE
  const chatId = chat?.chatId ?? null
  const agentId = chat?.agentId ?? null
  const listed = useMemo(() => {
    if (!chatId || !agentId || (kind !== 'mention' && kind !== 'pull-request'))
      return { chats: NONE, pullRequests: NONE }
    const state = useWorkspaceStore.getState()
    const rows = environmentChatsNow(state).filter(
      // A project's thread is named by its project's agent, as one on the project's own machine is.
      (row) => !row.threadElsewhere && !isHiddenFromRail({ mode: row.mode as never }, state.appSettings.modules),
    )
    return kind === 'mention'
      ? { chats: chatReferenceRows(nameableChats(rows, route, chatId), route), pullRequests: NONE }
      : { chats: NONE, pullRequests: projectPullRequestRows(rows, route, { chatId, agentId }) }
  }, [kind, chatId, agentId, route])

  // The models that the chat's own Studio can start a sub-agent on.
  const [models, setModels] = useState<{ route: string; rows: ReferenceRow[] } | null>(null)
  const wanted = kind === 'mention' && delegates && chatId !== null
  useEffect(() => {
    if (!wanted) return
    let live = true
    void askEnvironment(
      { route, name: environment.label ?? '' },
      STUDIO_WORKSPACES_CAPABILITY,
      () => ({ code: 'unsupported', message: '' }),
      (client) => client.rpc['cliRuntimes.list']({}),
    ).then((answer) => {
      // A Studio that does not answer offers no models, and the menu still lists the rest.
      if (live && answer.ok) setModels({ route, rows: modelReferenceRows(answer.value.clis) })
    })
    return () => {
      live = false
    }
  }, [wanted, route, environment.label])
  return { ...listed, models: wanted && models?.route === route ? models.rows : NONE }
}
