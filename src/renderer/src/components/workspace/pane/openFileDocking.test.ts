// @vitest-environment jsdom
import { Model, TabNode, TabSetNode, type IJsonModel, type IJsonTabSetNode } from 'flexlayout-react'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { MESH_CONVERSATION_COMPONENT } from '../../../../../shared/tailnet-mesh'
import type { PaneDock } from '../../../../../shared/workspace'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { registerModel, toggleEditorTab, unregisterModel } from '../../../utils/modelRegistry'
import { openFileSurface } from '../../../utils/openFileSurface'
import { chatTabset, dockOfTabset, paneTabJson, tabsets } from './paneDock'
// Loaded for what it does on load: it tells the registry where a chat's first open file goes.
import './usePaneTabDocking'

// Where a file lands in a chat's layout when it is opened as a person opens
// one, with files set to open in the app: one tab, where open files are docked.

const WS = 'ws-open-file'
const CHATS: IJsonTabSetNode = {
  type: 'tabset',
  id: 'chats',
  children: [{ type: 'tab', id: 'chat', component: 'agent', config: { agentId: 'main' } }],
}
const before = useWorkspaceStore.getState()
let model: Model

function draw(strips: IJsonTabSetNode[] = [CHATS]): void {
  model = Model.fromJson({ global: {}, borders: [], layout: { type: 'row', children: strips } } as IJsonModel)
  registerModel(WS, model)
}
const dockFilesAt = (editor: PaneDock) =>
  useWorkspaceStore.setState({ appSettings: { ...before.appSettings, paneDocks: { editor } } })
const open = (name: string, background = false) =>
  openFileSurface({ workspaceId: WS, path: `/repo/${name}`, name, background })
/** Every strip as its place and the names of its tabs, without the chat's own tab. */
const placed = () =>
  tabsets(model).flatMap((strip) =>
    strip
      .getChildren()
      .filter((tab) => tab.getId() !== 'chat')
      .map((tab) => `${dockOfTabset(model, strip)}: ${(tab as TabNode).getName()}`),
  )

beforeEach(() => {
  useWorkspaceStore.setState({ openFilesInExternalWindow: false })
  draw()
})
afterEach(() => {
  unregisterModel(WS)
  useWorkspaceStore.setState(before, true)
})

test('the first file opened in a chat gets one tab, beside the chat', () => {
  open('a.ts')
  expect(placed()).toEqual(['beside: a.ts'])
  const row = model.getRootRow()!.getChildren()
  expect(row).toHaveLength(2)
  expect(row[0]).toBe(chatTabset(model))
  expect((row[1] as TabSetNode).getWeight() / (row[0] as TabSetNode).getWeight()).toBeCloseTo(0.45 / 0.55)
})

test.each(['left', 'right', 'bottom', 'beside', 'center'] as const)(
  'files docked at %s open there once, and so do a second file and the same one again',
  (dock) => {
    dockFilesAt(dock)
    open('a.ts')
    expect(placed()).toEqual([`${dock}: a.ts`])
    open('b.ts')
    open('a.ts')
    expect(placed()).toEqual([`${dock}: a.ts`, `${dock}: b.ts`])
  },
)

test('the first file joins a tool that already stands beside the chat', () => {
  draw([CHATS, { type: 'tabset', config: { dock: 'beside' }, children: [paneTabJson({ id: 't' }, 'Browser')] }])
  open('a.ts')
  expect(placed()).toEqual(['beside: Browser', 'beside: a.ts'])
})

test('the first file gets one tab beside a chat of a paired machine as well', () => {
  draw([{ ...CHATS, children: [{ type: 'tab', id: 'chat', component: MESH_CONVERSATION_COMPONENT }] }])
  open('a.ts')
  expect(placed()).toEqual(['beside: a.ts'])
})

test('a file opened behind the current tab gets one tab and leaves that one in front', () => {
  dockFilesAt('center')
  open('a.ts', true)
  open('b.ts', true)
  expect(placed()).toEqual(['center: a.ts', 'center: b.ts'])
  expect(chatTabset(model)?.getSelectedNode()?.getId()).toBe('chat')
})

test('the empty editor, which is added without an id too, gets one tab', () => {
  toggleEditorTab(WS, 'Editor')
  expect(placed()).toEqual(['beside: Editor'])
})
