import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import type { ComponentProps } from 'react'
import { afterEach, beforeAll, test } from 'vitest'

// Where on another machine a New chat runs (owner ruling 2026-12-03): the page
// the machine chip slides to for that machine, and the project chip's menu
// while it is the machine aimed at. Its projects under a field that finds one
// or takes a folder's full path there, and no project; a row picks at once.

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost',
  pretendToBeVisual: true,
})

let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let MachineFolders: typeof import('./RemoteProjectPicker').MachineFolders
let REMOTE_TYPED_FOLDER: typeof import('./remoteProjects').REMOTE_TYPED_FOLDER
let REMOTE_NO_PROJECT: typeof import('./remoteProjects').REMOTE_NO_PROJECT
let remoteProjectsOf: typeof import('./remoteProjects').remoteProjectsOf

beforeAll(async () => {
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Node: dom.window.Node,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  })
  ;({ act } = await import('react'))
  ;({ createRoot } = await import('react-dom/client'))
  ;({ MachineFolders } = await import('./RemoteProjectPicker'))
  ;({ REMOTE_TYPED_FOLDER, REMOTE_NO_PROJECT, remoteProjectsOf } = await import('./remoteProjects'))
})

const unmounts: Array<() => void> = []
afterEach(() => {
  while (unmounts.length) unmounts.pop()?.()
})

const workspace = (id: string, folderPath: string) =>
  ({
    id,
    name: id,
    folderPath,
    kind: 'conversation',
    repository: null,
  }) as never

type Picked = { key: string; folder?: string }

function mount(props: Partial<ComponentProps<typeof MachineFolders>> = {}): {
  root: HTMLElement
  picks: Picked[]
  shows: () => number
} {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const picks: Picked[] = []
  let shows = 0
  act(() => {
    root.render(
      <MachineFolders
        machineName="build-box"
        listing={{
          projects: remoteProjectsOf([workspace('w1', '/home/dev/app'), workspace('w2', '/home/dev/site')]),
          takesFolder: true,
          error: null,
        }}
        pickedKey={null}
        typedFolder=""
        noProjectOffered
        onPick={(project, folder) => picks.push({ key: project.key, ...(folder === undefined ? {} : { folder }) })}
        onShow={() => {
          shows += 1
        }}
        {...props}
      />,
    )
  })
  unmounts.push(() => {
    act(() => root.unmount())
    container.remove()
  })
  return { root: container, picks, shows: () => shows }
}

const field = (root: HTMLElement) => root.querySelector<HTMLInputElement>('[data-machine-folder-field="true"]')!
const type = (input: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
const enter = (input: HTMLInputElement, init: { isComposing?: boolean } = {}) =>
  act(() => {
    input.dispatchEvent(
      new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }),
    )
  })
const rows = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('[data-remote-project]')].map((row) => row.dataset.remoteProject)

test('lists the projects there under a field for a folder, then No project, and asks the machine on show', () => {
  const view = mount()
  assert.equal(view.shows(), 1, 'the page asks the machine once it is in view')
  assert.equal(field(view.root).getAttribute('aria-label'), 'A folder on build-box')
  assert.equal(field(view.root).hasAttribute('data-sliding-menu-autofocus'), true, 'focus starts in the field')
  assert.deepEqual(rows(view.root), ['/home/dev/app', '/home/dev/site'])
  assert.match(view.root.textContent ?? '', /No project$/u, 'No project comes after the projects')
  act(() => {
    view.root.querySelector<HTMLElement>('[data-remote-project="/home/dev/site"]')!.click()
  })
  const site = remoteProjectsOf([workspace('w2', '/home/dev/site')])[0]!
  assert.deepEqual(view.picks, [{ key: site.key }], 'a row picks at once')
})

test('a full path typed is a row to click and what Enter takes; a project’s own folder picks that project', () => {
  const view = mount()
  type(field(view.root), '/home/dev/notes/')
  enter(field(view.root), { isComposing: true })
  assert.deepEqual(view.picks, [], 'the Enter that confirms composed text picks nothing')
  const typedRow = view.root.querySelector<HTMLElement>('[data-typed-folder-option="true"]')
  assert.ok(typedRow, 'the folder typed is offered as a row')
  assert.deepEqual(rows(view.root), [], 'a path narrows the list to the projects under it')
  type(field(view.root), '/home/dev/si')
  assert.deepEqual(rows(view.root), ['/home/dev/site'])
  type(field(view.root), '/home/dev/notes/')
  enter(field(view.root))
  assert.deepEqual(view.picks.at(-1), { key: REMOTE_TYPED_FOLDER.key, folder: '/home/dev/notes' })

  type(field(view.root), '/home/dev/app')
  assert.equal(view.root.querySelector('[data-typed-folder-option="true"]'), null, 'no typed row for a project there')
  enter(field(view.root))
  const app = remoteProjectsOf([workspace('w1', '/home/dev/app')])[0]!
  assert.deepEqual(view.picks.at(-1), { key: app.key }, 'the project, which a chat can stand in')
})

test('a name narrows the list, Enter takes the one left, and a half path says what it needs', () => {
  const view = mount()
  type(field(view.root), 'sit')
  assert.deepEqual(rows(view.root), ['/home/dev/site'])
  enter(field(view.root))
  assert.equal(view.picks.length, 1)
  type(field(view.root), 'home/dev')
  enter(field(view.root))
  assert.equal(view.picks.length, 1, 'nothing is picked from two matches')
  type(field(view.root), 'nothing-there')
  assert.match(view.root.textContent ?? '', /No matching projects\./u)
  enter(field(view.root))
  assert.match(
    view.root.querySelector('[role="alert"]')?.textContent ?? '',
    /full path on build-box/u,
    'a folder there is typed in full',
  )
})

test('the copy of the project in hand leads, and the pick in force is checked', () => {
  const view = mount({ inHandFolder: '/home/dev/site', pickedKey: REMOTE_NO_PROJECT.key })
  assert.deepEqual(rows(view.root), ['/home/dev/site', '/home/dev/app'])
  const none = [...view.root.querySelectorAll('[role="menuitemradio"]')].find((row) =>
    (row.textContent ?? '').startsWith('No project'),
  )
  assert.equal(none?.getAttribute('aria-checked'), 'true')
})

test('a folder typed before opens in the field when it is the pick, ticked', () => {
  const view = mount({ pickedKey: REMOTE_TYPED_FOLDER.key, typedFolder: '/home/dev/notes' })
  assert.equal(field(view.root).value, '/home/dev/notes')
  assert.equal(view.root.querySelector('[data-typed-folder-option="true"]')?.getAttribute('aria-checked'), 'true')
})

test('while it is asked, and when it cannot answer, it says so; a machine that takes no folder only searches', () => {
  const loading = mount({ listing: null })
  assert.match(loading.root.textContent ?? '', /Loading projects…/u)
  assert.equal(loading.root.querySelector('[data-machine-folder-field="true"]'), null)

  const refused = mount({ listing: { projects: [], takesFolder: false, error: 'build-box is offline.' } })
  assert.match(refused.root.textContent ?? '', /build-box is offline\./u)
  assert.doesNotMatch(refused.root.textContent ?? '', /No project/u, 'nothing to pick from a machine that is away')

  const searchOnly = mount({
    listing: { projects: remoteProjectsOf([workspace('w1', '/home/dev/app')]), takesFolder: false, error: null },
  })
  assert.equal(field(searchOnly.root).getAttribute('aria-label'), 'Search projects on build-box')
  type(field(searchOnly.root), '/home/dev/other')
  assert.equal(searchOnly.root.querySelector('[data-typed-folder-option="true"]'), null, 'no folder it cannot take')

  const empty = mount({ listing: { projects: [], takesFolder: false, error: null } })
  assert.match(empty.root.textContent ?? '', /No projects open on that machine\./u)
})

test('the folder typed for the machine before is offered as a row, unticked, while the field is empty', () => {
  const view = mount({ typedFolder: '/home/dev/notes' })
  assert.equal(field(view.root).value, '', 'the field stays free for a search')
  const offered = view.root.querySelector<HTMLElement>('[data-typed-folder-option="true"]')
  assert.equal(offered?.textContent, '/home/dev/notes')
  assert.equal(offered?.getAttribute('aria-checked'), 'false')
  enter(field(view.root))
  assert.deepEqual(view.picks, [], 'Enter in an empty field picks nothing')
  act(() => offered!.click())
  assert.deepEqual(view.picks, [{ key: REMOTE_TYPED_FOLDER.key, folder: '/home/dev/notes' }])
  type(field(view.root), 'sit')
  assert.equal(view.root.querySelector('[data-typed-folder-option="true"]'), null, 'a search hides it')
})

test('the field takes focus when the machine answers, if the page had only its back arrow to focus', () => {
  const container = document.createElement('div')
  container.setAttribute('data-sliding-menu-page', 'machine')
  container.setAttribute('data-active', 'true')
  const back = document.createElement('button')
  back.dataset.slidingMenuBack = 'true'
  container.appendChild(back)
  const host = document.createElement('div')
  container.appendChild(host)
  document.body.appendChild(container)
  const root = createRoot(host)
  const render = (listing: ComponentProps<typeof MachineFolders>['listing']) =>
    act(() => {
      root.render(
        <MachineFolders
          machineName="build-box"
          listing={listing}
          pickedKey={null}
          typedFolder=""
          noProjectOffered
          onPick={() => undefined}
        />,
      )
    })
  unmounts.push(() => {
    act(() => root.unmount())
    container.remove()
  })
  render(null)
  back.focus()
  render({ projects: remoteProjectsOf([workspace('w1', '/home/dev/app')]), takesFolder: true, error: null })
  assert.equal(document.activeElement, field(container), 'typing goes into the field')
})
