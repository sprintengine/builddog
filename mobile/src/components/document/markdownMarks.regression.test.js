/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const MarkdownIt = require("markdown-it");

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const { installMarkdownMarks } = require(path.join(buildRoot, "src/components/document/markdownMarks.js"));
const { MARKDOWN_OPTIONS } = require(path.join(buildRoot, "src/components/document/markdownRuns.js"));

const md = MarkdownIt(MARKDOWN_OPTIONS);
installMarkdownMarks(md);
const flat = (tokens) => tokens.flatMap((token) => [token, ...flat(token.children ?? [])]);
const read = (source) => flat(md.parse(source, {}));
const words = (source) => read(source).filter((token) => token.type === "text").map((token) => token.content);
const marks = (source, type, name) => read(source).filter((token) => token.type === type).map((token) => token.attrGet(name));

test("an alert's marker becomes its kind and leaves the text", () => {
  for (const kind of ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"])
    assert.deepEqual(marks(`> [!${kind}]\n> Mind the gap.`, "blockquote_open", "alert"), [kind.toLowerCase()]);
  assert.deepEqual(words("> [!NOTE]\n> Mind the gap."), ["Mind the gap."]);
  assert.deepEqual(words("> [!TIP]\n>\n> - one"), ["one"]);
  // The marker is alone on its line, or it is a quote's own words.
  for (const source of ["> [!NOTE] Mind the gap.", "> [!SHOUT]\n> Mind the gap.", "> Mind the gap."])
    assert.deepEqual(marks(source, "blockquote_open", "alert"), [null], source);
});

test("a checklist's boxes become whether each is done, and leave the text", () => {
  const list = "- [x] ship **it**\n- [ ] rest\n- [X] nap\n- plain";
  assert.deepEqual(marks(list, "list_item_open", "checked"), ["true", "false", "true", null]);
  assert.deepEqual(words(list).join("|"), "ship |it||rest|nap|plain");
  assert.deepEqual(marks("1. [x] first", "list_item_open", "checked"), ["true"]);
  for (const source of ["- [x]", "- [y] no", "- [x](https://example.com)"])
    assert.deepEqual(marks(source, "list_item_open", "checked"), [null], source);
});
