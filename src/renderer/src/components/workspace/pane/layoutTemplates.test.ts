import assert from 'node:assert/strict'
import { beforeEach, test, vi } from 'vitest'
import { Model, RowNode, TabNode, TabSetNode, type IJsonModel } from 'flexlayout-react'

import type {
  ChatLayoutRow,
  WorkspaceId,
  Workspace,
  WorkspacePaneTabKind,
  WorkspacePaneState,
} from '../../../../../shared/workspace'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { windowViewsOf, type SeedRecord } from '../../../utils/windowViews.test-helper'
import { registerLayoutSwap, registerModel, unregisterModel } from '../../../utils/modelRegistry'
import { AGENT_CARD_NODE_ID, agentCardJson, dockOfTabset, paneTabJson, paneTabNodeId } from './paneDock'
import {
  PREBUILT_LAYOUT_TEMPLATES,
  defaultLayoutTemplateName,
  layoutOfTemplate,
  layoutTemplateOfModel,
  type LayoutTemplatePaneTool,
} from './layoutTemplates'
import {
  applyLayoutTemplate,
  applyLayoutTemplateToChat,
  layOutNewChatViews,
  rememberLaunchedLayout,
  startLayingOutNewChatViews,
} from './layoutTemplateActions'
import { pairedRoute } from '../../../studio/environmentStudio'
import { useToastStore } from '../../../store/toastStore'
import { EMPTY_CHAT_VIEW_LAYOUT, type ChatViewKey } from '../../../../../shared/chat-views'

// A chat's layout saved as a template, and a new chat opened on one. These
// layouts are never drawn, so a strip's place is the one it was made for (its
// `dock` config).

/** A new chat's layout, as the solo template makes it: one strip with its chat. */
const NEW_CHAT: IJsonModel = {
  global: { tabEnableClose: true },
  borders: [],
  layout: {
    type: 'row',
    children: [
      { type: 'tabset', weight: 100, children: [{ type: 'tab', id: 'chat', name: 'Atlas', component: 'agent' }] },
    ],
  },
}

/** A chat set up by hand: Files and Git on the left, the summary on the right, two shells along the bottom. */
function arrangedChat(): { model: Model; kinds: Record<string, WorkspacePaneTabKind> } {
  const model = Model.fromJson({
    global: {},
    borders: [],
    layout: {
      type: 'row',
      children: [
        {
          type: 'row',
          weight: 100,
          children: [
            {
              type: 'row',
              weight: 70,
              children: [
                {
                  type: 'tabset',
                  weight: 20,
                  config: { dock: 'left' },
                  selected: 1,
                  children: [paneTabJson({ id: 'f' }, 'Files'), paneTabJson({ id: 'g' }, 'Git')],
                },
                {
                  type: 'tabset',
                  weight: 50,
                  children: [
                    { type: 'tab', id: 'chat', component: 'agent' },
                    { type: 'tab', id: 'file', component: 'file-editor', config: { filePath: '/Users/dev/app/a.ts' } },
                  ],
                },
                {
                  type: 'tabset',
                  weight: 30,
                  config: { dock: 'right' },
                  children: [agentCardJson('Agent'), paneTabJson({ id: 'doc' }, 'Plan')],
                },
              ],
            },
            {
              type: 'tabset',
              weight: 30,
              config: { dock: 'bottom' },
              children: [
                paneTabJson({ id: 't1' }, 'Terminal'),
                paneTabJson({ id: 't2' }, 'Terminal'),
                paneTabJson({ id: 'x' }, 'Diff'),
              ],
            },
          ],
        },
      ],
    },
  } as IJsonModel)
  return { model, kinds: { f: 'files', g: 'git', doc: 'document', t1: 'terminal', t2: 'terminal', x: 'diff' } }
}

const ARRANGED_TEMPLATE: ChatLayoutRow = {
  type: 'row',
  weight: 100,
  children: [
    {
      type: 'row',
      weight: 100,
      children: [
        {
          type: 'row',
          weight: 70,
          children: [
            { type: 'tabset', weight: 20, dock: 'left', tools: ['files', 'git'], selected: 1 },
            { type: 'tabset', weight: 50, chats: true, tools: [] },
            { type: 'tabset', weight: 30, dock: 'right', tools: ['agent'] },
          ],
        },
        { type: 'tabset', weight: 30, dock: 'bottom', tools: ['terminal', 'terminal'] },
      ],
    },
  ],
}

/** Opens tools as the store would, with ids in order, and remembers what it opened. */
function opener() {
  const opened: { id: string; kind: LayoutTemplatePaneTool }[] = []
  const open = (kind: LayoutTemplatePaneTool) => {
    const id = `${kind}-${opened.length + 1}`
    opened.push({ id, kind })
    return { id, name: kind }
  }
  return { opened, open, kindOf: (id: string) => opened.find((tool) => tool.id === id)?.kind }
}

function stripOf(model: Model, nodeId: string): TabSetNode {
  const node = model.getNodeById(nodeId)
  assert.ok(node instanceof TabNode, `${nodeId} is in the layout`)
  const parent = node.getParent()
  assert.ok(parent instanceof TabSetNode)
  return parent
}

test('a layout saved as a template keeps its strips, their sizes and places, and its tools by kind', () => {
  const { model, kinds } = arrangedChat()
  // The open file, the Document and the Diff cannot open fresh, so they are
  // not in it; the strip that only had the Document keeps the summary. The
  // chats' strip, which had the open file, is where open files go.
  const expected = structuredClone(ARRANGED_TEMPLATE)
  const middle = (expected.children[0] as ChatLayoutRow).children[0] as ChatLayoutRow
  middle.children[1] = { ...middle.children[1], editor: true } as ChatLayoutRow['children'][number]
  assert.deepEqual(
    layoutTemplateOfModel(model, (id) => kinds[id]),
    expected,
  )
})

test("a template keeps where a chat's open files are, in a strip of their own, and puts a chat's open files there", () => {
  const model = Model.fromJson({
    global: {},
    borders: [],
    layout: {
      type: 'row',
      children: [
        { type: 'tabset', weight: 60, children: [{ type: 'tab', id: 'chat', component: 'agent' }] },
        {
          type: 'tabset',
          weight: 40,
          config: { dock: 'beside' },
          children: [
            { type: 'tab', id: 'file', component: 'file-editor', config: { filePath: '/Users/dev/app/a.ts' } },
          ],
        },
      ],
    },
  })
  const template = layoutTemplateOfModel(model, () => undefined)
  assert.deepEqual(template, {
    type: 'row',
    weight: 100,
    children: [
      { type: 'tabset', weight: 60, chats: true, tools: [] },
      { type: 'tabset', weight: 40, dock: 'beside', editor: true, tools: [] },
    ],
  })
  const file = { type: 'tab' as const, id: 'other', component: 'file-editor' }
  const placed = layoutOfTemplate(NEW_CHAT, template, opener().open, 'Agent', [file])
  assert.equal(placed.openFilesPlaced, true)
  const laidOut = Model.fromJson(placed.model)
  assert.notEqual(stripOf(laidOut, 'other'), stripOf(laidOut, 'chat'))
  assert.equal(dockOfTabset(laidOut, stripOf(laidOut, 'other')), 'beside')
  // With no open files, the strip that holds them is not made.
  const bare = Model.fromJson(layoutOfTemplate(NEW_CHAT, template, opener().open, 'Agent').model)
  let strips = 0
  bare.visitNodes((node) => {
    if (node instanceof TabSetNode) strips += 1
  })
  assert.equal(strips, 1)
})

test('a template opens a fresh tool of each kind in its place, beside the new chat', () => {
  const { opened, open, kindOf } = opener()
  const { model: json, agentCard } = layoutOfTemplate(NEW_CHAT, ARRANGED_TEMPLATE, open, 'Agent')
  assert.equal(agentCard, true, 'the summary is shown')
  assert.deepEqual(
    opened.map((tool) => tool.kind),
    ['files', 'git', 'terminal', 'terminal'],
  )
  assert.deepEqual(json.global, NEW_CHAT.global, "the chat's own settings stay")

  const model = Model.fromJson(json)
  const chats = stripOf(model, 'chat')
  assert.equal(chats.getSelectedNode()?.getId(), 'chat', 'the chat is in front of its strip')
  assert.equal(chats.getWeight(), 50)
  assert.equal(model.getActiveTabset(), chats)

  const left = stripOf(model, paneTabNodeId('files-1'))
  assert.equal(stripOf(model, paneTabNodeId('git-2')), left, 'Files and Git share their strip')
  assert.equal(dockOfTabset(model, left), 'left')
  assert.equal(left.getWeight(), 20)
  assert.equal(left.getSelectedNode()?.getId(), paneTabNodeId('git-2'), 'Git is in front, as it was')
  assert.equal((left.getParent() as RowNode).getChildren()[0], left, 'at the left of the chats')

  const right = stripOf(model, AGENT_CARD_NODE_ID)
  assert.equal(dockOfTabset(model, right), 'right')
  assert.equal(right.getWeight(), 30)

  const bottom = stripOf(model, paneTabNodeId('terminal-3'))
  assert.equal(stripOf(model, paneTabNodeId('terminal-4')), bottom)
  assert.equal(dockOfTabset(model, bottom), 'bottom')
  assert.equal(bottom.getWeight(), 30)
  assert.equal((bottom.getParent() as RowNode).getChildren().at(-1), bottom, 'under everything')

  // And it reads back as the template it was made from.
  assert.deepEqual(layoutTemplateOfModel(model, kindOf), ARRANGED_TEMPLATE)
})

test('a tool that does not open is left out, and its strip with it', () => {
  const { model: json } = layoutOfTemplate(
    NEW_CHAT,
    PREBUILT_LAYOUT_TEMPLATES.find((template) => template.id === 'files-browser-terminal')!.layout,
    (kind) => (kind === 'browser' ? null : { id: kind, name: kind }),
    'Agent',
  )
  const model = Model.fromJson(json)
  const strips: TabSetNode[] = []
  model.visitNodes((node) => {
    if (node instanceof TabSetNode) strips.push(node)
  })
  assert.equal(strips.length, 3, 'Files, the chat and the terminal')
})

test('Files, browser and terminal opens Files at the left, a browser beside the chat and a terminal under all of it', () => {
  const template = PREBUILT_LAYOUT_TEMPLATES.find((candidate) => candidate.id === 'files-browser-terminal')!
  const { open } = opener()
  const { model: json, agentCard } = layoutOfTemplate(NEW_CHAT, template.layout, open, 'Agent')
  assert.equal(agentCard, false)
  const model = Model.fromJson(json)
  const chats = stripOf(model, 'chat')
  const files = stripOf(model, paneTabNodeId('files-1'))
  const browser = stripOf(model, paneTabNodeId('browser-2'))
  const terminal = stripOf(model, paneTabNodeId('terminal-3'))
  const row = chats.getParent() as RowNode
  assert.deepEqual(row.getChildren(), [files, chats, browser], 'Files, the chat, then the browser, side by side')
  assert.deepEqual(
    [files, chats, browser].map((strip) => strip.getWeight()),
    [20, 44, 36],
  )
  const column = terminal.getParent() as RowNode
  assert.deepEqual(column.getChildren(), [row, terminal], 'the terminal runs under the row')
  assert.deepEqual([row.getWeight(), terminal.getWeight()], [70, 30])
  assert.deepEqual(
    [files, browser, terminal].map((strip) => dockOfTabset(model, strip)),
    ['left', 'beside', 'bottom'],
  )
})

test('a new template is named for its tools, past the names that are taken', () => {
  assert.equal(defaultLayoutTemplateName(ARRANGED_TEMPLATE, []), 'Files, Git, agent summary and terminal')
  const filesAndTerminal = PREBUILT_LAYOUT_TEMPLATES.find((template) => template.id === 'files-terminal')!
  assert.equal(
    defaultLayoutTemplateName(filesAndTerminal.layout, ['Files and terminal', 'files and terminal 2']),
    'Files and terminal 3',
  )
  assert.equal(defaultLayoutTemplateName(PREBUILT_LAYOUT_TEMPLATES[0]!.layout, []), 'Conversation only')
})

const WS: WorkspaceId = 'ws-layout-template'

async function seedNewChat(): Promise<void> {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  useWorkspaceStore.setState({
    ...windowViewsOf([
      {
        id: WS,
        name: 'Chat 1',
        folderPath: '/Users/dev/app',
        agents: {},
        layoutModel: NEW_CHAT,
        paneState: { open: false, activeTabId: null, tabs: [] } satisfies WorkspacePaneState,
      } as unknown as Workspace,
    ] as SeedRecord[]),
  })
}

test('a new chat opened on Files and terminal has a fresh Files and a new shell, in their places', async () => {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  await seedNewChat()
  assert.equal(applyLayoutTemplate(WS, 'files-terminal'), true)
  const view = chatViewOfWorkspace(useWorkspaceStore.getState(), WS)!
  const tabs = view.paneState!.tabs
  assert.deepEqual(
    tabs.map((tab) => tab.kind),
    ['files', 'terminal'],
  )
  assert.ok(tabs[1]!.terminalId, 'the terminal has a shell of its own')
  assert.equal(view.paneState!.open, false, 'the summary is not in this template')
  const model = Model.fromJson(view.layoutModel)
  assert.equal(dockOfTabset(model, stripOf(model, paneTabNodeId(tabs[0]!.id))), 'left')
  assert.equal(dockOfTabset(model, stripOf(model, paneTabNodeId(tabs[1]!.id))), 'bottom')
  assert.equal(stripOf(model, 'chat').getSelectedNode()?.getId(), 'chat')
})

test('Conversation only, and a chat whose layout is drawn already, are left as they are', async () => {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  await seedNewChat()
  assert.equal(applyLayoutTemplate(WS, 'conversation-only'), false)
  registerModel(WS, Model.fromJson(NEW_CHAT))
  try {
    assert.equal(applyLayoutTemplate(WS, 'files-left'), false)
  } finally {
    unregisterModel(WS)
  }
  const view = chatViewOfWorkspace(useWorkspaceStore.getState(), WS)!
  assert.deepEqual(view.paneState!.tabs, [])
  assert.deepEqual(view.layoutModel, NEW_CHAT)
})

test("a paired desktop's new chat is laid out as its view arrives, its Files asked of that desktop", async () => {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  useWorkspaceStore.setState({ ...windowViewsOf([] as SeedRecord[]) })
  const stop = startLayingOutNewChatViews()
  try {
    const route = pairedRoute('pairing-1')
    const template = PREBUILT_LAYOUT_TEMPLATES.find((candidate) => candidate.id === 'files-browser-terminal')!
    rememberLaunchedLayout(
      { route, chatId: 'chat-far' },
      { agentId: 'agent-far', name: 'Fix the build' },
      template.layout,
    )
    // The registry brings the chat's view empty and not laid out yet, as it
    // does a chat opened by its address, into this window.
    const key = `${route}|chat-far` as ChatViewKey
    useWorkspaceStore.setState((state) => ({
      chatViews: [
        ...state.chatViews,
        {
          key,
          route,
          chatId: 'chat-far',
          environmentId: null,
          layoutModel: EMPTY_CHAT_VIEW_LAYOUT,
          layoutEditedAt: 0,
          editorState: { openFiles: [], activeFilePath: null },
        },
      ],
      workspaceWindows: state.workspaceWindows.map((windowState) => ({
        ...windowState,
        chats: [...windowState.chats, key],
      })),
    }))
    const view = useWorkspaceStore.getState().chatViews.find((each) => each.key === key)!
    // A paired desktop's Files, browser and shell all open: its Files and its shell are asked of that desktop.
    assert.deepEqual(
      view.paneState?.tabs.map((tab) => tab.kind),
      ['files', 'browser', 'terminal'],
    )
    assert.notEqual(view.layoutEditedAt, 0, 'the layout it wrote says it is laid out')
    const model = Model.fromJson(view.layoutModel)
    let chat: TabNode | null = null
    model.visitNodes((node) => {
      if (node instanceof TabNode && node.getComponent() === 'agent') chat = node
    })
    assert.ok(chat, "the chat's own tab is in the layout")
    const chats = (chat as TabNode).getParent() as TabSetNode
    const files = stripOf(model, paneTabNodeId(view.paneState!.tabs[0]!.id))
    const browser = stripOf(model, paneTabNodeId(view.paneState!.tabs[1]!.id))
    assert.deepEqual(
      (chats.getParent() as RowNode).getChildren(),
      [files, chats, browser],
      'Files, the chat, the browser',
    )
    assert.equal(dockOfTabset(model, stripOf(model, paneTabNodeId(view.paneState!.tabs[2]!.id))), 'bottom')
    // A second arrival of the same view changes nothing: it is laid out once.
    const laidOut = view.layoutModel
    useWorkspaceStore.setState((state) => ({ chatViews: [...state.chatViews] }))
    assert.equal(useWorkspaceStore.getState().chatViews.find((each) => each.key === key)!.layoutModel, laidOut)
  } finally {
    stop()
  }
})

test("a scheduled run's chat on this computer is laid out once, before it is drawn, and a chat with no layout is left as it is", async () => {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  const template = PREBUILT_LAYOUT_TEMPLATES.find((candidate) => candidate.id === 'files-terminal')!
  const seeded = windowViewsOf([
    { id: 'ws-run', name: 'Nightly check', agents: {}, layoutModel: NEW_CHAT, openLayout: template.layout },
    { id: 'ws-old', name: 'Old chat', agents: {}, layoutModel: NEW_CHAT },
    { id: 'ws-drawn', name: 'Drawn run', agents: {}, layoutModel: NEW_CHAT, openLayout: template.layout },
  ] as SeedRecord[])
  // Main makes each of these views before any window has laid it out (stamp 0).
  useWorkspaceStore.setState({
    ...seeded,
    chatViews: seeded.chatViews.map((view) => ({ ...view, layoutEditedAt: 0 })),
  })
  // One is drawn already: too late to lay it out.
  registerModel('ws-drawn', Model.fromJson(NEW_CHAT))
  const stop = startLayingOutNewChatViews()
  try {
    const run = chatViewOfWorkspace(useWorkspaceStore.getState(), 'ws-run')!
    assert.deepEqual(
      run.paneState?.tabs.map((tab) => tab.kind),
      ['files', 'terminal'],
    )
    assert.notEqual(run.layoutEditedAt, 0, 'the layout it wrote marks it laid out, so it is laid out once')
    const old = chatViewOfWorkspace(useWorkspaceStore.getState(), 'ws-old')!
    assert.equal(old.paneState, undefined, 'a chat with no layout to open with is left as it was')
    assert.deepEqual(old.layoutModel, NEW_CHAT)
    assert.deepEqual(chatViewOfWorkspace(useWorkspaceStore.getState(), 'ws-drawn')!.layoutModel, NEW_CHAT)
    // Laid out once: a later pass, as on the next store change, opens nothing more.
    layOutNewChatViews()
    assert.equal(chatViewOfWorkspace(useWorkspaceStore.getState(), 'ws-run')!.paneState?.tabs.length, 2)
  } finally {
    stop()
    unregisterModel('ws-drawn')
  }
})

// ── A template applied to an open chat ─────────────────────────────────────

const OPEN_CHAT: WorkspaceId = 'ws-open-chat'
const OPEN_FILE = '/Users/dev/app/a.ts'

// Saving a file writes it through the chat's machine, which these tests have none of.
const saveOpenEditorFile = vi.hoisted(() => vi.fn())
vi.mock('../../../utils/editorFileSave', () => ({ saveOpenEditorFile }))
beforeEach(() => {
  saveOpenEditorFile.mockReset()
  saveOpenEditorFile.mockResolvedValue({ kind: 'saved', content: 'edited' })
})

/** The arranged chat above, drawn, with its tools in the store and its file open, edited when `dirty`. */
async function seedOpenChat(dirty = false): Promise<{ swapped: () => IJsonModel | null; stop: () => void }> {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  const { model } = arrangedChat()
  useWorkspaceStore.setState({
    ...windowViewsOf([
      {
        id: OPEN_CHAT,
        name: 'Chat 2',
        folderPath: '/Users/dev/app',
        agents: {},
        layoutModel: model.toJson(),
        editorState: {
          openFiles: [{ path: OPEN_FILE, name: 'a.ts', content: 'edited', isDirty: dirty }],
          activeFilePath: OPEN_FILE,
        },
        paneState: {
          open: true,
          activeTabId: 'f',
          tabs: [
            { id: 'f', kind: 'files' },
            { id: 'g', kind: 'git' },
            { id: 'doc', kind: 'document', document: { path: '/Users/dev/app/plan.md' } },
            { id: 't1', kind: 'terminal', terminalId: 'p1', title: 'npm run dev' },
            { id: 't2', kind: 'terminal', terminalId: 'p2' },
            { id: 'x', kind: 'diff' },
          ],
        } satisfies WorkspacePaneState,
      } as unknown as Workspace,
    ] as SeedRecord[]),
  })
  registerModel(OPEN_CHAT, model)
  let swapped: IJsonModel | null = null
  const unswap = registerLayoutSwap(OPEN_CHAT, (layout) => {
    swapped = layout
  })
  return {
    swapped: () => swapped,
    stop: () => {
      unswap()
      unregisterModel(OPEN_CHAT)
    },
  }
}

test('a template applied to an open chat keeps the tools that it has, with their shells, and closes the rest', async () => {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  const seeded = await seedOpenChat()
  try {
    assert.equal(await applyLayoutTemplateToChat(OPEN_CHAT, 'files-terminal', null), true)
    const pane = chatViewOfWorkspace(useWorkspaceStore.getState(), OPEN_CHAT)!.paneState!
    assert.deepEqual(
      pane.tabs.map((tab) => tab.id),
      ['f', 'doc', 't1'],
      'Files and the first terminal are kept, a Document stays, and Git, the other terminal and the Diff close',
    )
    assert.equal(pane.tabs.find((tab) => tab.id === 't1')?.terminalId, 'p1', 'the same shell, with its process')
    assert.equal(pane.open, false, 'the summary is not in this template')
    const model = Model.fromJson(seeded.swapped()!)
    assert.equal(dockOfTabset(model, stripOf(model, paneTabNodeId('f'))), 'left')
    assert.equal(dockOfTabset(model, stripOf(model, paneTabNodeId('t1'))), 'bottom')
    assert.equal(stripOf(model, 'chat').getSelectedNode()?.getId(), 'chat', 'the chat stays in front')
    assert.notEqual(stripOf(model, 'file'), stripOf(model, 'chat'), 'the open file moves to its place beside the chat')
    assert.equal(dockOfTabset(model, stripOf(model, 'file')), 'beside')
    assert.equal(chatViewOfWorkspace(useWorkspaceStore.getState(), OPEN_CHAT)!.editorState.openFiles.length, 1)
    assert.equal(model.getNodeById(AGENT_CARD_NODE_ID), undefined)
    assert.equal(model.getNodeById(paneTabNodeId('g')), undefined)
  } finally {
    seeded.stop()
  }
})

test('Conversation only leaves the chat alone and closes its open files, and the summary follows a template that has it', async () => {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  const seeded = await seedOpenChat()
  try {
    assert.equal(await applyLayoutTemplateToChat(OPEN_CHAT, 'conversation-only', null), true)
    const view = chatViewOfWorkspace(useWorkspaceStore.getState(), OPEN_CHAT)!
    assert.deepEqual(
      view.paneState!.tabs.map((tab) => tab.id),
      ['doc'],
    )
    const model = Model.fromJson(seeded.swapped()!)
    assert.ok(model.getNodeById('chat'))
    assert.equal(model.getNodeById('file'), undefined, 'the template has no place for open files')
    assert.deepEqual(view.editorState.openFiles, [], 'the file is closed, as closing its tab does')
    assert.equal(saveOpenEditorFile.mock.calls.length, 0, 'a file with no unsaved edits is not written')
    assert.equal(model.getNodeById(paneTabNodeId('t1')), undefined)
  } finally {
    seeded.stop()
  }
  const again = await seedOpenChat()
  try {
    const withSummary: ChatLayoutRow = {
      type: 'row',
      children: [
        { type: 'tabset', chats: true, tools: [] },
        { type: 'tabset', dock: 'right', tools: ['agent'] },
      ],
    }
    useWorkspaceStore.getState().addLayoutTemplate({ id: 'summary', name: 'Summary', layout: withSummary })
    assert.equal(await applyLayoutTemplateToChat(OPEN_CHAT, 'summary', null), true)
    assert.equal(chatViewOfWorkspace(useWorkspaceStore.getState(), OPEN_CHAT)!.paneState!.open, true)
    assert.ok(Model.fromJson(again.swapped()!).getNodeById(AGENT_CARD_NODE_ID))
  } finally {
    again.stop()
  }
})

test('a file with unsaved edits is saved before a template closes it', async () => {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  const seeded = await seedOpenChat(true)
  try {
    assert.equal(await applyLayoutTemplateToChat(OPEN_CHAT, 'conversation-only', null), true)
    assert.deepEqual(
      saveOpenEditorFile.mock.calls.map(([workspaceId, file]) => [workspaceId, (file as { path: string }).path]),
      [[OPEN_CHAT, OPEN_FILE]],
    )
    assert.deepEqual(chatViewOfWorkspace(useWorkspaceStore.getState(), OPEN_CHAT)!.editorState.openFiles, [])
    assert.equal(Model.fromJson(seeded.swapped()!).getNodeById('file'), undefined)
  } finally {
    seeded.stop()
  }
})

test('a file that is not saved leaves the layout as it was, and says so', async () => {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  saveOpenEditorFile.mockResolvedValue({ kind: 'refused', message: 'The formatter failed.' })
  useToastStore.setState({ toasts: [] })
  const seeded = await seedOpenChat(true)
  try {
    assert.equal(await applyLayoutTemplateToChat(OPEN_CHAT, 'conversation-only', null), false)
    assert.equal(seeded.swapped(), null, 'the layout is not swapped')
    const view = chatViewOfWorkspace(useWorkspaceStore.getState(), OPEN_CHAT)!
    assert.equal(view.paneState!.tabs.length, 6, 'no tool is closed')
    assert.equal(view.paneState!.open, true)
    assert.equal(view.editorState.openFiles[0]?.isDirty, true, 'the file stays open with its edits')
    assert.deepEqual(
      useToastStore.getState().toasts.map((toast) => toast.description),
      ['The formatter failed.'],
    )
  } finally {
    seeded.stop()
  }
})
