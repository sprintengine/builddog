// The worker of the cross-client gate's test extension (tests/cross-client/extensions.ts).
//
// Its `counter` panel is one line of words and two buttons. A press on "Add
// one" is answered here: the count grows, the line says who pressed, and the
// count is kept in the extension's own storage, so a worker that starts again
// draws what the last one left. A press on "Refuse" is refused in a sentence.
//
// The `older` and `newer` panels are the same small layout, sent as written
// for the catalogue before the one that this BuildDog draws and for the one
// after it: what a client meets when it and its server are on different
// versions. A client draws the older one and refuses the newer one.
//
// The `door` draws its own page in a frame (door.js). A frame's call to the
// `ring` method is answered here as the client that drew the frame, and the
// worker pushes who rang to every open frame.
//
// The `board` door is merged by a client from every server that has the
// extension: its one item is joined with the other servers' items, and its
// count is added up with theirs. Each worker names its item by its own process,
// so the gate can tell which server's item it presses. A press on an item adds
// one to that server's count only.
//
// It imports the SDK, which it does not carry: the server lends it its own.

const { COMPONENT_CATALOG_ID, Button, Heading, List, ListItem, Stack, Text, action, bind, definePanel, each } = require(
  '@builddog/extension-sdk/surfaces',
)
const { getModuleStorage } = require('@builddog/extension-sdk')

const REFUSAL = 'The gate panel refuses this press.'

/** The line that every viewer reads: how often the button was pressed, and who pressed it last. */
function line(count, by) {
  return count === 0 ? 'Nobody has pressed yet.' : `Pressed ${count} times, last by ${by}.`
}

/** A panel's server that says its surfaces are written for another catalogue. */
function writtenFor(panel, catalogId) {
  const { server } = panel
  return {
    id: panel.id,
    server: {
      id: server.id,
      subscribe: (viewer) =>
        server.subscribe({
          ...viewer,
          send: (down) =>
            viewer.send({
              ...down,
              ...(down.messages
                ? {
                    messages: down.messages.map((message) =>
                      message.createSurface
                        ? { ...message, createSurface: { ...message.createSurface, catalogId } }
                        : message,
                    ),
                  }
                : {}),
            }),
        }),
      reopen: (...args) => server.reopen(...args),
      receive: (...args) => server.receive(...args),
      unsubscribe: (...args) => server.unsubscribe(...args),
    },
  }
}

exports.activate = (studio) => {
  // The door's frame rings the worker, and every open frame hears who rang.
  studio.registerMethods({
    ring: {
      access: 'operate',
      params: () => ({ ok: true, params: {} }),
      handler: (_params, { clientId }) => {
        studio.emit('rang', { by: clientId })
        return { ok: true, result: { by: clientId } }
      },
    },
  })
  if (!studio.supports('surface-panels')) return
  const storage = getModuleStorage(studio)
  const keyOf = (workspaceId) => `counter.${workspaceId ?? 'none'}`

  const counter = definePanel({
    id: 'counter',
    layout: Stack({
      gap: 'md',
      children: [
        Heading({ text: 'Gate counter' }),
        Text({ text: bind('/line') }),
        Button({ text: 'Add one', onPress: action('add') }),
        Button({ text: 'Refuse', onPress: action('refuse') }),
      ],
    }),
    async load(workspaceId) {
      const stored = await storage.get({ key: keyOf(workspaceId) })
      return stored.ok && stored.found ? stored.value : { count: 0, line: line(0, '') }
    },
    actions: {
      add: async ({ model, viewer, workspaceId }) => {
        const by = viewer.invoker.deviceName ?? viewer.invoker.clientId
        model.update((draft) => {
          draft.count += 1
          draft.line = line(draft.count, by)
        })
        await storage.set({ key: keyOf(workspaceId), value: model.read() })
      },
      refuse: ({ edit }) => edit.refuse(REFUSAL),
    },
  })

  const board = definePanel({
    id: 'board',
    layout: Stack({
      gap: 'md',
      children: [
        Text({ text: bind('/count') }),
        List({
          children: each(
            '/items',
            'id',
            ListItem({ title: bind('title'), onPress: action('pick', { context: { id: bind('id') } }) }),
          ),
        }),
      ],
    }),
    load: () => ({ count: 1, items: [{ id: 'i1', title: `Item of worker ${process.pid}` }] }),
    actions: {
      pick: ({ model }) => model.update((draft) => {
        draft.count += 1
      }),
    },
  })

  const version = Number(COMPONENT_CATALOG_ID.split('/').at(-1))
  const small = (id, words) =>
    definePanel({ id, layout: Stack({ children: [Text({ text: words })] }), load: () => ({}) })
  studio.registerPanels([
    counter,
    board,
    writtenFor(small('older', 'Written for an older catalogue.'), `builddog/catalog/${version - 1}`),
    writtenFor(small('newer', 'Written for a newer catalogue.'), `builddog/catalog/${version + 1}`),
  ])
}
