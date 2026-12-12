/* global __dirname, Buffer */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const { projectIconOf, readProjectIcons, svgOfDataUrl } = require(
  path.resolve(__dirname, "../../../.mobile-test-build/mobile/src/features/conversations/projectIcons.js"),
);

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a project's icon is asked once for all its rows, and an unanswered one again later", async () => {
  const asked = [];
  let answers = false;
  const api = {
    readProjectIcon: async (folder) => {
      asked.push(folder);
      return answers ? { ok: true, data: { logo: { dataUrl: "data:image/png;base64,AA==" } } } : { ok: false, message: "" };
    },
  };
  const rows = [
    { deviceId: "d1", projectFolder: "/Users/dev/app" },
    { deviceId: "d1", projectFolder: "/Users/dev/app" },
    { deviceId: "d1" },
  ];
  readProjectIcons(rows, () => api, 1_000);
  await settle();
  assert.deepEqual(asked, ["/Users/dev/app"]);
  assert.equal(projectIconOf("d1", "/Users/dev/app"), null);

  answers = true;
  readProjectIcons(rows, () => api, 2_000);
  await settle();
  assert.equal(asked.length, 1, "not on every read of the list");
  readProjectIcons(rows, () => api, 1_000_000);
  await settle();
  assert.equal(projectIconOf("d1", "/Users/dev/app"), "data:image/png;base64,AA==");
  assert.equal(projectIconOf("d2", "/Users/dev/app"), null, "another desktop's project at the same path is its own");
});

test("an SVG is read out of its data URL, and no other picture is", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><title>\u00e9</title></svg>';
  assert.equal(svgOfDataUrl(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`), svg);
  assert.equal(svgOfDataUrl("data:image/png;base64,AA=="), null);
});
