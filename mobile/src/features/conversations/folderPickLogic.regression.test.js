/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

// New's folder picker on the phone: the folder inside another, spelled as the
// desktop spells its paths, what a folder is called, and which folders the
// list leaves out.

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const { childFolderPath, folderName, newChatStartKey, shownFolders } = require(
  path.join(buildRoot, "src/features/conversations/folderPickLogic.js"),
);

test("a folder inside another goes on with the separator the desktop writes", () => {
  assert.equal(childFolderPath("/Users/dev", "code"), "/Users/dev/code");
  assert.equal(childFolderPath("/Users/dev/", "code"), "/Users/dev/code");
  assert.equal(childFolderPath("/", "Users"), "/Users");
  assert.equal(childFolderPath("C:\\Users\\dev", "code"), "C:\\Users\\dev\\code");
  assert.equal(childFolderPath("C:\\", "Users"), "C:\\Users");
});

test("a folder is called by the last name in its path", () => {
  assert.equal(folderName("/Users/dev/code/website"), "website");
  assert.equal(folderName("/Users/dev/code/website/"), "website");
  assert.equal(folderName("C:\\Users\\dev"), "dev");
  assert.equal(folderName("/"), "/");
});

test("the list leaves out folders whose names start with a dot", () => {
  const folders = [
    { name: ".cache", repository: false },
    { name: "code", repository: false },
    { name: ".config", repository: false },
    { name: "website", repository: true },
  ];
  assert.deepEqual(
    shownFolders(folders).map((folder) => folder.name),
    ["code", "website"],
  );
});

test("each place a chat can start has a key of its own", () => {
  const keys = [
    newChatStartKey({ kind: "project", workspaceId: "ws-1" }),
    newChatStartKey({ kind: "folder", folder: "/Users/dev/code", repository: false }),
    newChatStartKey({ kind: "none" }),
  ];
  assert.equal(new Set(keys).size, keys.length);
});
