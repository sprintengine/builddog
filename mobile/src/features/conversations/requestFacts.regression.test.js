const test = require("node:test");
const assert = require("node:assert/strict");

const { requestFacts } = require("../../../.mobile-test-build/mobile/src/features/conversations/requestFacts.js");

test("a command is the command, and nothing else is shown for it", () => {
  assert.deepEqual(requestFacts({ command: "npm test", description: "Run the tests" }), { command: "npm test" });
});

test("a file or an address is said on its own, and its whole input waits behind Details only when there is more", () => {
  assert.deepEqual(requestFacts({ path: "app.json" }), { target: "app.json" });
  const edit = requestFacts({ file_path: "src/a.ts", old_string: "a", new_string: "b" });
  assert.equal(edit.target, "src/a.ts");
  assert.match(edit.details, /"new_string": "b"/);
  assert.deepEqual(requestFacts({ url: "https://example.com" }), { target: "https://example.com" });
});

test("an input with neither is all behind Details, and none is nothing", () => {
  assert.match(requestFacts({ query: "x" }).details, /"query"/);
  assert.deepEqual(requestFacts({}), {});
  assert.deepEqual(requestFacts(undefined), {});
});
