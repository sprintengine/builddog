const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createMachineDictation } = require("../../../.mobile-test-build/mobile/src/features/dictation/machineDictation.js");
const { joinDictation, messageWithDictation } = require("../../../.mobile-test-build/mobile/src/features/dictation/dictationLogic.js");
const { copy } = require("../../../.mobile-test-build/src/shared/copy/index.js");

const settle = async () => {
  for (let round = 0; round < 10; round += 1) await new Promise((resolve) => setImmediate(resolve));
};

/**
 * The composer's desktop dictation over a fake recorder and a fake desktop.
 * `desktop.answers` lines up what each `speech.transcribe` answers: a text, or
 * a failure `{ code, message }`. Timers are the test's.
 */
function harness({ ready = { ok: true }, allowed = true, answers = ["Check the gateway."], durationMs = 2_000 } = {}) {
  const calls = [];
  const toasts = [];
  const lines = [];
  const removed = [];
  const timers = new Set();
  let ids = 0;
  let recordings = 0;
  const composer = { draft: "", sent: [] };
  const desktop = {
    key: "mac-mini",
    name: "mac-mini",
    answers: [...answers],
    uploads: new Set(),
    ready: () => {
      calls.push("ready");
      return Promise.resolve(ready);
    },
    stage: async (recording) => {
      const uploadId = `upload-${++ids}`;
      calls.push(`stage ${recording.uri} as ${uploadId}`);
      desktop.uploads.add(uploadId);
      return uploadId;
    },
    transcribe: async ({ uploadId, commandId, context }) => {
      calls.push(`transcribe ${uploadId} ${commandId}`);
      desktop.lastContext = context;
      if (!desktop.uploads.has(uploadId)) throw { code: "not_found", message: "That upload is not here." };
      const answer = desktop.answers.shift();
      if (typeof answer === "string") {
        desktop.uploads.delete(uploadId);
        return answer;
      }
      throw answer;
    },
    discard: (uploadId) => {
      calls.push(`discard ${uploadId}`);
      desktop.uploads.delete(uploadId);
    },
  };
  const machine = createMachineDictation({
    recorder: {
      allow: async () => allowed,
      start: async () => {
        calls.push("record");
      },
      stop: async () => {
        calls.push("stop");
        return `file:///cache/recording-${++recordings}.wav`;
      },
      cancel: async () => {
        calls.push("cancel");
      },
      level: () => -20,
    },
    prepare: async (uri) => ({ uri, byteLength: 44 + durationMs * 32, durationMs }),
    remove: (uri) => removed.push(uri),
    link: () => desktop,
    claim: () => calls.push("claim"),
    release: () => calls.push("release"),
    context: () => (composer.draft ? { before: composer.draft } : undefined),
    newCommandId: () => `command-${++ids}`,
    onText: (text) => {
      composer.draft = joinDictation(composer.draft, text);
    },
    onChange: () => {},
    toast: (problem) => toasts.push(problem),
    line: (message, tone) => lines.push({ message, tone }),
    now: () => 0,
    setTimeout: (run, ms) => {
      const timer = { run, ms };
      timers.add(timer);
      return timer;
    },
    clearTimeout: (timer) => timers.delete(timer),
  });
  const after = (ms) => {
    for (const timer of [...timers]) {
      if (timer.ms !== ms) continue;
      timers.delete(timer);
      timer.run();
    }
  };
  // Send as the screens make it: while it records or the desktop works, the
  // send waits for the text and carries it, or is called off on null.
  composer.send = async () => {
    let message = composer.draft;
    if (machine.snapshot().state !== "idle") {
      const spoken = await machine.finishForSend();
      if (spoken === null) return false;
      message = messageWithDictation(composer.draft, spoken);
    }
    composer.sent.push(message);
    composer.draft = "";
    return true;
  };
  return { machine, calls, toasts, lines, removed, desktop, composer, after };
}

const recording = async (h) => {
  h.machine.toggle();
  await settle();
  assert.equal(h.machine.snapshot().state, "listening");
};

test("a recording goes to the desktop and its text lands in the draft", async () => {
  const h = harness();
  h.composer.draft = "Then";
  await recording(h);
  h.machine.toggle();
  assert.equal(h.machine.snapshot().state, "transcribing");
  await settle();
  assert.equal(h.machine.snapshot().state, "idle");
  assert.equal(h.composer.draft, "Then Check the gateway.");
  assert.deepEqual(h.desktop.lastContext, { before: "Then" }, "the draft before the words goes with them");
  assert.ok(h.calls.includes("claim") && h.calls.includes("release"));
  assert.deepEqual(h.removed, ["file:///cache/recording-1.wav"], "the recording is deleted once it is written out");
  assert.equal(h.machine.snapshot().retry, false);
});

test("words typed while the desktop works stay, and the text lands after them", async () => {
  const h = harness();
  await recording(h);
  h.machine.toggle();
  h.composer.draft = "Typed meanwhile.";
  await settle();
  assert.equal(h.composer.draft, "Typed meanwhile. Check the gateway.");
});

test("a desktop that does not answer is said in a toast, the recording is dropped, and nothing else happens", async () => {
  const h = harness({ ready: { ok: false, title: "mac-mini did not answer", message: "Dictation goes through mac-mini." } });
  h.machine.toggle();
  await settle();
  assert.equal(h.machine.snapshot().state, "idle");
  assert.deepEqual(h.toasts, [{ title: "mac-mini did not answer", message: "Dictation goes through mac-mini.", tone: "warn" }]);
  assert.ok(h.calls.includes("cancel"), "the recording stops");
  assert.ok(!h.calls.some((call) => call.startsWith("stage") || call.startsWith("transcribe")));
  assert.equal(h.composer.draft, "");
});

test("a desktop with no provider is said in a toast, even when the recording was already stopped", async () => {
  let answer;
  const h = harness();
  h.desktop.ready = () => new Promise((resolve) => (answer = resolve));
  h.machine.toggle();
  await settle();
  assert.equal(h.machine.snapshot().state, "listening");
  h.machine.toggle();
  answer({ ok: false, title: "mac-mini has no speech provider", message: "Install one." });
  await settle();
  assert.equal(h.machine.snapshot().state, "idle");
  assert.equal(h.toasts[0].title, "mac-mini has no speech provider");
  assert.deepEqual(h.removed, ["file:///cache/recording-1.wav"]);
  assert.ok(!h.calls.some((call) => call.startsWith("stage")));
});

test("a refused microphone shows the phone's own guidance and records nothing", async () => {
  const h = harness({ allowed: false });
  h.machine.toggle();
  await settle();
  assert.equal(h.machine.snapshot().state, "idle");
  assert.deepEqual(h.lines, [{ message: copy.phone.dictation.dictationLogic.allowTheMicrophone, tone: "error" }]);
  assert.ok(!h.calls.includes("record"));
});

test("a recording that is not written out is kept, and the next tap tries it again under a new command id", async () => {
  const h = harness({ answers: [{ code: "speech_failed", message: "The provider timed out." }, "Check the gateway."] });
  await recording(h);
  h.machine.toggle();
  await settle();
  assert.equal(h.machine.snapshot().state, "idle");
  assert.equal(h.machine.snapshot().retry, true);
  assert.equal(h.toasts.length, 1);
  assert.match(h.toasts[0].message, /The provider timed out\./u);
  assert.deepEqual(h.removed, [], "the recording is kept");

  h.machine.toggle();
  await settle();
  assert.equal(h.composer.draft, "Check the gateway.");
  const transcribes = h.calls.filter((call) => call.startsWith("transcribe"));
  assert.equal(transcribes.length, 2);
  const [first, second] = transcribes.map((call) => call.split(" "));
  assert.equal(first[1], second[1], "the same upload, not sent again");
  assert.notEqual(first[2], second[2], "a new command id");
  assert.equal(h.calls.filter((call) => call.startsWith("stage")).length, 1);
  assert.equal(h.machine.snapshot().retry, false);
});

test("a retry whose upload the desktop let go of stages it again", async () => {
  const h = harness({ answers: [{ code: "speech_failed", message: "Busy." }, "Check the gateway."] });
  await recording(h);
  h.machine.toggle();
  await settle();
  h.desktop.uploads.clear();
  h.machine.toggle();
  await settle();
  assert.equal(h.composer.draft, "Check the gateway.");
  assert.equal(h.calls.filter((call) => call.startsWith("stage")).length, 2);
});

test("a send while it records waits for the text and carries it in one message", async () => {
  const h = harness();
  h.composer.draft = "Please";
  await recording(h);
  const sent = h.composer.send();
  assert.equal(h.machine.snapshot().state, "transcribing");
  assert.equal(await sent, true);
  assert.deepEqual(h.composer.sent, ["Please Check the gateway."]);
  assert.equal(h.composer.draft, "", "nothing reaches the draft after the send");
});

test("a send while the desktop works takes the text from the draft's way", async () => {
  const h = harness();
  await recording(h);
  h.machine.toggle();
  assert.equal(h.machine.snapshot().state, "transcribing");
  h.composer.draft = "Also";
  assert.equal(await h.composer.send(), true);
  assert.deepEqual(h.composer.sent, ["Also Check the gateway."]);
  assert.equal(h.composer.draft, "");
});

test("a send whose recording is not written out is called off, and the recording waits for a retry", async () => {
  const h = harness({ answers: [{ code: "speech_unavailable", message: "No provider." }] });
  h.composer.draft = "Keep this";
  await recording(h);
  assert.equal(await h.composer.send(), false);
  assert.deepEqual(h.composer.sent, []);
  assert.equal(h.composer.draft, "Keep this");
  assert.equal(h.machine.snapshot().retry, true);
  assert.equal(h.toasts[0].title, copy.phone.dictation.machineDictation.notSent);
});

test("the recording stops by itself at the limit and is written out", async () => {
  const h = harness();
  await recording(h);
  h.after(10 * 60_000);
  await settle();
  assert.equal(h.composer.draft, "Check the gateway.");
});

test("the meter follows the voice while it records", async () => {
  const h = harness();
  await recording(h);
  let heard = 0;
  h.machine.onLevel(() => heard++);
  h.after(100);
  h.after(100);
  assert.equal(heard, 2);
  assert.deepEqual(h.machine.levels(), [0.6, 0.6]);
});

test("leaving the composer while the desktop works calls the send off and keeps nothing", async () => {
  const h = harness();
  let answer;
  h.desktop.transcribe = () => new Promise((resolve) => (answer = resolve));
  await recording(h);
  const spoken = h.machine.finishForSend();
  await settle();
  h.machine.dispose();
  assert.equal(await spoken, null);
  answer("Too late.");
  await settle();
  assert.equal(h.composer.draft, "");
  assert.ok(h.removed.includes("file:///cache/recording-1.wav"), "the recording is deleted");
});

test("a tap and a tap again records nothing worth sending, and says so quietly", async () => {
  const h = harness({ durationMs: 120 });
  await recording(h);
  h.machine.toggle();
  await settle();
  assert.equal(h.machine.snapshot().state, "idle");
  assert.ok(!h.calls.some((call) => call.startsWith("stage")));
  assert.deepEqual(h.lines, [{ message: copy.phone.dictation.dictationLogic.didntCatchThatTapThe, tone: "quiet" }]);
  assert.deepEqual(h.removed, ["file:///cache/recording-1.wav"]);
});
