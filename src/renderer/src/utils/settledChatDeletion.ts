import type {
  SettledChatDeletionOutcome,
  SettledChatDeletionPlan,
  SettledChatWorktreePlan,
} from '../../../shared/ipc/settled-chats'
import { copy } from '../../../shared/copy'

// What the confirmation and the toast after a delete say, from main's plan
// and outcome (src/main/settled-chat-deletion.ts). Pure, so the words are
// tested without a dialog.
//
// There is no Undo. A deleted chat's transcripts and folder are gone from
// the disk, and the confirmation is the only guard: it names what goes and
// what stays, a worktree's uncommitted changes and unpushed commits included,
// so nothing is lost that the person was not told about first.

export type DeletionConfirmation = {
  title: string
  paragraphs: string[]
  confirmLabel: string
}

const LISTED = 4

function listed(items: string[]): string {
  if (items.length <= LISTED) return items.join(', ')
  return copy.utils.settledChatDeletion.andMore(items.slice(0, LISTED).join(', '), items.length - LISTED)
}

function keptReason(worktree: SettledChatWorktreePlan): string {
  switch (worktree.keptBecause) {
    case 'changes':
      return copy.utils.settledChatDeletion.itHasUncommittedChanges(worktree.changedPaths ?? 0)
    case 'shared':
      return copy.utils.settledChatDeletion.anotherChatWorksInIt
    case 'not-made-here':
      return copy.utils.settledChatDeletion.buildDogDidNotMakeIt
    case 'other-machine':
      return copy.utils.settledChatDeletion.itIsOnAnotherMachine
    default:
      return copy.utils.settledChatDeletion.itsStatusCouldNotBeRead
  }
}

/** One worktree, as the confirmation for one chat says it. */
function worktreeSentence(worktree: SettledChatWorktreePlan): string {
  if (worktree.fate === 'keep') {
    return copy.utils.settledChatDeletion.worktreeIsKept(
      worktree.name,
      keptReason(worktree),
      worktree.keptBecause === 'changes',
      worktree.pooled,
    )
  }
  return copy.utils.settledChatDeletion.worktreeIsRemoved(
    worktree.name,
    worktree.pooled,
    worktree.branch,
    worktree.unpushedCommits,
  )
}

/**
 * The confirmation for deleting these chats. `plans` holds the ones main
 * would delete (refused ones left out, and counted in `refusedCount`).
 */
export function deletionConfirmation(
  plans: readonly SettledChatDeletionPlan[],
  titleOf: (workspaceId: string) => string,
  refusedCount = 0,
): DeletionConfirmation {
  const left = refusedCount > 0 ? [copy.utils.settledChatDeletion.otherChatsCanTBeDeleted(refusedCount)] : []
  if (plans.length === 1) {
    const [plan] = plans
    const title = titleOf(plan.workspaceId)
    return {
      title: copy.utils.settledChatDeletion.delete(title),
      paragraphs: [
        copy.utils.settledChatDeletion.itsHistoryIsDeletedForGood,
        ...plan.worktrees.map(worktreeSentence),
        ...left,
      ],
      confirmLabel: copy.utils.settledChatDeletion.delete2,
    }
  }

  const worktrees = plans.flatMap((plan) => plan.worktrees)
  const going = worktrees.filter((worktree) => worktree.fate === 'remove')
  const kept = worktrees.filter((worktree) => worktree.fate === 'keep')
  const unpushed = going.reduce((sum, worktree) => sum + (worktree.branch ? (worktree.unpushedCommits ?? 0) : 0), 0)
  const paragraphs = [copy.utils.settledChatDeletion.theirHistoryIsDeletedForGood]
  if (going.length > 0) {
    paragraphs.push(copy.utils.settledChatDeletion.worktreesAreRemoved(going.length, unpushed))
  }
  if (kept.length > 0) {
    paragraphs.push(
      copy.utils.settledChatDeletion.kept(listed(kept.map((worktree) => `${worktree.name} (${keptReason(worktree)})`))),
    )
  }
  paragraphs.push(...left)
  return {
    title: copy.utils.settledChatDeletion.deleteSettledChats(plans.length),
    paragraphs,
    confirmLabel: copy.utils.settledChatDeletion.deleteChats(plans.length),
  }
}

export type DeletionToast = { tone: 'good' | 'warn' | 'error'; title: string; description?: string }

/** What the toast after a delete says: what went, and any worktree that stayed and why. */
export function deletionToast(
  outcomes: readonly SettledChatDeletionOutcome[],
  titleOf: (workspaceId: string) => string,
): DeletionToast {
  const failed = outcomes.filter((outcome) => !outcome.ok)
  const done = outcomes.filter((outcome) => outcome.ok)
  const keptNotes = done.flatMap((outcome) =>
    outcome.worktrees
      .filter((worktree) => worktree.result === 'kept')
      .map((worktree) => copy.utils.settledChatDeletion.wasKept(worktree.name, worktree.detail)),
  )
  if (failed.length > 0) {
    const first = failed[0]
    const why = first.ok ? '' : first.message
    return {
      tone: 'error',
      title:
        failed.length === 1
          ? copy.utils.settledChatDeletion.wasNotDeleted(titleOf(first.workspaceId))
          : copy.utils.settledChatDeletion.chatsWereNotDeleted(failed.length),
      description: [
        why,
        done.length > 0 ? copy.utils.settledChatDeletion.otherChatsWereDeleted(done.length) : '',
        ...keptNotes,
      ]
        .filter(Boolean)
        .join(' '),
    }
  }
  return {
    tone: keptNotes.length > 0 ? 'warn' : 'good',
    title:
      done.length === 1
        ? copy.utils.settledChatDeletion.deleted(titleOf(done[0].workspaceId))
        : copy.utils.settledChatDeletion.deletedChats(done.length),
    ...(keptNotes.length > 0 ? { description: keptNotes.join(' ') } : {}),
  }
}
