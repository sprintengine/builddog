/* global __dirname */
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { test } = require("node:test");

// Whether the phone shows Dog's button for a desktop: the desktop serves him,
// this phone is the owner's own device there, and he is turned on there.

// The module reaches the desktop's chat list, which loads the phone's file
// module. Nothing here reads a file, so an empty one stands in for it.
Module._load = ((load) =>
  function (request, ...rest) {
    if (request === "expo-file-system/legacy") return {};
    return load.call(this, request, ...rest);
  })(Module._load);

const buildRoot = path.resolve(__dirname, "../../.mobile-test-build");
const { dogOffered, dogIsOn } = require(path.join(buildRoot, "mobile/src/api/dogChat.js"));
const { STUDIO_SCOPES } = require(path.join(buildRoot, "packages/studio-protocol/src/scopes.js"));

// What a desktop says to the owner's own phone (`machine:operate`): every
// scope but deciding who else reaches the machine.
const OWNERS = STUDIO_SCOPES.filter((scope) => scope !== "access:manage");

const welcome = ({ capabilities = ["dog", "agent-settings"], owner = true, scopes = OWNERS } = {}) => ({
  capabilities,
  grant: { clientId: "tailnet:phone", name: "android-phone", owner, scopes, ceiling: "bypass" },
});

test("the owner's own phone is offered Dog by a desktop that serves him", () => {
  assert.equal(dogOffered(welcome()), true);
});

test("a guest phone, a desktop from before Dog and a desktop not heard from are not offered him", () => {
  assert.equal(dogOffered(welcome({ owner: false })), false, "a guest holding every scope is still a guest");
  assert.equal(dogOffered(welcome({ capabilities: ["agent-settings"] })), false, "a desktop from before Dog");
  assert.equal(dogOffered(welcome({ capabilities: ["dog"] })), false, "a desktop that cannot say whether he is on");
  assert.equal(dogOffered(null), false);
});

test("Dog is on only where the desktop says so, as on the desktop", () => {
  assert.equal(dogIsOn({ dog: { enabled: true, model: null, compactFloorTokens: null } }), true);
  assert.equal(dogIsOn({ dog: { enabled: false, model: null, compactFloorTokens: null } }), false);
  assert.equal(dogIsOn({ dog: { enabled: null, model: null, compactFloorTokens: null } }), false, "unset reads as off");
  assert.equal(dogIsOn({}), false, "no Dog settings at all reads as off");
  assert.equal(dogIsOn(null), false);
});
