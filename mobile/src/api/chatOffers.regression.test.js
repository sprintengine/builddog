/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

// What the phone offers in a desktop's chats, read from that desktop's Studio
// welcome and this pairing's grant there: nothing before it has said
// anything, and nothing from what it said at pairing time.

const buildRoot = path.resolve(__dirname, "../../.mobile-test-build/mobile");
const { phoneChatOffers } = require(path.join(buildRoot, "src/api/chatOffers.js"));

const welcome = ({ studio = ["conversations", "conversation-sessions", "session-controls", "chat-lifecycle"], chats = [], scopes = ["conversation:read", "conversation:operate"] } = {}) => ({
  capabilities: studio,
  conversation: { protocolVersion: 1, minProtocolVersion: 1, capabilities: chats },
  grant: { clientId: "tailnet:phone", name: "android-phone", owner: false, scopes, ceiling: "bypass" },
});

test("before the desktop has said anything, nothing is offered", () => {
  const offers = phoneChatOffers(null);
  assert.equal(offers.said, false);
  // The one that is words is null while there is nothing to say.
  for (const [name, value] of Object.entries(offers)) assert.equal(value, name === "schedulesOff" ? null : false, name);
});

test("a pairing that may drive its chats is offered what the desktop serves, and only that", () => {
  const offers = phoneChatOffers(
    welcome({
      chats: [
        "conversation-models",
        "conversation-queued-sends",
        "conversation-steer-sends",
        "conversation-subagents",
        "conversation-stop-subagent",
        "conversation-images",
        "conversation-plans",
      ],
    }),
  );
  assert.equal(offers.said, true);
  assert.equal(offers.follow, true);
  assert.equal(offers.operate, true);
  assert.equal(offers.modelSwitch, true);
  assert.equal(offers.hostQueue, true);
  assert.equal(offers.hostQueueAttachments, false, "held words only, where the desktop holds no pictures with them");
  assert.equal(offers.steer, true);
  assert.equal(offers.declineSends, false, "a desktop that steers may still drop the request that words decline");
  assert.equal(phoneChatOffers(welcome({ chats: ["conversation-decline-sends"] })).declineSends, true);
  assert.equal(offers.subagents, true);
  assert.equal(offers.stopAgents, true);
  assert.equal(offers.stepPictures, true);
  assert.equal(offers.sentPictures, false);
  assert.equal(offers.plans, true);
  assert.equal(offers.manage, true, "the Studio keeps its chats' rest, and the grant reaches it");
});

test("a read-only pairing follows and reads, and is offered nothing that drives the chat", () => {
  const offers = phoneChatOffers(
    welcome({ scopes: ["conversation:read"], chats: ["conversation-models", "conversation-queued-sends", "conversation-images", "conversation-stop-subagent"] }),
  );
  assert.equal(offers.follow, true);
  assert.equal(offers.stepPictures, true);
  for (const name of ["operate", "modelSwitch", "hostQueue", "stopAgents", "manage", "attachFiles"]) assert.equal(offers[name], false, name);
});

test("a grant without chats is not followed", () => {
  assert.equal(phoneChatOffers(welcome({ scopes: ["workspaces:read"] })).follow, false);
  // A Studio that keeps no rest offers no Settle, Mark unread or Snooze.
  assert.equal(phoneChatOffers(welcome({ studio: ["conversations", "conversation-sessions"] })).manage, false);
});

test("a schedule keeps its pictures and files only where the desktop says it keeps them", () => {
  const scopes = ["conversation:read", "conversation:operate", "workspaces:read", "workspaces:operate"];
  const studio = ["conversations", "conversation-sessions", "schedules"];
  assert.equal(phoneChatOffers(welcome({ studio: [...studio, "schedule-attachments"], scopes })).scheduleAttachments, true);
  // An older desktop would keep the schedule and drop what was attached to it.
  assert.equal(phoneChatOffers(welcome({ studio, scopes })).scheduleAttachments, false);
  // A pairing that may not make schedules there is offered none to attach to.
  assert.equal(
    phoneChatOffers(welcome({ studio: [...studio, "schedule-attachments"], scopes: ["conversation:read"] })).scheduleAttachments,
    false,
  );
});

test("Import from Git is offered to the owner's grant where the desktop clones, and lists and signs in only where it serves those", () => {
  const studio = ["conversations", "conversation-sessions", "conversation-create", "new-chat-folder-browse", "git", "provider-sign-in-flow"];
  const scopes = ["conversation:read", "conversation:operate", "conversation:create", "workspaces:read", "files:read", "files:write", "providers:read", "settings:write"];
  const owners = (overrides = {}) => {
    const shaped = welcome({ studio: overrides.studio ?? studio, scopes });
    return { ...shaped, grant: { ...shaped.grant, owner: overrides.owner ?? true } };
  };
  const all = phoneChatOffers(owners());
  assert.equal(all.gitClones, true);
  assert.equal(all.repositoryLists, true);
  assert.equal(all.githubSignIn, true);
  // Any other pairing is held to the folders the desktop already knows.
  const guest = phoneChatOffers(owners({ owner: false }));
  for (const name of ["gitClones", "repositoryLists", "githubSignIn"]) assert.equal(guest[name], false, name);
  // A desktop that clones nothing offers no row, and so no list.
  const noGit = phoneChatOffers(owners({ studio: studio.filter((name) => name !== "git") }));
  assert.equal(noGit.gitClones, false);
  assert.equal(noGit.repositoryLists, false);
  // A desktop whose New chat walks no folders is offered none of it, as for a new project.
  assert.equal(phoneChatOffers(owners({ studio: studio.filter((name) => name !== "new-chat-folder-browse") })).gitClones, false);
  // Without its sign-in flow, a pasted URL and the list still work, and a signed-out gh offers no sign-in.
  const noSignIn = phoneChatOffers(owners({ studio: studio.filter((name) => name !== "provider-sign-in-flow") }));
  assert.equal(noSignIn.gitClones, true);
  assert.equal(noSignIn.repositoryLists, true);
  assert.equal(noSignIn.githubSignIn, false);
});

test("the files that a reply names are read only by a pairing that the desktop lets read files", () => {
  const studio = ["conversations", "conversation-sessions", "files-mention", "file-system"];
  assert.equal(phoneChatOffers(welcome({ studio, scopes: ["conversation:read", "files:read"] })).linkedFiles, true);
  assert.equal(phoneChatOffers(welcome({ studio, scopes: ["conversation:read"] })).linkedFiles, false);
  assert.equal(phoneChatOffers(welcome({ studio: ["conversations"], scopes: ["conversation:read", "files:read"] })).linkedFiles, false);
});

test("where the desktop's policy lets nothing run at a set time, the phone has its reason in words", () => {
  const under = (limits) => ({
    ...welcome(),
    policy: { organization: "Acme", fingerprint: "0123456789abcdef", document: { version: 1, organization: "Acme", limits } },
  });
  assert.equal(phoneChatOffers(welcome()).schedulesOff, null);
  assert.equal(phoneChatOffers(under({ containers: { enabled: false } })).schedulesOff, null);
  assert.equal(
    phoneChatOffers(under({ schedules: { enabled: false } })).schedulesOff,
    "On this machine, Acme doesn’t let agents start work at a set time.",
  );
  // A policy that this app cannot read leaves the choices in, and the desktop still refuses.
  assert.equal(phoneChatOffers(under({ schedules: { enabled: false }, later: {} })).schedulesOff, null);
});
