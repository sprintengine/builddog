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

test('lists the projects there under a field for a folder, then No folder, and asks the machine on show', () => {
  const view = mount()
  assert.equal(view.shows(), 1, 'the page asks the machine once it is in view')
  assert.equal(field(view.root).getAttribute('aria-label'), 'A folder on build-box')
  assert.equal(field(view.root).hasAttribute('data-sliding-menu-autofocus'), true, 'focus starts in the field')
  assert.deepEqual(rows(view.root), ['/home/dev/app', '/home/dev/site'])
  assert.match(view.root.textContent ?? '', /No folder$/u, 'No folder comes after the projects')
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
  assert.match(view.root.textContent ?? '', /No folders match/u)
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
    (row.textContent ?? '').startsWith('No folder'),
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
  assert.match(loading.root.textContent ?? '', /Loading folders…/u)
  assert.equal(loading.root.querySelector('[data-machine-folder-field="true"]'), null)

  const refused = mount({ listing: { projects: [], takesFolder: false, error: 'build-box is offline.' } })
  assert.match(refused.root.textContent ?? '', /build-box is offline\./u)
  assert.doesNotMatch(refused.root.textContent ?? '', /No folder/u, 'nothing to pick from a machine that is away')

  const searchOnly = mount({
    listing: { projects: remoteProjectsOf([workspace('w1', '/home/dev/app')]), takesFolder: false, error: null },
  })
  assert.equal(field(searchOnly.root).getAttribute('aria-label'), 'Search folders on build-box')
  type(field(searchOnly.root), '/home/dev/other')
  assert.equal(searchOnly.root.querySelector('[data-typed-folder-option="true"]'), null, 'no folder it cannot take')

  const empty = mount({ listing: { projects: [], takesFolder: false, error: null } })
  assert.match(empty.root.textContent ?? '', /No folders open on that machine\./u)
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

// ── Walking the machine's folders from the field ────────────────────────────

type Listed = Awaited<ReturnType<NonNullable<ComponentProps<typeof MachineFolders>['browse']>['list']>>

/** A machine's disk, by folder, with each ask held until the test lets it answer. */
function machineDisk(disk: Record<string, Array<string | { name: string; repository: true }>>, home = '/home/dev') {
  const asks: Array<{ path: string; answer: () => Promise<void> }> = []
  const answerOf = (path: string): Listed => {
    const full = path === '~' ? home : path.startsWith('~/') ? `${home}/${path.slice(2)}` : path
    const folders = disk[full]
    return folders
      ? {
          path: full,
          folders: folders.map((folder) =>
            typeof folder === 'string' ? { name: folder, repository: false } : { name: folder.name, repository: true },
          ),
          truncated: false,
        }
      : null
  }
  return {
    asks,
    asked: () => asks.map((ask) => ask.path),
    browse: {
      fromHome: true,
      list: (path: string) =>
        new Promise<Listed>((resolve) => {
          asks.push({
            path,
            answer: async () => {
              resolve(answerOf(path))
              await Promise.resolve()
            },
          })
        }),
    },
    /** Let every ask still waiting answer, oldest first. */
    async answerAll() {
      await act(async () => {
        for (const ask of asks.splice(0)) await ask.answer()
      })
    },
    /** Let one ask answer, by its folder. */
    async answer(path: string) {
      const at = asks.findIndex((ask) => ask.path === path)
      assert.notEqual(at, -1, `${path} was asked`)
      const [ask] = asks.splice(at, 1)
      await act(async () => ask!.answer())
    },
  }
}

const DISK = {
  '/': ['home', 'srv'],
  '/home': ['dev'],
  '/home/dev': ['projects', 'Pictures', '.config', { name: 'notes', repository: true as const }, 'my-projects'],
  '/home/dev/projects': [{ name: 'app', repository: true as const }, 'scratch'],
  '/home/dev/projects/app': ['src'],
  '/home/dev/projects/scratch': [],
}

const browsed = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('[data-browsed-folder]')].map((row) => row.dataset.browsedFolder)
const highlighted = (root: HTMLElement) =>
  root.querySelector<HTMLElement>('[data-browsed-folder][data-active="true"]')?.dataset.browsedFolder ?? null
const key = (input: HTMLInputElement, name: string, init: { shiftKey?: boolean } = {}) => {
  const event = new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init })
  act(() => {
    input.dispatchEvent(event)
  })
  return event.defaultPrevented
}

test('an empty field offers the home folder as the way in, and a path lists the folders inside it', async () => {
  const disk = machineDisk(DISK)
  const view = mount({ browse: disk.browse })
  assert.deepEqual(rows(view.root), ['/home/dev/app', '/home/dev/site'], 'the machine’s projects, as before')
  assert.deepEqual(disk.asked(), [], 'nothing is asked of the disk until a path is typed')
  const homeRow = view.root.querySelector<HTMLElement>('[data-home-folder-option="true"]')
  assert.match(homeRow?.textContent ?? '', /^Home folder/u)
  act(() => homeRow!.click())
  assert.equal(field(view.root).value, '~/')
  assert.equal(document.activeElement, field(view.root), 'typing goes on in the field')
  assert.equal(view.root.querySelector('[data-home-folder-option="true"]'), null)
  assert.deepEqual(rows(view.root), [], 'the projects give way to the folders there')
  assert.match(view.root.textContent ?? '', /Loading folders…/u)
  assert.deepEqual(disk.asked(), ['~'])
  await disk.answerAll()
  assert.deepEqual(browsed(view.root), ['my-projects', 'notes', 'Pictures', 'projects'], 'folders, with no hidden ones')
  assert.match(view.root.textContent ?? '', /No folder$/u, 'No folder stays where it was')
  // A repository wears the project's folder mark; any other folder wears none.
  const marked = (name: string) => view.root.querySelector(`[data-browsed-folder="${name}"] svg`) !== null
  assert.deepEqual([marked('notes'), marked('projects')], [true, false])

  // The name being typed narrows the list without asking the machine again.
  type(field(view.root), '~/proj')
  assert.deepEqual(browsed(view.root), ['projects'])
  type(field(view.root), '~/roj')
  assert.deepEqual(browsed(view.root), ['my-projects', 'projects'], 'none starts with it, so the ones that contain it')
  type(field(view.root), '~/.')
  assert.deepEqual(browsed(view.root), ['.config'], 'a dot shows the hidden ones')
  type(field(view.root), '~/zzz')
  assert.match(view.root.textContent ?? '', /No folders match/u)
  assert.deepEqual(disk.asked(), [], 'one ask for the folder, however much is typed in it')
})

test('a listed folder is taken by a click, Tab or Right arrow, and Up and Down move the highlight', async () => {
  const disk = machineDisk(DISK)
  const view = mount({ browse: disk.browse })
  type(field(view.root), '~/')
  await disk.answerAll()
  assert.equal(highlighted(view.root), 'my-projects', 'the first folder is the one Tab takes')
  assert.equal(
    field(view.root).getAttribute('aria-activedescendant'),
    view.root.querySelector('[data-browsed-folder="my-projects"]')?.id,
  )
  assert.equal(key(field(view.root), 'ArrowDown'), true, 'the key is spent on the list')
  assert.equal(highlighted(view.root), 'notes')
  key(field(view.root), 'ArrowUp')
  key(field(view.root), 'ArrowUp')
  assert.equal(highlighted(view.root), 'projects', 'Up from the first goes round to the last')
  assert.equal(document.activeElement, field(view.root), 'the field keeps the keys')

  assert.equal(key(field(view.root), 'Tab'), true)
  assert.equal(field(view.root).value, '~/projects/')
  await disk.answerAll()
  assert.deepEqual(browsed(view.root), ['app', 'scratch'], 'what is inside the folder taken')
  assert.equal(highlighted(view.root), 'app')
  assert.deepEqual(view.picks, [], 'walking picks nothing')

  field(view.root).setSelectionRange(2, 2)
  assert.equal(key(field(view.root), 'ArrowRight'), false, 'a Right arrow inside the text moves the caret')
  assert.equal(field(view.root).value, '~/projects/')
  field(view.root).setSelectionRange(11, 11)
  assert.equal(key(field(view.root), 'ArrowRight'), true)
  assert.equal(field(view.root).value, '~/projects/app/')
  await disk.answerAll()
  assert.deepEqual(browsed(view.root), ['src'])

  type(field(view.root), '~/projects/')
  act(() => view.root.querySelector<HTMLElement>('[data-browsed-folder="scratch"]')!.click())
  assert.equal(field(view.root).value, '~/projects/scratch/')
  await disk.answerAll()
  assert.match(view.root.textContent ?? '', /No folders in here\./u)
  assert.equal(key(field(view.root), 'Tab'), false, 'with nothing to take, Tab is the menu’s own')
  assert.equal(key(field(view.root), 'Tab', { shiftKey: true }), false)
})

test('Enter and the row for the folder typed pick what the field holds, as a full path', async () => {
  const disk = machineDisk(DISK)
  const view = mount({ browse: disk.browse })
  type(field(view.root), '~/projects/sc')
  enter(field(view.root))
  assert.deepEqual(view.picks, [], 'a path from the home folder is not full until the machine has placed it')
  assert.equal(view.root.querySelector('[data-typed-folder-option="true"]'), null)
  await disk.answerAll()
  const typedRow = view.root.querySelector<HTMLElement>('[data-typed-folder-option="true"]')
  assert.equal(typedRow?.textContent, '/home/dev/projects/sc', 'the folder typed so far leads the list')
  assert.equal(typedRow?.compareDocumentPosition(view.root.querySelector('[data-browsed-folder]')!), 4)
  key(field(view.root), 'Tab')
  await disk.answerAll()
  enter(field(view.root))
  assert.deepEqual(view.picks, [{ key: REMOTE_TYPED_FOLDER.key, folder: '/home/dev/projects/scratch' }])
  act(() => view.root.querySelector<HTMLElement>('[data-typed-folder-option="true"]')!.click())
  assert.equal(view.picks.length, 2, 'the row picks the same folder by pointer')
  assert.deepEqual(view.picks[1], view.picks[0])

  // A full path needs no answer, and a project's own folder picks the project there.
  type(field(view.root), '/srv/app/')
  enter(field(view.root))
  assert.deepEqual(view.picks.at(-1), { key: REMOTE_TYPED_FOLDER.key, folder: '/srv/app' })
  type(field(view.root), '/home/dev/site')
  assert.deepEqual(rows(view.root), ['/home/dev/site'], 'the project there is the row to pick')
  enter(field(view.root))
  assert.deepEqual(view.picks.at(-1), { key: remoteProjectsOf([workspace('w2', '/home/dev/site')])[0]!.key })
})

test('an answer that arrives late is not shown for the text typed since, and typing never waits', async () => {
  const disk = machineDisk(DISK)
  const view = mount({ browse: disk.browse })
  type(field(view.root), '/home/')
  type(field(view.root), '/home/dev/projects/')
  assert.deepEqual(disk.asked(), ['/home', '/home/dev/projects'])
  assert.equal(field(view.root).value, '/home/dev/projects/', 'the field took the text while both were asked')
  await disk.answer('/home/dev/projects')
  assert.deepEqual(browsed(view.root), ['app', 'scratch'])
  await disk.answer('/home')
  assert.deepEqual(browsed(view.root), ['app', 'scratch'], 'the older folder’s answer changes nothing')
  // Going back to the older folder shows its answer without asking again.
  type(field(view.root), '/home/')
  assert.deepEqual(browsed(view.root), ['dev'])
  assert.deepEqual(disk.asked(), [])
})

test('a folder that cannot be read says so in the list, and the field goes on taking what is typed', async () => {
  const disk = machineDisk(DISK)
  const view = mount({ browse: disk.browse })
  type(field(view.root), '/root/')
  await disk.answerAll()
  assert.equal(view.root.querySelector('[data-folder-unreadable="true"]')?.textContent, 'Can’t open this folder.')
  assert.equal(view.root.querySelector('[role="alert"]'), null, 'nothing is refused')
  type(field(view.root), '/root/work')
  assert.equal(field(view.root).value, '/root/work')
  enter(field(view.root))
  assert.deepEqual(
    view.picks,
    [{ key: REMOTE_TYPED_FOLDER.key, folder: '/root/work' }],
    'a typed folder is still picked',
  )
  // It is asked again the next time it is typed, in case it can be read by then.
  type(field(view.root), '/')
  type(field(view.root), '/root/')
  assert.deepEqual(disk.asked(), ['/', '/root'])
})

test('text that is not a path finds a project by name, and the machine’s disk is not asked', () => {
  const disk = machineDisk(DISK)
  const view = mount({ browse: disk.browse })
  type(field(view.root), 'sit')
  assert.deepEqual(rows(view.root), ['/home/dev/site'])
  assert.deepEqual(browsed(view.root), [])
  assert.equal(key(field(view.root), 'Tab'), false)
  enter(field(view.root))
  assert.equal(view.picks.length, 1)
  assert.deepEqual(disk.asked(), [])
})

test('a machine that lists no folders keeps the typed path and offers no walk', () => {
  // A Studio from before `new-chat-folder-browse`: no way in, nothing listed, and nothing said about folders.
  const older = mount({ browse: null })
  assert.equal(older.root.querySelector('[data-home-folder-option="true"]'), null)
  type(field(older.root), '~/')
  assert.deepEqual(browsed(older.root), [])
  assert.doesNotMatch((older.root.textContent ?? '').replace('No folders match', ''), /folders/iu)
  type(field(older.root), '/home/dev/si')
  assert.deepEqual(rows(older.root), ['/home/dev/site'], 'a path narrows its projects, as it did')
  assert.equal(key(field(older.root), 'Tab'), false)
  type(field(older.root), '/home/dev/notes/')
  enter(field(older.root))
  assert.deepEqual(older.picks, [{ key: REMOTE_TYPED_FOLDER.key, folder: '/home/dev/notes' }])

  // A connection held to the folders that machine knows walks inside them, with no home folder to start from.
  const held = mount({ browse: { fromHome: false, list: async () => null } })
  assert.equal(held.root.querySelector('[data-home-folder-option="true"]'), null)

  // A machine that takes no typed folder walks nothing, whatever it lists.
  const disk = machineDisk(DISK)
  const searchOnly = mount({
    browse: disk.browse,
    listing: { projects: remoteProjectsOf([workspace('w1', '/home/dev/app')]), takesFolder: false, error: null },
  })
  assert.equal(searchOnly.root.querySelector('[data-home-folder-option="true"]'), null)
  type(field(searchOnly.root), '/home/')
  assert.deepEqual(disk.asked(), [])
})

test('a machine that takes a folder offers Import from Git and New folder before No folder, and one that does not offers neither', () => {
  const sources = (root: HTMLElement) =>
    [...root.querySelectorAll<HTMLElement>('[data-project-source]')].map((row) => row.dataset.projectSource)
  const offered = mount({ sourcesRoute: 'tailnet:pair-1' })
  assert.deepEqual(sources(offered.root), ['git', 'new'])
  assert.match(
    offered.root.textContent ?? '',
    /Import from GitNew folderNo folder$/u,
    'the sources sit before No folder',
  )
  const hidden = mount({ sourcesRoute: null })
  assert.deepEqual(sources(hidden.root), [], 'a host that offers no sources shows none')
  const noFolder = mount({
    sourcesRoute: 'tailnet:pair-1',
    listing: { projects: [], takesFolder: false, error: null },
  })
  assert.deepEqual(sources(noFolder.root), [], 'a machine that takes no folder could not be aimed at the clone')
  const away = mount({ sourcesRoute: 'tailnet:pair-1', listing: { projects: [], takesFolder: true, error: 'Away.' } })
  assert.deepEqual(sources(away.root), [], 'nor one that did not answer')
})
