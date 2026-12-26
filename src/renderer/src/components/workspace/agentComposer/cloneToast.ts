import type { RepositoryCloneResult } from '../../../../../shared/electron-api'
import { copy } from '../../../../../shared/copy'
import { thisMachineProjectSources, type ProjectSources } from '../../../studio/projectSources'
import { showToast, useToastStore } from '../../../store/toastStore'
import { errorMessage } from '../../../../../shared/errors'
import { plainError } from '../../../utils/plainError'
import { cloneProgressShare, describeCloneProgress } from '../newWorkspace/githubClone'

// A clone goes on when the menu that started it closes, so the menu hands it
// to a toast: how far it is, with Cancel, until it ends. A clone that fails
// after that has no page left to say so on, and says it here with Try again.

const words = copy.workspace.agentComposer.cloneToast

export type RunningClone = {
  id: string
  /** The repository's name, as the person reads it. */
  name: string
  /** The machine it runs on. */
  sources: ProjectSources
  /** Its answer, whichever way it ends. */
  ended: Promise<RepositoryCloneResult>
  /** Start the same clone again, under a new id. */
  again: () => RunningClone
  /** The repository is there already: open that folder instead. */
  openExisting: (path: string) => void
}

/** How often the figure moves, in percent: the toast is read out, so each percent would be a voice that never stops. */
const PROGRESS_STEP = 10

/** Say how far `clone` is until it ends, and then how it ended when that is news. */
export function followCloneInToast(clone: RunningClone): void {
  const id = `clone:${clone.id}`
  let said = ''
  let dismissed = false
  const say = (description: string) => {
    if (dismissed || description === said) return
    said = description
    showToast({
      id,
      tone: 'neutral',
      title: words.cloning(clone.name),
      description,
      autoDismissMs: false,
      // Put away by hand, the clone still goes on, and only a failure speaks again.
      onDismissPressed: () => {
        dismissed = true
      },
      actions: [
        {
          id: 'cancel',
          label: words.cancel,
          run: () => void clone.sources.cancelClone(clone.id).catch(() => undefined),
        },
      ],
    })
  }
  say(describeCloneProgress(null))
  const unsubscribe = clone.sources.onCloneProgress((progress) => {
    if (progress.cloneId !== clone.id) return
    const share = cloneProgressShare(progress)
    say(
      describeCloneProgress({
        stage: progress.stage,
        detail: share === null ? null : words.percent(Math.floor(share / PROGRESS_STEP) * PROGRESS_STEP),
      }),
    )
  })
  void clone.ended
    .catch((error: unknown): RepositoryCloneResult => ({ ok: false, message: errorMessage(error) }))
    .then((result) => {
      unsubscribe()
      dismissed = true
      useToastStore.getState().dismissToast(id)
      if (result.ok) {
        // This computer's clone is announced by the window that picks it.
        if (clone.sources !== thisMachineProjectSources) showToast({ tone: 'good', title: words.cloned(clone.name) })
        return
      }
      if (result.reason === 'cancelled') return
      const failure = plainError(result.message)
      const failedId = `${id}:failed`
      const { existingPath } = result
      const act = (run: () => void) => () => {
        useToastStore.getState().dismissToast(failedId)
        run()
      }
      showToast({
        id: failedId,
        tone: 'error',
        title: words.couldNotClone(clone.name),
        description: failure.text,
        ...(failure.detail ? { detail: failure.detail } : {}),
        actions: [
          existingPath
            ? { id: 'open', label: words.openIt, run: act(() => clone.openExisting(existingPath)) }
            : { id: 'again', label: words.tryAgain, run: act(() => followCloneInToast(clone.again())) },
        ],
      })
    })
}
