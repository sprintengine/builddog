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
//
// `markedLine` names that default out loud, for a line of text with a mark drawn
// in it (a site's, a chat's or an artifact's, before a link). Android measures
// text that names no family in one typeface and draws it in its text views' own.
// On a phone whose maker has a typeface of its own the two can differ, and the
// mark, which stands where the measuring put it, sat over the link's first
// letters. With the family named, both use the same one. An iPhone does already.
// design-tokens-allow: the UI default by its own name, not a third family
// not-copy: this is the name of a font family that the platform looks up, not words.
export const markedLine = Platform.OS === "android" ? { fontFamily: "sans-serif" } : null;
// not-copy: this is the name of a font family that the platform looks up, not words.
export const monoFontFamily = Platform.OS === "ios" ? "Menlo" : "monospace";
