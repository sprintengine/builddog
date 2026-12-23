/* global __dirname */
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { test } = require("node:test");

let read = async () => "";
Module._load = ((load) =>
  function (request, ...rest) {
    if (request === "expo-clipboard") return { setStringAsync: async () => true, getStringAsync: () => read() };
    return load.call(this, request, ...rest);
  })(Module._load);

const build = path.resolve(__dirname, "../../.mobile-test-build/mobile/src");
const { readClipboard } = require(path.join(build, "components/clipboard.js"));

test("the clipboard's words are read, and one that is empty or refused reads as nothing", async () => {
  read = async () => "one\ntwo";
  assert.equal(await readClipboard(), "one\ntwo");
  read = async () => "";
  assert.equal(await readClipboard(), "");
  read = async () => {
    throw new Error("refused");
  };
  assert.equal(await readClipboard(), "");
});
