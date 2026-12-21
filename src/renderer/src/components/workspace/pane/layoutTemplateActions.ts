import { nanoid } from 'nanoid'

import { useWorkspaceStore } from '../../../store/workspaceStore'
import {
  chatViewOfWorkspace,
  layerIdOfChatView,
  workspaceOfChatView,
  type WindowChatView,
} from '../../../store/windowChatViews'
import { getCurrentWorkspaceWindowIdForSlice } from '../../../store/slices/workspacesSlice'
import { onFollowedEnvironmentChats } from '../../../studio/environmentChats'
import { listedAgentsOfChat, listedOpenLayoutOfChat } from '../otherMachines/listedChatAgents'
import { normalizeLayoutTemplateName } from '../../../../../shared/layout-templates'
import { showToast } from '../../../store/toastStore'
import { saveOpenEditorFile, type EditorFileSave } from '../../../utils/editorFileSave'
import { leaveExtensionEditor } from '../../../modules/extension-editors'
import { overwriteOnDiskConfirmation } from '../../panels/editor/EditorDiskNotice'
import { getModel, layoutSeededFromAgents, swapLayout } from '../../../utils/modelRegistry'
import { paneChatOfView, paneReachOf } from '../../panels/agentChat/paneChat'
import type { PromptDialogOptions } from '../../ui/ConfirmDialog'
import type { ChatLayoutRow, WorkspaceId, WorkspacePaneTab } from '../../../../../shared/workspace'
import { TabNode, type IJsonModel } from 'flexlayout-react'
import { copy } from '../../../../../shared/copy'
import {
  defaultLayoutTemplateName,
  layoutOfTemplate,
  layoutTemplateById,
  layoutTemplateChoices,
  layoutTemplateOfModel,
  openChatLayoutOfTemplate,
  openLayoutOfTemplate,
  templatePaneTools,
  templatePlacesOpenFiles,
  type LayoutTemplatePaneTool,
} from './layoutTemplates'
import { closePaneTabAndItsTerminal } from './paneTerminals'
import { bringBackPaneTab } from './popout/panePopOutHost'
import { paneTabLabel } from './paneTabItem'

// Layout templates against the store: a new chat opened on one, and a chat's
// layout saved as one. The arrangement itself is `layoutTemplates.ts`.

/**
 * Lays the chat `workspaceId` out on `layout`: a fresh tool of each kind that
 * it names, through the store's own open, with its tab where the layout puts
 * it, and the agent's summary shown when the layout has it. A tool that the
 * chat's machine cannot open beside it is left out (`paneReachOf`): a chat on
 * a machine that a paired desktop carries this window to has no Files, Git or
 * terminal here. `base` is the layout that the
 * chat's tabs are in, when it is not the view's own (a view that arrived
 * empty, seeded with the chat's agents).
 *
 * Only before the chat's layout is drawn: a layout is built from the store
 * once, when it is drawn (`WorkspaceLayout`), and takes nothing written there
 * later. Answers whether the layout was applied.
 */
function applyChatLayout(workspaceId: WorkspaceId, layout: ChatLayoutRow, base?: IJsonModel): boolean {
  const store = useWorkspaceStore.getState()
  if (getModel(workspaceId)) return false
  const view = chatViewOfWorkspace(store, workspaceId)
  if (!view?.layoutModel) return false
  const { model, agentCard } = layoutOfTemplate(
    base ?? view.layoutModel,
    layout,
    toolOpener(workspaceId, view),
    copy.workspace.pane.paneDock.agent,
  )
  if (agentCard) store.setPaneOpen(workspaceId, true)
  store.updateLayout(workspaceId, model)
  return true
}

/**
 * Opens a fresh tool of a kind for the chat `workspaceId`, behind what is in
 * front, and answers its tab; null for a tool that the chat's machine cannot
 * open beside it (`paneReachOf`): a paired desktop's chat has no Files or Git
 * here.
 */
function toolOpener(workspaceId: WorkspaceId, view: WindowChatView) {
  const reach = paneReachOf(paneChatOfView(view))
  return (kind: LayoutTemplatePaneTool) => {
    if (!toolReaches(kind, reach)) return null
    const id = useWorkspaceStore.getState().openPaneTab(workspaceId, { kind, activate: false })
    const tab = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState?.tabs.find(
      (candidate) => candidate.id === id,
    )
    return tab ? { id: tab.id, name: paneTabLabel(tab) } : null
  }
}

function toolReaches(kind: LayoutTemplatePaneTool, reach: ReturnType<typeof paneReachOf>): boolean {
  if ((kind === 'files' || kind === 'git') && !reach.files) return false
  return kind !== 'terminal' || Boolean(reach.terminal)
}

/**
 * Opens the new chat `workspaceId` on the layout template `templateId`, as
 * New chat's confirm does in the same task as the chat is made. Conversation
 * only changes nothing. Answers whether the template was applied.
 */
export function applyLayoutTemplate(workspaceId: WorkspaceId, templateId: string): boolean {
  const layout = openLayoutOfTemplate(templateId, useWorkspaceStore.getState().appSettings.layoutTemplates)
  return layout ? applyChatLayout(workspaceId, layout) : false
}

/**
 * What applying a template to an open chat does with the chat's tools: the
 * ones that it keeps for the template's tools, and the ones that it closes. A
 * tool of a kind that the template has is kept for it, one in the window
 * before one that is popped out. Any other tool closes, a terminal with its
 * shell, as closing its tab does. An open file's view (a Document) is the
 * person's work and is not closed. Nor is a tool popped out into a window of
 * its own: one that the template has comes back into its place, and any other
 * stays out, with its tab where its kind goes.
 */
function swapPlanOf(
  view: WindowChatView,
  template: ChatLayoutRow,
): { keptFor: Map<LayoutTemplatePaneTool, WorkspacePaneTab[]>; closing: WorkspacePaneTab[] } {
  const reach = paneReachOf(paneChatOfView(view))
  const tabs = view.paneState?.tabs ?? []
  const keptFor = new Map<LayoutTemplatePaneTool, WorkspacePaneTab[]>()
  const kept = new Set<string>()
  for (const kind of templatePaneTools(template)) {
    if (!toolReaches(kind, reach)) continue
    const candidates = tabs.filter((candidate) => candidate.kind === kind && !kept.has(candidate.id))
    const tab = candidates.find((candidate) => !candidate.poppedOut) ?? candidates[0]
    if (!tab) continue
    kept.add(tab.id)
    keptFor.set(kind, [...(keptFor.get(kind) ?? []), tab])
  }
  const closing = tabs.filter((tab) => !kept.has(tab.id) && !tab.poppedOut && tab.kind !== 'document')
  return { keptFor, closing }
}

/**
 * Readies the files that are open in tabs of the chat `workspaceId` to close.
 * Each one with unsaved edits is saved first, as popping a file out saves it.
 * A file open in an extension's editor asks that editor first, as closing its
 * tab does. Answers false, for the layout to stay as it is, when a file was
 * not saved: the person kept a copy on disk that changed, or the save was
 * refused, which a toast says.
 */
async function saveOpenFilesBeforeClosing(
  workspaceId: WorkspaceId,
  askToConfirm: ((options: ReturnType<typeof overwriteOnDiskConfirmation>) => Promise<boolean>) | null,
): Promise<boolean> {
  const inTabs = new Set<string>()
  getModel(workspaceId)?.visitNodes((node) => {
    if (!(node instanceof TabNode) || node.getComponent() !== 'file-editor') return
    const filePath = (node.getConfig() as { filePath?: unknown } | undefined)?.filePath
    if (typeof filePath === 'string') inTabs.add(filePath)
  })
  const view = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)
  for (const file of view?.editorState.openFiles.filter((open) => inTabs.has(open.path)) ?? []) {
    if (!(await leaveExtensionEditor(workspaceId, file.path, 'close'))) return false
    if (!file.isDirty) continue
    let saved: EditorFileSave
    try {
      saved = await saveOpenEditorFile(workspaceId, file, (name) =>
        askToConfirm ? askToConfirm(overwriteOnDiskConfirmation(name)) : Promise.resolve(false),
      )
    } catch (error) {
      saved = { kind: 'refused', message: error instanceof Error ? error.message : String(error) }
    }
    if (saved.kind === 'kept-disk') return false
    if (saved.kind === 'refused') {
      showToast({ tone: 'error', title: copy.store.workspaceStore.wasNotSaved(file.name), description: saved.message })
      return false
    }
  }
  return true
}

/**
 * Lays the open chat `workspaceId` out as the template `templateId` says,
 * in place of the layout that it has: the template's tools in their places,
 * the chat's own tools kept for them where it has them, and the rest closed.
 * Open files go where the template puts them. A template with no place for
 * them closes them, after saving any unsaved edits; when one is not saved,
 * the layout stays as it is. `askToConfirm` asks before a save goes over a copy
 * on disk that changed. Answers whether the layout changed.
 */
export async function applyLayoutTemplateToChat(
  workspaceId: WorkspaceId,
  templateId: string,
  askToConfirm: ((options: ReturnType<typeof overwriteOnDiskConfirmation>) => Promise<boolean>) | null,
): Promise<boolean> {
  const template = layoutTemplateById(templateId, useWorkspaceStore.getState().appSettings.layoutTemplates)
  if (!getModel(workspaceId) || !chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)) return false
  if (!templatePlacesOpenFiles(template.layout) && !(await saveOpenFilesBeforeClosing(workspaceId, askToConfirm)))
    return false
  // Read again after the saves: the chat may have closed, or changed, meanwhile.
  const model = getModel(workspaceId)
  const view = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)
  if (!model || !view) return false
  const { keptFor, closing } = swapPlanOf(view, template.layout)
  for (const tab of closing) closePaneTabAndItsTerminal(workspaceId, tab)
  const open = toolOpener(workspaceId, view)
  const {
    model: layout,
    agentCard,
    closed,
  } = openChatLayoutOfTemplate(
    model,
    template.layout,
    (kind) => {
      const tab = keptFor.get(kind)?.shift()
      if (!tab) return open(kind)
      if (tab.poppedOut) bringBackPaneTab(workspaceId, tab)
      return { id: tab.id, name: paneTabLabel(tab) }
    },
    copy.workspace.pane.paneDock.agent,
  )
  const store = useWorkspaceStore.getState()
  store.setPaneOpen(workspaceId, agentCard)
  const swapped = swapLayout(workspaceId, layout)
  // As closing a file's tab does: the file leaves the chat's editor.
  for (const tab of closed) {
    const filePath = (tab.config as { filePath?: unknown } | undefined)?.filePath
    if (tab.component === 'file-editor' && typeof filePath === 'string') store.closeFile(workspaceId, filePath)
  }
  return swapped
}

// The chats that this window asked another machine for with a layout, until
// a window here lays them out. That machine keeps the layout with the chat and
// lists it (`workspaces.list`), but a chat opened in front at once arrives
// here before the list names it.
const launchedLayouts = new Map<string, { layout: ChatLayoutRow; agent: { agentId: string; name: string } }>()

function launchKey(route: string, chatId: string): string {
  return `${route}|${chatId}`
}

/**
 * Notes that the chat at `chat` on another machine opens with `layout`, as
 * New chat asked for it, so that its view is laid out on it when it arrives.
 */
export function rememberLaunchedLayout(
  chat: { route: string; chatId: string },
  agent: { agentId: string; name: string },
  layout: ChatLayoutRow,
): void {
  launchedLayouts.set(launchKey(chat.route, chat.chatId), { layout, agent })
  layOutNewChatViews()
}

/** The layout a view's chat opens with, and the layout of its tabs to put it on; null for none. */
function openingOf(
  state: ReturnType<typeof useWorkspaceStore.getState>,
  view: WindowChatView,
): { layout: ChatLayoutRow; base: IJsonModel } | null {
  // This Studio's own chat: its record says.
  if (view.route === null) {
    const record = workspaceOfChatView(state, view)
    if (!record?.openLayout) return null
    return {
      layout: record.openLayout,
      base: layoutSeededFromAgents(view.layoutModel, record.agents) ?? view.layoutModel,
    }
  }
  // Another machine's chat: as New chat asked for it here, else as that machine lists it.
  const launched = launchedLayouts.get(launchKey(view.route, view.chatId))
  const layout = launched?.layout ?? listedOpenLayoutOfChat(view.route, view.chatId)
  if (!layout) return null
  const agents = launched
    ? { [launched.agent.agentId]: { name: launched.agent.name } }
    : Object.fromEntries(listedAgentsOfChat(view.route, view.chatId).map((agent) => [agent.agentId, agent]))
  // With no agent known yet, the chat would open on an empty strip: wait for its list.
  if (Object.keys(agents).length === 0) return null
  return { layout, base: layoutSeededFromAgents(view.layoutModel, agents) ?? view.layoutModel }
}

let layingOut = false

/**
 * Lays out each view that this window holds and that no window has laid out
 * yet (its layout stamp is 0), whose chat was started to open on a layout: a
 * scheduled run's chat, or a chat that New chat asked another machine for. It
 * runs before the view is first drawn, wherever the chat runs, and once: the
 * layout it writes stamps the view.
 */
export function layOutNewChatViews(): void {
  if (layingOut) return
  const state = useWorkspaceStore.getState()
  const held = state.workspaceWindows.find((windowState) => windowState.id === getCurrentWorkspaceWindowIdForSlice())
  if (!held) return
  layingOut = true
  try {
    for (const view of state.chatViews) {
      if (view.layoutEditedAt !== 0 || !held.chats.includes(view.key)) continue
      const layerId = layerIdOfChatView(state, view)
      if (!layerId || getModel(layerId)) continue
      const opening = openingOf(state, view)
      if (!opening) continue
      if (view.route !== null) launchedLayouts.delete(launchKey(view.route, view.chatId))
      applyChatLayout(layerId, opening.layout, opening.base)
    }
  } finally {
    layingOut = false
  }
}

/**
 * Follows this window's views and the other machines' lists, laying out each
 * new view whose chat opens on a layout (`layOutNewChatViews`). Started once,
 * before the window first draws.
 */
export function startLayingOutNewChatViews(): () => void {
  const stopViews = useWorkspaceStore.subscribe(() => layOutNewChatViews())
  const stopLists = onFollowedEnvironmentChats(() => layOutNewChatViews())
  layOutNewChatViews()
  return () => {
    stopViews()
    stopLists()
  }
}

/**
 * Saves the layout of `workspaceId` as a template that New chat offers,
 * under a name that the person is asked for. The layout is read when this is
 * called, so a change made while the name is being typed is not in it.
 * Answers whether a template was saved.
 */
export async function saveLayoutAsTemplate(
  workspaceId: WorkspaceId,
  dialog: { prompt: (options: PromptDialogOptions) => Promise<string | null> },
): Promise<boolean> {
  const model = getModel(workspaceId)
  if (!model) return false
  const tabs = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState?.tabs ?? []
  const layout = layoutTemplateOfModel(model, (paneTabId) => tabs.find((tab) => tab.id === paneTabId)?.kind)
  const taken = layoutTemplateChoices(useWorkspaceStore.getState().appSettings.layoutTemplates).map(
    (template) => template.name,
  )
  const words = copy.workspace.pane.layoutTemplateActions
  const name = normalizeLayoutTemplateName(
    await dialog.prompt({
      title: words.saveLayoutAsTemplate,
      inputLabel: words.name,
      initialValue: defaultLayoutTemplateName(layout, taken),
      required: true,
      confirmLabel: words.save,
    }),
  )
  if (!name) return false
  useWorkspaceStore.getState().addLayoutTemplate({ id: nanoid(10), name, layout })
  showToast({ tone: 'good', title: words.savedAsATemplate, description: words.pickItInNewChat(name) })
  return true
}
