import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, test } from 'vitest'

// The sliding menu (design-system/components/sliding-menu): a row with › slides
// to the next page, the back arrow and Escape slide back, focus goes to the new
// page and returns to the row it came from, only the page in view can be
// reached, and three levels is the most there are. The pages here are shaped
// like the "+" menu's knowledge base: the menu, the kinds, then a kind's
// choices.

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost',
  pretendToBeVisual: true,
})

type ReactModule = typeof import('react')
type SlidingMenuModule = typeof import('./SlidingMenu')
let React: ReactModule
let menu: SlidingMenuModule
let createRoot: typeof import('react-dom/client').createRoot
let MenuItem: typeof import('./ContextMenu').MenuItem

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
  React = await import('react')
  ;({ createRoot } = await import('react-dom/client'))
  menu = await import('./SlidingMenu')
  ;({ MenuItem } = await import('./ContextMenu'))
})

const unmounts: Array<() => void> = []
afterEach(() => {
  while (unmounts.length) unmounts.pop()?.()
})

type Mounted = {
  surface: HTMLElement
  picked: string[]
  /** The page in view. */
  active: () => HTMLElement
  row: (label: string) => HTMLButtonElement
  key: (key: string, target?: Element | null) => KeyboardEvent
  click: (element: Element) => void
}

function mount(props: { initialPath?: readonly string[] } = {}): Mounted {
  const { SlidingMenu, SlidingMenuRow, focusSlidingMenu } = menu
  const picked: string[] = []
  const pick = (what: string) => () => picked.push(what)
  const surface = document.createElement('div')
  surface.setAttribute('role', 'menu')
  document.body.appendChild(surface)
  const root = createRoot(surface)
  const pages = (id: string) => {
    if (id === 'knowledge') {
      return {
        title: 'Knowledge base',
        content: (
          <>
            <SlidingMenuRow to="folder">Folder</SlidingMenuRow>
            <SlidingMenuRow to="repository">GitHub repository</SlidingMenuRow>
            <MenuItem onClick={pick('none')}>Don&apos;t use a knowledge base</MenuItem>
          </>
        ),
      }
    }
    if (id === 'folder') {
      return {
        title: 'Folder',
        content: (
          <>
            <MenuItem onClick={pick('/Users/dev/notes')}>/Users/dev/notes</MenuItem>
            <MenuItem checked selection="one-of" onClick={pick('/Users/dev/research')}>
              /Users/dev/research
            </MenuItem>
            {/* A fourth level is refused. */}
            <SlidingMenuRow to="deeper">Deeper</SlidingMenuRow>
          </>
        ),
      }
    }
    if (id === 'repository') {
      return {
        title: 'GitHub repository',
        content: (
          <>
            <input data-sliding-menu-autofocus="true" aria-label="Find a repository" />
            <MenuItem onClick={pick('acme/handbook')}>acme/handbook</MenuItem>
          </>
        ),
      }
    }
    if (id === 'deeper') return { title: 'Deeper', content: <MenuItem onClick={pick('deep')}>Deep</MenuItem> }
    return null
  }
  React.act(() => {
    root.render(
      <SlidingMenu
        initialPath={props.initialPath}
        page={pages}
        root={
          <>
            <MenuItem onClick={pick('attach')}>Attach files</MenuItem>
            <SlidingMenuRow to="knowledge" hint="/Users/dev/research">
              Knowledge base
            </SlidingMenuRow>
            <SlidingMenuRow to="missing">Nowhere</SlidingMenuRow>
          </>
        }
      />,
    )
  })
  React.act(() => focusSlidingMenu(surface))
  unmounts.push(() => {
    React.act(() => root.unmount())
    surface.remove()
  })
  const active = () => {
    const page = surface.querySelector<HTMLElement>('[data-sliding-menu-page][data-active="true"]')
    assert.ok(page, 'a page is in view')
    return page
  }
  return {
    surface,
    picked,
    active,
    row: (label) => {
      const found = Array.from(active().querySelectorAll<HTMLButtonElement>('[data-menu-item="true"]')).find((button) =>
        (button.getAttribute('aria-label') ?? button.textContent ?? '').includes(label),
      )
      assert.ok(found, `row "${label}" is on the page in view`)
      return found
    },
    key: (key, target) => {
      const event = new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      React.act(() => {
        ;(target ?? document.activeElement ?? surface).dispatchEvent(event)
      })
      return event
    },
    click: (element) => {
      React.act(() => {
        element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
      })
    },
  }
}

const pageIds = (m: Mounted) =>
  Array.from(m.surface.querySelectorAll<HTMLElement>('[data-sliding-menu-page]')).map((page) => ({
    id: page.dataset.slidingMenuPage,
    active: page.dataset.active === 'true',
    inert: page.hasAttribute('inert'),
  }))

test('opens at its first page, with focus on the first row and no head', () => {
  const m = mount()
  assert.deepEqual(pageIds(m), [{ id: 'root', active: true, inert: false }])
  assert.equal(document.activeElement?.textContent, 'Attach files')
  assert.equal(m.surface.querySelector('[data-sliding-menu-back]'), null)
})

test('a row with › says it opens a menu, shows the value in force, and slides to its page on click', () => {
  const m = mount()
  const knowledge = m.row('Knowledge base')
  assert.equal(knowledge.getAttribute('aria-haspopup'), 'menu')
  assert.equal(knowledge.getAttribute('aria-expanded'), 'false')
  assert.ok(knowledge.textContent?.includes('/Users/dev/research'), 'the value in force is on the row')
  m.click(knowledge)
  const page = m.active()
  assert.equal(page.dataset.slidingMenuPage, 'knowledge')
  // The page is announced by its title as focus moves into it.
  assert.equal(page.getAttribute('role'), 'group')
  assert.equal(page.getAttribute('aria-label'), 'Knowledge base')
  assert.equal(document.activeElement?.textContent, 'Folder', 'focus goes to the first row, not the back arrow')
  assert.equal(knowledge.getAttribute('aria-expanded'), 'true')
  // Only the page in view can be reached.
  assert.deepEqual(pageIds(m), [
    { id: 'root', active: false, inert: true },
    { id: 'knowledge', active: true, inert: false },
  ])
  assert.equal(m.surface.querySelector<HTMLElement>('[data-sliding-menu]')?.dataset.depth, '2')
})

test('the back arrow slides back and hands focus to the row the page came from', () => {
  const m = mount()
  m.click(m.row('Knowledge base'))
  const back = m.row('Back')
  assert.equal(back.getAttribute('role'), 'menuitem')
  m.click(back)
  assert.equal(m.active().dataset.slidingMenuPage, 'root')
  assert.equal(document.activeElement?.textContent?.startsWith('Knowledge base'), true)
})

test('Escape goes back a page and is kept from the surface, then leaves the first page to the host', () => {
  const m = mount()
  let reachedHost = 0
  const onHost = () => (reachedHost += 1)
  document.addEventListener('keydown', onHost)
  try {
    m.click(m.row('Knowledge base'))
    m.click(m.row('Folder'))
    assert.equal(m.active().dataset.slidingMenuPage, 'folder')
    const first = m.key('Escape')
    assert.equal(first.defaultPrevented, true)
    assert.equal(m.active().dataset.slidingMenuPage, 'knowledge')
    assert.equal(document.activeElement?.textContent, 'Folder', 'focus is back on the row that opened the page')
    m.key('Escape')
    assert.equal(m.active().dataset.slidingMenuPage, 'root')
    assert.equal(reachedHost, 0, 'Escape on a deeper page never reaches the popover that closes the menu')
    const last = m.key('Escape')
    assert.equal(last.defaultPrevented, false)
    assert.equal(reachedHost, 1, 'on the first page Escape is the host’s, which closes the menu')
  } finally {
    document.removeEventListener('keydown', onHost)
  }
})

test('the keyboard: arrows rove the page in view, ArrowRight opens a row’s page, ArrowLeft goes back', () => {
  const m = mount()
  m.key('ArrowDown')
  assert.ok(document.activeElement?.textContent?.startsWith('Knowledge base'))
  m.key('ArrowRight')
  assert.equal(m.active().dataset.slidingMenuPage, 'knowledge')
  // The page in view only: the first page's rows are not in the walk.
  const walk: string[] = []
  for (let step = 0; step < 4; step += 1) {
    m.key('ArrowDown')
    walk.push((document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent) || '')
  }
  assert.deepEqual(walk, ['GitHub repository', "Don't use a knowledge base", 'Back', 'Folder'])
  m.key('End')
  assert.equal(document.activeElement?.textContent, "Don't use a knowledge base")
  m.key('Home')
  assert.equal(document.activeElement?.getAttribute('aria-label'), 'Back')
  m.key('ArrowLeft')
  assert.equal(m.active().dataset.slidingMenuPage, 'root')
})

test('a final choice is the caller’s row and applies at once', () => {
  const m = mount()
  m.click(m.row('Knowledge base'))
  m.click(m.row('Folder'))
  m.click(m.row('/Users/dev/notes'))
  assert.deepEqual(m.picked, ['/Users/dev/notes'])
})

test('focus lands on the value in force, or on a field the page marks', () => {
  const m = mount()
  m.click(m.row('Knowledge base'))
  m.click(m.row('Folder'))
  assert.equal(document.activeElement?.textContent, '/Users/dev/research')
  m.key('Escape')
  m.click(m.row('GitHub repository'))
  assert.equal(document.activeElement?.getAttribute('aria-label'), 'Find a repository')
  // Typing in the field keeps Home, End and ArrowLeft for the text, and the
  // host menu around it does not take Home and End for its own walk.
  const hostKeys: string[] = []
  const hearHost = (event: Event) => hostKeys.push((event as KeyboardEvent).key)
  m.surface.parentElement!.addEventListener('keydown', hearHost)
  const home = m.key('Home')
  assert.equal(home.defaultPrevented, false)
  const end = m.key('End')
  assert.equal(end.defaultPrevented, false)
  assert.deepEqual(hostKeys, [], 'Home and End stay the field’s')
  m.surface.parentElement!.removeEventListener('keydown', hearHost)
  m.key('ArrowLeft')
  assert.equal(m.active().dataset.slidingMenuPage, 'repository')
  // The walk goes on from where the field sits: down to the first result, up to
  // the back arrow.
  m.key('ArrowDown')
  assert.equal(document.activeElement?.textContent, 'acme/handbook')
  React.act(() => m.active().querySelector<HTMLElement>('input')!.focus())
  m.key('ArrowUp')
  assert.equal(document.activeElement?.getAttribute('aria-label'), 'Back')
  React.act(() => m.active().querySelector<HTMLElement>('input')!.focus())
  // Escape still goes back from the field.
  m.key('Escape')
  assert.equal(m.active().dataset.slidingMenuPage, 'knowledge')
})

test('three levels at most, and a page that does not exist is never opened', () => {
  assert.equal(menu.SLIDING_MENU_MAX_DEPTH, 3)
  const m = mount()
  // A row whose page is not there says it is off, and promises no page.
  const nowhere = m.row('Nowhere')
  assert.equal(nowhere.disabled, true)
  assert.equal(nowhere.hasAttribute('aria-haspopup'), false)
  m.click(nowhere)
  assert.equal(m.active().dataset.slidingMenuPage, 'root')
  m.click(m.row('Knowledge base'))
  m.click(m.row('Folder'))
  const deeper = m.row('Deeper')
  assert.equal(deeper.disabled, true, 'a row on the third level offers no fourth')
  assert.equal(deeper.hasAttribute('aria-haspopup'), false)
  m.click(deeper)
  assert.equal(m.active().dataset.slidingMenuPage, 'folder')
  assert.equal(m.surface.querySelector<HTMLElement>('[data-sliding-menu]')?.dataset.depth, '3')
})

test('it can open at a deeper page, which still goes back', () => {
  const m = mount({ initialPath: ['knowledge'] })
  React.act(() => menu.focusSlidingMenu(m.surface))
  assert.equal(m.active().dataset.slidingMenuPage, 'knowledge')
  assert.equal(document.activeElement?.textContent, 'Folder')
  m.key('Escape')
  assert.equal(m.active().dataset.slidingMenuPage, 'root')
})

test('the page that slid out is dropped once the slide is over', async () => {
  const m = mount()
  m.click(m.row('Knowledge base'))
  m.click(m.row('Back'))
  // Still on the track, out of reach, while it slides away.
  assert.deepEqual(
    pageIds(m).map((page) => [page.id, page.inert]),
    [
      ['root', false],
      ['knowledge', true],
    ],
  )
  await React.act(() => new Promise((resolve) => setTimeout(resolve, 400)))
  assert.deepEqual(
    pageIds(m).map((page) => page.id),
    ['root'],
  )
})

test('a key from a surface a page opened (a portal) is that surface’s, not the menu’s', async () => {
  const { SlidingMenu } = menu
  const { createPortal } = await import('react-dom')
  const outside = document.createElement('div')
  document.body.appendChild(outside)
  const surface = document.createElement('div')
  surface.setAttribute('role', 'menu')
  document.body.appendChild(surface)
  const root = createRoot(surface)
  React.act(() => {
    root.render(
      <SlidingMenu
        initialPath={['custom']}
        root={<MenuItem onClick={() => undefined}>Schedule</MenuItem>}
        page={(id) =>
          id === 'custom'
            ? {
                title: 'Custom',
                content: createPortal(<button data-nested="true">Weekdays</button>, outside),
              }
            : null
        }
      />,
    )
  })
  unmounts.push(() => {
    React.act(() => root.unmount())
    surface.remove()
    outside.remove()
  })
  const nested = outside.querySelector<HTMLElement>('[data-nested]')!
  const event = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  React.act(() => {
    nested.dispatchEvent(event)
  })
  assert.equal(event.defaultPrevented, false)
  assert.equal(
    surface.querySelector<HTMLElement>('[data-sliding-menu-page][data-active="true"]')?.dataset.slidingMenuPage,
    'custom',
  )
})

test('two quick backs keep both pages on the track until each slide is over', async () => {
  const m = mount()
  m.click(m.row('Knowledge base'))
  m.click(m.row('Folder'))
  m.key('Escape')
  m.key('Escape')
  assert.deepEqual(
    pageIds(m).map((page) => [page.id, page.inert]),
    [
      ['root', false],
      ['knowledge', true],
      ['folder', true],
    ],
  )
  await React.act(() => new Promise((resolve) => setTimeout(resolve, 400)))
  assert.deepEqual(
    pageIds(m).map((page) => page.id),
    ['root'],
  )
})

test('a row that slides can be the value in force: a checked radio, where focus lands', () => {
  const { SlidingMenu, SlidingMenuRow, focusSlidingMenu } = menu
  const surface = document.createElement('div')
  surface.setAttribute('role', 'menu')
  document.body.appendChild(surface)
  const root = createRoot(surface)
  React.act(() => {
    root.render(
      <SlidingMenu
        page={(id) => ({ title: id, content: <MenuItem onClick={() => undefined}>/home/dev/app</MenuItem> })}
        root={
          <>
            <SlidingMenuRow to="build-box" checked={false}>
              build-box
            </SlidingMenuRow>
            <SlidingMenuRow to="mac-mini" checked>
              mac-mini
            </SlidingMenuRow>
          </>
        }
      />,
    )
  })
  unmounts.push(() => {
    React.act(() => root.unmount())
    surface.remove()
  })
  React.act(() => focusSlidingMenu(surface))
  const rows = Array.from(surface.querySelectorAll<HTMLElement>('[data-sliding-menu-to]'))
  assert.deepEqual(
    rows.map((row) => [row.getAttribute('role'), row.getAttribute('aria-checked'), row.getAttribute('aria-haspopup')]),
    [
      ['menuitemradio', 'false', 'menu'],
      ['menuitemradio', 'true', 'menu'],
    ],
  )
  assert.equal(document.activeElement, rows[1], 'focus lands on the value in force')
})

test('a menu whose pages are not all one width takes each page’s width as it slides, and none without one', () => {
  const { SlidingMenu, SlidingMenuRow, focusSlidingMenu } = menu
  const surface = document.createElement('div')
  surface.setAttribute('role', 'menu')
  document.body.appendChild(surface)
  const root = createRoot(surface)
  const render = (width: number | undefined) =>
    React.act(() => {
      root.render(
        <SlidingMenu
          width={width}
          page={(id) =>
            id === 'list'
              ? { title: 'List', content: <MenuItem onClick={() => undefined}>One</MenuItem>, width: 420 }
              : id === 'plain'
                ? { title: 'Plain', content: <MenuItem onClick={() => undefined}>Two</MenuItem> }
                : null
          }
          root={
            <>
              <SlidingMenuRow to="list">List</SlidingMenuRow>
              <SlidingMenuRow to="plain">Plain</SlidingMenuRow>
            </>
          }
        />,
      )
    })
  unmounts.push(() => {
    React.act(() => root.unmount())
    surface.remove()
  })
  render(256)
  React.act(() => focusSlidingMenu(surface))
  const viewport = () => surface.querySelector<HTMLElement>('[data-sliding-menu]')!
  // Held inside the window, so a phone's width never cuts a page off.
  const px = () => /^min\((\d+)px,/.exec(viewport().style.width)?.[1]
  assert.equal(px(), '256', 'the first page’s width')
  assert.match(viewport().style.width, /100vw/, 'never wider than the window')
  const rowNamed = (name: string) =>
    Array.from(surface.querySelectorAll<HTMLButtonElement>('[data-sliding-menu-to]')).find(
      (row) => row.dataset.slidingMenuTo === name,
    )!
  React.act(() => rowNamed('list').click())
  assert.equal(px(), '420', 'a page that names its width')
  React.act(() => surface.querySelector<HTMLButtonElement>('[data-active="true"] [data-sliding-menu-back]')!.click())
  assert.equal(px(), '256', 'back at the first page’s width')
  React.act(() => rowNamed('plain').click())
  assert.equal(px(), '256', 'a page that names none keeps the menu’s')
  React.act(() => surface.querySelector<HTMLButtonElement>('[data-active="true"] [data-sliding-menu-back]')!.click())
  // A menu that names no width leaves it to its surface, as every menu did.
  render(undefined)
  assert.equal(viewport().style.width, '', 'no width of its own')
})

test('a field with no row after it keeps its arrows (a code among a list’s buttons)', () => {
  const { SlidingMenu, SlidingMenuRow, focusSlidingMenu } = menu
  const surface = document.createElement('div')
  surface.setAttribute('role', 'menu')
  document.body.appendChild(surface)
  const root = createRoot(surface)
  React.act(() => {
    root.render(
      <SlidingMenu
        initialPath={['pair']}
        page={(id) =>
          id === 'pair'
            ? {
                title: 'Remote',
                content: (
                  <div>
                    <input aria-label="Code" />
                    <button type="button">Allow</button>
                  </div>
                ),
              }
            : null
        }
        root={<SlidingMenuRow to="pair">Remote</SlidingMenuRow>}
      />,
    )
  })
  unmounts.push(() => {
    React.act(() => root.unmount())
    surface.remove()
  })
  React.act(() => focusSlidingMenu(surface))
  const field = surface.querySelector<HTMLInputElement>('[data-active="true"] input')!
  React.act(() => field.focus())
  for (const key of ['ArrowUp', 'ArrowDown']) {
    const event = new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    React.act(() => {
      field.dispatchEvent(event)
    })
    assert.equal(document.activeElement, field, `${key} stays in the field`)
    assert.equal(event.defaultPrevented, false, `${key} still moves the caret`)
  }
})

test('a page that the host stops offering while it is open goes back to the page above it', () => {
  const { SlidingMenu, SlidingMenuRow, focusSlidingMenu } = menu
  const surface = document.createElement('div')
  surface.setAttribute('role', 'menu')
  document.body.appendChild(surface)
  const root = createRoot(surface)
  const render = (offered: boolean) =>
    React.act(() => {
      root.render(
        <SlidingMenu
          page={(id) =>
            offered && id === 'machines'
              ? { title: 'Machines', content: <MenuItem onClick={() => undefined}>build-box</MenuItem> }
              : null
          }
          root={
            <>
              <MenuItem onClick={() => undefined}>Usage</MenuItem>
              {offered ? <SlidingMenuRow to="machines">Machines</SlidingMenuRow> : null}
            </>
          }
        />,
      )
    })
  unmounts.push(() => {
    React.act(() => root.unmount())
    surface.remove()
  })
  render(true)
  React.act(() => focusSlidingMenu(surface))
  React.act(() => surface.querySelector<HTMLButtonElement>('[data-sliding-menu-to="machines"]')!.click())
  assert.equal(surface.querySelector<HTMLElement>('[data-sliding-menu]')?.dataset.depth, '2')
  // The last machine goes, and with it the row and its page.
  render(false)
  assert.equal(surface.querySelector<HTMLElement>('[data-sliding-menu]')?.dataset.depth, '1', 'back at the first page')
  const active = surface.querySelector<HTMLElement>('[data-sliding-menu-page][data-active="true"]')!
  assert.equal(active.dataset.slidingMenuPage, 'root')
  assert.equal(document.activeElement?.textContent, 'Usage', 'focus is on the first page, not the body')
})
