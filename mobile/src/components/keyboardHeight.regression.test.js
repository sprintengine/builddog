/* global __dirname */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

// Where the phone hears how tall the keyboard is. From Android 11 on, React
// Native sends the height once, as the keyboard becomes visible, so the app's
// own module says it there.

const mobile = path.resolve(__dirname, "../..");
const { watchKeyboardHeight } = require(
  path.join(mobile, ".mobile-test-build/mobile/src/components/keyboardHeight.js"),
);

function emitter() {
  const listeners = new Map();
  return {
    addListener: (name, listener) => listeners.set(name, listener),
    emit: (name, event) => listeners.get(name)?.(event),
  };
}

/** A phone whose keyboard the test moves, and the heights that the app heard. */
function phone(os, { module = false } = {}) {
  const keyboard = { ...emitter(), scheduleLayoutAnimation: () => {} };
  const inset = module ? emitter() : null;
  const heard = [];
  watchKeyboardHeight({ os, inset, keyboard, windowHeight: () => 800 }, (height) => heard.push(height));
  return { keyboard, inset, heard };
}

test("a keyboard that grows after it opened is heard at its new height", () => {
  const { keyboard, inset, heard } = phone("android", { module: true });
  // The window hears that the keyboard is visible before it hears how tall it is.
  // React Native sends what it reads then, below the navigation bar, and no more.
  keyboard.emit("keyboardDidShow", { endCoordinates: { height: -48, screenY: 800 } });
  inset.emit("onHeightChange", { height: 280 });
  inset.emit("onHeightChange", { height: 324 });
  inset.emit("onHeightChange", { height: 0 });
  assert.deepEqual(heard, [280, 324, 0]);
});

test("without the module, an Android's keyboard is heard from React Native", () => {
  const { keyboard, heard } = phone("android");
  keyboard.emit("keyboardDidShow", { endCoordinates: { height: 280, screenY: 520 } });
  keyboard.emit("keyboardDidHide", { endCoordinates: { height: 0, screenY: 800 } });
  assert.deepEqual(heard, [280, 0]);
});

test("iOS measures from the window's foot, and by the height alone under a cross-fade", () => {
  const { keyboard, heard } = phone("ios");
  keyboard.emit("keyboardWillShow", { endCoordinates: { height: 336, screenY: 464 } });
  keyboard.emit("keyboardWillShow", { endCoordinates: { height: 336, screenY: 0 } });
  keyboard.emit("keyboardWillHide", { endCoordinates: { height: 336, screenY: 800 } });
  assert.deepEqual(heard, [336, 336, 0]);
});

test("the app asks for the native module by the name that it has", () => {
  const read = (file) => fs.readFileSync(path.join(mobile, file), "utf8");
  const [, name] = /\bName\("(\w+)"\)/u.exec(
    read("modules/keyboard-inset/android/src/main/java/ai/sprintengine/keyboardinset/KeyboardInsetModule.kt"),
  );
  assert.ok(read("src/components/KeyboardRoom.tsx").includes(`requireOptionalNativeModule<KeyboardInsetNative>("${name}")`));
});
