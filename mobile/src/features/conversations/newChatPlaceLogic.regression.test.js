/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

// What New keeps from each desktop's last answers, so that it opens whole in
// its first frame: what is read back off the disk, the bound on each kind,
// and what goes with a desktop whose pairing is gone.

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const {
  MOST_NEW_CHAT_PLACES,
  NO_PLACE_FACTS,
  emptyNewChatPlaces,
  newChatPlacesFor,
  newChatPlacesJoined,
  newChatPlacesWith,
  newChatWorktreeKey,
  normalizeNewChatPlaces,
} = require(path.join(buildRoot, "src/features/conversations/newChatPlaceLogic.js"));

const claude = { id: "claude-code", displayName: "Claude Code", supportsModelSelection: true, models: [] };

test("what is read back keeps the entries and drops anything that is not one", () => {
  const read = normalizeNewChatPlaces({
    runtimes: { "d-1": [claude, { id: 3 }], "d-2": "nope" },
    places: {
      "d-1\nproject:w1": { hue: 120, folderPath: "/srv/app", checkout: { branch: "main", worktree: null }, git: true },
      "d-1\nproject:w2": 7,
    },
    worktrees: { "d-1\n/srv/app": false, "d-1\n/srv/other": "off" },
  });
  assert.deepEqual(read.runtimes, { "d-1": [claude] });
  assert.deepEqual(read.places, {
    "d-1\nproject:w1": {
      hue: 120,
      folderPath: "/srv/app",
      checkout: { branch: "main", worktree: null, mainBranch: null },
      git: true,
    },
  });
  assert.deepEqual(read.worktrees, { "d-1\n/srv/app": false });
  assert.deepEqual(normalizeNewChatPlaces("garbage"), emptyNewChatPlaces());
  assert.deepEqual(NO_PLACE_FACTS, { hue: null, folderPath: null, checkout: null, git: null });
});

test("each kind keeps its newest entries, and a write makes its entry the newest", () => {
  let held = emptyNewChatPlaces();
  for (let index = 0; index < MOST_NEW_CHAT_PLACES + 5; index += 1) {
    held = newChatPlacesWith(held, "worktrees", newChatWorktreeKey("d-1", `/srv/p${index}`), true);
  }
  const keys = Object.keys(held.worktrees);
  assert.equal(keys.length, MOST_NEW_CHAT_PLACES);
  assert.equal(keys[0], "d-1\n/srv/p5", "the oldest went first");
  held = newChatPlacesWith(held, "worktrees", "d-1\n/srv/p5", false);
  assert.equal(Object.keys(held.worktrees).at(-1), "d-1\n/srv/p5");
  assert.equal(held.worktrees["d-1\n/srv/p5"], false);
});

test("a desktop that is no longer paired takes what was kept for it", () => {
  let held = emptyNewChatPlaces();
  held = newChatPlacesWith(held, "runtimes", "d-1", [claude]);
  held = newChatPlacesWith(held, "runtimes", "d-2", [claude]);
  held = newChatPlacesWith(held, "places", "d-2\nproject:w1", { ...NO_PLACE_FACTS, hue: 1 });
  held = newChatPlacesWith(held, "worktrees", "d-2\n/srv/app", false);
  held = newChatPlacesWith(held, "worktrees", "d-1\n/srv/app", true);
  const kept = newChatPlacesFor(held, ["d-1"]);
  assert.deepEqual(Object.keys(kept.runtimes), ["d-1"]);
  assert.deepEqual(kept.places, {});
  assert.deepEqual(kept.worktrees, { "d-1\n/srv/app": true });
});

test("what the phone holds when its file is read wins over the file", () => {
  const stored = newChatPlacesWith(emptyNewChatPlaces(), "worktrees", "d-1\n/srv/app", true);
  const held = newChatPlacesWith(emptyNewChatPlaces(), "worktrees", "d-1\n/srv/app", false);
  assert.equal(newChatPlacesJoined(stored, held).worktrees["d-1\n/srv/app"], false);
});
