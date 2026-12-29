import type { StudioProjectChoices, StudioProjectWork } from '../../packages/studio-protocol/src/public'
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

/**
 * What a person changed on a project's page: the choices that differ from the
 * ones that the page opened on (`opened`). Only those are sent, so that a save
 * leaves alone what another device changed while the page was open. The page
 * shows the first repository; the others stay as the project has them `now`.
 */
export function changedProjectChoices(
  opened: StudioProjectChoices,
  now: Pick<StudioProjectChoices, 'repositories'>,
  chosen: Omit<StudioProjectChoices, 'repositories'> & { repository: string | null },
): Partial<StudioProjectChoices> {
  const { name, glyph, hue, repository } = chosen
  return {
    ...(name === opened.name ? {} : { name }),
    ...(glyph === opened.glyph ? {} : { glyph }),
    ...(hue === opened.hue ? {} : { hue }),
    ...(repository === null || repository === (opened.repositories[0] ?? null)
      ? {}
      : { repositories: [repository, ...now.repositories.slice(1).filter((path) => path !== repository)] }),
  }
}
