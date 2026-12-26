// Metro's config for the pictures only (run.mjs hands it over in
// EXPO_OVERRIDE_METRO_CONFIG): the app's own config, with a stand-in for each
// native module that has no web half. No build of the app reads this file, so
// nothing here can reach a phone.
const path = require("node:path");

// The app being drawn is where Metro was started. It is another checkout when
// two are compared, and then this folder is not under its root.
const app = process.cwd();
const config = require(path.join(app, "metro.config.js"));
config.watchFolders = [...config.watchFolders, __dirname];
config.resolver.nodeModulesPaths = [...config.resolver.nodeModulesPaths, path.join(app, "node_modules")];

const standIn = (name) => path.join(__dirname, "stand-ins", `${name}.js`);
const STAND_INS = {
  "expo-camera": standIn("camera"),
  "expo-file-system": standIn("fileSystem"),
  "expo-file-system/legacy": standIn("fileSystemLegacy"),
  "expo-image-picker": standIn("imagePicker"),
  "expo-secure-store": standIn("secureStore"),
  "react-native-webview": standIn("webView"),
  // Babel turns the app's `import { Appearance } from "react-native"` into this path.
  "react-native-web/dist/exports/Appearance": standIn("appearance"),
  "react-native-web/dist/exports/Image": standIn("image"),
  "react-native-web/dist/exports/TextInput": standIn("textInput"),
  "react-native-web/dist/exports/View": standIn("view"),
};
// How a stand-in names a file of the app that is being drawn.
const APP_FILES = "phone-app/";

const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const filePath = STAND_INS[moduleName];
  // A stand-in reaches the module that it stands in for by the module's own name.
  if (filePath && context.originModulePath !== filePath) return { type: "sourceFile", filePath };
  // Expo's own first file asks for the app's.
  if (moduleName === "../../App") return { type: "sourceFile", filePath: standIn("app") };
  if (moduleName === "app-of-the-pictures") return { type: "sourceFile", filePath: path.join(app, "App.tsx") };
  if (moduleName.startsWith(APP_FILES)) return resolve(context, path.join(app, moduleName.slice(APP_FILES.length)), platform);
  return resolve(context, moduleName, platform);
};

module.exports = config;
