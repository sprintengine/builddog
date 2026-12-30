import type { StudioProjects, StudioProjectsMethodMap } from '../../../packages/studio-protocol/src/public'
import type { Projects } from '../projects/projects'
import type { ResidentAnswer } from './studio-residents'
import { familyOf, ok, unknownFolder, type FamilyHandlers, type KeepAnswer, type MayName } from './studio-rpc-answers'

// The router's answers to `projects.*`: the projects that this server keeps.
// Each change is carried out once per command id, and a client that is held to
// the folders Studio knows names no other as a repository.

/** What the router and a connection ask of the server's projects. */
export type StudioProjectsDomain = Pick<
  Projects,
  'create' | 'update' | 'picture' | 'delete' | 'startChat' | 'onChanged'
> & {
  list(): StudioProjects
  routines: Pick<Projects['routines'], 'pauseRoutine' | 'deleteRoutine'>
}

export function createStudioProjectsHandlers(
  projects: StudioProjectsDomain | undefined,
  kept: KeepAnswer,
  mayName: MayName,
): FamilyHandlers<StudioProjectsMethodMap> {
  const { ask, read, change } = familyOf(() => projects, kept)
  return {
    'projects.list': () => read('projects.list', (all) => all.list()),
    'projects.create': ({ commandId, ...choices }, asking) =>
      change('projects.create', asking, commandId, async (all) => {
        for (const path of choices.repositories) if (!(await mayName(path, asking, 'write'))) return unknownFolder()
        return all.create(choices).then(answered)
      }),
    'projects.update': ({ commandId, ...changes }, asking) =>
      change('projects.update', asking, commandId, async (all) => {
        // What is there already may stay: an owner chose it.
        const has = new Set(all.list().projects.find((project) => project.id === changes.id)?.repositories)
        for (const path of changes.repositories ?? [])
          if (!has.has(path) && !(await mayName(path, asking, 'write'))) return unknownFolder()
        return all.update(changes).then(answered)
      }),
    'projects.picture': (asked) => ask('projects.picture', (all) => all.picture(asked).then(answered)),
    'projects.delete': ({ commandId, id }, asking) =>
      change('projects.delete', asking, commandId, (all) => all.delete(id).then(answered)),
    'projects.routine.pause': ({ commandId, id, routineId, paused }, asking) =>
      change('projects.routine.pause', asking, commandId, ({ routines }) =>
        routines.pauseRoutine(id, routineId, paused).then(routineAnswered),
      ),
    'projects.routine.delete': ({ commandId, id, routineId }, asking) =>
      change('projects.routine.delete', asking, commandId, ({ routines }) =>
        routines.deleteRoutine(id, routineId).then(routineAnswered),
      ),
  }
}

const routineAnswered = (done: ResidentAnswer<unknown>) =>
  // What is refused here is a routine, or a project, that is gone, and a resume that the machine's policy does not allow.
  done.ok
    ? ok({})
    : {
        ok: false as const,
        error: {
          code: done.error.code === 'unavailable' ? ('unavailable' as const) : ('not_found' as const),
          message: done.error.message,
        },
      }

function answered<R, C extends 'not_found' | 'conflict' | 'invalid_params'>(
  done: { ok: true; result: R } | { ok: false; code: C; message: string },
) {
  return done.ok ? ok(done.result) : { ok: false as const, error: { code: done.code, message: done.message } }
}
