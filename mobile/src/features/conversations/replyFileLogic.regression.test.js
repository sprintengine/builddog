/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const build = path.resolve(__dirname, "../../../.mobile-test-build/mobile/src/features/conversations");
const { replyLinkedFile, replyPictureSource } = require(path.join(build, "replyFileLogic.js"));

const folder = "/Users/dev/code/app";
const pathOf = (href, at = folder) => replyLinkedFile(href, at)?.path ?? null;

test("a reply's link names a file on the chat's machine, in its folder unless it says where", () => {
  assert.deepEqual(replyLinkedFile("src/app.ts:12", folder), {
    path: "/Users/dev/code/app/src/app.ts",
    name: "app.ts",
    highlights: [{ from: 12, to: 12 }],
  });
  assert.equal(pathOf("./docs/My%20notes.md"), "/Users/dev/code/app/docs/My notes.md");
  assert.equal(pathOf("/tmp/report.md"), "/tmp/report.md");
  assert.equal(pathOf("file:///tmp/a%20b.md"), "/tmp/a b.md");
  assert.equal(pathOf("~/notes.md"), "~/notes.md");
  assert.equal(pathOf("C:%5Ccode%5Capp%5Cwin.ts", "C:\\code\\app"), "C:\\code\\app\\win.ts");
});

test("a path is sent as the chat's machine writes it, whose server refuses any other spelling", () => {
  assert.equal(pathOf("../README.md"), "/Users/dev/code/README.md");
  assert.equal(pathOf("./docs/../src//app.ts"), "/Users/dev/code/app/src/app.ts");
  assert.equal(pathOf("/tmp/./report.md"), "/tmp/report.md");
  const windows = "C:\\code\\app";
  assert.equal(pathOf("src/app.ts", windows), "C:\\code\\app\\src\\app.ts");
  assert.equal(pathOf("../README.md:3", windows), "C:\\code\\README.md");
  assert.equal(pathOf("C:/code/app/win.ts", windows), "C:\\code\\app\\win.ts");
  assert.equal(pathOf("file:///C:/code/app/win.ts", windows), "C:\\code\\app\\win.ts");
  assert.deepEqual(replyPictureSource("shots/../shot.png", windows), { kind: "path", path: "C:\\code\\app\\shot.png" });
});

test("a link that names no file on that machine opens none", () => {
  // Without the chat's folder there is nothing that a relative path is in.
  assert.equal(pathOf("src/app.ts", null), null);
  for (const href of ["https://example.com/a.ts", "javascript:void(0)", "//files.example.test/share/a.ts", "file://files.example.test/share/a.ts", "/api/users"])
    assert.equal(pathOf(href), null, href);
});

test("a picture on the machine is read, one in the reply is drawn, and one on the web names its host first", () => {
  assert.deepEqual(replyPictureSource("shots/My%20Shot.png", folder), { kind: "path", path: "/Users/dev/code/app/shots/My Shot.png" });
  assert.deepEqual(replyPictureSource("~/Desktop/shot.png", null), { kind: "path", path: "~/Desktop/shot.png" });
  assert.deepEqual(replyPictureSource("data:image/png;base64,AAAA", null), { kind: "data", url: "data:image/png;base64,AAAA" });
  assert.deepEqual(replyPictureSource("https://img.example.com/a.png?x=1", folder), {
    kind: "web",
    url: "https://img.example.com/a.png?x=1",
    host: "img.example.com",
  });
  // The host is the one that is asked, not the name written before it.
  assert.equal(replyPictureSource("https://trusted.example@img.example.com/a.png", folder).host, "img.example.com");
  for (const src of ["shot.png", "~/icon.svg", "notes.md", "//files.example.test/share/a.png"])
    assert.equal(replyPictureSource(src, null), null, src);
});
