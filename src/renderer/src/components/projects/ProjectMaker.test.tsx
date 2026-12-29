// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { projectLookOf } from '../../../../../packages/conversation-timeline/src/projectLook'
import type { EnvironmentBrowse } from '../../studio/environmentDiscovery'
import { projectsApi } from '../../studio/projects'
import { ProjectMaker } from './ProjectMaker'
import { lastUsedFolder } from './ProjectRepository'
import { windowProjectOf } from './projects.double'
import type { WindowProject } from './projectsModel'

const chat = (id: string, folderPath: string, recencyAt: number) => ({
  id,
  name: id,
  mode: 'standard',
  folderPath,
  repository: null,
  row: { recencyAt },
})
const BROWSE = {
  route: 'local',
  reachable: true,
  unreachableReason: null,
  unauthorized: false,
  gaps: [],
  takesFolder: true,
  grantScopes: [],
  workspaces: [chat('c1', '/Users/dev/app', 5), chat('c2', '/Users/dev/storefront', 9)],
} as unknown as EnvironmentBrowse

vi.mock('../../studio/projects', () => ({ projectsApi: { create: vi.fn(), update: vi.fn(), remove: vi.fn() } }))
vi.mock('../../studio/environmentDiscovery', async (original) => ({
  ...(await original<object>()),
  browseEnvironment: async () => BROWSE,
}))

// What each picker does with a folder that it cloned or made, in the order they were drawn.
const landed = vi.hoisted(() => [] as ((path: string) => void)[])
vi.mock('../workspace/agentComposer/machineProjectSources', async (original) => {
  const real = await original<typeof import('../workspace/agentComposer/machineProjectSources')>()
  return {
    ...real,
    machineProjectSources: (...args: Parameters<typeof real.machineProjectSources>) => {
      landed.push(args[1])
      return real.machineProjectSources(...args)
    },
  }
})

let root: Root
let host: HTMLElement
const done = vi.fn()
const cancelled = vi.fn()
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const draw = (project?: WindowProject) =>
  act(async () => root.render(<ProjectMaker project={project} onDone={done} onCancel={cancelled} />))
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((each) => (each.getAttribute('aria-label') ?? each.textContent) === name)!
const press = (name: string) => act(async () => button(name).click())
const type = (value: string) =>
  act(async () => {
    const field = host.querySelector<HTMLInputElement>('input[aria-label="Project name"]')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
const tile = () => {
  const { projectGlyph: glyph, projectHue: hue } = host.querySelector<HTMLElement>('[data-project-glyph]')!.dataset
  return { glyph, hue: Number(hue) }
}

test('the tile takes its look from the name until one is picked, and nothing is made without a name', async () => {
  await draw()
  expect(button('Create').disabled).toBe(true)
  await type('Release tools')
  expect(tile()).toEqual(projectLookOf('Release tools'))
  expect(button('Create').disabled).toBe(false)
  await press('database')
  await type('Mobile app')
  expect(tile()).toEqual({ glyph: 'database', hue: projectLookOf('Mobile app').hue })
})

test('it is made on this computer, in the folder that was worked in last', async () => {
  vi.mocked(projectsApi.create).mockResolvedValue(windowProjectOf())
  await draw()
  await type('  Storefront ')
  await press('Create')
  expect(projectsApi.create).toHaveBeenCalledWith(expect.objectContaining({ route: 'local' }), {
    name: 'Storefront',
    ...projectLookOf('Storefront'),
    repositories: ['/Users/dev/storefront'],
  })
  expect(done).toHaveBeenCalledOnce()
})

test('a refusal is said on the page, which keeps what was chosen', async () => {
  vi.mocked(projectsApi.create).mockRejectedValue(new Error('There is no folder there.'))
  await draw()
  await type('Storefront')
  await press('Create')
  expect(host.textContent).toContain('There is no folder there.')
  expect(done).not.toHaveBeenCalled()
  expect(button('Create').disabled).toBe(false)
})

test('changing a project opens on what it has, and sends what was changed and no more', async () => {
  const project = windowProjectOf({
    route: 'tailnet:c1',
    machineName: 'mac-mini',
    chatId: 'c9',
    glyph: 'rocket',
    hue: 205,
    repositories: ['/srv/app', '/srv/docs'],
  })
  vi.mocked(projectsApi.update).mockResolvedValue(project)
  await draw(project)
  expect(tile()).toEqual({ glyph: 'rocket', hue: 205 })
  await press('Color')
  await press('Teal')
  // Another device renames it meanwhile, which the save leaves alone.
  await draw({ ...project, name: 'Shop' })
  await press('Save')
  expect(projectsApi.update).toHaveBeenCalledWith(expect.objectContaining({ route: 'tailnet:c1' }), 'p1', { hue: 175 })
})

const more = () => host.querySelectorAll('[data-project-repositories] [data-project-trigger]')
const pick = (name: string) =>
  act(async () =>
    [...document.querySelectorAll<HTMLElement>('[data-menu-item]')]
      .find((each) => each.textContent?.includes(name))!
      .click(),
  )

test('one repository has nothing to take away, and another is added and removed', async () => {
  vi.mocked(projectsApi.create).mockResolvedValue(windowProjectOf())
  await draw()
  await type('Storefront')
  await press('Repository')
  expect(more()).toHaveLength(1)
  expect(button('Remove storefront')).toBeUndefined()
  await press('Add another repository')
  // Its menu opens with it.
  await pick('app')
  expect(more()).toHaveLength(2)
  expect(button('Remove storefront')).toBeDefined()
  await press('Create')
  expect(projectsApi.create).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ repositories: ['/Users/dev/storefront', '/Users/dev/app'] }),
  )
})

test('a repository is taken away from a project, and the others stay', async () => {
  const project = windowProjectOf({ repositories: ['/srv/app', '/srv/docs', '/srv/api'] })
  vi.mocked(projectsApi.update).mockResolvedValue(project)
  await draw(project)
  await press('Repository')
  await press('Remove docs')
  // Another device adds one meanwhile.
  await draw({ ...project, repositories: [...project.repositories, '/srv/site'] })
  await press('Save')
  expect(projectsApi.update).toHaveBeenCalledWith(expect.anything(), 'p1', {
    repositories: ['/srv/app', '/srv/api', '/srv/site'],
  })
})

test('a clone that ends after its row was taken away replaces no other repository', async () => {
  const project = windowProjectOf({ repositories: ['/srv/app', '/srv/docs'] })
  vi.mocked(projectsApi.update).mockResolvedValue(project)
  landed.length = 0
  await draw(project)
  await press('Repository')
  const first = landed[0]!
  await press('Remove app')
  await act(async () => first('/srv/cloned'))
  await press('Save')
  expect(projectsApi.update).toHaveBeenCalledWith(expect.anything(), 'p1', {
    repositories: ['/srv/docs', '/srv/cloned'],
  })
})

test('a machine with no chats yet gives no folder', () => {
  expect(lastUsedFolder({ ...BROWSE, workspaces: [] })).toBeNull()
  expect(lastUsedFolder(null)).toBeNull()
})
