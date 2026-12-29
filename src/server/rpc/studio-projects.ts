import type { StudioProjects, StudioProjectsMethodMap } from '../../../packages/studio-protocol/src/public'
import type { Projects } from '../projects/projects'
import { familyOf, ok, unknownFolder, type FamilyHandlers, type KeepAnswer, type MayName } from './studio-rpc-answers'

// The router's answers to `projects.*`: the projects that this server keeps.
// Each change is carried out once per command id, and a client that is held to
// the folders Studio knows names no other as a repository.

/** What the router and a connection ask of the server's projects. */
export type StudioProjectsDomain = Pick<Projects, 'create' | 'update' | 'delete' | 'startChat' | 'onChanged'> & {
  list(): StudioProjects
}

export function createStudioProjectsHandlers(
  projects: StudioProjectsDomain | undefined,
  kept: KeepAnswer,
  mayName: MayName,
): FamilyHandlers<StudioProjectsMethodMap> {
  const { read, change } = familyOf(() => projects, kept)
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
    'projects.delete': ({ commandId, id }, asking) =>
      change('projects.delete', asking, commandId, (all) => all.delete(id).then(answered)),
  }
}

function answered<R, C extends 'not_found' | 'conflict'>(
  done: { ok: true; result: R } | { ok: false; code: C; message: string },
) {
  return done.ok ? ok(done.result) : { ok: false as const, error: { code: done.code, message: done.message } }
}
