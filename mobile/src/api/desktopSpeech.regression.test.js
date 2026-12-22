const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  DesktopSpeechError,
  speechOffers,
  speechRefusal,
  speechServed,
  speechTarget,
  stageRecording,
  transcribeRecording,
} = require("../../.mobile-test-build/mobile/src/api/desktopSpeech.js");
const { StudioError } = require("../../.mobile-test-build/packages/client-runtime/src/public.js");

/** A Studio client that keeps every request and answers as told. */
function fakeClient(answer) {
  const requests = [];
  const request = async (method, params) => {
    requests.push({ method, params });
    return answer(method, params);
  };
  return { requests, request, rpc: new Proxy({}, { get: (_, method) => (params) => request(method, params) }) };
}

const OPERATE = { owner: false, scopes: ["conversation:read", "conversation:operate"] };

test("a desktop lets the phone dictate where it serves speech and the pairing may drive chats", () => {
  assert.equal(speechServed({ capabilities: ["speech", "conversation-sessions"], grant: OPERATE }), true);
  assert.equal(speechServed({ capabilities: ["conversation-sessions"], grant: OPERATE }), false, "no extensions there, no speech");
  assert.equal(
    speechServed({ capabilities: ["speech", "conversation-sessions"], grant: { owner: false, scopes: ["conversation:read"] } }),
    false,
    "a phone that only reads may not dictate",
  );
  assert.equal(speechServed(null), false);
});

test("a desktop offers speech only with a provider that a transcription would use", () => {
  assert.equal(speechOffers({ providers: [{ key: "a/b" }], selected: "a/b", polish: {} }), true);
  assert.equal(speechOffers({ providers: [{ key: "a/b" }, { key: "c/d" }], selected: null, polish: {} }), false);
  assert.equal(speechOffers(null), false);
});

test("what the toast says when a desktop cannot transcribe", () => {
  assert.equal(speechRefusal("mac-mini", true, { providers: [{ key: "a/b" }], selected: "a/b" }), null);
  assert.match(speechRefusal("mac-mini", true, { providers: [], selected: null }).title, /mac-mini can’t turn speech into text/u);
  assert.match(
    speechRefusal("mac-mini", true, { providers: [{ key: "a/b" }, { key: "c/d" }], selected: null }).message,
    /Choose which speech provider/u,
  );
  assert.match(speechRefusal("mac-mini", false, null).message, /can’t dictate through mac-mini/u);
});

test("the phone dictates through the desktop itself, never a chat container", () => {
  assert.deepEqual(speechTarget({ baseUrl: "http://mac-mini.tail1234.ts.net:7420", deviceToken: "t", container: "env-1" }), {
    baseUrl: "http://mac-mini.tail1234.ts.net:7420",
    deviceToken: "t",
  });
});

test("a recording is staged as audio and sent in pieces of 512 KB, each read as it goes", async () => {
  const client = fakeClient((method) =>
    method === "uploads.begin" ? { uploadId: "upload-1", chunkBytes: 512 * 1024 } : { received: 0 },
  );
  const reads = [];
  const size = 1_200_044;
  const uploadId = await stageRecording(client, size, async (offset, length) => {
    reads.push([offset, length]);
    return `piece-${offset}`;
  });
  assert.equal(uploadId, "upload-1");
  assert.deepEqual(client.requests[0], {
    method: "uploads.begin",
    params: { mediaType: "audio/wav", byteLength: size, purpose: "audio" },
  });
  assert.deepEqual(reads, [
    [0, 524_288],
    [524_288, 524_288],
    [1_048_576, 151_468],
  ]);
  assert.deepEqual(
    client.requests.slice(1).map((request) => request.params),
    reads.map(([offset]) => ({ uploadId: "upload-1", offset, dataBase64: `piece-${offset}` })),
  );
});

test("a refused upload keeps the desktop's code and words", async () => {
  const client = fakeClient(() => {
    throw new StudioError("too_large", "A recording may be at most 32 MB.");
  });
  await assert.rejects(stageRecording(client, 100, async () => ""), (error) => {
    assert.ok(error instanceof DesktopSpeechError);
    assert.equal(error.code, "too_large");
    assert.equal(error.message, "A recording may be at most 32 MB.");
    return true;
  });
});

test("a transcription sends its command id and the draft around the cursor, and answers the text", async () => {
  const client = fakeClient(() => ({ text: "Check the gateway.", raw: "check the gateway", polished: false, provider: "a/b" }));
  const text = await transcribeRecording(client, {
    uploadId: "upload-1",
    commandId: "command-1",
    context: { before: "Then" },
  });
  assert.equal(text, "Check the gateway.");
  assert.deepEqual(client.requests[0], {
    method: "speech.transcribe",
    params: { commandId: "command-1", uploadId: "upload-1", context: { before: "Then" } },
  });
});

test("a failed transcription keeps its code, for the retry to read", async () => {
  const client = fakeClient(() => {
    throw new StudioError("speech_failed", "The provider timed out.");
  });
  await assert.rejects(transcribeRecording(client, { uploadId: "u", commandId: "c" }), { code: "speech_failed" });
});
