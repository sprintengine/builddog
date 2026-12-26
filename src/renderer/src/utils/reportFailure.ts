import { copy } from '../../../shared/copy'
import { showToast, useToastStore } from '../store/toastStore'
import { logFailure, plainError } from './plainError'

const words = copy.actions

/**
 * Say that something a person asked for did not happen: what (`title`, a short
 * sentence), why in plain words, and Try again when it can be asked for again.
 * The raw words go under Details, into Copy error, and to the log.
 */
export function reportFailure(title: string, error: unknown, again?: () => void): void {
  const failure = plainError(error)
  logFailure(title, failure)
  const id = `action:${title}`
  showToast({
    id,
    tone: 'error',
    title,
    description: failure.text,
    ...(failure.detail ? { detail: failure.detail } : {}),
    ...(again
      ? {
          actions: [
            {
              id: 'again',
              label: words.tryAgain,
              run: () => {
                useToastStore.getState().dismissToast(id)
                again()
              },
            },
          ],
        }
      : {}),
  })
}

/**
 * Why something failed, in plain words, for a line that a screen draws itself.
 * The raw words go to the log under `title`, since that line has no room for them.
 */
export function plainReason(title: string, error: unknown): string {
  const failure = plainError(error)
  logFailure(title, failure)
  return failure.text
}

/** The toast for something that worked and shows nowhere else on the page. */
export function reportDone(title: string, description?: string): void {
  showToast({ tone: 'good', title, ...(description ? { description } : {}) })
}

/**
 * Many of the app's calls answer a refusal instead of throwing it. Both are a
 * failure to the person who asked, so both become one: an answer with
 * `ok: false` throws its own words, and anything else passes through.
 */
export function orThrow<T>(answer: T): T {
  if (answer && typeof answer === 'object' && 'ok' in answer && answer.ok === false) {
    const { message, error, reason } = answer as { message?: unknown; error?: unknown; reason?: unknown }
    const said = [message, error, reason].find((each) => typeof each === 'string' && each.trim() !== '')
    throw new Error(typeof said === 'string' ? said : '')
  }
  return answer
}
