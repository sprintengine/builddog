/* global __dirname */
// An extension's surface panels from the phone. The phone lists a desktop's
// surface panels on the Studio protocol, and draws one through the session
// that every client shares: a press or an edit goes up as an action with its
// number and a command id, the reader draws it ahead while the worker has it,
// and what the viewer may do is the pairing's grant, which the worker reads.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const buildRoot = path.resolve(__dirname, "../../.mobile-test-build");
const { listSurfacePanels, openSurfacePanel } = require(path.join(buildRoot, "mobile/src/api/surfacePanels.js"));
const { closeDesktopStudios } = require(path.join(buildRoot, "mobile/src/api/desktopStudio.js"));
const { fakeDesktopStudio } = require(path.join(buildRoot, "mobile/src/__verify__/fakeDesktopStudio.js"));
const { Board, BoardCard, Button, Lane, Stack, action, bind, definePanel, each } = require(
  path.join(buildRoot, "packages/extension-sdk/src/surfaces/index.js"),
);

let desktops = 0;
/** A paired desktop of its own for each case: the phone keeps one connection per desktop. */
const target = () => ({ baseUrl: `http://mac-mini-${++desktops}:4100`, deviceToken: "mctn_example" });

const contributions = {
  extensions: [
    {
      id: "local.tasks",
      extension: { contributes: { panels: [{ id: "tasks", title: "Tasks", ui: "surface" }, { id: "page", title: "Page", ui: "page" }] } },
    },
  ],
};

test("the phone lists the surface panels of a desktop that serves them to its pairing", async () => {
  const desktop = fakeDesktopStudio({
    scopes: ["conversation:read", "extensions:read"],
    answer: (method) => (method === "extension.contributions" ? contributions : {}),
  });
  const listed = await listSurfacePanels(target(), { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket });
  assert.ok(listed.ok);
  assert.deepEqual(
    listed.data.map((panel) => [panel.extensionId, panel.panelId, panel.title]),
    [["local.tasks", "tasks", "Tasks"]],
  );

  // A desktop from before surface panels lists none, and is not asked.
  const older = fakeDesktopStudio({
    scopes: ["conversation:read", "extensions:read"],
    answer: () => contributions,
    withoutCapabilities: ["surface-panels"],
  });
  const none = await listSurfacePanels(target(), { fetchImpl: older.fetchImpl, WebSocket: older.WebSocket });
  assert.ok(none.ok);
  assert.deepEqual(none.data, []);
  assert.equal(older.requests.some((request) => request.method === "extension.contributions"), false);

  // A pairing whose grant does not reach extensions is not asked either.
  const narrow = fakeDesktopStudio({ scopes: ["conversation:read"], answer: () => contributions });
  const unseen = await listSurfacePanels(target(), { fetchImpl: narrow.fetchImpl, WebSocket: narrow.WebSocket });
  assert.ok(unseen.ok);
  assert.deepEqual(unseen.data, []);
  closeDesktopStudios();
});

function tasksPanel(heard) {
  return definePanel({
    id: "tasks",
    layout: Stack({
      children: [
        Board({
          label: "Tasks",
          onMove: action("task.move"),
          children: each(
            "/lanes",
            "key",
            Lane({
              laneId: bind("key"),
              title: bind("title"),
              children: each("cards", "key", BoardCard({ cardId: bind("key"), title: bind("title"), draggable: true })),
            }),
          ),
        }),
        Button({ text: "Archive", onPress: action("task.archive") }),
      ],
    }),
    load: () => ({
      lanes: [
        { key: "todo", title: "To do", cards: [{ key: "a", title: "Alpha" }] },
        { key: "done", title: "Done", cards: [] },
      ],
    }),
    actions: {
      "task.move": (event) => {
        heard.push(event);
        // The worker takes its time, so the phone draws the move ahead meanwhile.
        return new Promise((resolve) => setTimeout(resolve, 30));
      },
      "task.archive": ({ edit }) => edit.refuse("Nothing is done yet."),
    },
  });
}

/** A client that carries a panel's envelopes as a desktop's Studio does, for a pairing with these grants. */
function studioOver(panel, grants) {
  const invoker = { clientId: "phone-pairing", deviceName: "Phone", grants };
  let listener = null;
  const subscriptions = [];
  const actions = [];
  let current = "";
  let made = 0;
  const client = {
    subscribe(_topic, params, heard) {
      subscriptions.push(structuredClone(params));
      listener = heard.onPayload;
      const id = `viewer-${(made += 1)}`;
      current = id;
      void panel.server.subscribe({
        id,
        workspaceId: params.workspaceId,
        invoker,
        send: (down) => listener?.({ type: "down", viewer: id, down }),
        close: () => undefined,
      });
      return () => panel.server.unsubscribe(current);
    },
    async request(method, params) {
      if (method === "surfaces.act") {
        actions.push({ viewer: params.viewer, commandId: params.commandId, edit: params.up.edit });
        if (params.viewer === current) await panel.server.receive(params.viewer, params.up, invoker);
      }
      return {};
    },
  };
  return { client, subscriptions, actions };
}

const settle = async (panel) => {
  await panel.settled();
  await new Promise((resolve) => setTimeout(resolve, 80));
};

/** The first node of a type in a drawn tree. */
function find(node, type) {
  if (!node || typeof node !== "object") return null;
  if (node.type === type) return node;
  for (const child of node.children ?? []) {
    const found = find(child, type);
    if (found) return found;
  }
  return null;
}

const laneCards = (tree, laneId) =>
  find(tree, "Board")
    .children.find((lane) => lane.props.id === laneId)
    .children.filter((child) => child.type === "BoardCard")
    .map((card) => card.props.id);

function open(studio) {
  let commands = 0;
  return openSurfacePanel({
    client: studio.client,
    extensionId: "local.tasks",
    panelId: "tasks",
    workspaceId: "ws-chat",
    commandId: () => `cmd-${(commands += 1)}`,
    openUrl: () => undefined,
    openChat: () => undefined,
    openFile: () => undefined,
    locale: "en",
  });
}

test("a card moved on the phone goes up numbered under a command id, and is drawn ahead while the worker has it", async () => {
  const heard = [];
  const panel = tasksPanel(heard);
  const studio = studioOver(panel, ["extension:read", "extension:operate"]);
  const session = open(studio);
  try {
    await settle(panel);
    assert.deepEqual(studio.subscriptions[0], { extensionId: "local.tasks", panelId: "tasks", workspaceId: "ws-chat" });
    const drawn = session.state().view;
    assert.ok(drawn.ok);
    assert.deepEqual(laneCards(drawn.tree, "todo"), ["a"]);

    const onMove = find(drawn.tree, "Board").props.onMove.$callback;
    session.dispatch(onMove, [{ cardId: "a", fromLaneId: "todo", toLaneId: "done", index: 0 }], { edit: 1, gesture: false });
    // Drawn where the person put it before the worker answers.
    assert.deepEqual(session.state().pendingEdits, [1]);
    assert.deepEqual(laneCards(session.state().view.tree, "done"), ["a"]);

    await settle(panel);
    assert.equal(studio.actions.length, 1);
    assert.equal(studio.actions[0].commandId, "cmd-1");
    assert.equal(studio.actions[0].edit, 1, "the move's number goes up with it");
    assert.equal(heard.length, 1);
    assert.equal(heard[0].name, "task.move");
    assert.match(JSON.stringify(heard[0].context), /"toLaneId":"done"/u);
    assert.equal(heard[0].workspaceId, "ws-chat");
  } finally {
    session.close();
  }
});

test("a pairing that may only look is refused by the worker, which says so on the panel", async () => {
  const heard = [];
  const panel = tasksPanel(heard);
  const studio = studioOver(panel, ["extension:read"]);
  const session = open(studio);
  try {
    await settle(panel);
    const archive = find(session.state().view.tree, "Button").props.onPress.$callback;
    session.dispatch(archive, [], { gesture: true });
    await settle(panel);
    assert.equal(session.state().refused, "Phone may look at this panel but not change it.");
    assert.equal(heard.length, 0);
  } finally {
    session.close();
  }
});
