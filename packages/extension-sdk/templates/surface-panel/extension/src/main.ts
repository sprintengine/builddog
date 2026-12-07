// The worker: it owns the tasks panel. The panel is data: a layout made of
// BuildDog's components, a shared model for each workspace that every viewer
// sees, and a view model for each viewer (which task is open in its drawer,
// what it has typed). Every BuildDog client draws it with its own controls,
// and none of this code runs in a client. A press is a named action, which
// reaches a handler here; opening and closing a drawer is the viewer's own.
//
// The worker loads as written, with its types stripped, so the layout is
// made with the builders. JSX for them works in a bundled worker and in tests.

import {
  action,
  bind,
  Button,
  call,
  definePanel,
  Dialog,
  Drawer,
  each,
  EmptyState,
  Input,
  List,
  ListItem,
  Menu,
  MenuItem,
  Row,
  set,
  Stack,
  Text,
} from '@builddog/extension-sdk/surfaces'
import { getModuleStorage, type MainHost } from '@builddog/extension-sdk'

export type Task = { key: string; title: string; notes: string; done: boolean; status: string }
export type TasksModel = { tasks: Task[]; empty: boolean }

/** A model with no tasks. */
export function emptyTasks(): TasksModel {
  return { tasks: [], empty: true }
}

/** The model with what the layout shows of it worked out again: there is no `equals` in the catalogue. */
function shown(model: TasksModel): TasksModel {
  for (const task of model.tasks) task.status = task.done ? 'Done' : 'To do'
  model.empty = model.tasks.length === 0
  return model
}

const layout = Stack({
  gap: 'md',
  children: [
    EmptyState({ title: 'No tasks yet', visible: bind('/empty') }),
    List({
      label: 'Tasks',
      children: each(
        '/tasks',
        'key',
        ListItem({
          title: bind('title'),
          description: bind('status'),
          onPress: action('task.open', { context: { key: bind('key') } }),
          children: [
            // The task's context menu.
            Menu({
              label: 'Actions for this task',
              children: [
                MenuItem({ label: 'Done or not', onSelect: action('task.toggle', { context: { key: bind('key') } }) }),
                MenuItem({
                  label: 'Delete',
                  tone: 'danger',
                  onSelect: action('task.askDelete', { context: { key: bind('key'), title: bind('title') } }),
                }),
              ],
            }),
          ],
        }),
      ),
    }),
    // The drawer and the dialog are this viewer's own: their state is under /view.
    Drawer({
      title: bind('/view/task/title'),
      open: bind('/view/drawer'),
      onClose: set('/view/drawer', false),
      children: [Text({ text: bind('/view/task/notes') })],
    }),
    Dialog({
      title: 'Delete this task?',
      open: bind('/view/confirm'),
      onClose: set('/view/confirm', false),
      confirmLabel: 'Delete',
      confirmTone: 'danger',
      onConfirm: action('task.delete', { context: { key: bind('/view/deleting/key') } }),
      children: [Text({ text: bind('/view/deleting/title') })],
    }),
    Row({
      gap: 'sm',
      children: [
        Input({
          label: 'New task',
          value: bind('/view/draft'),
          checks: [{ condition: call('required', { value: bind('/view/draft') }), message: 'A task needs a title.' }],
        }),
        Button({ text: 'Add', onPress: action('task.add', { context: { title: bind('/view/draft') } }) }),
      ],
    }),
  ],
})

export function activate(studio: MainHost): void {
  const storage = getModuleStorage(studio)
  const keyOf = (workspaceId: string | null) => `tasks.${workspaceId ?? 'none'}`
  let made = 0

  const tasks = definePanel<TasksModel>({
    id: 'tasks',
    layout,
    // Read when the first viewer of a workspace opens the panel.
    async load(workspaceId) {
      const stored = await storage.get({ key: keyOf(workspaceId) })
      return shown(stored.ok && stored.found ? (stored.value as TasksModel) : emptyTasks())
    },
    // Every path that a required prop is bound to starts with a value that it takes, even while its overlay is closed: a Drawer without a title is not drawn.
    view: () => ({
      drawer: false,
      confirm: false,
      draft: '',
      task: { title: 'Task', notes: '' },
      deleting: { key: '', title: '' },
    }),
    actions: {
      'task.open': ({ context, model, view }) => {
        const task = (model.read() as TasksModel).tasks.find((each) => each.key === context.key)
        if (!task) return
        view.set('/view/task', { title: task.title, notes: task.notes || 'No notes.' })
        view.set('/view/drawer', true)
      },
      'task.toggle': async ({ context, model, workspaceId }) => {
        model.update((draft) => {
          const task = draft.tasks.find((each) => each.key === context.key)
          if (task) task.done = !task.done
          return shown(draft)
        })
        await storage.set({ key: keyOf(workspaceId), value: model.read() })
      },
      'task.askDelete': ({ context, view }) => {
        view.set('/view/deleting', { key: String(context.key), title: String(context.title) })
        view.set('/view/confirm', true)
      },
      'task.delete': async ({ context, model, view, workspaceId }) => {
        model.update((draft) => {
          draft.tasks = draft.tasks.filter((each) => each.key !== context.key)
          return shown(draft)
        })
        view.set('/view/confirm', false)
        view.set('/view/deleting', { key: '', title: '' })
        await storage.set({ key: keyOf(workspaceId), value: model.read() })
      },
      'task.add': async ({ context, model, view, workspaceId }) => {
        const title = String(context.title ?? '').trim()
        if (!title) return
        model.update((draft) => {
          draft.tasks.push({
            key: `t${Date.now().toString(36)}${(made += 1)}`,
            title,
            notes: '',
            done: false,
            status: '',
          })
          return shown(draft)
        })
        view.set('/view/draft', '')
        await storage.set({ key: keyOf(workspaceId), value: model.read() })
      },
    },
  })

  studio.registerPanels([tasks])
}
