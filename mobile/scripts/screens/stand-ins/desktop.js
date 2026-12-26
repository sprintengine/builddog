// `phone-app/` is the checkout that is being drawn (metro.config.js), which no linter can look up.
/* eslint-disable import/no-unresolved */
import { fakeDesktopStudio } from "phone-app/src/__verify__/fakeDesktopStudio";
import { STUDIO_SCOPES } from "phone-app/../packages/studio-protocol/src/scopes";

// The desktop behind the fixtures' first pairing (`src/__verify__/fixture.ts`),
// for the screens that ask it over the wire and not through the harness's own
// fakes: agents, schedules, a pull request, its Settings. It speaks the real
// frames, as in the phone's tests. Every other machine is away.
const HERE = "dev-macbook-air.tail1234.ts.net";

const minutes = 60_000;
const ago = (count) => Date.now() - count * minutes;
const ahead = (count) => Date.now() + count * minutes;

const PULL_REQUEST = "https://github.com/acme/multicode/pull/42";
const PATCH = `diff --git a/src/launch.ts b/src/launch.ts
--- a/src/launch.ts
+++ b/src/launch.ts
@@ -12,9 +12,12 @@ export async function launch(input: LaunchInput) {
   const workspace = await open(input.workspaceId)
-  const chat = await start(workspace, input.text)
-  return chat.id
+  // A second try with the same id answers with the first one's chat.
+  const chat = await start(workspace, input.text, { commandId: input.commandId })
+  if (!chat.ok) throw new LaunchRefused(chat.reason)
+  return { chatId: chat.id, agentId: chat.agentId }
 }
 
 export function describeLaunch(input: LaunchInput): string {
   return input.text.split('\\n')[0] ?? 'New chat'
 }`;

const resident = (id, name, look, painting, rest) => ({
  id,
  name,
  look,
  painting,
  createdAt: ago(60 * 24 * 9),
  state: "idle",
  needs: null,
  lastLine: null,
  lastAt: null,
  unread: false,
  chat: null,
  ...rest,
});

const residents = () => ({
  availability: "on",
  computer: { state: "running", steps: [], problem: null },
  residents: [
    resident("biscuit", "Biscuit", { colour: "gold", ears: "floppy", head: "classic", eyes: "round", snout: "classic" }, "lake", {
      state: "needs-you",
      needs: "Which of the two invoices should I file?",
      lastLine: "I found two invoices for October.",
      lastAt: ago(4),
      unread: true,
      keys: [
        { name: "WEATHER_KEY", title: "Weather key", reason: "To check the forecast each morning.", sites: ["https://api.example.com"], state: "waiting" },
      ],
    }),
    resident("moss", "Moss", { colour: "green", ears: "round", head: "square", eyes: "round", snout: "classic" }, "field", {
      state: "working",
      lastLine: "Reading this week's release notes now.",
      lastAt: ago(1),
    }),
    resident("pepper", "Pepper", { colour: "charcoal", ears: "tall", head: "classic", eyes: "round", snout: "classic" }, "night", {
      state: "asleep",
      lastLine: "All quiet. I'll look again tomorrow at nine.",
      lastAt: ago(60 * 14),
    }),
  ],
  routines: [
    { id: "r1", residentId: "biscuit", title: "File new invoices", prompt: "Look for new invoices and file them.", schedule: { cron: "0 9 * * 1-5", timezone: "UTC" }, pausedAt: null, nextAt: ahead(12 * 60), lastRun: { at: ago(12 * 60), ok: true } },
    { id: "r2", residentId: "biscuit", title: "Weekly summary", prompt: "Write a short summary of the week.", schedule: { cron: "0 16 * * 5", timezone: "UTC" }, pausedAt: ago(60 * 30), nextAt: null, lastRun: null },
  ],
});

const schedule = (id, name, prompt, cron, scheduleWords, rest) => ({
  id,
  name,
  prompt,
  schedule: { cron, timezone: "UTC" },
  folderPath: "/Users/dev/code/multicode",
  cli: "claude-code",
  scheduleWords,
  nextRunAt: ahead(12 * 60),
  lastRun: { at: ago(12 * 60), ok: true },
  lastFailureSeenAt: null,
  ...rest,
});

const homeMachine = {
  home: { environmentId: "env-mac-mini", name: "MBP-M3", chosenAt: 1, here: true },
  takesPart: true,
  upToDate: true,
  waiting: [],
  lastSyncedAt: null,
  candidates: [],
};

const ANSWERS = {
  "server.ping": () => ({ at: Date.now() }),
  "residents.list": residents,
  "residents.seen": () => ({}),
  "residents.computer.check": () => ({ problem: null }),
  // An agent's chat waits here, as it does while its computer starts.
  "residents.open": () => new Promise(() => undefined),
  "homeMachine.state": () => homeMachine,
  "agentSync.setup": () => ({ setup: "builddog" }),
  "browserTabs.list": () => ({ tabs: [] }),
  "shares.list": () => ({ shares: [] }),
  "conversation.list": () => ({ conversations: [] }),
  "places.list": () => ({ lists: [], records: [] }),
  "extension.contributions": () => ({ extensions: [] }),
  "schedules.list": () => ({
    pausedAll: null,
    schedules: [
      schedule("sa-1", "Morning triage", "Triage new issues\nand label them", "0 9 * * 1-5", "Weekdays at 9:00 AM"),
      schedule("sa-2", undefined, "Check that the nightly build passed", "0 7 * * *", "Every day at 7:00 AM", {
        lastRun: { at: ago(14 * 60), ok: false, message: "Claude Code is not signed in." },
      }),
      schedule("sa-3", "Release notes", "Draft the release notes for this week", "0 16 * * 5", "Fridays at 4:00 PM", { pausedAt: ago(300) }),
    ],
  }),
  "pullRequests.detail": () => ({
    url: PULL_REQUEST,
    number: 42,
    title: "Launch a chat from the phone",
    state: "open",
    isDraft: false,
    author: "dev",
    baseRefName: "main",
    headRefName: "agent/launch-from-phone",
    openedAt: ago(60 * 26),
    endedAt: null,
    mergeable: "mergeable",
    checks: {
      passed: 6,
      failed: 1,
      pending: 1,
      items: [
        { name: "unit tests", workflow: "CI", status: "failed", required: true },
        { name: "phone build", workflow: "Mobile", status: "pending", required: false },
        { name: "lint", workflow: "CI", status: "passed", required: true },
      ],
    },
    reviewDecision: "changes-requested",
    reviews: { approved: 1, changesRequested: 1, commented: 2 },
    remarks: {
      total: 4,
      latest: [
        { kind: "review", author: "sam", verdict: "changes-requested", excerpt: "The second try needs the same command id, or it makes two chats.", at: ago(50) },
        { kind: "comment", author: "dev", excerpt: "Good catch, fixed in the last commit.", at: ago(20) },
      ],
    },
    files: {
      total: 3,
      additions: 48,
      deletions: 12,
      items: [
        { path: "src/launch.ts", additions: 4, deletions: 2, change: "modified" },
        { path: "src/features/conversations/NewChatScreen.tsx", additions: 44, deletions: 0, change: "added" },
        { path: "src/legacyLaunch.ts", additions: 0, deletions: 10, change: "deleted" },
      ],
    },
  }),
  "pullRequests.diff": ({ url, path }) => ({ url, path, patch: PATCH, offset: 0, nextOffset: null, totalLines: PATCH.split("\n").length }),
};

export function answerAsDesktop() {
  const desktop = fakeDesktopStudio({
    owner: true,
    scopes: STUDIO_SCOPES.filter((scope) => scope !== "access:manage"),
    answer: (method, params) => ANSWERS[method]?.(params) ?? { error: { code: "not_found", message: "This desktop has nothing to say to that." } },
  });
  const web = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url, globalThis.location.href);
    if (!url.hostname.endsWith(".ts.net")) return web(input, init);
    if (url.hostname === HERE && url.pathname === "/tailnet/v1/ws-ticket") return desktop.fetchImpl(url.href, init);
    throw new TypeError("Network request failed");
  };
  globalThis.WebSocket = desktop.WebSocket;
}
