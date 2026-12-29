import type { StudioProjectWork } from '../../packages/studio-protocol/src/public'
import { copy } from './copy'

/**
 * What a project says it is doing, in words, on the desktop and on the phone.
 * Its server works the state out from the project's chat and that chat's
 * agents, by the rule that draws a chat's own row, so the two can't disagree.
 * An old reading (`lastKnown`) says nothing of work going on now.
 */
export function projectWorkWords({ state, working }: StudioProjectWork, lastKnown: boolean): string {
  const words = copy.projects.state
  switch (state) {
    case 'question':
      return words.question
    case 'approval':
      return words.approval
    case 'working':
      return lastKnown ? words.wasWorking : words.working(working)
    case 'failed':
      return words.failed
    case 'done':
      return words.done
    case 'idle':
      return words.idle
    case 'new':
      return words.nothingYet
  }
}
