// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { projectsApi } from '../../studio/projects'
import { useToastStore } from '../../store/toastStore'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { workspaceSyncClient } from '../../store/workspaceSyncClient'
import { ConfirmDialogProvider } from '../ui'
import { windowProjectOf } from './projects.double'
import type { WindowProject } from './projectsModel'
import { ProjectsSection } from './ProjectsSection'

vi.mock('../../studio/projects', () => ({ projectsApi: { create: vi.fn(), update: vi.fn(), remove: vi.fn() } }))

let root: Root
let host: HTMLElement
const opened = vi.fn()
const made = vi.fn()
const edited = vi.fn()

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
  useToastStore.setState({ toasts: [] } as never)
})

const draw = (projects: WindowProject[], current: string | null = null) =>
  act(() =>
    root.render(
      <ConfirmDialogProvider>
        <ProjectsSection projects={projects} current={current} now={1} onOpen={opened} onNew={made} onEdit={edited} />
      </ConfirmDialogProvider>,
    ),
  )
const row = (id: string) => host.querySelector<HTMLElement>(`[data-project-row="${id}"]`)!
const menuItem = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === label)!
const openMenu = (id: string) =>
  act(() => void row(id).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
const type = (field: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
const press = (field: HTMLElement, key: string) =>
  act(() => void field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })))

const working = windowProjectOf({ id: 'p1', chatId: 'c1', work: { state: 'working', working: 2 } })
const asking = windowProjectOf({ id: 'p2', name: 'Mobile app', chatId: 'c2', work: { state: 'question', working: 0 } })

test('each project is a row with its tile, its name and what it is doing in words', () => {
  draw([working, asking], working.key)
  expect(row('p1').textContent).toContain('Storefront')
  expect(row('p1').textContent).toContain('2 working')
  expect(row('p1').getAttribute('aria-current')).toBe('true')
  expect(row('p1').querySelector('[data-project-glyph="triangle"]')).not.toBeNull()
  expect(row('p2').textContent).toContain('Asked you a question')
  expect(row('p2').getAttribute('aria-current')).toBeNull()
  act(() => row('p2').click())
  expect(opened).toHaveBeenCalledWith(asking)
  act(() => host.querySelector<HTMLElement>('[aria-label="New project"]')!.click())
  expect(made).toHaveBeenCalledOnce()
})

test('a project whose own agent alone replies has the working mark, and one that is done has none', () => {
  const mark = () => row('p1').querySelector('[aria-label="Working"]')
  draw([windowProjectOf({ id: 'p1', chatId: 'c1', work: { state: 'working', working: 0 } })])
  expect(mark()).not.toBeNull()
  draw([windowProjectOf({ id: 'p1', chatId: 'c1', work: { state: 'done', working: 0 } })])
  expect(mark()).toBeNull()
})

test('renaming asks the machine that keeps it, once, and Escape asks nothing', async () => {
  const far = windowProjectOf({ route: 'tailnet:c1', environmentId: 'env-mini', machineName: 'mac-mini' })
  draw([far])
  openMenu('p1')
  act(() => menuItem('Rename').click())
  const field = () => row('p1').querySelector('input')
  type(field()!, 'Shop')
  press(field()!, 'Escape')
  expect(field()).toBeNull()
  openMenu('p1')
  act(() => menuItem('Rename').click())
  type(field()!, '  Shop ')
  press(field()!, 'Enter')
  await settle()
  expect(projectsApi.update).toHaveBeenCalledTimes(1)
  expect(projectsApi.update).toHaveBeenCalledWith({ route: 'tailnet:c1', name: 'mac-mini' }, 'p1', { name: 'Shop' })
})

test('F2 renames the project that the person is in, and not from a field', () => {
  draw([working, asking])
  press(document.body, 'F2')
  expect(host.querySelector('input')).toBeNull()
  draw([working, asking], asking.key)
  const composer = document.body.appendChild(document.createElement('textarea'))
  press(composer, 'F2')
  composer.remove()
  expect(host.querySelector('input')).toBeNull()
  press(document.body, 'F2')
  expect(row('p2').querySelector('input')?.value).toBe('Mobile app')
})

test('deleting says what goes and what stays, and a refusal is said', async () => {
  let refuse = (_: Error): void => undefined
  vi.mocked(projectsApi.remove).mockReturnValueOnce(new Promise((_resolve, reject) => (refuse = reject)))
  draw([working])
  openMenu('p1')
  act(() => menuItem('Delete project').click())
  const dialog = document.querySelector('[role="dialog"], [role="alertdialog"]')!
  expect(dialog.textContent).toContain('its whole chat')
  expect(dialog.textContent).toContain('Your repositories and the files in them stay as they are.')
  act(() => [...dialog.querySelectorAll('button')].find((button) => button.textContent === 'Delete')!.click())
  await settle()
  expect(projectsApi.remove).toHaveBeenCalledWith({ route: 'local', name: 'this computer' }, 'p1')
  // Its threads on a machine that is away take some seconds, in which the row says that it heard.
  expect(row('p1').textContent).toContain('Deleting…')
  refuse(new Error('It is busy.'))
  await settle()
  expect(row('p1').textContent).toContain('2 working')
  expect(useToastStore.getState().toasts[0]).toMatchObject({
    title: "Couldn't delete Storefront",
    description: 'It is busy.',
  })
})

test('a paired machine’s project takes its open chat with it, once that machine has deleted it', async () => {
  const closed = vi.spyOn(workspaceSyncClient, 'dispatchCloseChatView').mockResolvedValue(undefined)
  const view = {
    key: 'env-mini:c1',
    chatId: 'c1',
    route: 'tailnet:c1',
    environmentId: 'env-mini',
    layoutModel: { global: {}, layout: { type: 'row' as const, children: [] } },
    layoutEditedAt: 1,
    editorState: { openFiles: [], activeFilePath: null },
  }
  useWorkspaceStore.setState({ chatViews: [view, { ...view, key: 'env-mini:c2', chatId: 'c2' }] })
  const deleteFar = async () => {
    openMenu('p1')
    act(() => menuItem('Delete project').click())
    const dialog = document.querySelector('[role="dialog"], [role="alertdialog"]')!
    act(() => [...dialog.querySelectorAll('button')].find((button) => button.textContent === 'Delete')!.click())
    await settle()
  }
  draw([
    windowProjectOf({
      id: 'p1',
      chatId: 'c1',
      route: 'tailnet:c1',
      environmentId: 'env-mini',
      machineName: 'mac-mini',
    }),
  ])

  // Refused there, the chat is still there to read.
  vi.mocked(projectsApi.remove).mockRejectedValueOnce(new Error('It is busy.'))
  await deleteFar()
  expect(useToastStore.getState().toasts[0]).toMatchObject({ title: "Couldn't delete Storefront" })
  expect(closed).not.toHaveBeenCalled()

  let answer = (): void => undefined
  vi.mocked(projectsApi.remove).mockReturnValueOnce(new Promise((resolve) => (answer = () => resolve({}))))
  await deleteFar()
  expect(closed).not.toHaveBeenCalled()
  answer()
  await settle()
  expect(closed.mock.calls).toEqual([['env-mini:c1']])
  closed.mockRestore()
  useWorkspaceStore.setState({ chatViews: [] })
})

test('a project on a machine that is away still opens, and can’t be changed', () => {
  draw([{ ...working, lastKnown: { reason: 'not-answering', since: 1 } }])
  expect(row('p1').textContent).toContain('Was working')
  openMenu('p1')
  for (const label of ['Rename', 'Edit project', 'Delete project'])
    expect(menuItem(label).matches('[disabled], [aria-disabled="true"]')).toBe(true)
})
