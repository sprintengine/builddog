/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

// What a pairing's scopes let the phone do. The phone reads them by the
// desktop's own rule, so an owner's grant that names no family is not taken
// for less than it is.

const buildRoot = path.resolve(__dirname, "../../.mobile-test-build");
const { describePairingGrant, pairingMay } = require(path.join(buildRoot, "mobile/src/api/pairingGrant.js"));

const holding = (...tailnetScopes) => ({ tailnetScopes });

test("the owner's own device may do what every family names", () => {
  const introduced = holding("machine:operate");
  for (const permission of ["workspace:read", "workspace:operate", "conversation:read", "conversation:operate"])
    assert.equal(pairingMay(introduced, permission), true, permission);
  assert.equal(pairingMay(introduced, "access:manage"), false, "who else reaches the machine stays the machine's");
});

test("a family scope carries its own family, and operate carries read", () => {
  assert.equal(pairingMay(holding("workspace:operate"), "workspace:read"), true);
  assert.equal(pairingMay(holding("workspace:read"), "workspace:operate"), false);
  assert.equal(pairingMay(holding("conversation:operate"), "workspace:read"), false);
  assert.equal(pairingMay(holding("terminal:control"), "workspace:read"), false, "a retired scope carries nothing");
  assert.equal(pairingMay(holding(), "conversation:read"), false);
});

test("a desktop's page says the grant in words, and the owner's as the whole that it is", () => {
  assert.equal(describePairingGrant(holding("machine:operate")), "everything except managing pairing");
  assert.equal(describePairingGrant(holding("workspace:read", "conversation:operate")), "chats, desktop state");
  assert.equal(describePairingGrant(holding("conversation:read")), "chats (read only)");
  assert.equal(describePairingGrant(holding()), "no access");
});
