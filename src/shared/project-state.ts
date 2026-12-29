import type { StudioProject, StudioProjectChoices, StudioProjectWork } from '../../packages/studio-protocol/src/public'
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

/** Whether anything of it is at work now, its own agent's reply included, which `working` does not count. */
export const projectIsWorking = ({ state, working }: StudioProjectWork, lastKnown: boolean): boolean =>
  !lastKnown && (state === 'working' || working > 0)

/**
 * What a person changed on a project's page: the choices that differ from the
 * ones that the page opened on (`opened`). Only those are sent, so that a save
 * leaves alone what another device changed while the page was open. A folder
 * that another device added meanwhile stays, and one that it took away stays away.
 */
export function changedProjectChoices(
  opened: StudioProjectChoices,
  now: Pick<StudioProjectChoices, 'repositories'>,
  chosen: StudioProjectChoices,
): Partial<StudioProjectChoices> {
  const { name, glyph, hue, repositories } = chosen
  const same =
    repositories.length === opened.repositories.length &&
    repositories.every((path, index) => path === opened.repositories[index])
  return {
    ...(name === opened.name ? {} : { name }),
    ...(glyph === opened.glyph ? {} : { glyph }),
    ...(hue === opened.hue ? {} : { hue }),
    ...(same
      ? {}
      : {
          repositories: [
            ...repositories.filter((path) => now.repositories.includes(path) || !opened.repositories.includes(path)),
            ...now.repositories.filter((path) => !opened.repositories.includes(path) && !repositories.includes(path)),
          ],
        }),
  }
}

/** What deleting a project takes with it, and what it leaves on another machine, for the person to agree to. */
export const projectDeleteWords = ({ name, threadsElsewhere }: Pick<StudioProject, 'name' | 'threadsElsewhere'>) =>
  [copy.projects.deleteBody(name), ...(threadsElsewhere?.length ? [copy.projects.deleteElsewhere] : [])].join(' ')
