import { expect, test } from 'vitest'

import {
  goToProjectsPlace,
  projectsPlaceMovedInPlace,
  projectsPlaceOfView,
  projectsPlaceStands,
  projectsPlaceView,
  type ProjectsPlace,
} from './projectsPlace'

const AT: ProjectsPlace = { kind: 'project', route: 'tailnet:c 1', id: 'p-1' }

test("a place comes back from the window's history as it was", () => {
  for (const place of [{ kind: 'new' }, AT, { ...AT, kind: 'edit' }] as ProjectsPlace[])
    expect(projectsPlaceOfView(projectsPlaceView(place)!)).toEqual(place)
  expect(projectsPlaceView(null)).toBeNull()
  expect(projectsPlaceOfView(undefined)).toBeNull()
})

test('Back passes over a project that was deleted, and one whose page became its chat', () => {
  const edit: ProjectsPlace = { ...AT, kind: 'edit' }
  const unstarted = { route: AT.route, id: AT.id }
  const started = { ...unstarted, chatId: 'c-1' }
  expect([projectsPlaceStands(AT, [unstarted]), projectsPlaceStands(edit, [unstarted])]).toEqual([true, true])
  expect([projectsPlaceStands(AT, [started]), projectsPlaceStands(edit, [started])]).toEqual([false, true])
  expect([projectsPlaceStands(AT, []), projectsPlaceStands(edit, [])]).toEqual([false, false])
  // Another machine's project of the same id is another project.
  expect(projectsPlaceStands(AT, [{ ...unstarted, route: 'local' }])).toBe(false)
  expect([projectsPlaceStands({ kind: 'new' }, []), projectsPlaceStands(null, [])]).toEqual([true, false])
})

test('a finished form is not a stop of its own', () => {
  goToProjectsPlace({ kind: 'new' })
  expect(projectsPlaceMovedInPlace()).toBe(false)
  goToProjectsPlace(AT, { inPlace: true })
  expect(projectsPlaceMovedInPlace()).toBe(true)
  goToProjectsPlace(AT)
  expect(projectsPlaceMovedInPlace()).toBe(false)
})
