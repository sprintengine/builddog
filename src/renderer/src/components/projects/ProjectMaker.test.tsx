// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { projectLookOf } from '../../../../../packages/conversation-timeline/src/projectLook'
import type { EnvironmentBrowse } from '../../studio/environmentDiscovery'
import { copy } from '../../../../shared/copy'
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
  folderBrowse: 'anywhere',
  workspaces: [chat('c1', '/Users/dev/app', 5), chat('c2', '/Users/dev/storefront', 9)],
} as unknown as EnvironmentBrowse

vi.mock('../../studio/projects', () => ({
  projectsApi: { create: vi.fn(), update: vi.fn(), remove: vi.fn(), picture: vi.fn(async () => pictured('kept')) },
}))
// A picture in these tests is its name: jsdom draws none.
const pictured = (name: string) => `data:image/png;base64,${name}`
vi.mock('./projectPicture', async (original) => ({
  ...(await original<object>()),
  squarePicture: async (file: File) => {
    if (!file.name.endsWith('.png')) throw new Error('No picture')
    return pictured(file.name.slice(0, -4))
  },
}))
const asked = vi.hoisted(() => [] as { route: string; folders: readonly string[] }[])
vi.mock('./repositoryPictures', () => ({
  repositoryPictures: async ({ route }: { route: string }, folders: readonly string[]) => {
    asked.push({ route, folders })
    return folders.flatMap((folder) => [`${folder}/logo.png`, `${folder}/broken.png`])
  },
  readRepositoryPicture: async ({ route }: { route: string }, path: string) => {
    if (path.endsWith('broken.png')) throw new Error('No picture')
    return pictured(`${route}-logo`)
  },
}))
vi.mock('../../studio/environmentDiscovery', async (original) => ({
  ...(await original<object>()),
  browseEnvironment: async ({ route }: { route: string }) => ({ ...BROWSE, route }),
}))

// Each machine's clones and new folders, which end when a test says so.
type Started = { route: string; name: string; end: (answer: object) => Promise<void> }
const started = vi.hoisted(() => [] as Started[])
vi.mock('../../studio/projectSources', async (original) => ({
  ...(await original<object>()),
  environmentProjectSources: ({ route }: { route: string }) => {
    const start = (name: string) =>
      new Promise((resolve) => {
        started.push({ route, name, end: (answer) => act(async () => resolve(answer)) })
      })
    return {
      clone: (request: { folderName: string }) => start(request.folderName),
      createProject: (request: { name: string }) => start(request.name),
      cancelClone: async () => undefined,
      onCloneProgress: () => () => undefined,
      githubAccount: async () => 'absent',
      defaultParent: async () => '/srv',
      chooseFolder: null,
      machineName: null,
    }
  },
}))

const listed = vi.hoisted(() => ({ machines: [] as never[] }))
vi.mock('../../hooks/useEnvironments', async (original) => ({
  ...(await original<object>()),
  useListedMachines: () => listed.machines,
}))

let root: Root
let host: HTMLElement
const done = vi.fn()
const cancelled = vi.fn()
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  // Everything is in view.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private seen: (entries: object[]) => void) {}
      observe = () => this.seen([{ isIntersecting: true }])
      disconnect() {}
    },
  )
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  started.length = 0
  asked.length = 0
  listed.machines = []
})

const draw = (project?: WindowProject) =>
  act(async () => root.render(<ProjectMaker project={project} onDone={done} onCancel={cancelled} />))
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((each) => (each.getAttribute('aria-label') ?? each.textContent) === name)!
const press = (name: string) => act(async () => button(name).click())
const type = (value: string, into = 'Project name') =>
  act(async () => {
    const field = document.querySelector<HTMLInputElement>(`input[aria-label="${into}"]`)!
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

const shown = () => host.querySelector<HTMLElement>('[data-project-glyph] img')?.getAttribute('src') ?? null
const fromDisk = (name: string) =>
  act(async () => {
    const field = host.querySelector<HTMLInputElement>('input[type=file]')!
    Object.defineProperty(field, 'files', { configurable: true, value: [new File(['x'], name)] })
    field.dispatchEvent(new Event('change', { bubbles: true }))
  })

test("a picture of the project's repository is what a new project is made with", async () => {
  vi.mocked(projectsApi.create).mockResolvedValue(windowProjectOf())
  await draw()
  await type('Storefront')
  await press('Picture')
  expect(asked).toEqual([{ route: 'local', folders: ['/Users/dev/storefront'] }])
  expect(button('broken.png')).toBeUndefined()
  await press('logo.png')
  expect(shown()).toBe(pictured('local-logo'))
  await press('Create')
  expect(projectsApi.create).toHaveBeenCalledWith(
    expect.objectContaining({ route: 'local' }),
    // The glyph and the colour go with it, for wherever it can't be drawn.
    expect.objectContaining({ ...projectLookOf('Storefront'), picture: { dataBase64: 'local-logo' } }),
  )
})

test("on a paired machine, a picture of its repository and one of this computer's disk are sent to it", async () => {
  const project = windowProjectOf({ route: 'tailnet:c1', machineName: 'mac-mini', repositories: ['/srv/app'] })
  vi.mocked(projectsApi.update).mockResolvedValue({ ...project, picture: 'new' })
  await draw(project)
  await press('Picture')
  expect(asked).toEqual([{ route: 'tailnet:c1', folders: ['/srv/app'] }])
  await press('logo.png')
  expect(shown()).toBe(pictured('tailnet:c1-logo'))
  await fromDisk('notes.txt')
  expect(host.querySelector('[role=alert]')!.textContent).toBe(copy.projects.couldNotUsePicture)
  expect(shown()).toBe(pictured('tailnet:c1-logo'))
  await fromDisk('mine.png')
  expect(shown()).toBe(pictured('mine'))
  expect(host.querySelector('[role=alert]')).toBeNull()
  await press('Save')
  expect(projectsApi.update).toHaveBeenCalledWith(expect.objectContaining({ route: 'tailnet:c1' }), 'p1', {
    picture: { dataBase64: 'mine' },
  })
})

test('picking a glyph takes the picture away, and picking it again leaves it as it was', async () => {
  const project = windowProjectOf({ id: 'p7', picture: 'kept-1', glyph: 'rocket' })
  vi.mocked(projectsApi.update).mockResolvedValue(project)
  await draw(project)
  expect(shown()).toBe(pictured('kept'))
  await press('database')
  expect(shown()).toBeNull()
  await press('Picture')
  await press(copy.projects.pictureNow)
  await press('Glyph')
  await press('rocket')
  await press('Picture')
  await press(copy.projects.pictureNow)
  await press('Save')
  expect(projectsApi.update).not.toHaveBeenCalled()

  await act(async () => root.render(null))
  await draw(project)
  await press('rocket')
  await press('Save')
  expect(projectsApi.update).toHaveBeenCalledWith(expect.anything(), 'p7', { picture: null })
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

const openMenu = (row = 0) => act(async () => (more()[row] as HTMLElement).click())
const inMenu = (name: string) =>
  act(async () => [...document.querySelectorAll('button')].findLast((each) => each.textContent === name)!.click())
/** Start a clone from the menu that is open, as a person does. */
const clone = async (name: string) => {
  await pick('Import from Git')
  await type(`https://example.com/acme/${name}.git`, 'Repository URL')
  await inMenu('Clone')
}
const madeWith = () => vi.mocked(projectsApi.create).mock.calls.map(([, chosen]) => chosen.repositories)

test('Clone starts a clone and does not make the project', async () => {
  await draw()
  await type('Weather')
  await press('Repository')
  await openMenu()
  await clone('sky')
  expect(started).toHaveLength(1)
  expect(more()[0]!.textContent).toBe('Cloning sky')
  await started[0]!.end({ ok: true, path: '/srv/sky' })
  expect(more()[0]!.textContent).toContain('/srv/sky')
  expect(projectsApi.create).not.toHaveBeenCalled()
})

test('Create waits for a clone, from another tab too, and then goes through once with its folder', async () => {
  vi.mocked(projectsApi.create).mockResolvedValue(windowProjectOf())
  await draw()
  await type('Weather')
  await press('Repository')
  await openMenu()
  await clone('sky')
  await press('Glyph')
  await press('Create')
  await press('Create')
  expect(host.textContent).toContain('Waiting for sky to finish cloning')
  expect(projectsApi.create).not.toHaveBeenCalled()
  await started[0]!.end({ ok: true, path: '/srv/sky' })
  expect(madeWith()).toEqual([['/srv/sky']])
  expect(done).toHaveBeenCalledOnce()
})

test('Create waits for a new folder', async () => {
  vi.mocked(projectsApi.create).mockResolvedValue(windowProjectOf())
  await draw()
  await type('Weather')
  await press('Repository')
  await openMenu()
  await pick('New folder')
  await type('sky', copy.workspace.newWorkspace.newProjectStep.projectName)
  await inMenu(copy.workspace.newWorkspace.newProjectStep.createProject)
  expect(more()[0]!.textContent).toBe('Making sky')
  await press('Create')
  expect(projectsApi.create).not.toHaveBeenCalled()
  await started[0]!.end({ ok: true, path: '/srv/sky', repository: null })
  expect(madeWith()).toEqual([['/srv/sky']])
})

test.each([
  [{ ok: false, message: 'There is no repository there.' }, 'Couldn’t clone sky'],
  [{ ok: false, reason: 'cancelled', message: 'Cancelled.' }, 'You stopped cloning sky'],
])('a clone that does not end well saves nothing and says so', async (answer, said) => {
  await draw()
  await type('Weather')
  await press('Repository')
  await openMenu()
  await clone('sky')
  await press('Create')
  await started[0]!.end(answer)
  expect(projectsApi.create).not.toHaveBeenCalled()
  expect(host.querySelector('[role=alert]')!.textContent).toContain(said)
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Project name"]')!.value).toBe('Weather')
  expect(button('Create').getAttribute('aria-busy')).toBeNull()
  // The folder that was only suggested does not come back in its place.
  expect(more()[0]!.textContent).toBe('Choose a folder')
})

test('a suggested folder stays only a suggestion when another row was added and closed', async () => {
  vi.mocked(projectsApi.create).mockResolvedValue(windowProjectOf())
  await draw()
  await type('Weather')
  await press('Repository')
  await press('Add another repository')
  await act(async () => [...host.querySelectorAll<HTMLElement>('button[aria-label="Cancel"]')].at(-1)!.click())
  expect(more()).toHaveLength(1)
  await openMenu()
  await clone('sky')
  await press('Create')
  await started[0]!.end({ ok: false, message: 'There is no repository there.' })
  expect(more()[0]!.textContent).toBe('Choose a folder')
  await press('Create')
  expect(madeWith()).toEqual([[]])
})

test('Cancel leaves while Create waits, and nothing is made when the clone ends', async () => {
  await draw()
  await type('Weather')
  await press('Repository')
  await openMenu()
  await clone('sky')
  await press('Create')
  await press('Cancel')
  expect(cancelled).toHaveBeenCalledOnce()
  await act(async () => root.render(null))
  await started[0]!.end({ ok: true, path: '/srv/sky' })
  expect(projectsApi.create).not.toHaveBeenCalled()
})

test('a second repository that is being cloned is waited for, and lands after the first', async () => {
  vi.mocked(projectsApi.create).mockResolvedValue(windowProjectOf())
  await draw()
  await type('Weather')
  await press('Repository')
  await press('Add another repository')
  await clone('sky')
  await press('Create')
  await started[0]!.end({ ok: true, path: '/srv/sky' })
  expect(madeWith()).toEqual([['/Users/dev/storefront', '/srv/sky']])
})

test('a clone whose row was taken away lets Create go, and lands nowhere', async () => {
  vi.mocked(projectsApi.create).mockResolvedValue(windowProjectOf())
  await draw()
  await type('Weather')
  await press('Repository')
  await press('Add another repository')
  await clone('sky')
  await press('Create')
  expect(projectsApi.create).not.toHaveBeenCalled()
  await press('Remove sky')
  expect(madeWith()).toEqual([['/Users/dev/storefront']])
  await started[0]!.end({ ok: true, path: '/srv/sky' })
  expect(madeWith()).toHaveLength(1)
})

test('a folder picked in place of a clone stays when the clone ends', async () => {
  vi.mocked(projectsApi.create).mockResolvedValue(windowProjectOf())
  await draw()
  await type('Weather')
  await press('Repository')
  await openMenu()
  await clone('sky')
  await pick('app')
  await started[0]!.end({ ok: true, path: '/srv/sky' })
  await press('Create')
  expect(madeWith()).toEqual([['/Users/dev/app']])
})

test('on a paired machine, Save waits for the clone that the machine makes', async () => {
  const project = windowProjectOf({
    route: 'tailnet:c1',
    machineName: 'mac-mini',
    repositories: ['/srv/app', '/srv/docs'],
  })
  vi.mocked(projectsApi.update).mockResolvedValue(project)
  await draw(project)
  await press('Repository')
  await openMenu(1)
  await clone('sky')
  await press('Save')
  expect(projectsApi.update).not.toHaveBeenCalled()
  expect(started[0]!.route).toBe('tailnet:c1')
  await started[0]!.end({ ok: true, path: '/srv/sky' })
  expect(projectsApi.update).toHaveBeenCalledWith(expect.objectContaining({ route: 'tailnet:c1' }), 'p1', {
    repositories: ['/srv/app', '/srv/sky'],
  })
})

const machine = (kind: 'local' | 'tailnet', displayName: string) =>
  ({
    environmentId: displayName,
    displayName,
    routes: [kind === 'local' ? { kind } : { kind, connection: 'c1' }],
    machine: { kind: 'local' },
    descriptor: null,
    connection: { state: 'up', detail: null, lastReachedAt: null },
    compatibility: { compatible: true },
  }) as never

test('a clone on a machine that the project moved away from neither holds Create up nor lands', async () => {
  vi.mocked(projectsApi.create).mockResolvedValue(windowProjectOf())
  listed.machines = [machine('local', 'This computer'), machine('tailnet', 'mac-mini')]
  await draw()
  await type('Weather')
  await press('Repository')
  await openMenu()
  await clone('sky')
  await press('Create')
  await act(async () => host.querySelector<HTMLElement>('[data-machine-trigger]')!.click())
  await pick('mac-mini')
  // It is asked for again on the other machine: the wait was for this one.
  expect(projectsApi.create).not.toHaveBeenCalled()
  await started[0]!.end({ ok: true, path: '/srv/sky' })
  expect(projectsApi.create).not.toHaveBeenCalled()
  await press('Create')
  expect(projectsApi.create).toHaveBeenCalledWith(
    expect.objectContaining({ route: 'tailnet:c1' }),
    expect.objectContaining({ repositories: ['/Users/dev/storefront'] }),
  )
})

test('a machine with no chats yet gives no folder', () => {
  expect(lastUsedFolder({ ...BROWSE, workspaces: [] })).toBeNull()
  expect(lastUsedFolder(null)).toBeNull()
})
