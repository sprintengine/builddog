import type { WindowProject } from './projectsModel'

/** A project as this window lists it, for tests: on this computer, with nothing said in it yet. */
export function windowProjectOf(patch: Partial<WindowProject> = {}): WindowProject {
  const id = patch.id ?? 'p1'
  const route = patch.route ?? 'local'
  return {
    id,
    slug: 'storefront',
    name: 'Storefront',
    glyph: 'triangle',
    hue: 45,
    repositories: ['/Users/dev/storefront'],
    createdAt: 1_000,
    updatedAt: 1_000,
    sortOrder: 0,
    work: { state: 'new', working: 0 },
    key: `${patch.environmentId ?? route}:${id}`,
    route,
    environmentId: null,
    machineName: 'This computer',
    machine: { kind: 'local' },
    lastKnown: null,
    ...patch,
  }
}
