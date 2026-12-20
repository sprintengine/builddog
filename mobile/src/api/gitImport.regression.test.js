/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

// Import from Git's calls to a paired desktop, on its Studio protocol: where
// its gh stands, a page of its repositories, gh's sign-in, and the clone
// that a tapped row sends, with that clone's progress and no other's.

const buildRoot = path.resolve(__dirname, "../../.mobile-test-build/mobile");
const { createTailnetWorkspacesApi } = require(path.join(buildRoot, "src/api/tailnetWorkspaces.js"));
const { closeDesktopStudios } = require(path.join(buildRoot, "src/api/desktopStudio.js"));
const { fakeDesktopStudio } = require(path.join(buildRoot, "src/__verify__/fakeDesktopStudio.js"));
const { cloneRequest, repositorySource } = require(path.join(buildRoot, "src/features/conversations/gitImportLogic.js"));

let desktops = 0;
const OWNER_SCOPES = ["conversation:read", "conversation:operate", "conversation:create", "workspaces:read", "files:read", "files:write", "providers:read", "settings:write"];

function apiOf(desktop) {
  return createTailnetWorkspacesApi(
    { baseUrl: `http://mac-mini-${++desktops}.tail1234.ts.net:8471`, deviceToken: "mctn_test" },
    { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket },
  );
}

const website = {
  fullName: "acme/website",
  name: "website",
  description: null,
  updatedAt: "2026-12-20T10:00:00Z",
  cloneUrl: "https://github.com/acme/website.git",
};

test("the desktop's gh is read as signed in, signed out or not there", async () => {
  for (const [providers, expected] of [
    [[{ id: "gh", resolved: true, version: "gh version 2.63.0", auth: { login: "acme-dev" } }], "signed-in"],
    [[{ id: "gh", resolved: true, version: "gh version 2.63.0" }], "signed-out"],
    [[{ id: "gh", resolved: false, reason: "not_installed" }], "absent"],
  ]) {
    const desktop = fakeDesktopStudio({ owner: true, scopes: OWNER_SCOPES, answer: () => ({ providers }) });
    try {
      const answer = await apiOf(desktop).readGitHubAccount();
      assert.deepEqual(answer, { ok: true, data: expected });
      assert.deepEqual(desktop.requests.map((request) => request.method), ["versionControl.probeProviders"]);
    } finally {
      closeDesktopStudios();
    }
  }
});

test("a page of repositories is asked of gh by its number, and a refusal reads as no list", async () => {
  let refuse = false;
  const desktop = fakeDesktopStudio({
    owner: true,
    scopes: OWNER_SCOPES,
    answer: () =>
      refuse
        ? { ok: false, message: "gh could not list the repositories." }
        : { ok: true, repositories: [website], more: true, cloneFolder: "/Users/dev/code" },
  });
  try {
    const api = apiOf(desktop);
    const page = await api.listRepositories(2);
    assert.deepEqual(page, { ok: true, data: { repositories: [website], more: true } });
    assert.deepEqual(desktop.requests[0], { method: "versionControl.listRepositories", params: { providerId: "gh", page: 2 } });
    refuse = true;
    const refused = await api.listRepositories(1);
    assert.equal(refused.ok, false);
  } finally {
    closeDesktopStudios();
  }
});

test("gh's sign-in starts on the desktop, is waited for there, and can be stopped", async () => {
  const desktop = fakeDesktopStudio({
    owner: true,
    scopes: OWNER_SCOPES,
    answer: (method) => {
      if (method === "providers.signInStart")
        return { ok: true, id: "sign-in-1", url: "https://github.com/login/device", code: "ABCD-1234", paste: false };
      return { ok: true };
    },
  });
  try {
    const api = apiOf(desktop);
    const started = await api.startGitHubSignIn();
    assert.deepEqual(started, { ok: true, data: { id: "sign-in-1", url: "https://github.com/login/device", code: "ABCD-1234" } });
    assert.equal(desktop.requests[0].params.providerId, "github");
    assert.deepEqual(await api.waitForSignIn("sign-in-1"), { ok: true, data: null });
    await api.cancelSignIn("sign-in-1");
    assert.deepEqual(
      desktop.requests.map((request) => [request.method, request.params.id ?? null]),
      [
        ["providers.signInStart", null],
        ["providers.signInWait", "sign-in-1"],
        ["providers.signInCancel", "sign-in-1"],
      ],
    );
  } finally {
    closeDesktopStudios();
  }
});

test("a tapped row sends one clone of its URL, and hears only that clone's progress", async () => {
  let desktop;
  desktop = fakeDesktopStudio({
    owner: true,
    scopes: OWNER_SCOPES,
    answer: (method) => {
      if (method !== "github.clone") return { error: { code: "unknown_method", message: "No method." } };
      desktop.push("github.cloneProgress", { cloneId: "other-clone", stage: "receiving", percent: 10, detail: null });
      desktop.push("github.cloneProgress", { cloneId: "clone-1", stage: "receiving", percent: 50, detail: "1.00 MiB | 1.00 MiB/s" });
      return new Promise((resolve) =>
        setTimeout(() => resolve({ ok: true, path: "/Users/dev/Documents/website" }), 20),
      );
    },
  });
  try {
    const heard = [];
    const input = cloneRequest(repositorySource(website), "/Users/dev/Documents", "clone-1");
    const answer = await apiOf(desktop).cloneRepository(input, (progress) => heard.push(progress));
    assert.deepEqual(answer, { ok: true, data: { ok: true, path: "/Users/dev/Documents/website" } });
    const clones = desktop.requests.filter((request) => request.method === "github.clone");
    assert.equal(clones.length, 1);
    assert.deepEqual(clones[0].params.input, {
      url: "https://github.com/acme/website.git",
      parentDir: "/Users/dev/Documents",
      folderName: "website",
      branch: null,
      cloneId: "clone-1",
    });
    assert.equal(typeof clones[0].params.commandId, "string");
    assert.deepEqual(heard.map((progress) => progress.cloneId), ["clone-1"]);
    // Once the clone ends, its progress is no longer followed.
    assert.deepEqual([...desktop.subscriptions.values()].filter((topic) => topic === "github.cloneProgress"), []);
  } finally {
    closeDesktopStudios();
  }
});

test("a folder that is already this repository's clone comes back as the desktop's answer", async () => {
  const desktop = fakeDesktopStudio({
    owner: true,
    scopes: OWNER_SCOPES,
    answer: () => ({
      ok: false,
      reason: "exists",
      message: "website is already cloned there.",
      existingPath: "/Users/dev/Documents/website",
    }),
  });
  try {
    const input = cloneRequest(repositorySource(website), "/Users/dev/Documents", "clone-2");
    const answer = await apiOf(desktop).cloneRepository(input, () => undefined);
    assert.equal(answer.ok, true);
    assert.equal(answer.data.reason, "exists");
    assert.equal(answer.data.existingPath, "/Users/dev/Documents/website");
  } finally {
    closeDesktopStudios();
  }
});
