// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { windowProjectOf } from './projects.double'
import type { WindowProject } from './projectsModel'
import ProjectsPage from './ProjectsPage'
import { goToProjectsPlace, ProjectsOpenersContext } from './projectsPlace'

let listed: WindowProject[] = []
vi.mock('./projectsModel', async (original) => ({
  ...(await original<typeof import('./projectsModel')>()),
  useWindowProjects: () => listed,
}))
vi.mock('./ProjectStart', () => ({ ProjectStart: () => <p>its first message</p> }))

let root: Root
let host: HTMLElement
const openers = { openChat: vi.fn(async () => true), leave: vi.fn() }

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  goToProjectsPlace(null)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const draw = (projects: WindowProject[]) => {
  listed = projects
  act(() =>
    root.render(
      <ProjectsOpenersContext.Provider value={openers}>
        <ProjectsPage key="page" />
      </ProjectsOpenersContext.Provider>,
    ),
  )
}
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

test('a project that was just made is waited for, and stays once it is listed', () => {
  goToProjectsPlace({ kind: 'project', route: 'local', id: 'p1' })
  draw([])
  pass(1_000)
  expect(openers.leave).not.toHaveBeenCalled()
  act(() => root.render(null))
  draw([windowProjectOf()])
  pass(60_000)
  expect(host.textContent).toContain('its first message')
  expect(openers.leave).not.toHaveBeenCalled()
})

test('a project that is on no list is not waited for without end', () => {
  goToProjectsPlace({ kind: 'project', route: 'local', id: 'gone' })
  draw([windowProjectOf()])
  pass(60_000)
  expect(openers.leave).toHaveBeenCalledTimes(1)
})
