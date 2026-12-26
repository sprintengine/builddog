import { JSDOM } from 'jsdom'
import { expect, test } from 'vitest'

// A popover's surface is portaled to <body>, so hiding the trigger's layer does
// not hide the surface with it. Switching workspace makes the old layer
// `invisible` and aria-hidden; a door paints over the canvas inert. Either way
// an open menu must close rather than float over the next view.
test('an open popover closes when its trigger is hidden, and stays open while it is not', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const previous = Object.getOwnPropertyDescriptors(globalThis)
  // Records what the popover watches: the trigger's own chain, never a subtree.
  const watched: Array<{ target: Node; options?: MutationObserverInit }> = []
  class RecordingMutationObserver extends dom.window.MutationObserver {
    override observe(target: Node, options?: MutationObserverInit): void {
      watched.push({ target, options })
      super.observe(target, options)
    }
  }
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    MutationObserver: RecordingMutationObserver,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  Object.assign(globalThis, globals)
  try {
    const { act, createElement, useState } = await import('react')
    const { createRoot } = await import('react-dom/client')
    const { Popover } = await import('./Popover')
    const frame = () => new Promise((resolve) => dom.window.requestAnimationFrame(() => resolve(undefined)))

    for (const hide of [
      (layer: HTMLElement) => layer.setAttribute('aria-hidden', 'true'),
      (layer: HTMLElement) => layer.setAttribute('inert', ''),
    ]) {
      const layer = dom.window.document.createElement('div')
      dom.window.document.body.appendChild(layer)
      const root = createRoot(layer)
      let setOpen: (next: boolean) => void = () => undefined
      function Host() {
        const [open, change] = useState(true)
        setOpen = change
        return createElement(Popover, {
          open,
          onOpenChange: change,
          ariaLabel: 'Engine',
          popupRole: 'menu',
          renderTrigger: ({ ref, triggerProps }) =>
            createElement('span', { ref: ref as never, ...triggerProps }, 'Engine'),
          children: createElement('p', null, 'Model list'),
        })
      }
      watched.length = 0
      await act(async () => root.render(createElement(Host)))
      expect(dom.window.document.querySelector('[role="menu"]')).not.toBeNull()
      const trigger = dom.window.document.querySelector('[aria-haspopup]')!
      expect(watched.length, 'the trigger and each ancestor are watched').toBeGreaterThan(0)
      for (const { target, options } of watched) {
        expect(options?.subtree, 'no subtree is watched, so churn elsewhere costs nothing').toBeFalsy()
        expect(target.contains(trigger), 'only the trigger and its ancestors are watched').toBe(true)
      }
      expect(watched.some(({ target }) => target === layer)).toBe(true)

      // An unrelated attribute change elsewhere does not close it.
      await act(async () => {
        dom.window.document.body.setAttribute('data-theme', 'dark')
        await frame()
      })
      expect(dom.window.document.querySelector('[role="menu"]'), 'a visible trigger keeps it open').not.toBeNull()

      await act(async () => {
        hide(layer)
        await frame()
      })
      expect(dom.window.document.querySelector('[role="menu"]'), 'hiding the trigger closes it').toBeNull()
      setOpen(false)
      await act(async () => root.unmount())
      layer.remove()
    }
  } finally {
    dom.window.close()
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key])
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})

// A surface whose content grows after it opened (a menu stepping into a taller
// view) must be placed again, or it runs off the bottom of the window.
test('a surface that grows after opening is measured again and flips above its trigger', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const previous = Object.getOwnPropertyDescriptors(globalThis)
  const observers: Array<() => void> = []
  class FakeResizeObserver {
    constructor(private readonly callback: () => void) {}
    observe(): void {
      observers.push(this.callback)
    }
    disconnect(): void {}
    unobserve(): void {}
  }
  let surfaceHeight = 120
  Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.getAttribute('role') === 'menu' ? surfaceHeight : 0
    },
  })
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    MutationObserver: dom.window.MutationObserver,
    ResizeObserver: FakeResizeObserver,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  Object.assign(globalThis, globals)
  try {
    const { act, createElement } = await import('react')
    const { createRoot } = await import('react-dom/client')
    const { Popover } = await import('./Popover')
    const layer = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(layer)
    const root = createRoot(layer)
    const vh = dom.window.innerHeight
    await act(async () =>
      root.render(
        createElement(Popover, {
          open: true,
          onOpenChange: () => undefined,
          ariaLabel: 'Project',
          popupRole: 'menu',
          placement: 'bottom-start',
          renderTrigger: ({ ref, triggerProps }) =>
            createElement(
              'span',
              {
                ref: ((node: HTMLElement | null) => {
                  if (node) {
                    // Two thirds of the way down the window.
                    node.getBoundingClientRect = () =>
                      ({
                        top: vh * 0.66,
                        bottom: vh * 0.66 + 20,
                        left: 10,
                        right: 90,
                        width: 80,
                        height: 20,
                      }) as DOMRect
                  }
                  ;(ref as { current: HTMLElement | null }).current = node
                }) as never,
                ...triggerProps,
              },
              'Project',
            ),
          children: createElement('p', null, 'Steps'),
        }),
      ),
    )
    const surface = dom.window.document.querySelector<HTMLElement>('[role="menu"]')!
    expect(surface.style.top, 'it fits below the trigger at first').not.toBe('')
    expect(observers.length, 'the surface is watched for size').toBeGreaterThan(0)

    surfaceHeight = Math.round(vh * 0.5)
    await act(async () => {
      for (const callback of observers) callback()
    })
    expect(surface.style.top, 'no longer pinned below the trigger').toBe('')
    expect(surface.style.bottom, 'anchored above it instead').not.toBe('')
    await act(async () => root.unmount())
  } finally {
    Reflect.deleteProperty(dom.window.HTMLElement.prototype, 'offsetHeight')
    dom.window.close()
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key])
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})

// The surface is drawn hidden until it is placed, and a browser refuses focus
// inside a hidden box: the open focus ran before the placing, was dropped, and
// left focus on the trigger, so a menu's arrow keys never reached it.
test('the open focus runs once the surface is placed and visible, once per open', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const previous = Object.getOwnPropertyDescriptors(globalThis)
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    MutationObserver: dom.window.MutationObserver,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  Object.assign(globalThis, globals)
  try {
    const { act, createElement, useState } = await import('react')
    const { createRoot } = await import('react-dom/client')
    const { Popover } = await import('./Popover')
    const seen: string[] = []
    const onOpenAutoFocus = (surface: HTMLElement) => seen.push(surface.style.visibility)
    const host = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(host)
    const root = createRoot(host)
    let setOpen: (next: boolean) => void = () => undefined
    function Host() {
      const [open, change] = useState(false)
      setOpen = change
      return createElement(Popover, {
        open,
        onOpenChange: change,
        ariaLabel: 'Options',
        popupRole: 'menu',
        onOpenAutoFocus,
        renderTrigger: ({ ref, triggerProps }) =>
          createElement('button', { ref: ref as never, ...triggerProps }, 'Options'),
        children: createElement('button', null, 'Attach files'),
      })
    }
    await act(async () => root.render(createElement(Host)))
    await act(async () => setOpen(true))
    expect(seen, 'run once, with the surface already visible').toEqual(['visible'])
    await act(async () => setOpen(false))
    await act(async () => setOpen(true))
    expect(seen).toEqual(['visible', 'visible'])
    await act(async () => root.unmount())
  } finally {
    dom.window.close()
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key])
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})

// A host may seal its subtree with `stopPropagation` on mousedown, as the
// local servers menu's wrapper does so that a sidebar row under it does not
// select its chat. React stops the native event at its root, so a dismissal
// listening in the bubble phase never heard a press inside such a host: a
// second menu opened over the first, which stayed open. The press is seen in
// the capture phase now, and only the popover's own checks keep it open.
test('a press inside a host that stops mousedown still closes another open popover, and not its own', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const previous = Object.getOwnPropertyDescriptors(globalThis)
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    MutationObserver: dom.window.MutationObserver,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  Object.assign(globalThis, globals)
  try {
    const { act, createElement, useState } = await import('react')
    const { createRoot } = await import('react-dom/client')
    const { Popover } = await import('./Popover')
    const layer = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(layer)
    const root = createRoot(layer)
    function Sealed({ name }: { name: string }) {
      const [open, change] = useState(false)
      return createElement(
        'span',
        { onMouseDown: (event: { stopPropagation(): void }) => event.stopPropagation() },
        createElement(Popover, {
          open,
          onOpenChange: change,
          ariaLabel: name,
          popupRole: 'menu',
          renderTrigger: ({ ref, togglePopover, triggerProps }) =>
            createElement(
              'button',
              { ref: ref as never, onClick: togglePopover, 'data-trigger': name, ...triggerProps },
              name,
            ),
          children: createElement('button', { 'data-item': name }, `${name} item`),
        }),
      )
    }
    await act(async () =>
      root.render(
        createElement('div', null, createElement(Sealed, { name: 'A' }), createElement(Sealed, { name: 'B' })),
      ),
    )
    const press = async (element: Element) =>
      act(async () => {
        element.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }))
        element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
      })
    const openMenus = () =>
      Array.from(dom.window.document.querySelectorAll('[role="menu"]')).map((menu) => menu.getAttribute('aria-label'))

    await press(dom.window.document.querySelector('[data-trigger="A"]')!)
    expect(openMenus()).toEqual(['A'])
    await act(async () => {
      dom.window.document
        .querySelector('[data-item="A"]')!
        .dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    })
    expect(openMenus(), 'a press on its own surface keeps it open').toEqual(['A'])
    await press(dom.window.document.querySelector('[data-trigger="B"]')!)
    expect(openMenus(), 'pressing the other trigger closes the first').toEqual(['B'])
    await press(dom.window.document.querySelector('[data-trigger="B"]')!)
    expect(openMenus(), 'its own trigger still toggles it closed').toEqual([])
    await act(async () => root.unmount())
    layer.remove()
  } finally {
    dom.window.close()
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key])
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})

test('a menu whose trigger is last in its card opens off the card, not over its edge', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const previous = Object.getOwnPropertyDescriptors(globalThis)
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    MutationObserver: dom.window.MutationObserver,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  Object.assign(globalThis, globals)
  try {
    const { act, createElement } = await import('react')
    const { createRoot } = await import('react-dom/client')
    const { Popover } = await import('./Popover')
    const placed = (bottom: number) => (node: HTMLElement | null) => {
      if (node)
        node.getBoundingClientRect = () =>
          ({ top: bottom - 20, bottom, left: 10, right: 90, width: 80, height: 20 }) as DOMRect
    }
    const topIn = async (cardBottom: number) => {
      const layer = dom.window.document.createElement('div')
      dom.window.document.body.appendChild(layer)
      const root = createRoot(layer)
      await act(async () =>
        root.render(
          createElement(
            'div',
            { 'data-card': '', ref: placed(cardBottom) },
            createElement(Popover, {
              open: true,
              onOpenChange: () => undefined,
              ariaLabel: 'Permissions',
              popupRole: 'menu',
              clearOf: '[data-card]',
              renderTrigger: ({ ref, triggerProps }) =>
                createElement('span', {
                  ref: ((node: HTMLElement | null) => {
                    placed(120)(node)
                    ;(ref as { current: HTMLElement | null }).current = node
                  }) as never,
                  ...triggerProps,
                }),
              children: null,
            }),
          ),
        ),
      )
      // The card is laid out once its own rect is known, after the menu's first placing.
      await act(async () => dom.window.dispatchEvent(new dom.window.Event('resize')))
      const top = Number.parseFloat(dom.window.document.querySelector<HTMLElement>('[role="menu"]')!.style.top)
      await act(async () => root.unmount())
      return top
    }
    const offTrigger = await topIn(400)
    // Ten pixels of padding under the trigger: the gap is the card's.
    expect((await topIn(130)) - offTrigger).toBe(10)
  } finally {
    dom.window.close()
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key])
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
