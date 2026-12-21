import { expect, test, vi } from 'vitest'

// The template, as the menu is built from it.
const windows = vi.hoisted(() => new Map<number, { isDestroyed: () => boolean; webContents: unknown }>())
vi.mock('electron', () => ({
  BrowserWindow: { fromId: (id: number) => windows.get(id) ?? null, getFocusedWindow: () => null },
  Menu: { buildFromTemplate: (template: unknown) => template, setApplicationMenu: () => {} },
}))

const { APP_MENU_BAR_IDS, appMenuBarLabel } = await import('../shared/app-menu-bar')
const {
  DEFAULT_WINDOW_ZOOM_FACTOR,
  DEFAULT_WINDOW_ZOOM_LEVEL,
  createAppMenu,
  setAfterWindowZoom,
  setChatWindowsForCloseChord,
  zoomWindowContents,
  zoomWithWheel,
} = await import('./app-menu')

type Item = {
  id?: string
  label?: string
  role?: string
  visible?: boolean
  accelerator?: string
  submenu?: Item[]
  click?: (item: unknown, win: Electron.BaseWindow | undefined, event: { triggeredByAccelerator?: boolean }) => void
}

function closeItem(platform: NodeJS.Platform): Item {
  const file = (createAppMenu(platform) as unknown as Item[]).find((menu) => menu.label === 'File')!
  return file.submenu!.find((item) => item.role === 'close' || item.label === 'Close Window')!
}

function fakeWindow(id: number): Electron.BaseWindow & { closed: number } {
  const win = {
    id,
    closed: 0,
    isDestroyed: () => false,
    close: () => {
      win.closed++
    },
  }
  return win as unknown as Electron.BaseWindow & { closed: number }
}

test('every top-level menu carries the id that the window menu button opens it by', () => {
  for (const platform of ['darwin', 'win32', 'linux'] as const) {
    const menus = createAppMenu(platform) as unknown as Item[]
    expect(menus.map((menu) => menu.id)).toEqual([...APP_MENU_BAR_IDS])
    expect(menus.map((menu) => menu.label)).toEqual(APP_MENU_BAR_IDS.map(appMenuBarLabel))
  }
})

test("the View menu's zoom keeps its roles' names and keys", () => {
  const view = (createAppMenu() as unknown as Item[]).find((menu) => menu.label === 'View')!
  const zoom = view.submenu!.filter(
    (item) => item.visible !== false && /zoom|actual size/i.test(item.label ?? item.role ?? ''),
  )
  expect(zoom.map(({ label, role, accelerator }) => ({ label, role, accelerator }))).toEqual([
    { label: 'Actual Size', role: undefined, accelerator: 'CmdOrCtrl+0' },
    { label: 'Zoom In', role: undefined, accelerator: 'CmdOrCtrl+=' },
    { label: 'Zoom Out', role: undefined, accelerator: 'CmdOrCtrl+-' },
  ])
})

test('the numeric keypad zooms the window too, through items the menu does not list', () => {
  const view = (createAppMenu() as unknown as Item[]).find((menu) => menu.label === 'View')!
  let level = 0
  const contents = {
    getZoomLevel: () => level,
    setZoomLevel: (next: number) => {
      level = next
    },
  }
  windows.set(7, { isDestroyed: () => false, webContents: contents })
  try {
    const press = (accelerator: string) => {
      const item = view.submenu!.find((entry) => entry.accelerator === accelerator)!
      expect(item.visible).toBe(false)
      item.click!({}, fakeWindow(7), { triggeredByAccelerator: true })
    }
    press('CmdOrCtrl+numadd')
    press('CmdOrCtrl+numadd')
    expect(level).toBe(1)
    press('CmdOrCtrl+numsub')
    expect(level).toBe(0.5)
    press('CmdOrCtrl+num0')
    expect(level).toBe(DEFAULT_WINDOW_ZOOM_LEVEL)
  } finally {
    windows.delete(7)
  }
})

test('Cmd++ and Ctrl++ zoom in, through items the menu does not list', () => {
  const zoomIns = (platform: NodeJS.Platform) =>
    (createAppMenu(platform) as unknown as Item[])
      .find((menu) => menu.label === 'View')!
      .submenu!.filter((item) => item.label === 'Zoom In' && item.visible === false)
      .map((item) => item.accelerator)
  expect(zoomIns('darwin')).toEqual(['CmdOrCtrl+numadd', 'CmdOrCtrl+Plus', 'CmdOrCtrl+Shift+='])
  expect(zoomIns('win32')).toEqual(['CmdOrCtrl+numadd', 'CmdOrCtrl+Plus'])
  expect(zoomIns('linux')).toEqual(['CmdOrCtrl+numadd', 'CmdOrCtrl+Plus'])

  const view = (createAppMenu('darwin') as unknown as Item[]).find((menu) => menu.label === 'View')!
  let level = 0
  const contents = {
    getZoomLevel: () => level,
    setZoomLevel: (next: number) => {
      level = next
    },
  }
  windows.set(8, { isDestroyed: () => false, webContents: contents })
  try {
    for (const accelerator of ['CmdOrCtrl+Plus', 'CmdOrCtrl+Shift+=']) {
      view.submenu!.find((entry) => entry.accelerator === accelerator)!.click!({}, fakeWindow(8), {
        triggeredByAccelerator: true,
      })
    }
    expect(level).toBe(1)
  } finally {
    windows.delete(8)
  }
})

test('Ctrl+wheel zooms the window by the step the menu takes, and the browser pane puts its pages back after', () => {
  let level = 0
  let request: ((event: unknown, direction: 'in' | 'out') => void) | null = null
  const contents = {
    isDestroyed: () => false,
    getZoomLevel: () => level,
    setZoomLevel: (next: number) => {
      level = next
    },
    on: (event: string, listener: typeof request) => {
      if (event === 'zoom-changed') request = listener
    },
  } as unknown as Electron.WebContents
  const after: number[] = []
  setAfterWindowZoom(() => after.push(level))
  try {
    zoomWithWheel(contents)
    request!({}, 'in')
    request!({}, 'out')
    request!({}, 'out')
    expect(after).toEqual([0.5, 0, -0.5])
  } finally {
    setAfterWindowZoom(null)
  }
})

test("zooming a window steps its own zoom, then lets the browser pane put its pages' zoom back", () => {
  let level = 0
  const contents = {
    getZoomLevel: () => level,
    setZoomLevel: (next: number) => {
      level = next
    },
  } as unknown as Electron.WebContents
  const after: number[] = []
  setAfterWindowZoom(() => after.push(level))
  try {
    zoomWindowContents(contents, 1)
    zoomWindowContents(contents, 1)
    zoomWindowContents(contents, -1)
    expect(level).toBe(0.5)
    zoomWindowContents(contents, 0)
    expect(level, 'Actual Size comes back to the default').toBe(DEFAULT_WINDOW_ZOOM_LEVEL)
    expect(after).toEqual([0.5, 1, 0.5, DEFAULT_WINDOW_ZOOM_LEVEL])
  } finally {
    setAfterWindowZoom(null)
  }
})

test('a window opens one zoom step below 100%, and steps from there land on whole steps', () => {
  expect(DEFAULT_WINDOW_ZOOM_LEVEL).toBe(-0.5)
  expect(DEFAULT_WINDOW_ZOOM_FACTOR).toBeCloseTo(0.913, 3)
  // The level Chromium reads back from the default factor is a hair off the
  // grid; one step in must still be exactly 100%.
  let level = Math.log(DEFAULT_WINDOW_ZOOM_FACTOR) / Math.log(1.2)
  const contents = {
    getZoomLevel: () => level,
    setZoomLevel: (next: number) => {
      level = next
    },
  } as unknown as Electron.WebContents
  zoomWindowContents(contents, 1)
  expect(level).toBe(0)
})

test('on Windows and Linux Ctrl+W leaves the last chat window open, and the menu item still closes it', () => {
  const chat = fakeWindow(1)
  setChatWindowsForCloseChord(() => [chat])
  try {
    for (const platform of ['win32', 'linux'] as const) {
      const item = closeItem(platform)
      expect({ label: item.label, role: item.role, accelerator: item.accelerator }).toEqual({
        label: 'Close Window',
        role: undefined,
        accelerator: 'Ctrl+W',
      })
      item.click!(undefined, chat, { triggeredByAccelerator: true })
      expect(chat.closed).toBe(0)
    }
    closeItem('win32').click!(undefined, chat, { triggeredByAccelerator: false })
    expect(chat.closed).toBe(1)
  } finally {
    setChatWindowsForCloseChord(null)
  }
})

test('Ctrl+W still closes a pop-out, and one of two chat windows', () => {
  const chat = fakeWindow(1)
  const popOut = fakeWindow(2)
  const second = fakeWindow(3)
  const open = [chat]
  setChatWindowsForCloseChord(() => open)
  try {
    const item = closeItem('linux')
    item.click!(undefined, popOut, { triggeredByAccelerator: true })
    expect(popOut.closed).toBe(1)
    open.push(second)
    item.click!(undefined, second, { triggeredByAccelerator: true })
    expect(second.closed).toBe(1)
  } finally {
    setChatWindowsForCloseChord(null)
  }
})

test('on macOS the close item stays the role, whose Cmd+W leaves the app running', () => {
  const item = closeItem('darwin')
  expect(item.role).toBe('close')
  expect(item.click).toBeUndefined()
})

test('View ▸ Layout lists the templates, then saving the layout, and none of them works with no chat in front', () => {
  const layoutOf = (chatInFront: boolean) => {
    const view = (
      createAppMenu('darwin', {
        templates: [
          { id: 'conversation-only', name: 'Conversation only' },
          { id: 'mine', name: 'Review' },
        ],
        chatInFront,
      }) as unknown as Item[]
    ).find((menu) => menu.label === 'View')!
    return view.submenu!.find((item) => item.label === 'Layout')!.submenu! as (Item & {
      enabled?: boolean
      type?: string
    })[]
  }
  const open = layoutOf(true)
  expect(open.map((item) => item.type ?? item.label)).toEqual([
    'Conversation only',
    'Review',
    'separator',
    'Save Layout as Template…',
  ])
  expect(open.filter((item) => item.label).every((item) => item.enabled === true)).toBe(true)
  expect(
    layoutOf(false)
      .filter((item) => item.label)
      .every((item) => item.enabled === false),
  ).toBe(true)

  const sent: unknown[] = []
  windows.set(9, { isDestroyed: () => false, webContents: { send: (...args: unknown[]) => sent.push(args) } })
  try {
    open[1]!.click!({}, { id: 9, isDestroyed: () => false } as unknown as Electron.BaseWindow, {})
    open[3]!.click!({}, { id: 9, isDestroyed: () => false } as unknown as Electron.BaseWindow, {})
  } finally {
    windows.delete(9)
  }
  expect(sent).toEqual([
    ['app-menu:command', 'layout.template.apply:mine'],
    ['app-menu:command', 'layout.template.save'],
  ])
})
