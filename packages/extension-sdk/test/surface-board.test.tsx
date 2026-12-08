/** @jsxImportSource ../src/surfaces */
// The proof of the worker's API: a board with two lanes of cards, a drawer
// that shows the chosen card live, a menu on each card, a dialog whose
// confirm is an action, and a form, written in the API alone and driven
// through the headless viewer, which runs BuildDog's own surface reader.

import assert from 'node:assert/strict'

import { test, vi } from 'vitest'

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
  Image,
  Input,
  Lane,
  Menu,
  MenuItem,
  Row,
  Stack,
  Text,
} from '../src/surfaces/index.js'
import { createFakeMainHost, openSurface, type OpenedSurface, type PanelTreeNode } from '../src/testing.js'
import type { HeadlessSurfaceReaderModule } from '../src/testing-surfaces.js'

type Card = { key: string; title: string; notes: string }
type BoardModel = { lanes: Array<{ key: string; title: string; cards: Card[] }> }

/** Whether this card is the one that the viewer chose: the drawer shows only it. */
const chosen = call('equals', { a: bind('key'), b: bind('/view/selected') })

const layout = (
  <Stack gap="md">
    <Board label="Tasks" onMove={action('task.move')}>
      {each(
        '/lanes',
        'key',
        <Lane laneId={bind('key')} title={bind('title')} emptyText="Nothing here">
          {each(
            'cards',
            'key',
            <BoardCard
              cardId={bind('key')}
              title={bind('title')}
              selected={chosen}
              draggable
              onPress={action('task.open', { context: { key: bind('key') } })}
            >
              <Menu label="Actions for this task">
                <MenuItem
                  label="Delete"
                  tone="danger"
                  onSelect={action('task.askDelete', { context: { key: bind('key'), title: bind('title') } })}
                />
              </Menu>
            </BoardCard>,
          )}
        </Lane>,
      )}
    </Board>
    {/* The drawer reads the shared model, so another viewer's change shows in it at once. */}
    <Drawer title="Task" open={bind('/view/drawer')}>
      {each(
        '/lanes',
        'key',
        <Stack>
          {each(
            'cards',
            'key',
            <Stack visible={chosen}>
              <Heading>{bind('title')}</Heading>
              <Text>{bind('notes')}</Text>
            </Stack>,
          )}
        </Stack>,
      )}
    </Drawer>
    <Dialog
      title="Delete this task?"
      open={bind('/view/confirm')}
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

/** The board panel as a worker defines it. */
function boardPanel() {
  let made = 0
  return definePanel<BoardModel>({
    id: 'board',
    layout,
    load: () => ({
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
    view: () => ({ drawer: false, selected: '', confirm: false, deleting: { key: '', title: '' } }),
    actions: {
      // The worker opens the drawer in answer to the press.
      'task.open': ({ context, view }) => {
        view.write('/view/selected', context.key as string)
        view.write('/view/drawer', true)
      },
      'task.askDelete': ({ context, view }) => {
        view.write('/view/deleting', { key: context.key as string, title: context.title as string })
        view.write('/view/confirm', true)
      },
      'task.delete': ({ context, model, view, edit }) => {
        if (!findCard(model.read() as BoardModel, context.key as string)) return edit.refuse('That task is gone.')
        model.update((draft) => {
          const found = findCard(draft, context.key as string)!
          found.lane.cards.splice(found.index, 1)
        })
        view.write('/view/confirm', false)
      },
      'task.add': ({ context, model, view, edit }) => {
        const title = String(context.title ?? '').trim()
        if (!title) return edit.refuse('A task needs a title.')
        model.update((draft) => {
          draft.lanes[0]!.cards.push({ key: `n${(made += 1)}`, title, notes: '' })
        })
        // The draft is the person's: removing it empties the box, and the worker holds nothing of it.
        view.remove('/view/draft')
      },
      'task.move': ({ context, model, edit }) => {
        // The card goes in front of the card that it was dropped before, or at the end of the lane: `index` is
        // where it was drawn, which differs from its place in the data when cards are hidden.
        const move = context.$event as { cardId: string; toLaneId: string; beforeCardId: string | null }
        const found = findCard(model.read() as BoardModel, move.cardId)
        if (!found || !model.read().lanes.some((lane) => lane.key === move.toLaneId))
          return edit.refuse('That task or its lane is gone.')
        if (move.toLaneId === 'done' && found.lane.cards[found.index]!.title.startsWith('Blocked'))
          return edit.refuse('A blocked task cannot be done yet.')
        model.update((draft) => {
          const from = findCard(draft, move.cardId)!
          const [card] = from.lane.cards.splice(from.index, 1)
          const cards = draft.lanes.find((lane) => lane.key === move.toLaneId)!.cards
          const before = cards.findIndex((each) => each.key === move.beforeCardId)
          cards.splice(before < 0 ? cards.length : before, 0, card!)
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

/** The first node of a type in the drawn tree. */
function first(node: PanelTreeNode | string | null, type: string): PanelTreeNode | null {
  if (node === null || typeof node === 'string') return null
  if (node.type === type) return node
  for (const child of node.children) {
    const found = first(child, type)
    if (found) return found
  }
  return null
}

/** The cards that each lane draws, by the lane's title, in order. */
function lanes(view: OpenedSurface): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const lane of first(view.tree(), 'Board')?.children ?? [])
    if (typeof lane === 'object' && lane.type === 'Lane')
      out[String(lane.props.title)] = lane.children
        .filter((card): card is PanelTreeNode => typeof card === 'object' && card.type === 'BoardCard')
        .map((card) => String(card.props.title))
  return out
}

/** The texts that the drawer shows. */
function drawerTexts(view: OpenedSurface): string[] {
  const texts: string[] = []
  const walk = (node: PanelTreeNode | string) => {
    if (typeof node === 'string') texts.push(node)
    else node.children.forEach(walk)
  }
  const drawer = first(view.tree(), 'Drawer')
  if (drawer) walk(drawer)
  return texts
}

test('the kit takes the reader that BuildDog ships', async () => {
  // The viewer's own description of the reader holds for the real one.
  const real: HeadlessSurfaceReaderModule = await import('../../surface-reader/src/index.js')
  assert.equal(typeof real.createSurfaceReader, 'function')
})

test('the board draws its two lanes and their cards', async () => {
  const { fake } = await setUp()
  const view = await openSurface(fake)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(lanes(view), { 'To do': ['Write the guide', 'Blocked on review'], Done: [] })
  assert.deepEqual(
    view.findAll({ type: 'Lane' }).map((lane) => lane.props.id),
    ['todo', 'done'],
  )
  assert.equal(view.find({ type: 'Board' })?.props.label, 'Tasks')
  assert.equal(view.read('/view/drawer'), false)
  await view.close()
})

test('a card opens the drawer, which shows that card live, and the drawer closes locally', async () => {
  const { fake, panel } = await setUp()
  const view = await openSurface(fake)
  await view.press({ type: 'BoardCard', label: 'Write the guide' })
  assert.deepEqual(view.errors, [])
  assert.equal(view.find({ type: 'Drawer' })?.props.open, true)
  assert.deepEqual(drawerTexts(view), ['Write the guide', 'Start with the template.'])
  assert.equal(view.find({ type: 'BoardCard', label: 'Write the guide' })?.props.selected, true)
  // Someone else changes the task: the open drawer shows it, with nothing written to this viewer's view.
  panel.model('ws-app').write('/lanes/0/cards/0/notes', 'Start with the board.')
  await view.settled()
  assert.deepEqual(drawerTexts(view), ['Write the guide', 'Start with the board.'])
  const before = view.sent.length
  await view.dismiss({ type: 'Drawer' })
  // Closing writes the viewer's own data: nothing goes to the worker.
  assert.equal(view.sent.length, before)
  assert.equal(view.read('/view/drawer'), false)
  await view.close()
})

test("a card's menu asks in a dialog, and the dialog's confirm is the worker's action", async () => {
  const { fake, panel } = await setUp()
  const view = await openSurface(fake)
  await view.choose({ type: 'BoardCard', label: 'Write the guide' }, 'Delete')
  assert.equal(view.find({ type: 'Dialog' })?.props.open, true)
  assert.equal(view.find({ type: 'Text', text: 'Write the guide' })?.text, 'Write the guide')
  await view.confirm({ type: 'Dialog' })
  assert.deepEqual(view.errors, [])
  assert.deepEqual(lanes(view)['To do'], ['Blocked on review'])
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
  assert.equal(two.read('/view/draft'), undefined, "the other viewer's draft is its own")
  await one.press({ role: 'button', text: 'Add' })
  await two.settled()
  assert.deepEqual(lanes(one)['To do'], ['Write the guide', 'Blocked on review', 'Ship it'])
  assert.deepEqual(lanes(two)['To do'], ['Write the guide', 'Blocked on review', 'Ship it'])
  assert.equal(one.valueOf({ type: 'Input' }), '')
  assert.equal(one.read('/view/draft'), undefined, 'the worker removed the draft, and holds none')

  await one.press({ type: 'BoardCard', label: 'Write the guide' })
  await two.press({ type: 'BoardCard', label: 'Ship it' })
  await one.settled()
  assert.deepEqual(drawerTexts(one)[0], 'Write the guide')
  assert.deepEqual(drawerTexts(two)[0], 'Ship it')
  await two.dismiss({ type: 'Drawer' })
  await one.settled()
  assert.equal(one.find({ type: 'Drawer' })?.props.open, true)
  assert.equal(two.find({ type: 'Drawer' })?.props.open, false)
  await one.close()
  await two.close()
})

test('a refused action shows its sentence, even one that changed nothing locally', async () => {
  const { fake } = await setUp()
  const view = await openSurface(fake)
  await view.press({ role: 'button', text: 'Add' })
  assert.deepEqual(
    view.refusals.map((each) => each.sentence),
    ['A task needs a title.'],
  )
  await view.close()
})

test('move() drags a card between lanes, and every viewer sees it', async () => {
  const { fake, panel } = await setUp()
  const one = await openSurface(fake, { viewerId: 'one' })
  const two = await openSurface(fake, { viewerId: 'two' })
  await one.move({ type: 'BoardCard', label: 'Write the guide' }, { toLaneId: 'done', index: 0 })
  await two.settled()
  assert.deepEqual(one.errors, [])
  assert.deepEqual(lanes(one), { 'To do': ['Blocked on review'], Done: ['Write the guide'] })
  assert.deepEqual(lanes(two), { 'To do': ['Blocked on review'], Done: ['Write the guide'] })
  assert.deepEqual(one.pendingEdits, [])
  assert.equal(panel.model('ws-app').read('/lanes/1/cards/0/key'), 't1')
  await one.close()
  await two.close()
})

test('a move is drawn before the worker answers it', async () => {
  const { fake } = await setUp()
  const view = await openSurface(fake)
  // A slow connection: what the worker sends waits.
  view.hold()
  await view.move({ type: 'BoardCard', label: 'Write the guide' }, { toLaneId: 'done', index: 0 })
  assert.deepEqual(lanes(view), { 'To do': ['Blocked on review'], Done: ['Write the guide'] })
  assert.equal(view.pendingEdits.length, 1)
  await view.release()
  assert.deepEqual(lanes(view), { 'To do': ['Blocked on review'], Done: ['Write the guide'] })
  assert.deepEqual(view.pendingEdits, [])
  await view.close()
})

test('a refused move goes back where it was, and the viewer has the sentence', async () => {
  const { fake } = await setUp()
  const view = await openSurface(fake)
  view.hold()
  await view.move({ type: 'BoardCard', label: 'Blocked on review' }, { toLaneId: 'done', index: 0 })
  assert.deepEqual(lanes(view), { 'To do': ['Write the guide'], Done: ['Blocked on review'] })
  await view.release()
  assert.deepEqual(lanes(view), { 'To do': ['Write the guide', 'Blocked on review'], Done: [] })
  assert.deepEqual(
    view.refusals.map((each) => each.sentence),
    ['A blocked task cannot be done yet.'],
  )
  await view.close()
})

test('a viewer that is behind is drawn from what it has, and catches up in order', async () => {
  const { fake, panel } = await setUp()
  const one = await openSurface(fake, { viewerId: 'one' })
  one.hold()
  panel.model('ws-app').update((draft) => {
    draft.lanes[1]!.cards.push({ key: 'x', title: 'Late', notes: '' })
  })
  await panel.settled()
  assert.deepEqual(lanes(one).Done, [], 'nothing new is drawn while the connection holds it')
  await one.release()
  assert.deepEqual(lanes(one).Done, ['Late'])
  await one.close()
})

test('a panel opened with an argument starts its view from it, and opening it again starts over', async () => {
  const panel = definePanel({
    id: 'task',
    layout: <Text>{bind('/view/focus')}</Text>,
    view: ({ args }) => {
      if (args === 'broken') throw new Error('No task is called broken.')
      return { focus: typeof args === 'string' ? args : 'nothing' }
    },
  })
  // The panel itself, with no fake host: the viewer opens it in no workspace.
  const view = await openSurface(panel, { args: 't1' })
  assert.equal(view.surfaceId, 'task')
  assert.equal(view.find({ type: 'Text' })?.text, 't1')
  await view.open('t2')
  assert.equal(view.find({ type: 'Text' })?.text, 't2')
  // A reopen that fails fails the open that the test awaits.
  await assert.rejects(view.open('broken'), /No task is called broken/u)
  assert.equal(view.find({ type: 'Text' })?.text, 't2')
  await view.close()
})

test('the reader takes a change of the whole model, and the viewer keeps its own view', async () => {
  const { fake, panel } = await setUp()
  const view = await openSurface(fake)
  await view.type({ type: 'Input', label: 'New task' }, 'Half typed')
  // More paths than one envelope holds: the worker sends the whole model.
  panel.model('ws-app').update((draft) => {
    const wide = draft as BoardModel & Record<string, unknown>
    for (let n = 0; n < 300; n++) wide[`k${n}`] = n
    draft.lanes[1]!.cards.push({ key: 'w', title: 'Wide', notes: '' })
  })
  await view.settled()
  assert.deepEqual(view.errors, [])
  assert.deepEqual(lanes(view).Done, ['Wide'])
  assert.equal(view.read('/k299'), 299)
  assert.equal(view.read('/view/draft'), 'Half typed')
  await view.close()
})

test('a card dropped in front of another lands before it, by beforeCardId', async () => {
  const { fake, panel } = await setUp()
  const view = await openSurface(fake)
  await view.move({ type: 'BoardCard', label: 'Blocked on review' }, { index: 0 })
  assert.deepEqual(view.errors, [])
  assert.deepEqual(lanes(view)['To do'], ['Blocked on review', 'Write the guide'])
  const move = (view.sent.at(-1)!.message as { action: { context: { $event: Record<string, unknown> } } }).action
    .context.$event
  assert.equal(move.beforeCardId, 't1')
  assert.equal(panel.model('ws-app').read('/lanes/0/cards/0/key'), 't2')
  await view.close()
})

test('the headless viewer subscribes again when the panel closes it, and starts from a fresh snapshot', async () => {
  // Hidden, so that the window draws few of them, though the reader holds every id.
  const texts = (prefix: string) =>
    Array.from({ length: 3000 }, (_, index) => Text({ id: `${prefix}${index}`, text: 'x', visible: false }))
  let pressed = 0
  const panel = definePanel({
    id: 'wide',
    layout: Stack({ children: [Button({ id: 'go', text: 'Go', onPress: action('go') }), ...texts('a')] }),
    actions: { go: () => void (pressed += 1) },
  })
  const view = await openSurface(panel, { viewerId: 'wide-viewer' })
  await view.press({ role: 'button', text: 'Go' })
  assert.equal(view.appliedEdit, 1)
  // 6,000 ids would pass what a reader holds, so the panel closes the subscription.
  panel.setLayout(Stack({ children: [Button({ id: 'go', text: 'Go on', onPress: action('go') }), ...texts('b')] }))
  await view.settled()
  assert.equal(view.resubscribed, 1)
  assert.equal(view.viewerId, 'wide-viewer~2')
  assert.equal(view.appliedEdit, 0)
  assert.deepEqual(view.errors, [])
  // The new subscription draws the new layout and answers its own presses.
  await view.press({ role: 'button', text: 'Go on' })
  assert.equal(pressed, 2)
  assert.equal(view.appliedEdit, 1)
  assert.deepEqual(view.errors, [])
  await view.close()
})

test('a layout that holds an Image is warned of, by definePanel and by the viewer, since BuildDog does not draw it yet', async () => {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  try {
    const panel = definePanel({
      id: 'board',
      model: () => ({}),
      view: () => ({}),
      layout: (
        <Stack>
          <Image src="media/logo.png" alt="The logo" />
        </Stack>
      ),
    })
    panel.setLayout(
      <Stack>
        <Image src="media/other.png" alt="Another" />
      </Stack>,
    )
    assert.deepEqual(warned.mock.calls, [
      [
        '[panel board] An Image is not drawn yet: BuildDog shows an empty frame in its place. Leave it out until BuildDog draws images.',
      ],
    ])
    const fake = createFakeMainHost({ manifest: MANIFEST, permissions: [] } as never)
    fake.host.registerPanels([panel])
    const view = await openSurface(fake)
    assert.deepEqual(view.warnings, [
      'An Image is not drawn yet: BuildDog shows an empty frame in its place. Leave it out until BuildDog draws images.',
    ])
    await view.close()
  } finally {
    warned.mockRestore()
  }
})
