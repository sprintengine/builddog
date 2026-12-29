/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const MarkdownIt = require("markdown-it");

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const { markdownParts, markdownPartPick } = require(path.join(buildRoot, "src/components/document/markdownParts.js"));
const { MARKDOWN_OPTIONS } = require(path.join(buildRoot, "src/components/document/markdownRuns.js"));

const md = MarkdownIt(MARKDOWN_OPTIONS);
const cut = (body) => markdownParts(body, md).map(({ tag, nth, source }) => [tag, nth, source.trim()]);

test("a document is cut into what a finger can point at, each with its place among its kind", () => {
  assert.deepEqual(
    cut("# Plan\n\nWe open it slowly.\n\nSetext\n---\n\n- One\n- Two\n  - Under two\n\n3. Three\n4. Four\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n```js\ngo()\n```\n\n> Careful\n"),
    [
      ["h1", 1, "# Plan"],
      ["p", 1, "We open it slowly."],
      ["h2", 1, "Setext\n---"],
      ["li", 1, "- One"],
      ["li", 2, "- Two\n  - Under two"],
      // An ordered item keeps its own number, so it reads the same alone.
      ["li", 3, "3. Three"],
      ["li", 4, "4. Four"],
      ["table", 1, "| A | B |\n| - | - |\n| 1 | 2 |"],
      ["pre", 1, "```js\ngo()\n```"],
      ["blockquote", 1, "> Careful"],
    ],
  );
});

test("a document whose blocks share a link's address is not cut, and neither is an empty one", () => {
  const shared = "See [the page][1].\n\n[1]: https://example.com\n";
  assert.deepEqual(cut(shared), [["div", 1, shared.trim()]]);
  assert.deepEqual(cut(""), [["div", 1, ""]]);
});

test("a part that was tapped says its words and where it is, and its HTML cannot be mistaken for more", () => {
  const [part] = markdownParts("- Use  `<b>` & go\n", md);
  const rect = { x: 0, y: 10, width: 300, height: 20 };
  assert.deepEqual(markdownPartPick(part, "Use  <b> & go", rect), {
    selector: "li:nth-of-type(1)",
    tagName: "li",
    text: "Use <b> & go",
    attributes: {},
    outerHtml: "<li>Use &lt;b&gt; &amp; go</li>",
    rect,
  });
});
