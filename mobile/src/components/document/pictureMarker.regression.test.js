/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const build = path.resolve(__dirname, "../../../.mobile-test-build");
const { createPictureMarker, PICTURE_MARKER_PAGE, ringSteps } = require(`${build}/mobile/src/components/document/pictureMarker.js`);

const picture = { mediaType: "image/png", dataBase64: "AAAA" };
const rings = [{ spot: { x: 50, y: 25 } }];

/** The page's own script, on a canvas that writes down what it is told. */
function page(marker, { width = 400, height = 200, encode = () => "data:image/png;base64,BBBB" } = {}) {
  const drawn = [];
  const context = new Proxy({}, {
    get: (target, name) => (["drawImage", "beginPath", "arc", "fill", "stroke", "fillText"].includes(name) ? (...args) => void drawn.push([name, ...args]) : target[name]),
  });
  const window = { ReactNativeWebView: { postMessage: (said) => setImmediate(() => marker.receive(said)) } };
  const canvas = { getContext: () => context, toDataURL: (type) => encode(type) };
  class Image {
    naturalWidth = width;
    naturalHeight = height;
    set src(_source) {
      setImmediate(() => (width ? this.onload() : this.onerror()));
    }
  }
  const world = vm.createContext({ window, Image, document: { createElement: () => canvas } });
  let resets = 0;
  marker.attach({ run: (script) => vm.runInContext(script, world), reset: () => resets++ });
  vm.runInContext(PICTURE_MARKER_PAGE.split("<script>")[1].split("</script>")[0], world);
  return { drawn, canvas, resets: () => resets };
}

test("the page draws the picture and then the ring at its spot, and answers with the copy", async () => {
  const marker = createPictureMarker();
  const { drawn } = page(marker);
  assert.equal(marker.wanted(), false);
  const marked = marker.mark(picture, rings);
  assert.equal(marker.wanted(), true);
  assert.deepEqual(await marked, { mediaType: "image/png", dataBase64: "BBBB" });
  assert.equal(drawn[0][0], "drawImage");
  assert.deepEqual(drawn.find(([name]) => name === "arc").slice(0, 3), ["arc", 200, 50]);
  assert.equal(marker.wanted(), false);
});

test("a large picture is drawn at the size that is sent", async () => {
  const marker = createPictureMarker();
  const { canvas } = page(marker, { width: 3136, height: 1568 });
  await marker.mark(picture, rings);
  assert.deepEqual([canvas.width, canvas.height], [1568, 784]);
});

test("one too large as a PNG goes as a JPEG, and one that never fits has no copy", async () => {
  const over = "A".repeat(7_500_000);
  const jpeg = createPictureMarker();
  page(jpeg, { encode: (type) => `data:${type};base64,${type === "image/png" ? over : "CCCC"}` });
  assert.deepEqual(await jpeg.mark(picture, rings), { mediaType: "image/jpeg", dataBase64: "CCCC" });
  const never = createPictureMarker();
  page(never, { encode: (type) => `data:${type};base64,${over}` });
  assert.equal(await never.mark(picture, rings), null);
});

test("a picture that does not load has no copy, and the next one is still drawn", async () => {
  const marker = createPictureMarker();
  page(marker, { width: 0 });
  const [first, second] = [marker.mark(picture, rings), marker.mark(picture, rings)];
  assert.deepEqual([await first, await second], [null, null]);
});

test("a page that never answers holds a message for its time and no longer", async () => {
  const marker = createPictureMarker(5);
  assert.equal(await marker.mark(picture, rings), null);
});

test("the numbers are drawn as the desktop draws them", () => {
  const steps = ringSteps({ width: 400, height: 200 }, [{ spot: { x: 10, y: 10 }, label: "1" }, { spot: { x: 90, y: 90 }, label: "2" }]);
  assert.deepEqual(steps.filter(([name]) => name === "fillText").map(([, words]) => words), ["1", "2"]);
});
