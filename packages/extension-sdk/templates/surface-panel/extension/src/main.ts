// The worker: it owns the tasks panel, a small board. The panel is data: a
// layout made of BuildDog's components, a shared model for each workspace
// that every viewer sees, and a view model for each viewer (which task its
// drawer shows, what it has typed). Every BuildDog client draws it with its
// own controls, and none of this code runs in a client. A press or a move is
// a named action, which reaches a handler here and is answered: applied when
// the handler returns, or refused with a sentence that the viewer shows.
//
// The worker loads as written, with its types stripped, so the layout is
// made with the builders. JSX for them works in a bundled worker and in tests.

import {
  action,
  bind,
  Board,
  BoardCard,
  Button,
  call,
  definePanel,
  Dialog,
  Drawer,
  each,
  Heading,
  Input,
  Lane,
  Menu,
  MenuItem,
  Row,
  Stack,
  Text,
} from '@builddog/extension-sdk/surfaces'
import { getModuleStorage, type MainHost } from '@builddog/extension-sdk'

export type Task = { key: string; title: string; notes: string }
export type TasksModel = { lanes: Array<{ key: string; title: string; cards: Task[] }> }

/** A board with no tasks. */
export function emptyTasks(): TasksModel {
  return {
    lanes: [
      { key: 'todo', title: 'To do', cards: [] },
      { key: 'done', title: 'Done', cards: [] },
    ],
  }
}

/** Whether this task is the one that the viewer chose: its card is marked, and the drawer shows it. */
const chosen = call('equals', { a: bind('key'), b: bind('/view/selected') })

const layout = Stack({
  gap: 'md',
  children: [
    Board({
      label: 'Tasks',
      onMove: action('task.move'),
      children: each(
        '/lanes',
        'key',
        Lane({
          laneId: bind('key'),
          title: bind('title'),
          emptyText: 'Nothing here',
          children: each(
            'cards',
            'key',
            BoardCard({
              cardId: bind('key'),
              title: bind('title'),
              selected: chosen,
              draggable: true,
              onPress: action('task.open', { context: { key: bind('key') } }),
              children: [
                // The card's context menu.
                Menu({
                  label: 'Actions for this task',
                  children: [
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
      ),
    }),
    // One drawer and one dialog, outside the board, each this viewer's own: their state is under /view. The
    // drawer reads the shared model, so a change that someone else makes to the task shows in it at once.
    Drawer({
      title: 'Task',
      open: bind('/view/drawer'),
      children: [
        each(
          '/lanes',
          'key',
          Stack({
            children: each(
              'cards',
              'key',
              Stack({
                visible: chosen,
                children: [Heading({ text: bind('title') }), Text({ text: bind('notes') })],
              }),
            ),
          }),
        ),
      ],
    }),
    Dialog({
      title: 'Delete this task?',
      open: bind('/view/confirm'),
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

/** Where a task is: its lane and its place there. */
function find(model: TasksModel, key: unknown): { cards: Task[]; index: number } | null {
  for (const lane of model.lanes) {
    const index = lane.cards.findIndex((card) => card.key === key)
    if (index >= 0) return { cards: lane.cards, index }
  }
  return null
}

export function activate(studio: MainHost): void {
  // A BuildDog that cannot serve a surface panel yet would throw at registerPanels, so the worker asks
  // first. One that can always has storage, so the worker need not ask about that.
  if (!studio.supports('surface-panels')) return
  const storage = getModuleStorage(studio)
  const keyOf = (workspaceId: string | null) => `tasks.${workspaceId ?? 'none'}`
  let made = 0

  const tasks = definePanel<TasksModel>({
    id: 'tasks',
    layout,
    // Read when the first viewer of a workspace opens the panel.
    async load(workspaceId) {
      const stored = await storage.get({ key: keyOf(workspaceId) })
      return stored.ok && stored.found ? (stored.value as TasksModel) : emptyTasks()
    },
    // What the worker writes. The draft is the person's, so it is not here: the worker only removes it after an add.
    view: () => ({ drawer: false, selected: '', confirm: false, deleting: { key: '', title: '' } }),
    actions: {
      'task.open': ({ context, view }) => {
        view.write('/view/selected', String(context.key))
        view.write('/view/drawer', true)
      },
      'task.askDelete': ({ context, view }) => {
        view.write('/view/deleting', { key: String(context.key), title: String(context.title) })
        view.write('/view/confirm', true)
      },
      'task.delete': async ({ context, model, view, workspaceId }) => {
        model.update((draft) => {
          const found = find(draft, context.key)
          if (found) found.cards.splice(found.index, 1)
        })
        view.write('/view/confirm', false)
        await storage.set({ key: keyOf(workspaceId), value: model.read() })
      },
      'task.add': async ({ context, model, view, workspaceId, edit }) => {
        const title = String(context.title ?? '').trim()
        if (!title) return edit.refuse('A task needs a title.')
        model.update((draft) => {
          draft.lanes[0]!.cards.push({ key: `t${Date.now().toString(36)}${(made += 1)}`, title, notes: '' })
        })
        // Removing the draft empties the box for the next task, and the worker holds nothing of what is typed.
        view.remove('/view/draft')
        await storage.set({ key: keyOf(workspaceId), value: model.read() })
      },
      // A card was dropped: before the card with the key beforeCardId, or at the end of the lane when that is null.
      'task.move': async ({ context, model, workspaceId, edit }) => {
        const move = context.$event as { cardId: string; toLaneId: string; beforeCardId: string | null }
        const lane = model.read().lanes.find((each) => each.key === move.toLaneId)
        if (!lane || !find(model.read(), move.cardId)) return edit.refuse('That task or its lane is gone.')
        model.update((draft) => {
          const from = find(draft, move.cardId)!
          const [card] = from.cards.splice(from.index, 1)
          const cards = draft.lanes.find((each) => each.key === move.toLaneId)!.cards
          const before = cards.findIndex((each) => each.key === move.beforeCardId)
          cards.splice(before < 0 ? cards.length : before, 0, card!)
        })
        await storage.set({ key: keyOf(workspaceId), value: model.read() })
      },
    },
  })

  // To make the board a door, a page of its own that fills the window: in extension.json, move this entry
  // from "panels" to "doors", keeping "ui": "surface", and give it a "railIcon" for the app rail. The worker
  // stays as it is. A door is in no workspace, so its model is kept under `tasks.none`. With "sidebar": true,
  // the door lists rows in the sidebar from its model's /nav, and hears a press on one as the action
  // nav.select (the `panels` topic of the guide).
  studio.registerPanels([tasks])
}
