import { STUDIO_PROJECT_ICONS_CAPABILITY, type ProjectLogo } from '../../../../packages/studio-protocol/src/public'
import { askEnvironment, type EnvironmentTarget } from './environmentStudio'

// The icon of a project on another machine, asked of the Studio of the machine
// that holds its folder (`projects.icon`). This computer's projects ask
// `files.projectLogo`, which finds the same logo.

/** A machine a project's folder is on, as its icon is asked for. */
export type ProjectEnvironment = EnvironmentTarget & {
  /** The machine's own id, which the person's chosen icon is kept under. */
  id: string
  /** Its list is current, so it can be asked. A change to true asks again. */
  answering: boolean
}

const unsupported = () => ({ code: 'project_icons_unsupported', message: '' })

/**
 * The project's logo there, or null when it has none. It rejects when the
 * machine did not answer, or is too old to: the caller keeps the folder glyph
 * and asks again when the machine is next reached.
 */
export async function readEnvironmentProjectLogo(
  target: EnvironmentTarget,
  folder: string,
): Promise<ProjectLogo | null> {
  const answer = await askEnvironment(target, STUDIO_PROJECT_ICONS_CAPABILITY, unsupported, (client) =>
    client.request('projects.icon', { folder }),
  )
  // not-copy: nobody reads it; the icon slot keeps its folder glyph.
  if (!answer.ok) throw new Error('project icon not answered')
  return answer.value.logo
}
