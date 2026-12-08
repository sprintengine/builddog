import { Platform } from "react-native";

// `--sem-font-family-*`. The system ships TWO families, permanently: a UI family
// and a mono one. There is no third and no serif; adding one is a system change,
// not a styling choice.
//
// This lives apart from `tokens.ts` so that file stays dependency-free and
// therefore testable under bare `node --test` — the same reason `roleRegistry.ts`
// keeps its role ids as string literals. `Platform` is the only react-native
// import the token layer ever wanted, and it only wanted it for this one value.
//
// The UI family is deliberately absent: the system's UI face is Inter, which this
// app does not bundle, and RN's platform default (SF on iOS, Roboto on Android) is
// the right answer for a phone anyway. Naming a family that is not loaded would
// silently fall back while claiming otherwise.
// not-copy: this is the name of a font family that the platform looks up, not words.
export const monoFontFamily = Platform.OS === "ios" ? "Menlo" : "monospace";

// The wordmark's face, and nothing else's: the product's name, "BuildDog", is set
// in Young Serif (SIL Open Font License). It is the one exception to the two
// families above (design-system/foundations/principles.md, Type). The font ships
// natively: android/app/src/main/assets/fonts/YoungSerif-Regular.ttf, which
// Android finds by this name, and ios/SprintEngine/YoungSerif-Regular.ttf, listed
// under UIAppFonts in Info.plist, which iOS finds by its PostScript name, the
// same string. Without it the wordmark falls back to the system face.
// not-copy: this is the name of a font family that the platform looks up, not words.
export const wordmarkFontFamily = "YoungSerif-Regular";
