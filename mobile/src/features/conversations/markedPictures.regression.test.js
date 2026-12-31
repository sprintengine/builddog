/* global __dirname */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const build = path.resolve(__dirname, "../../../.mobile-test-build");
const { quoteToken, visualKey } = require(`${build}/src/shared/chat-quotes.js`);
const { visualCitation } = require(`${build}/src/shared/visual-pick.js`);
const { artifactContentKey } = require(`${build}/mobile/src/features/conversations/chatArtifacts.js`);

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
const chat = { deviceId: "desk", workspaceId: "ws", agentId: "agent" };
const on = (content, n, x) =>
  quoteToken({ ...visualCitation({ content, name: "home.png", kind: "picture" }, { spot: { x, y: 20 }, pick: null }), n, comment: "" });

function marking({ drawn = {}, artifacts = [], marked = { mediaType: "image/png", dataBase64: "BBBB" }, upload } = {}) {
  const from = `${build}/mobile/src/features/conversations/markedPictures.js`;
  const real = createRequire(from);
  const sent = new Map();
  const seen = { rings: [], uploads: [], written: [] };
  const fakes = {
    "expo-crypto": { randomUUID: () => "id" },
    "expo-file-system/legacy": {
      cacheDirectory: "file:///cache/",
      EncodingType: { Base64: "base64" },
      readAsStringAsync: async () => PNG,
      writeAsStringAsync: async (uri) => void seen.written.push(uri),
    },
    "../../components/document/pictureMarker": { pictureMarker: { mark: async (_picture, rings) => (seen.rings.push(rings), marked) } },
    "./chatArtifacts": { artifactContentKey, knownArtifacts: () => artifacts },
    "./pictureAddresses": { pictureAt: (key) => Object.entries(drawn).find(([uri]) => visualKey(uri) === key)?.[1] },
    "./sentPhotos": {
      rememberSentPhoto: (id, uri) => void sent.set(id, uri),
      sentPhotoEntries: () => [...sent],
      sentPhotoUri: (id) => sent.get(id),
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(from, "utf8"), {
    module,
    exports: module.exports,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    require: (id) => fakes[id] ?? real(id),
  });
  const api = {
    uploadImage: upload ?? (async (image) => (seen.uploads.push(image), `upload-${seen.uploads.length}`)),
    discardUploads: () => undefined,
    artifacts: { read: async () => ({ ok: true, uri: "file:///cache/artifact.png" }) },
  };
  return { ...module.exports, api, seen, sent };
}

test("the comments on one picture send one marked copy, under the name that the desktop knows it by", async () => {
  const uri = "file:///cache/home.png";
  const { uploadMarkedPictures, isMarkedUpload, api, seen, sent } = marking({ drawn: { [uri]: uri } });
  sent.set("photo", "file:///cache/photo.png");
  const ids = await uploadMarkedPictures(`${on(uri, 1, 10)} ${on(uri, 2, 30)}`, api, chat, 16);
  assert.deepEqual([...ids], ["upload-1"]);
  assert.equal(seen.uploads[0].name, "home.png · 1, 2");
  assert.deepEqual(seen.rings[0].map(({ label }) => label), ["1", "2"]);
  assert.deepEqual([isMarkedUpload("upload-1"), isMarkedUpload("photo")], [true, false]);
});

test("a wait that is ended early answers what is ready, and gives back what comes after", async () => {
  const [first, second] = ["file:///cache/a.png", "file:///cache/b.png"];
  const slow = Promise.withResolvers();
  let asked = 0;
  const { uploadMarkedPictures, api } = marking({
    drawn: { [first]: first, [second]: second },
    upload: () => (asked++ ? slow.promise : Promise.resolve("ready")),
  });
  const discarded = [];
  api.discardUploads = (ids) => void discarded.push(...ids);
  const left = Promise.withResolvers();
  const made = uploadMarkedPictures(`${on(first, 1, 10)} ${on(second, 2, 10)}`, api, chat, 16, left.promise);
  while (asked < 2) await new Promise(setImmediate);
  left.resolve();
  assert.deepEqual([...(await made)], ["ready"]);
  slow.resolve("late");
  await new Promise(setImmediate);
  assert.deepEqual(discarded, ["late"]);
});

test("a picture artifact is read from the chat that saved it", async () => {
  const artifacts = [{ id: "home", format: "picture", versions: [{ version: 1 }, { version: 2 }] }];
  const { uploadMarkedPictures, api } = marking({ artifacts });
  assert.equal((await uploadMarkedPictures(on(artifactContentKey("home", 2), 1, 10), api, chat, 16)).length, 1);
  assert.equal((await uploadMarkedPictures(on(artifactContentKey("home", 3), 1, 10), api, chat, 16)).length, 0);
});

test("a picture that is not found, cannot be drawn, cannot be sent up or has no room is left out", async () => {
  const uri = "file:///cache/home.png";
  const drawn = { [uri]: uri };
  const message = on(uri, 1, 10);
  const ids = async (options, room = 16) => {
    const { uploadMarkedPictures, api } = marking(options);
    return [...(await uploadMarkedPictures(message, api, chat, room))];
  };
  assert.deepEqual(await ids({}), []);
  assert.deepEqual(await ids({ drawn, marked: null }), []);
  assert.deepEqual(await ids({ drawn, upload: async () => Promise.reject(new Error("Not connected")) }), []);
  assert.deepEqual(await ids({ drawn }, 0), []);
});
