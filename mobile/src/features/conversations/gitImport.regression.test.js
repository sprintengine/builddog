/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

// Import from Git on the phone: where the desktop's `gh` stands, which
// repositories the typed text shows and when more are read, what a tapped
// row or a typed URL asks the desktop to clone, and how the clone is said.

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const {
  MAX_REPOSITORY_PAGES,
  cloneFolderName,
  cloneOutcome,
  cloneProgressShare,
  cloneRequest,
  describeCloneProgress,
  filterRepositories,
  githubAccountOf,
  repositoryAge,
  repositorySource,
  shouldReadMore,
  typedSource,
} = require(path.join(buildRoot, "src/features/conversations/gitImportLogic.js"));

const repository = (fullName, updatedAt = null) => ({
  fullName,
  name: fullName.split("/")[1],
  description: null,
  updatedAt,
  cloneUrl: `https://github.com/${fullName}.git`,
});
const listed = [repository("acme/website"), repository("acme/api"), repository("acme/Design-System")];

test("a desktop whose gh holds a login lists its repositories", () => {
  const probes = [
    { id: "git", resolved: true, version: "git version 2.47.0" },
    { id: "gh", resolved: true, version: "gh version 2.63.0", auth: { login: "acme-dev" } },
  ];
  assert.equal(githubAccountOf(probes), "signed-in");
});

test("a desktop whose gh is there without a login is offered the sign-in", () => {
  assert.equal(githubAccountOf([{ id: "gh", resolved: true, version: "gh version 2.63.0" }]), "signed-out");
});

test("a desktop without gh, or one that could not say, lists nothing and offers nothing", () => {
  assert.equal(githubAccountOf([{ id: "gh", resolved: false, reason: "not_installed" }]), "absent");
  assert.equal(githubAccountOf([{ id: "gh", resolved: false, reason: "probe_failed" }]), "absent");
  assert.equal(githubAccountOf([{ id: "git", resolved: true, version: "git version 2.47.0" }]), "absent");
  assert.equal(githubAccountOf([]), "absent");
  // gh in one of the desktop's WSL machines is not the gh that lists here.
  assert.equal(
    githubAccountOf([{ id: "gh", resolved: true, version: "gh", auth: { login: "acme-dev" }, machine: { hostId: "wsl:Ubuntu", label: "Ubuntu" } }]),
    "absent",
  );
});

test("typing filters the rows by owner/name, whatever the case", () => {
  assert.deepEqual(filterRepositories(listed, "").map((row) => row.fullName), ["acme/website", "acme/api", "acme/Design-System"]);
  assert.deepEqual(filterRepositories(listed, "  ").length, 3);
  assert.deepEqual(filterRepositories(listed, "WEB").map((row) => row.fullName), ["acme/website"]);
  assert.deepEqual(filterRepositories(listed, "design-sys").map((row) => row.fullName), ["acme/Design-System"]);
  assert.deepEqual(filterRepositories(listed, "acme/a").map((row) => row.fullName), ["acme/api"]);
  assert.deepEqual(filterRepositories(listed, "nothing-here"), []);
});

test("a GitHub address pasted whole shows the row that it names", () => {
  assert.deepEqual(
    filterRepositories(listed, "https://github.com/acme/website/tree/main").map((row) => row.fullName),
    ["acme/website"],
  );
});

test("more pages are read only while the filter finds nothing and the desktop has more, up to the cap", () => {
  assert.equal(shouldReadMore({ text: "zebra", shown: 0, more: true, pages: 1 }), true);
  assert.equal(shouldReadMore({ text: "zebra", shown: 1, more: true, pages: 1 }), false, "a match stops the reading");
  assert.equal(shouldReadMore({ text: "zebra", shown: 0, more: false, pages: 1 }), false, "the desktop has no more");
  assert.equal(shouldReadMore({ text: "zebra", shown: 0, more: true, pages: MAX_REPOSITORY_PAGES }), false);
  assert.equal(MAX_REPOSITORY_PAGES, 10);
  assert.equal(shouldReadMore({ text: "", shown: 0, more: true, pages: 1 }), false, "nothing typed is no search");
  // Another host's address names nothing in a GitHub list.
  assert.equal(shouldReadMore({ text: "https://gitlab.com/acme/api", shown: 0, more: true, pages: 1 }), false);
  assert.equal(shouldReadMore({ text: "https://github.com/acme/old-site", shown: 0, more: true, pages: 1 }), true);
});

test("a tapped row clones its own URL into a folder named after it, on the default branch", () => {
  const input = cloneRequest(repositorySource(repository("acme/website")), "/Users/dev/Documents", "clone-1");
  assert.deepEqual(input, {
    url: "https://github.com/acme/website.git",
    parentDir: "/Users/dev/Documents",
    folderName: "website",
    branch: null,
    cloneId: "clone-1",
  });
});

test("a pasted link clones the branch that it names, and one that names none clones the default", () => {
  const onBranch = typedSource("https://github.com/acme/website/tree/develop");
  assert.equal(onBranch.kind, "source");
  const input = cloneRequest(onBranch.source, "/Users/dev/Documents", "clone-3");
  assert.equal(input.branch, "develop");
  assert.equal(input.folderName, "website");
  assert.match(input.url, /github\.com\/acme\/website/);
  const plain = typedSource("https://github.com/acme/website");
  assert.equal(cloneRequest(plain.source, "/Users/dev/Documents", "clone-4").branch, null);
});

test("the folder is named as the desktop names a new project's folder", () => {
  assert.equal(cloneFolderName("website"), "website");
  assert.equal(cloneFolderName("Design_System"), "design-system");
  assert.equal(cloneFolderName("My Repo!"), "my-repo");
  assert.equal(cloneFolderName(".github"), "github");
  assert.equal(cloneFolderName("___"), "new-workspace");
});

test("typed text is nothing, a source to clone, or a reason it is not one", () => {
  assert.deepEqual(typedSource("   "), { kind: "blank" });
  const typed = typedSource("https://github.com/acme/website");
  assert.equal(typed.kind, "source");
  assert.equal(typed.source.repoName, "website");
  assert.match(typed.source.url, /github\.com\/acme\/website/);
  const shorthand = typedSource("acme/api");
  assert.equal(shorthand.kind, "source");
  assert.equal(shorthand.source.repoName, "api");
  const invalid = typedSource("not a url");
  assert.equal(invalid.kind, "invalid");
  assert.ok(invalid.error.length > 0);
});

test("a clone that ends is cloned, already there, cancelled or failed", () => {
  assert.deepEqual(cloneOutcome({ ok: true, path: "/Users/dev/Documents/website" }), {
    kind: "cloned",
    path: "/Users/dev/Documents/website",
  });
  assert.deepEqual(
    cloneOutcome({ ok: false, reason: "exists", message: "website is already here.", existingPath: "/Users/dev/Documents/website" }),
    { kind: "exists", path: "/Users/dev/Documents/website", message: "website is already here." },
  );
  // A folder taken by something that is not this repository has nothing to open.
  assert.deepEqual(cloneOutcome({ ok: false, reason: "exists", message: "That folder is taken." }), {
    kind: "failed",
    message: "That folder is taken.",
  });
  assert.deepEqual(cloneOutcome({ ok: false, reason: "cancelled", message: "Cancelled." }), { kind: "cancelled" });
  assert.deepEqual(cloneOutcome({ ok: false, reason: "failed", message: "git said no." }), { kind: "failed", message: "git said no." });
});

test("a clone's progress is said in words and as one bar across its stages", () => {
  assert.equal(describeCloneProgress(null), "Starting…");
  assert.equal(
    describeCloneProgress({ stage: "receiving", detail: "12.30 MiB | 5.00 MiB/s" }),
    "Receiving objects · 12.30 MiB | 5.00 MiB/s",
  );
  assert.equal(describeCloneProgress({ stage: "checkout", detail: null }), "Checking out files…");
  assert.equal(cloneProgressShare(null), null);
  assert.equal(cloneProgressShare({ stage: "connecting", percent: null }), null);
  assert.equal(cloneProgressShare({ stage: "receiving", percent: 0 }), 3);
  assert.equal(cloneProgressShare({ stage: "receiving", percent: 100 }), 88);
  assert.equal(cloneProgressShare({ stage: "checkout", percent: 100 }), 100);
});

test("a repository's age is short and plain", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  const at = (ms) => new Date(now - ms).toISOString();
  assert.equal(repositoryAge(null, now), null);
  assert.equal(repositoryAge("not a date", now), null);
  assert.equal(repositoryAge(at(10_000), now), "just now");
  assert.equal(repositoryAge(at(-60_000), now), "just now", "a clock ahead of the phone's");
  assert.equal(repositoryAge(at(5 * 60_000), now), "5 minutes ago");
  assert.equal(repositoryAge(at(2 * 3_600_000), now), "2 hours ago");
  assert.equal(repositoryAge(at(30 * 3_600_000), now), "yesterday");
  assert.equal(repositoryAge(at(3 * 86_400_000), now), "3 days ago");
  assert.equal(repositoryAge(at(9 * 86_400_000), now), "last week");
  assert.equal(repositoryAge(at(21 * 86_400_000), now), "3 weeks ago");
  assert.equal(repositoryAge(at(95 * 86_400_000), now), "3 months ago");
  assert.equal(repositoryAge(at(800 * 86_400_000), now), "2 years ago");
});
