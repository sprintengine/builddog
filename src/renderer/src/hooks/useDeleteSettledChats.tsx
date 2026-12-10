import React, { useCallback, useState } from 'react'
import { changeEnvironmentChat, environmentChatDeletePlan } from '../studio/environmentChatRecords'
import type { EnvironmentTarget } from '../studio/environmentStudio'
import type {
  SettledChatDeletionOutcome,
  SettledChatDeletionPlan,
} from '../../../../packages/studio-protocol/src/public'

import { useWorkspaceStore } from '../store/workspaceStore'
import { showToast } from '../store/toastStore'
import { useConfirmDialog } from '../components/ui/ConfirmDialog'
import type { SettledChatEntry } from '../components/settings/settledChatsModel'
import { deletionConfirmation, deletionToast } from '../utils/settledChatDeletion'
import { worktreesApi } from '../studio/worktrees'
import { chatContainerWorkOf, removeChatContainer } from '../studio/chatContainers'
import { ContainerWorkWords } from '../components/settings/ContainerMachinesSection'
import type { ContainerUnpushed } from '../../../shared/containers'
import { copy as appCopy } from '../../../shared/copy'

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** A settled chat to delete: this computer's, or another environment's, where it is. */
export type SettledChatToDelete = Pick<SettledChatEntry, 'key' | 'chatId' | 'title' | 'environment'>

/** One chat's plan, keyed by its entry: what deleting it would do, as the Studio that holds it says. */
type Planned = {
  chat: SettledChatToDelete
  plan: SettledChatDeletionPlan
  gone: boolean
  /** The container the chat owns, which goes with it, and what exists only in it. */
  container?: { machine: string; work: ContainerUnpushed }
}

const targetOf = (chat: SettledChatToDelete): EnvironmentTarget | null =>
  chat.environment ? { route: chat.environment.route, name: chat.environment.machineName } : null

/** What deleting this computer's chats would do, as its own Studio plans it. */
async function planHere(chats: readonly SettledChatToDelete[]): Promise<Planned[]> {
  if (chats.length === 0) return []
  const plans = await worktreesApi.planSettledChatDeletion(chats.map((chat) => chat.chatId))
  const byId = new Map(plans.map((plan) => [plan.workspaceId, plan]))
  return chats.map((chat) => ({
    chat,
    plan: { ...(byId.get(chat.chatId) ?? missingPlan(chat.chatId)), workspaceId: chat.key },
    gone: false,
  }))
}

const missingPlan = (workspaceId: string): SettledChatDeletionPlan => ({
  workspaceId,
  worktrees: [],
  refused: appCopy.hooks.useDeleteSettledChats.thisChatIsNotHere,
})

/** What deleting another environment's chat would do, as that environment plans it; one away refuses in words. */
async function planThere(chat: SettledChatToDelete, target: EnvironmentTarget): Promise<Planned> {
  const refused = (message: string): Planned => ({
    chat,
    plan: { workspaceId: chat.key, worktrees: [], refused: message },
    gone: false,
  })
  try {
    // A chat that owns its container goes with it: what would be lost is what exists only in there.
    const container = await chatContainerWorkOf(target.route)
    if (container) return { chat, plan: { workspaceId: chat.key, worktrees: [] }, gone: false, container }
    const plan = await environmentChatDeletePlan(target, chat.chatId)
    if (!plan.ok) return refused(plan.message)
    return {
      chat,
      plan: {
        workspaceId: chat.key,
        // A worktree there is named, never pathed: its path is that machine's.
        worktrees: plan.worktrees.map((tree) => ({ ...tree, path: tree.name })),
        ...(plan.refused ? { refused: plan.refused } : {}),
      },
      gone: plan.gone === true,
    }
  } catch (error) {
    return refused(errorText(error))
  }
}

/** Delete this computer's chats on its own Studio; outcomes keyed by entry. */
async function deleteHere(chats: readonly SettledChatToDelete[]): Promise<SettledChatDeletionOutcome[]> {
  if (chats.length === 0) return []
  const keyOf = new Map(chats.map((chat) => [chat.chatId, chat.key]))
  const outcomes = await worktreesApi.deleteSettledChats(chats.map((chat) => chat.chatId))
  return outcomes.map((outcome) => ({ ...outcome, workspaceId: keyOf.get(outcome.workspaceId) ?? outcome.workspaceId }))
}

/** Delete another environment's chat there, for every device that follows it; one away fails in words. */
async function deleteThere(
  chat: SettledChatToDelete,
  target: EnvironmentTarget,
  gone: boolean,
  container: Planned['container'],
): Promise<SettledChatDeletionOutcome> {
  // Gone there, so its view goes from this desktop's windows (`chat_view.close`).
  const closeHere = () =>
    useWorkspaceStore.getState().closeChatAtAddress({ chatId: chat.chatId, route: target.route, environmentId: null })
  // Gone there already (its machine's plan said so): nothing left to delete there.
  if (gone) {
    closeHere()
    return { workspaceId: chat.key, ok: true, worktrees: [] }
  }
  // Its container holds the whole chat: removing it deletes the chat, its worktrees and all.
  if (container) {
    const removed = await removeChatContainer(container.machine)
    if (!removed.ok) return { workspaceId: chat.key, ok: false, message: removed.message }
    closeHere()
    return { workspaceId: chat.key, ok: true, worktrees: [] }
  }
  try {
    const deleted = await changeEnvironmentChat(target, chat.chatId, { kind: 'delete' })
    if (!deleted.ok) return { workspaceId: chat.key, ok: false, message: deleted.message }
    closeHere()
    return { workspaceId: chat.key, ok: true, worktrees: [] }
  } catch (error) {
    return { workspaceId: chat.key, ok: false, message: errorText(error) }
  }
}

/** The line that says where chats on other machines are deleted, when any are. */
function whereSentence(planned: readonly Planned[]): string[] {
  // A chat in its own container is said by what goes with the container, below.
  const chats = planned.filter((each) => !each.container).map((each) => each.chat)
  const machines = [...new Set(chats.flatMap((chat) => (chat.environment ? [chat.environment.machineName] : [])))]
  if (machines.length === 0) return []
  if (chats.length === 1) return [appCopy.hooks.useDeleteSettledChats.itRunsOnAndIs(machines[0])]
  return [appCopy.hooks.useDeleteSettledChats.chatsOnAnotherMachineAre(machines.join(', '))]
}

/**
 * Delete settled chats, one or many, wherever each is: the Studio that holds
 * each (this computer's own, or another environment's) says what would go
 * (`settledChats.planDelete` here, `conversation.deletePlan` there), the
 * app's confirm dialog says it to the person once for all of them, and only
 * then does each Studio delete, checking everything again. This computer's
 * records leave the store on main's broadcast; another environment's chats
 * leave its list when its source next reads (`onDeletedThere`). Resolves
 * with the keys of the chats that were deleted.
 */
export function useDeleteSettledChats(
  options: {
    /** Another environment's chats went: read its list again. */
    onDeletedThere?: (route: string) => void
  } = {},
): {
  deleteChats: (chats: readonly SettledChatToDelete[]) => Promise<string[]>
  /** The keys of the chats being deleted now. */
  deleting: ReadonlySet<string>
} {
  const dialog = useConfirmDialog()
  const [deleting, setDeleting] = useState<ReadonlySet<string>>(new Set())
  const { onDeletedThere } = options

  const deleteChats = useCallback(
    async (chats: readonly SettledChatToDelete[]): Promise<string[]> => {
      if (chats.length === 0) return []
      const failed = (description: string) =>
        showToast({
          tone: 'error',
          title:
            chats.length === 1
              ? appCopy.hooks.useDeleteSettledChats.theChatWasNotDeleted
              : appCopy.hooks.useDeleteSettledChats.theChatsWereNotDeleted,
          description,
        })
      const titles = new Map(chats.map((chat) => [chat.key, chat.title]))
      const titleOf = (key: string) => titles.get(key) ?? appCopy.hooks.useDeleteSettledChats.thisChat
      let planned: Planned[]
      try {
        planned = (
          await Promise.all([
            planHere(chats.filter((chat) => !chat.environment)),
            ...chats.flatMap((chat) => {
              const target = targetOf(chat)
              return target ? [planThere(chat, target).then((each) => [each])] : []
            }),
          ])
        ).flat()
      } catch (error) {
        failed(errorText(error))
        return []
      }
      const deletable = planned.filter((each) => !each.plan.refused)
      if (deletable.length === 0) {
        failed(
          planned.find((each) => each.plan.refused)?.plan.refused ??
            appCopy.hooks.useDeleteSettledChats.nothingCouldBeDeleted,
        )
        return []
      }
      const confirmation = deletionConfirmation(
        deletable.map((each) => each.plan),
        titleOf,
        planned.length - deletable.length,
      )
      const confirmed = await dialog.confirm({
        title: confirmation.title,
        body: (
          <div className="space-y-2">
            {[...whereSentence(deletable), ...confirmation.paragraphs].map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
            {deletable.flatMap((each) =>
              each.container
                ? [
                    <div key={each.chat.key} data-chat-container-work="true">
                      {deletable.length > 1 ? <p className="font-medium">{titleOf(each.chat.key)}</p> : null}
                      <p>{appCopy.hooks.useDeleteSettledChats.itsContainerGoesWithIt}</p>
                      <ContainerWorkWords work={each.container.work} />
                    </div>,
                  ]
                : [],
            )}
          </div>
        ),
        confirmLabel: confirmation.confirmLabel,
        tone: 'danger',
      })
      if (!confirmed) return []
      const keys = deletable.map((each) => each.chat.key)
      setDeleting((current) => new Set([...current, ...keys]))
      try {
        const outcomes = (
          await Promise.all([
            deleteHere(deletable.filter((each) => !each.chat.environment).map((each) => each.chat)),
            ...deletable.flatMap((each) => {
              const target = targetOf(each.chat)
              return target
                ? [deleteThere(each.chat, target, each.gone, each.container).then((outcome) => [outcome])]
                : []
            }),
          ])
        ).flat()
        showToast(deletionToast(outcomes, titleOf))
        const gone = new Set(outcomes.filter((outcome) => outcome.ok).map((outcome) => outcome.workspaceId))
        for (const route of new Set(
          deletable.flatMap((each) =>
            each.chat.environment && gone.has(each.chat.key) ? [each.chat.environment.route] : [],
          ),
        ))
          onDeletedThere?.(route)
        return [...gone]
      } catch (error) {
        failed(errorText(error))
        return []
      } finally {
        setDeleting((current) => new Set([...current].filter((key) => !keys.includes(key))))
      }
    },
    [dialog, onDeletedThere],
  )

  return { deleteChats, deleting }
}
