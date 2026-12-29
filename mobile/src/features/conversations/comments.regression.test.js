const test = require("node:test");
const assert = require("node:assert/strict");
const build = "../../../.mobile-test-build/mobile/src/features/conversations";
const { commentToken, withComment, withoutComments } = require(`${build}/commentLogic.js`);
const { projectPullRequests, pullRequestRepository } = require(`${build}/projectOutputs.js`);
const { artifactCitation, artifactContentKey } = require(`${build}/chatArtifacts.js`);
const { splitQuoteDraft } = require(`${build}/quoteLogic.js`);
const { visualKey } = require("../../../.mobile-test-build/src/shared/chat-quotes.js");

const artifact = { id: "checkout", title: "Checkout", format: "page" };
const at = (x) => artifactCitation(artifact, 3, { spot: { x, y: 40 }, pick: null });
const keep = (draft, x, comment, instead) => {
  const token = commentToken({ citation: at(x), comment, ...(instead ? { instead } : {}) }, draft);
  return withComment(draft, token, instead);
};

test("a comment that is kept waits in the draft, numbered, beside the words that were typed", () => {
  const draft = keep(keep("and ship it", 10, " Bigger "), 20, "Blue");
  const { quotes, words } = splitQuoteDraft(draft);
  assert.equal(words, "and ship it");
  assert.deepEqual(quotes.map(({ n, comment }) => [n, comment]), [[1, "Bigger"], [2, "Blue"]]);
  // The open artifact finds its own among them by this key.
  assert.ok(quotes.every((quote) => quote.visual.key === visualKey(artifactContentKey("checkout", 3))));
});

test("a comment that is changed keeps its number and its place", () => {
  const draft = keep(keep("", 10, "Bigger"), 20, "Blue");
  const [first] = splitQuoteDraft(draft).quotes;
  const changed = splitQuoteDraft(keep(draft, 10, "Much bigger $& $1", first.token)).quotes;
  assert.deepEqual(changed.map(({ n, comment }) => [n, comment]), [[1, "Much bigger $& $1"], [2, "Blue"]]);
});

test("comments that were sent leave the rest of the draft as it was", () => {
  const draft = keep(keep("and ship it", 10, "Bigger"), 20, "Blue");
  const [first, second] = splitQuoteDraft(draft).quotes;
  assert.equal(splitQuoteDraft(withoutComments(draft, [first.token])).quotes[0].comment, "Blue");
  assert.equal(withoutComments(draft, [first.token, second.token]), "and ship it");
});

test("a comment that is too long is no quote", () => {
  assert.equal(commentToken({ citation: at(1), comment: "x".repeat(60_000) }, ""), null);
});

test("a project's pull requests are listed once, open ones first and the newest first", () => {
  const pr = (number, state) => ({ number, state, title: `PR ${number}`, url: `https://github.com/acme/app/pull/${number}` });
  const listed = projectPullRequests(
    { threads: [{ title: "Tax", pullRequests: [pr(3, "merged"), pr(5, "open")] }, { title: "Search" }] },
    [pr(5, "open"), pr(9, "closed"), pr(2, "open")],
  );
  assert.deepEqual(listed.map(({ pullRequest, thread }) => [pullRequest.number, thread]), [[5, "Tax"], [2, null], [9, null], [3, "Tax"]]);
  assert.equal(pullRequestRepository(pr(3, "open").url), "acme/app");
  assert.equal(pullRequestRepository("https://example.com/x"), null);
});
