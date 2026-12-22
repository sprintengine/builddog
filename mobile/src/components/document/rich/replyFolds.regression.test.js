/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const MarkdownIt = require("markdown-it");

const document = path.resolve(__dirname, "../../../../.mobile-test-build/mobile/src/components/document");
const { installReplyTags } = require(path.join(document, "rich/replyFolds.js"));
const { installReplyMarkup } = require(path.join(document, "rich/replyMarkup.js"));
const { MARKDOWN_OPTIONS, markdownRuns } = require(path.join(document, "markdownRuns.js"));

const md = MarkdownIt(MARKDOWN_OPTIONS);
installReplyMarkup(md);
installReplyTags(md);
const flat = (tokens) => tokens.flatMap((token) => (token.children?.length ? flat(token.children) : [token]));
// The reply as nested words: a tag as `[name …]`, and the text as it is written.
const NAMED = /^(fold|fold_summary|kbd|sub|sup|mark|strong|list_item)_(open|close)$/u;
const drawn = (source) =>
  flat(md.parse(source, {}))
    .map((token) => {
      const named = NAMED.exec(token.type);
      if (named) return named[2] === "open" ? `[${named[1]} ` : "]";
      return token.type === "softbreak" ? " " : token.content;
    })
    .join("");

test("line breaks, key caps, small letters and highlights are read in a line", () => {
  assert.equal(drawn("Press <kbd>Esc</kbd> or <mark>this **one**</mark>"), "Press [kbd Esc] or [mark this [strong one]]");
  assert.equal(drawn("one<br>two<br/>three"), "one\ntwo\nthree");
  // A text run stays on its line, so small digits are the characters that say so.
  assert.equal(drawn("H<sub>2</sub>O, x<sup>2</sup>, 1<sup>st</sup>"), "H[sub ₂]O, x[sup ²], 1[sup st]");
});

test("a fold holds its title and the blocks between its tags, and folds nest", () => {
  assert.equal(
    drawn("Before\n\n<details>\n<summary>The **log**</summary>\n\n- one\n- two\n\n</details>\n\nAfter"),
    "Before[fold [fold_summary The [strong log]][list_item one][list_item two]]After",
  );
  assert.equal(
    drawn("<details><summary>A</summary>\n\n<details><summary>B</summary>deep</details>\n\n</details>"),
    "[fold [fold_summary A][fold [fold_summary B]deep]]",
  );
  assert.equal(drawn("<details>\n\nno title\n\n</details>"), "[fold no title]");
});

test("a fold's title is a line, with no paragraph around it", () => {
  const types = md.parse("<details><summary>A</summary>body</details>", {}).map((token) => token.type);
  assert.deepEqual(types, [
    "fold_open",
    "fold_summary_open",
    "inline",
    "fold_summary_close",
    "paragraph_open",
    "inline",
    "paragraph_close",
    "fold_close",
  ]);
});

test("every other tag, one with an attribute and one with no partner stay text", () => {
  for (const source of [
    "a <span>b</span>",
    "<div>b</div>",
    "a <kbd class=x>b</kbd>",
    "a <kbd>b",
    "a b</mark>",
    "<details open>",
    "<summary>alone</summary>",
    "Use <details> to fold a part.",
  ])
    assert.equal(drawn(source), source);
  assert.equal(drawn("<details>\n<summary>More</summary>\n\nnever closed"), "<details> <summary>More</summary>never closed");
  // A pair reaches across no emphasis.
  assert.equal(drawn("<kbd>a **b</kbd> c**"), "<kbd>a [strong b</kbd> c]");
  assert.equal(drawn("`<br>`\n\n```\n<kbd>x</kbd>\n```"), "<br><kbd>x</kbd>\n");
});

test("a long reply is not cut through a fold", () => {
  const body = `<details>\n<summary>Log</summary>\n\n${Array.from({ length: 40 }, (_, line) => `Line ${line} of a long log.\n`).join("\n")}\n</details>\n\nDone.`;
  assert.deepEqual(markdownRuns(body, md, { fromLength: 0 }), [body]);
});
