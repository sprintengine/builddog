// @vitest-environment jsdom
import { act, useLayoutEffect, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Actions, DockLocation, Model, TabNode, TabSetNode, type IJsonModel } from 'flexlayout-react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { WorkspacePaneState } from '../../../../../shared/workspace'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import {
  focusOrAddFileTab,
  focusOrAddGitConflictTab,
  registerModel,
  unregisterModel,
} from '../../../utils/modelRegistry'
import { windowViewsOf, type SeedRecord } from '../../../utils/windowViews.test-helper'
import { usePublishWindowProjects, type WindowProject } from '../../projects/projectsModel'
import { BandPanelToggle } from '../BandPanelToggle'
import { openSubagentList } from '../../panels/agentChat/subagentViewStack'
import { dockOfTabset, paneTabIdOfNode, paneTabNodes, tabsets } from './paneDock'
import { partializeWorkspacePaneState } from '../../../store/slices/workspacePaneSlice'
import { isSideStrip, readChatSide, resetChatSides } from './chatSide'
import { usePaneTabDocking } from './usePaneTabDocking'
import { useChatSideLayout, type SideState } from './useChatSideLayout'

// The right side of a chat, a project's and any other: what stands in it, how the band's button
// hides and shows it, and what a narrow window does with it.

const WS = 'ws-side'
const LAYOUT: IJsonModel = {
  global: {},
  borders: [],
  layout: {
    type: 'row',
    children: [
      {
        type: 'tabset',
        id: 'chats',
        children: [{ type: 'tab', id: 'main', component: 'agent', config: { agentId: 'main' } }],
      },
    ],
  },
}
const LISTED = [{ chatId: WS, route: WINDOW_STUDIO_ROUTE, id: 'p', name: 'Storefront' } as WindowProject]
const NONE: WindowProject[] = []

let width = 1400
let measure: Array<() => void> = []
let root: Root
let host: HTMLElement
let model: Model
let state: SideState = null

function Layout() {
  const ref = useRef<HTMLDivElement>(null)
  state = useChatSideLayout(WS, model, ref)
  const changed = usePaneTabDocking(WS, model)
  useLayoutEffect(() => {
    const heard = (action: Actions) => changed(model, action as never)
    model.addChangeListener(heard as never)
    return () => model.removeChangeListener(heard as never)
  }, [changed])
  return <div ref={ref} />
}
function Window({ projects }: { projects: readonly WindowProject[] }) {
  usePublishWindowProjects(projects)
  return (
    <>
      <Layout />
      <BandPanelToggle activeWorkspaceId={WS} />
    </>
  )
}

const pane = () => chatViewOfWorkspace(useWorkspaceStore.getState(), WS)?.paneState
function draw(
  paneState?: WorkspacePaneState,
  projects: readonly WindowProject[] = LISTED,
  layout: IJsonModel = LAYOUT,
) {
  useWorkspaceStore.setState({
    ...windowViewsOf([
      { id: WS, name: 'storefront', folderPath: null, agents: {}, ...(paneState ? { paneState } : {}) },
    ] as unknown as SeedRecord[]),
  })
  model = Model.fromJson(layout)
  registerModel(WS, model)
  root = createRoot(host)
  act(() => root.render(<Window projects={projects} />))
}
const button = () => host.querySelector<HTMLElement>('[data-pane-switch]')!
const press = () => act(() => button().click())
/** The kinds of the tools in the right side, in the order of their strip. */
const inSide = () =>
  [...paneTabNodes(model).values()]
    .filter((node) => isSideStrip(model, node.getParent() as TabSetNode))
    .map((node) => pane()!.tabs.find((tab) => tab.id === paneTabIdOfNode(node))!.kind)
const front = () => {
  const work = [...paneTabNodes(model).values()].find((node) => isSideStrip(model, node.getParent() as TabSetNode))
  const selected = (work?.getParent() as TabSetNode | undefined)?.getSelectedNode()
  return selected instanceof TabNode ? selected.getName() : null
}
const store = () => useWorkspaceStore.getState()

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.assign(window, { api: { ...window.api, platform: 'darwin' } })
  width = 1400
  measure = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        measure.push(callback)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, width, 800))
  host = document.body.appendChild(document.createElement('div'))
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  unregisterModel(WS)
  resetChatSides()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const resize = (to: number) =>
  act(() => {
    width = to
    for (const each of measure) each()
  })

test('a project’s chat opens with its side shown, and any other chat with it hidden', () => {
  draw()
  expect(inSide()).toEqual(['work'])
  expect(readChatSide(WS)).toEqual({ shown: true, narrow: false })
  act(() => root.unmount())
  resetChatSides()
  draw(undefined, NONE)
  expect(inSide()).toEqual(['work'])
  expect(readChatSide(WS)).toEqual({ shown: false, narrow: false })
  press()
  expect(state).toBeNull()
  expect(front()).toBe('Work')
  press()
  expect(state).toBe('hidden')
})

test('an ordinary chat shows its side when something is opened in it', () => {
  draw(undefined, NONE)
  act(() => void store().openPaneTab(WS, { kind: 'browser', activate: false }))
  expect(state).toBe('hidden')
  act(() => void store().openPaneTab(WS, { kind: 'browser' }))
  expect(state).toBeNull()
  expect(front()).not.toBe('Work')
})

test('an ordinary chat from before it had a side keeps the tools that it had in view, with the Work tab behind them', () => {
  const [chats] = LAYOUT.layout.children!
  const page = { type: 'tab', id: 'pane-b', component: 'pane-tab', config: { paneTabId: 'b' } }
  const layout = {
    ...LAYOUT,
    layout: { type: 'row', children: [chats, { type: 'tabset', id: 'tools', children: [page] }] },
  } as IJsonModel
  draw({ open: false, activeTabId: 'b', tabs: [{ id: 'b', kind: 'browser' }] }, NONE, layout)
  expect(inSide()).toEqual(['work', 'browser'])
  expect(front()).not.toBe('Work')
  expect(state).toBeNull()
  act(() => store().closePaneTab(WS, pane()!.tabs.find((tab) => tab.kind === 'work')!.id))
  // What is saved says that it was given, so a restart does not bring it back.
  expect(partializeWorkspacePaneState(pane())).toMatchObject({ sideSeeded: true, open: true })
})

test('a project from before the tab was there gets it once, beside the tools that it has', () => {
  draw({ open: false, activeTabId: 'b', tabs: [{ id: 'b', kind: 'browser' }] })
  expect(inSide()).toEqual(['browser', 'work'])
  expect(front()).toBe('Work')
  act(() => store().closePaneTab(WS, pane()!.tabs.find((tab) => tab.kind === 'work')!.id))
  expect(inSide()).toEqual(['browser'])
  // What is saved says that it was given, so a restart does not bring it back.
  expect(partializeWorkspacePaneState(pane())).toMatchObject({ workSeeded: true, open: true })
})

test('the button hides the whole side and brings it back as it was', () => {
  draw()
  act(() => void store().openPaneTab(WS, { kind: 'files' }))
  expect(inSide()).toEqual(['work', 'files'])
  expect(button().getAttribute('aria-label')).toBe('Hide the right side')
  press()
  expect(state).toBe('hidden')
  expect(button().getAttribute('aria-label')).toBe('Show the right side')
  expect(button().getAttribute('aria-pressed')).toBe('false')
  expect(inSide()).toEqual(['work', 'files'])
  press()
  expect(state).toBeNull()
  expect(front()).toBe('Files')
})

test('with every tab of the side closed, the button brings back the Work tab', () => {
  draw()
  act(() => store().closePaneTab(WS, pane()!.tabs[0]!.id))
  expect(readChatSide(WS)?.shown).toBe(false)
  press()
  expect(inSide()).toEqual(['work'])
  expect(readChatSide(WS)?.shown).toBe(true)
})

test('what comes forward in a hidden side shows it, and what opens behind does not', () => {
  draw()
  press()
  act(() => void store().openPaneTab(WS, { kind: 'browser', activate: false }))
  expect(state).toBe('hidden')
  act(() => openSubagentList(WS))
  expect(state).toBeNull()
  expect(front()).toBe('Work')
})

/** The names of the tabs in front in the strips of the right side. */
const fronts = () =>
  tabsets(model)
    .filter((strip) => isSideStrip(model, strip))
    .map((strip) => (strip.getSelectedNode() as TabNode).getName())

test.each([1400, 700])('a file opened in front in a hidden side of a %i pixel window shows it at once', (at) => {
  width = at
  draw()
  if (at === 1400) press()
  expect(state).toBe('hidden')
  // Its tab is added without an id, as every tab may be.
  act(() => void focusOrAddFileTab(WS, '/repo/behind.ts', 'behind.ts', { select: false }))
  expect(state).toBe('hidden')
  act(() => void focusOrAddFileTab(WS, '/repo/a.ts', 'a.ts'))
  expect(state).toBe(at === 1400 ? null : 'over')
  expect(fronts()).toContain('a.ts')
})

describe.each([1400, 700])('at the left or the bottom of a %i pixel window with a hidden side', (at) => {
  const before = useWorkspaceStore.getState().appSettings
  afterEach(() => useWorkspaceStore.setState({ appSettings: before }))
  const drawHidden = (paneDocks: typeof before.paneDocks) => {
    useWorkspaceStore.setState({ appSettings: { ...before, paneDocks } })
    width = at
    draw()
    if (at === 1400) press()
    expect(state).toBe('hidden')
  }
  /** The strip that holds the tab of this name, and whether it would be hidden with the side. */
  const stripOf = (name: string) => {
    const strip = tabsets(model).find((each) => each.getChildren().some((tab) => (tab as TabNode).getName() === name))!
    return { dock: dockOfTabset(model, strip), hidden: isSideStrip(model, strip) }
  }

  test.each(['left', 'bottom'] as const)('the first file at the %s is seen, and the side stays hidden', (editor) => {
    drawHidden({ editor })
    act(() => void focusOrAddFileTab(WS, '/repo/a.ts', 'a.ts'))
    expect(state).toBe('hidden')
    expect(stripOf('a.ts')).toEqual({ dock: editor, hidden: false })
  })

  test.each(['left', 'bottom'] as const)('so is one opened in the background at the %s', (editor) => {
    drawHidden({ editor })
    act(() => void focusOrAddFileTab(WS, '/repo/a.ts', 'a.ts', { select: false }))
    expect(state).toBe('hidden')
    expect(stripOf('a.ts')).toEqual({ dock: editor, hidden: false })
  })

  test.each(['left', 'bottom'] as const)('so is a tool at the %s', (files) => {
    drawHidden({ files })
    act(() => void store().openPaneTab(WS, { kind: 'files' }))
    expect(state).toBe('hidden')
    expect(stripOf('Files')).toEqual({ dock: files, hidden: false })
  })

  test('a file at the right brings the side back', () => {
    drawHidden({ editor: 'right' })
    act(() => void focusOrAddFileTab(WS, '/repo/a.ts', 'a.ts'))
    expect(state).toBe(at === 1400 ? null : 'over')
    expect(stripOf('a.ts')).toEqual({ dock: 'right', hidden: true })
  })
})

test('the first file, a git conflict and any other tab added in front show a hidden side', () => {
  draw()
  press()
  act(() => void focusOrAddFileTab(WS, '/repo/a.ts', 'a.ts'))
  expect(state).toBeNull()
  expect(fronts()).toContain('a.ts')
  press()
  act(() => void focusOrAddGitConflictTab(WS, '/repo', 'b.ts', 'b.ts'))
  expect(state).toBeNull()
  press()
  const strip = [...paneTabNodes(model).values()][0]!.getParent()!.getId()
  const json = { type: 'tab', name: 'c', component: 'x' }
  act(() => void model.doAction(Actions.addTab(json, strip, DockLocation.CENTER, -1, false)))
  expect(state).toBe('hidden')
  act(() => void model.doAction(Actions.addTab(json, strip, DockLocation.CENTER, -1, true)))
  expect(state).toBeNull()
})

test('a narrow window opens on the chat, and the side takes its place only when it is asked for', () => {
  width = 700
  draw()
  expect(state).toBe('hidden')
  // Kept for when there is room.
  expect(pane()?.open).toBe(true)
  press()
  expect(state).toBe('over')
  press()
  expect(state).toBe('hidden')
  press()
  // The chat coming forward has its place back.
  act(() => void model.doAction(Actions.selectTab('main')))
  expect(state).toBe('hidden')
  resize(1400)
  expect(state).toBeNull()
})
