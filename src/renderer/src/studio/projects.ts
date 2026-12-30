import type {
  StudioMethod,
  StudioMethodParams,
  StudioMethodResult,
  StudioProject,
  StudioProjectChoices,
  StudioProjectPictureBytes,
} from '../../../../packages/studio-protocol/src/public'
import { environmentCommandId, withEnvironmentStudio, type EnvironmentTarget } from './environmentStudio'

// What a person changes about a project, asked of the server that keeps it.
// This computer's own server is one more environment, by the `local` route, so
// a project here and one on a paired machine take the same path. Which
// projects there are rides with each environment's chats
// (`environmentChats.ts`), and is said again after every change.

type ProjectMutation = Extract<
  StudioMethod,
  'projects.create' | 'projects.update' | 'projects.delete' | 'projects.routine.pause' | 'projects.routine.delete'
>

/** One change, under a command id of its own. Rejects in the words of the machine that refused it. */
function change<M extends ProjectMutation>(
  target: EnvironmentTarget,
  method: M,
  params: Omit<StudioMethodParams<M>, 'commandId'>,
): Promise<StudioMethodResult<M>> {
  const commandId = environmentCommandId()
  return withEnvironmentStudio(target, (client) =>
    client.request(method, { ...params, commandId } as StudioMethodParams<M>),
  )
}

/** A project's picture, which is always a PNG, as something that an image draws. */
export const pictureUrl = (dataBase64: string): string => `data:image/png;base64,${dataBase64}`

export const projectsApi = {
  create: async (
    target: EnvironmentTarget,
    choices: StudioProjectChoices & { picture?: StudioProjectPictureBytes },
  ): Promise<StudioProject> => (await change(target, 'projects.create', choices)).project,
  update: async (
    target: EnvironmentTarget,
    id: string,
    choices: Partial<StudioProjectChoices> & { picture?: StudioProjectPictureBytes | null },
  ): Promise<StudioProject> => (await change(target, 'projects.update', { id, ...choices })).project,
  /** The picture that a project has, by its name, as a `data:` address. Rejects when it can't be read. */
  picture: async (target: EnvironmentTarget, id: string, picture: string): Promise<string> => {
    const { dataBase64 } = await withEnvironmentStudio(target, (client) =>
      client.request('projects.picture', { id, picture }),
    )
    return pictureUrl(dataBase64)
  },
  /** Deletes the project, its chat and that chat's agents. Its repositories stay. */
  remove: (target: EnvironmentTarget, id: string) => change(target, 'projects.delete', { id }),
  pauseRoutine: (target: EnvironmentTarget, id: string, routineId: string, paused: boolean) =>
    change(target, 'projects.routine.pause', { id, routineId, paused }),
  removeRoutine: (target: EnvironmentTarget, id: string, routineId: string) =>
    change(target, 'projects.routine.delete', { id, routineId }),
}
