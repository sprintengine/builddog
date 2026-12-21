import { nanoid } from 'nanoid'

import { useWorkspaceStore } from '../../../store/workspaceStore'
import { chatViewOfWorkspace, layerIdOfChatView } from '../../../store/windowChatViews'
import { normalizeLayoutTemplateName } from '../../../store/slices/settingsSlice'
import { showToast } from '../../../store/toastStore'
import { ensureAgentTabInLayoutModel, getModel } from '../../../utils/modelRegistry'
import { paneChatOfView, paneReachOf } from '../../panels/agentChat/paneChat'
import type { PromptDialogOptions } from '../../ui/ConfirmDialog'
import { CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID, type WorkspaceId } from '../../../../../shared/workspace'
import { copy } from '../../../../../shared/copy'
import {
  defaultLayoutTemplateName,
  layoutOfTemplate,
  layoutTemplateById,
  layoutTemplateChoices,
  layoutTemplateOfModel,
} from './layoutTemplates'
import { paneTabLabel } from './paneTabItem'

// Layout templates against the store: a new chat opened on one, and a chat's
// layout saved as one. The arrangement itself is `layoutTemplates.ts`.

/**
 * Opens the new chat `workspaceId` on the layout template `templateId`: a
 * fresh tool of each kind that it names, through the store's own open, with
 * its tab where the template puts it, and the agent's summary shown when the
 * template has it. A tool that the chat's machine cannot open beside it is
 * left out (`paneReachOf`): a chat on a machine that a paired desktop carries
 * this window to has no Files, Git or terminal here.
 * `chatTab` is the chat's agent, for a layout that has no tab for it yet (a
 * chat of another machine's, whose view arrives empty).
 *
 * Only before the chat's layout is drawn, which New chat's confirm is, in the
 * same task as the chat is made: a layout is built from the store once, when
 * it is drawn (`WorkspaceLayout`), and takes nothing written there later.
 * Conversation only changes nothing. Answers whether the template was applied.
 */
export function applyLayoutTemplate(
  workspaceId: WorkspaceId,
  templateId: string,
  chatTab?: { agentId: string; name: string },
): boolean {
  const store = useWorkspaceStore.getState()
  const template = layoutTemplateById(templateId, store.appSettings.layoutTemplates)
  if (template.id === CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID || getModel(workspaceId)) return false
  const view = chatViewOfWorkspace(store, workspaceId)
  if (!view?.layoutModel) return false
  const reach = paneReachOf(paneChatOfView(view))
  const current = chatTab
    ? ensureAgentTabInLayoutModel(view.layoutModel, chatTab.agentId, chatTab.name)
    : view.layoutModel
  const { model, agentCard } = layoutOfTemplate(
    current,
    template.layout,
    (kind) => {
      if ((kind === 'files' || kind === 'git') && !reach.files) return null
      if (kind === 'terminal' && !reach.terminal) return null
      const id = useWorkspaceStore.getState().openPaneTab(workspaceId, { kind, activate: false })
      const tab = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState?.tabs.find(
        (candidate) => candidate.id === id,
      )
      return tab ? { id: tab.id, name: paneTabLabel(tab) } : null
    },
    copy.workspace.pane.paneDock.agent,
  )
  if (agentCard) store.setPaneOpen(workspaceId, true)
  store.updateLayout(workspaceId, model)
  return true
}

/** How long a chat started on another machine is waited for, to lay it out as it arrives. */
const ARRIVAL_WAIT_MS = 5 * 60_000

/**
 * Opens a chat that another machine started on the layout template
 * `templateId`, as its view arrives in this window from the registry (it is
 * opened by its address, `chat_view.open`). Applied in the same store write
 * that brings the view, before its layout is first drawn, as a chat of this
 * computer's is laid out as it is made. One that has not arrived in five
 * minutes is let go.
 */
export function applyLayoutTemplateOnArrival(
  chat: { route: string; chatId: string },
  agent: { agentId: string; name: string },
  templateId: string,
): void {
  if (templateId === CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID) return
  let done = false
  let stop = () => {}
  const attempt = () => {
    if (done) return
    const state = useWorkspaceStore.getState()
    const view = state.chatViews.find((each) => each.route === chat.route && each.chatId === chat.chatId)
    if (!view?.layoutModel) return
    // Settled before applying: the writes below wake this listener again.
    done = true
    stop()
    const layerId = layerIdOfChatView(state, view)
    if (layerId) applyLayoutTemplate(layerId, templateId, agent)
  }
  const unsubscribe = useWorkspaceStore.subscribe(attempt)
  const timer = setTimeout(() => stop(), ARRIVAL_WAIT_MS)
  stop = () => {
    unsubscribe()
    clearTimeout(timer)
  }
  attempt()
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
