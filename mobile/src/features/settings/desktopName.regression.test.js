/* global __dirname */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

/** The desktop page's name field, run alone over a stand-in for React: what it draws, and what it does as it goes away. */
function nameField(props) {
  const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, "DesktopDetailScreen.tsx"), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  let draft = null;
  let ref = null;
  let leave;
  let input;
  const jsx = (type, given) => (type === "TextInput" ? (input = given) : null);
  const react = {
    useState: () => [draft, (next) => (draft = next)],
    useRef: (value) => (ref ??= { current: value }),
    useEffect: (run) => (leave ??= run()),
  };
  const anything = new Proxy(function () {}, { get: () => anything, apply: () => anything });
  const native = new Proxy({}, { get: (_target, name) => (name === "TextInput" ? "TextInput" : anything) });
  const stubs = { react, "react/jsx-runtime": { jsx, jsxs: jsx }, "react-native": native };
  const NameField = new Function("require", "exports", `${source}\nreturn NameField;`)((name) => stubs[name] ?? anything, {});
  const draw = () => NameField(props);
  draw();
  return {
    type: (text) => (input.onChangeText(text), draw()),
    blur: () => (input.onBlur(), draw()),
    leave: () => leave(),
  };
}

test("a desktop's name is saved by leaving the field, and by going back with the keyboard still up", () => {
  const saved = [];
  const props = { name: "mac-mini", onRename: (name) => saved.push(name) };
  const back = nameField(props);
  back.type("Studio ");
  back.leave();
  assert.deepEqual(saved, ["Studio"]);

  const done = nameField(props);
  done.type("Desk");
  done.blur();
  done.leave();
  assert.deepEqual(saved, ["Studio", "Desk"], "once, not again as the screen goes");

  const empty = nameField(props);
  empty.type("  ");
  empty.leave();
  assert.equal(saved.length, 2, "an empty field keeps the name");
});
