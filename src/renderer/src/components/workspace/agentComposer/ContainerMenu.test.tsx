import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, test } from 'vitest'

import type { ContainerHost } from '../../../../../shared/containers'

// New chat's "+" ▸ Container page (docs/design/container-chats.md): the
// machine the chat is on outside a container, each container with where it
// runs, and each place that can make a fresh one. Leaving a container goes back to where the chat
// was aimed before it, folder and all; a container is never that place.

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost',
  pretendToBeVisual: true,
})

type ReactModule = typeof import('react')
type ContainerMenuModule = typeof import('./ContainerMenu')
let React: ReactModule
let createRoot: typeof import('react-dom/client').createRoot
let act: typeof import('react').act
let menu: ContainerMenuModule
let SlidingMenu: typeof import('../../ui/SlidingMenu').SlidingMenu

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
  ;({ act } = await import('react'))
  ;({ createRoot } = await import('react-dom/client'))
  menu = await import('./ContainerMenu')
  ;({ SlidingMenu } = await import('../../ui/SlidingMenu'))
})

const unmounts: Array<() => void> = []
afterEach(() => {
  while (unmounts.length) unmounts.pop()?.()
})

const machine = (id: string, label: string, extra: Record<string, unknown> = {}) => ({
  id,
  label,
  destination: id,
  resolved: null,
  environmentId: null,
  settings: {},
  addedAt: 0,
  state: 'connected',
  stateText: 'Connected',
  working: false,
  action: null,
  server: null,
  notes: [],
  ...extra,
})
const container = (id: string, label: string, host: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  machine(id, label, {
    destination: `sprintengine-${id}`,
    container: { host, name: `sprintengine-${id}`, image: 'sprintengine-studio-agent:0123456789ab', createdAt: 0 },
    ...extra,
  })

const SAVED = [
  machine('ssh-1', 'build-box'),
  container('0123456789abcdef', 'sandbox', { kind: 'local' }),
  container('fedcba9876543210', 'scratch', { kind: 'ssh', machine: 'ssh-1' }),
  container('aaaaaaaaaaaaaaaa', 'making', { kind: 'local' }, { working: true, stateText: 'Building the image…' }),
]

type Aim = { target: { route: string; name: string }; folder: string }

function mount(options: { api?: boolean; docker?: (host: ContainerHost) => string } = {}) {
  let release: (() => void) | null = null
  const listed = new Promise<void>((resolve) => {
    release = resolve
  })
  const api = {
    sshEnvironmentsList: async () => {
      await listed
      return SAVED
    },
    onSshEnvironmentsChanged: () => () => undefined,
    // Docker answers nowhere unless the test says where it does.
    containerDockerStatus: async (host: ContainerHost) => ({
      state: options.docker?.(host) ?? 'missing',
      words: '',
      imageReady: true,
      canStart: null,
    }),
  }
  const freshes: Array<ContainerHost | null> = []
  const picks: Array<{ route: string; name: string }> = []
  const leaves: Array<Aim | null> = []
  let setAimed: (aim: Aim | null) => void = () => undefined
  let model: ReturnType<ContainerMenuModule['useContainerMenu']> = null
  function Harness() {
    const [aimed, set] = React.useState<Aim | null>(null)
    const [fresh, setFresh] = React.useState<ContainerHost | null>(null)
    setAimed = set
    model = menu.useContainerMenu<Aim>({
      api: options.api === false ? null : (api as never),
      aimed,
      home: { name: 'This computer', machine: { kind: 'local' } },
      describe: (route) => (route === 'ssh:ssh-1' ? { name: 'build-box', machine: { kind: 'local' } } : null),
      onPick: (target) => {
        picks.push(target)
        set({ target, folder: '' })
      },
      onLeave: (back) => {
        leaves.push(back)
        set(back)
      },
      freshPlace: fresh,
      onFresh: (place) => {
        freshes.push(place)
        setFresh(place)
      },
    })
    return model ? (
      <SlidingMenu root={<menu.ContainerOptions model={model} close={() => undefined} />} page={() => null} />
    ) : null
  }
  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)
  act(() => root.render(<Harness />))
  unmounts.push(() => {
    act(() => root.unmount())
    host.remove()
  })
  return {
    host,
    picks,
    leaves,
    freshes,
    model: () => model,
    aim: async (aim: Aim | null) => act(async () => setAimed(aim)),
    list: async () => {
      await act(async () => {
        release?.()
        await listed
        await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
      })
    },
    option: (id: string) => host.querySelector<HTMLButtonElement>(`[data-container-option="${id}"]`),
    click: async (element: Element) =>
      act(async () => {
        element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      }),
  }
}

test('nothing is drawn where containers are not offered', () => {
  const view = mount({ api: false })
  assert.equal(view.model(), null)
  assert.equal(view.host.textContent, '')
})

test('the page lists this computer and each container with where it runs, and no longer New container…', async () => {
  const view = mount()
  await view.list()
  assert.equal(view.option('none')?.textContent, 'This computer')
  assert.equal(view.option('none')?.getAttribute('aria-checked'), 'true')
  assert.match(view.option('0123456789abcdef')?.textContent ?? '', /^sandboxon this /u)
  assert.equal(view.option('fedcba9876543210')?.textContent, 'scratchon build-box')
  // One still being made says its step and cannot be picked yet.
  assert.equal(view.option('aaaaaaaaaaaaaaaa')?.textContent, 'makingBuilding the image…')
  assert.equal(view.option('aaaaaaaaaaaaaaaa')?.disabled, true)
  assert.equal(view.host.querySelector('[data-container-new="true"]'), null, 'containers are no longer made by hand')
  // Picking "This computer" while on it changes nothing.
  await view.click(view.option('none')!)
  assert.deepEqual(view.leaves, [])
})

test('leaving a container goes back to the machine it was picked from, with its folder', async () => {
  const view = mount()
  await view.list()
  await view.aim({ target: { route: 'ssh:ssh-1', name: 'build-box' }, folder: '/home/dev/app' })
  assert.equal(view.option('none')?.textContent, 'build-box')
  await view.click(view.option('fedcba9876543210')!)
  assert.deepEqual(view.picks, [{ route: 'ssh:fedcba9876543210', name: 'scratch' }])
  assert.equal(view.model()?.selected?.label, 'scratch')
  // In the container, the first row is still build-box, and not ticked.
  assert.equal(view.option('none')?.textContent, 'build-box')
  assert.equal(view.option('none')?.getAttribute('aria-checked'), 'false')
  assert.equal(view.option('fedcba9876543210')?.getAttribute('aria-checked'), 'true')
  // A second container picked from the first keeps the way back.
  await view.click(view.option('0123456789abcdef')!)
  assert.equal(view.option('none')?.textContent, 'build-box')
  await view.click(view.option('none')!)
  assert.deepEqual(view.leaves, [{ target: { route: 'ssh:ssh-1', name: 'build-box' }, folder: '/home/dev/app' }])
  assert.equal(view.model()?.selected, null)
})

test('a container aimed at before the machines are read is never the way back', async () => {
  const view = mount()
  // A new chat that opens on the container picked last: its route arrives
  // before the list that says it is a container.
  await view.aim({ target: { route: 'ssh:0123456789abcdef', name: 'sandbox' }, folder: '' })
  await view.list()
  assert.equal(view.model()?.selected?.label, 'sandbox')
  assert.equal(view.option('none')?.textContent, 'This computer')
  await view.click(view.option('none')!)
  assert.deepEqual(view.leaves, [null])
})

// A fresh container, made for the chat as it starts: offered only at a place
// where Docker answers, and picking one leaves a container or another machine.
test('a fresh container is offered only where Docker answers, and picking it is remembered', async () => {
  const view = mount({ docker: (host) => (menu.placeKey(host) === 'local' ? 'missing' : 'ready') })
  await view.list()
  await act(async () => new Promise((resolve) => dom.window.setTimeout(resolve, 0)))
  const rows = [...view.host.querySelectorAll('[data-container-fresh]')].map((row) => row.textContent)
  assert.deepEqual(rows, ['A fresh container on build-box'])
  await view.click(view.host.querySelector('[data-container-fresh="ssh:ssh-1"]')!)
  assert.deepEqual(view.freshes, [{ kind: 'ssh', machine: 'ssh-1' }])
  assert.equal(view.model()?.fresh.selected?.where, 'build-box')
  assert.equal(view.option('none')?.getAttribute('aria-checked'), 'false')
  // Picking a container, or this computer, puts the fresh one down.
  await view.click(view.option('0123456789abcdef')!)
  assert.deepEqual(view.freshes, [{ kind: 'ssh', machine: 'ssh-1' }, null])
  assert.equal(view.model()?.fresh.selected, null)
})

test('a fresh container picked while aimed at another machine goes back to this computer', async () => {
  const view = mount({ docker: () => 'ready' })
  await view.list()
  await act(async () => new Promise((resolve) => dom.window.setTimeout(resolve, 0)))
  await view.aim({ target: { route: 'ssh:ssh-1', name: 'build-box' }, folder: '/home/dev/app' })
  await view.click(view.host.querySelector('[data-container-fresh="local"]')!)
  assert.deepEqual(view.leaves, [null])
  assert.deepEqual(view.freshes, [{ kind: 'local' }])
})

test('no fresh container is offered where Docker answers nowhere', async () => {
  const view = mount()
  await view.list()
  await act(async () => new Promise((resolve) => dom.window.setTimeout(resolve, 0)))
  assert.equal(view.host.querySelectorAll('[data-container-fresh]').length, 0)
})
