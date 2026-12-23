/* global __dirname */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

// The app's own native modules (`modules/`) are found by name at run time, and
// a name that nothing has is only a null: the app then goes on without its
// updater or its recorder, and says nothing. So the names are compared here.

const mobile = path.resolve(__dirname, "..");

function sources(folder, extension) {
  return fs
    .readdirSync(path.join(mobile, folder), { recursive: true })
    .filter((file) => extension.test(file))
    .map((file) => ({ file: path.join(folder, file), text: fs.readFileSync(path.join(mobile, folder, file), "utf8") }));
}

/** The names that the module in `folder` gives itself, by platform. */
function namesOf(folder) {
  const named = (extension) =>
    sources(path.join("modules", folder), extension).flatMap(({ text }) =>
      [...text.matchAll(/\bName\("(\w+)"\)/gu)].map((match) => match[1]),
    );
  return { android: named(/\.kt$/u), apple: named(/\.swift$/u) };
}

const modules = fs
  .readdirSync(path.join(mobile, "modules"))
  .filter((folder) => fs.existsSync(path.join(mobile, "modules", folder, "expo-module.config.json")))
  .map((folder) => ({
    folder,
    platforms: JSON.parse(fs.readFileSync(path.join(mobile, "modules", folder, "expo-module.config.json"), "utf8")).platforms,
    names: namesOf(folder),
  }));

const asked = sources("src", /(?<!\.d)\.tsx?$/u).flatMap(({ file, text }) =>
  [...text.matchAll(/\brequire(?:Optional)?NativeModule(?:<\w+>)?\(\s*([^)]*?)\s*\)/gu)].map((match) => ({
    file,
    name: /^"(\w+)"$/u.exec(match[1])?.[1],
    argument: match[1],
  })),
);

test("every native module that the app asks for exists under that name", () => {
  const names = modules.flatMap(({ names: { android, apple } }) => [...android, ...apple]);
  for (const { file, name, argument } of asked) {
    assert.ok(name, `${file} asks for ${argument}: write the name out, so that it can be checked`);
    assert.ok(names.includes(name), `${file} asks for ${name}, and no module in modules/ has that name`);
  }
});

test("every module in modules/ is asked for, and has one name on each of its platforms", () => {
  assert.ok(modules.some(({ folder }) => folder === "keyboard-inset"));
  for (const { folder, platforms, names } of modules) {
    const said = platforms.flatMap((platform) => names[platform]);
    assert.equal(said.length, platforms.length, `${folder} names itself once on each platform`);
    assert.equal(new Set(said).size, 1, `${folder} has the same name on every platform`);
    assert.ok(asked.some(({ name }) => name === said[0]), `nothing in src asks for ${said[0]}`);
  }
});
