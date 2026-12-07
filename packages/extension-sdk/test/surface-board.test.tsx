/** @jsxImportSource ../src/surfaces */
// The proof of the worker's API: a board with two lanes of cards, a drawer
// bound to the viewer's own data, a menu on each card, a dialog whose confirm
// is an action, and a form, written in the API alone and driven through the
// headless viewer, which runs BuildDog's own surface reader.
//
// Until Lane and BoardCard have the names of their identities (the catalogue's
// `id` is also the A2UI component id, so a Lane draws as a placeholder), the
// same tasks are listed beside the board, with the same menu, and the tests
// read and press them there. The board's own lanes wait for those names.

import assert from 'node:assert/strict'

import { test } from 'vitest'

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
  Input,
  Lane,
  List,
  ListItem,
  Menu,
  MenuItem,
  Row,
  set,
  Stack,
  Text,
  type SurfaceUp,
} from '../src/surfaces/index.js'
import { createFakeMainHost, openSurface, type OpenedSurface } from '../src/testing.js'
import type { HeadlessSurfaceReaderModule } from '../src/testing-surfaces.js'

type Card = { key: string; title: string; notes: string }
type BoardModel = {
  lanes: Array<{ key: string; title: string; cards: Card[] }>
  /** Every task, with its lane's title: the list beside the board. */
  all: Array<{ key: string; title: string; lane: string }>
}

/** The model with its list worked out again from its lanes. */
function withAll(model: Omit<BoardModel, 'all'>): BoardModel {
  return {
    ...model,
    all: model.lanes.flatMap((lane) =>
      lane.cards.map((card) => ({ key: card.key, title: card.title, lane: lane.title })),
    ),
  }
}

const cardMenu = (
  <Menu label="Actions for this task">
    <MenuItem
      label="Delete"
      tone="danger"
      onSelect={action('task.askDelete', { context: { key: bind('key'), title: bind('title') } })}
    />
  </Menu>
)

const layout = (
  <Stack gap="md">
    <Board label="Tasks" onMove={action('task.move')}>
      {each(
        '/lanes',
        'key',
        <Lane title={bind('title')} emptyText="Nothing here">
          {each(
            'cards',
            'key',
            <BoardCard title={bind('title')} draggable onPress={action('task.open', { context: { key: bind('key') } })}>
              {cardMenu}
            </BoardCard>,
          )}
        </Lane>,
      )}
    </Board>
    <List label="All tasks">
      {each(
        '/all',
        'key',
        <ListItem
          title={bind('title')}
          description={bind('lane')}
          onPress={action('task.open', { context: { key: bind('key') } })}
        >
          {cardMenu}
        </ListItem>,
      )}
    </List>
    <Drawer title={bind('/view/task/title')} open={bind('/view/drawer')} onClose={set('/view/drawer', false)}>
      <Text>{bind('/view/task/notes')}</Text>
    </Drawer>
    <Dialog
      title="Delete this task?"
      open={bind('/view/confirm')}
      onClose={set('/view/confirm', false)}
      confirmLabel="Delete"
      confirmTone="danger"
      onConfirm={action('task.delete', { context: { key: bind('/view/deleting/key') } })}
    >
      <Text>{bind('/view/deleting/title')}</Text>
    </Dialog>
    <Row>
      <Input
        label="New task"
        value={bind('/view/draft')}
        checks={[{ condition: call('required', { value: bind('/view/draft') }), message: 'A task needs a title.' }]}
      />
      <Button onPress={action('task.add', { context: { title: bind('/view/draft') } })}>Add</Button>
    </Row>
  </Stack>
)

function findCard(model: BoardModel, key: string): { lane: BoardModel['lanes'][number]; index: number } | null {
  for (const lane of model.lanes) {
    const index = lane.cards.findIndex((card) => card.key === key)
    if (index >= 0) return { lane, index }
  }
  return null
}

/** The board panel as a worker defines it, and the worker's activate. */
function boardPanel() {
  let made = 0
  return definePanel<BoardModel>({
    id: 'board',
    layout,
    load: () =>
      withAll({
        lanes: [
          {
            key: 'todo',
            title: 'To do',
            cards: [
              { key: 't1', title: 'Write the guide', notes: 'Start with the template.' },
              { key: 't2', title: 'Blocked on review', notes: 'Waiting for a reviewer.' },
            ],
          },
          { key: 'done', title: 'Done', cards: [] },
        ],
      }),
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
        const found = findCard(model.read() as BoardModel, context.key as string)
        if (!found) return
        const card = found.lane.cards[found.index]!
        view.set('/view/task', { title: card.title, notes: card.notes })
        view.set('/view/drawer', true)
      },
      'task.askDelete': ({ context, view }) => {
        view.set('/view/deleting', { key: context.key as string, title: context.title as string })
        view.set('/view/confirm', true)
      },
      'task.delete': ({ context, model, view }) => {
        model.update((draft) => {
          const found = findCard(draft, context.key as string)
          if (found) found.lane.cards.splice(found.index, 1)
          return withAll(draft)
        })
        view.set('/view/confirm', false)
        view.set('/view/deleting', { key: '', title: '' })
      },
      'task.add': ({ context, model, view }) => {
        const title = String(context.title ?? '').trim()
        if (!title) return
        model.update((draft) => {
          draft.lanes[0]!.cards.push({ key: `n${(made += 1)}`, title, notes: '' })
          return withAll(draft)
        })
        view.set('/view/draft', '')
      },
      'task.move': ({ context, model, edit }) => {
        const move = context.$event as { cardId: string; toLaneId: string; index: number }
        const board = model.read() as BoardModel
        const found = findCard(board, move.cardId)
        if (!found) return edit?.refuse('That task is gone.')
        if (move.toLaneId === 'done' && found.lane.cards[found.index]!.title.startsWith('Blocked'))
          return edit?.refuse('A blocked task cannot be done yet.')
        model.update((draft) => {
          const from = findCard(draft, move.cardId)!
          const [card] = from.lane.cards.splice(from.index, 1)
          draft.lanes.find((lane) => lane.key === move.toLaneId)!.cards.splice(move.index, 0, card!)
          return withAll(draft)
        })
      },
    },
  })
}

const MANIFEST = {
  id: 'board',
  contributes: { panels: [{ id: 'board', title: 'Board', ui: 'surface' as const }] },
}

async function setUp() {
  const fake = createFakeMainHost({ manifest: MANIFEST, permissions: [] } as never)
  const panel = boardPanel()
  // What the worker's activate does.
  fake.host.registerPanels([panel])
  return { fake, panel }
}

/** The tasks that each lane holds, as the list beside the board draws them, in order. */
function laneTitles(view: OpenedSurface): Record<string, string[]> {
  const out: Record<string, string[]> = { 'To do': [], Done: [] }
  for (const item of view.findAll({ type: 'ListItem' }))
    (out[String(item.props.description)] ??= []).push(String(item.props.title))
  return out
}

test('the kit takes the reader that BuildDog ships', async () => {
  // The viewer's own description of the reader holds for the real one.
  const real: HeadlessSurfaceReaderModule = await import('../../surface-reader/src/index.js')
  assert.equal(typeof real.createSurfaceReader, 'function')
})

test('a viewer draws the panel and its tasks', async () => {
  const { fake } = await setUp()
  const view = await openSurface(fake)
  assert.deepEqual(view.errors, [])
  // Only the lanes wait, for the identity names of Lane and BoardCard.
  assert.deepEqual(view.warnings, ['Lane: missing required id; showing a placeholder'])
  assert.deepEqual(laneTitles(view), { 'To do': ['Write the guide', 'Blocked on review'], Done: [] })
  assert.equal(view.find({ type: 'Board' })?.props.label, 'Tasks')
  assert.equal(view.read('/view/drawer'), false)
  await view.close()
})

test('a card opens the drawer for this viewer, and the drawer closes locally', async () => {
  const { fake } = await setUp()
  const view = await openSurface(fake)
  await view.press({ type: 'ListItem', label: 'Write the guide' })
  assert.deepEqual(view.errors, [])
  const drawer = view.find({ type: 'Drawer' })!
  assert.equal(drawer.props.open, true)
  assert.equal(drawer.props.title, 'Write the guide')
  assert.equal(view.find({ type: 'Text', text: 'Start with the template.' })?.text, 'Start with the template.')
  const before = view.sent.length
  await view.dismiss({ type: 'Drawer' })
  // Closing runs `set` in the viewer: nothing goes to the worker.
  assert.equal(view.sent.length, before)
  assert.equal(view.read('/view/drawer'), false)
  assert.equal(view.find({ type: 'Text', text: 'Start with the template.' }), null)
  await view.close()
})

test("a card's menu asks in a dialog, and the dialog's confirm is the worker's action", async () => {
  const { fake, panel } = await setUp()
  const view = await openSurface(fake)
  await view.choose({ type: 'ListItem', label: 'Write the guide' }, 'Delete')
  assert.equal(view.find({ type: 'Dialog' })?.props.open, true)
  assert.equal(view.find({ type: 'Text', text: 'Write the guide' })?.text, 'Write the guide')
  await view.confirm({ type: 'Dialog' })
  assert.deepEqual(view.errors, [])
  assert.deepEqual(laneTitles(view)['To do'], ['Blocked on review'])
  assert.equal(view.find({ type: 'Dialog' })?.props.open, false)
  assert.equal(panel.model('ws-app').read('/lanes/0/cards/0/title'), 'Blocked on review')
  await view.close()
})

test('the form adds a card, which every viewer sees, and each keeps its own drawer', async () => {
  const { fake } = await setUp()
  const one = await openSurface(fake, { viewerId: 'one' })
  const two = await openSurface(fake, { viewerId: 'two' })
  // The input's check holds until something is typed.
  assert.equal(one.find({ type: 'Input' })?.props.invalid, true)
  await one.type({ type: 'Input', label: 'New task' }, 'Ship it')
  assert.equal(one.read('/view/draft'), 'Ship it')
  assert.equal(two.read('/view/draft'), '', "the other viewer's draft is its own")
  await one.press({ role: 'button', text: 'Add' })
  await two.settled()
  assert.deepEqual(laneTitles(one)['To do'], ['Write the guide', 'Blocked on review', 'Ship it'])
  assert.deepEqual(laneTitles(two)['To do'], ['Write the guide', 'Blocked on review', 'Ship it'])
  assert.equal(one.valueOf({ type: 'Input' }), '')

  await one.press({ type: 'ListItem', label: 'Write the guide' })
  await two.press({ type: 'ListItem', label: 'Ship it' })
  await one.settled()
  assert.equal(one.find({ type: 'Drawer' })?.props.title, 'Write the guide')
  assert.equal(two.find({ type: 'Drawer' })?.props.title, 'Ship it')
  await two.dismiss({ type: 'Drawer' })
  await one.settled()
  assert.equal(one.find({ type: 'Drawer' })?.props.open, true)
  assert.equal(two.find({ type: 'Drawer' })?.props.open, false)
  await one.close()
  await two.close()
})

/** A move as the reader will send it, numbered, straight through the seam. */
function moveUp(view: OpenedSurface, edit: number, cardId: string, toLaneId: string, index: number): SurfaceUp {
  return {
    surface: view.surfaceId,
    edit,
    revision: view.revision,
    message: {
      version: '1.0',
      action: {
        name: 'task.move',
        surfaceId: view.surfaceId,
        sourceComponentId: 'root_0',
        timestamp: '2026-12-07T00:00:00.000Z',
        context: { $event: { cardId, fromLaneId: 'todo', toLaneId, index } },
      },
    },
  }
}

test('a numbered move is applied for every viewer, and a refused one is answered with its sentence', async () => {
  const { fake, panel } = await setUp()
  const one = await openSurface(fake, { viewerId: 'one' })
  const two = await openSurface(fake, { viewerId: 'two' })
  await panel.server.receive('one', moveUp(one, 1, 't1', 'done', 0))
  await one.settled()
  await two.settled()
  assert.equal(one.appliedEdit, 1)
  assert.deepEqual(one.refusals, [])
  assert.deepEqual(laneTitles(one), { 'To do': ['Blocked on review'], Done: ['Write the guide'] })
  assert.deepEqual(laneTitles(two), { 'To do': ['Blocked on review'], Done: ['Write the guide'] })
  assert.equal(two.appliedEdit, 0, "the other viewer's edits are its own")

  await panel.server.receive('one', moveUp(one, 2, 't2', 'done', 1))
  await one.settled()
  assert.deepEqual(one.refusals, [{ edit: 2, sentence: 'A blocked task cannot be done yet.' }])
  assert.deepEqual(laneTitles(one), { 'To do': ['Blocked on review'], Done: ['Write the guide'] })
  await one.close()
  await two.close()
})

test('a viewer that is behind is drawn from what it has, and catches up in order', async () => {
  const { fake, panel } = await setUp()
  const one = await openSurface(fake, { viewerId: 'one' })
  one.hold()
  panel.model('ws-app').update((draft) => {
    draft.lanes[1]!.cards.push({ key: 'x', title: 'Late', notes: '' })
    return withAll(draft)
  })
  await panel.settled()
  assert.deepEqual(laneTitles(one).Done, [], 'nothing new is drawn while the connection holds it')
  await one.release()
  assert.deepEqual(laneTitles(one).Done, ['Late'])
  await one.close()
})

test('a panel opened with an argument starts its view from it, and opening it again starts over', async () => {
  const panel = definePanel({
    id: 'task',
    layout: <Text>{bind('/view/focus')}</Text>,
    view: ({ args }) => ({ focus: typeof args === 'string' ? args : 'nothing' }),
  })
  // The panel itself, with no fake host: the viewer opens it in no workspace.
  const view = await openSurface(panel, { args: 't1' })
  assert.equal(view.surfaceId, 'task')
  assert.equal(view.find({ type: 'Text' })?.text, 't1')
  await view.open('t2')
  assert.equal(view.find({ type: 'Text' })?.text, 't2')
  await view.close()
})

// The reader's numbered edits and the board's local move are another piece of
// work (the design contract, sections 7 and 8). These wait for them.
test.todo('a move is drawn before the worker answers it (the reader applies a numbered edit at once)')
test.todo('a refused move goes back where it was, and the viewer shows the sentence')
test.todo('the board draws its two lanes and their cards (needs the identity names of Lane and BoardCard)')
test.todo('move() drags a card between lanes in the headless viewer (needs the identity names of Lane and BoardCard)')
