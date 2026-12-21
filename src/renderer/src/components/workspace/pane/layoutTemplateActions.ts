import { nanoid } from 'nanoid'

import { useWorkspaceStore } from '../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { normalizeLayoutTemplateName } from '../../../store/slices/settingsSlice'
import { showToast } from '../../../store/toastStore'
import { getModel } from '../../../utils/modelRegistry'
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
 * template has it.
 *
 * Only before the chat's layout is drawn, which New chat's confirm is, in the
 * same task as the chat is made: a layout is built from the store once, when
 * it is drawn (`WorkspaceLayout`), and takes nothing written there later.
 * Conversation only changes nothing. Answers whether the template was applied.
 */
export function applyLayoutTemplate(workspaceId: WorkspaceId, templateId: string): boolean {
  const store = useWorkspaceStore.getState()
  const template = layoutTemplateById(templateId, store.appSettings.layoutTemplates)
  if (template.id === CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID || getModel(workspaceId)) return false
  const current = chatViewOfWorkspace(store, workspaceId)?.layoutModel
  if (!current) return false
  const { model, agentCard } = layoutOfTemplate(
    current,
    template.layout,
    (kind) => {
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
