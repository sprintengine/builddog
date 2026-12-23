import type { TextInputProps } from "react-native";

/**
 * What a TextInput for a password or an API key carries: what is typed is
 * hidden, and the keyboard neither corrects it, learns it nor offers to fill
 * it in or keep it. The caller holds the value in its own state alone and
 * empties it once it is sent.
 */
export const SECRET_TEXT_INPUT_PROPS = {
  autoCapitalize: "none",
  autoComplete: "off",
  autoCorrect: false,
  importantForAutofill: "no",
  secureTextEntry: true,
  spellCheck: false,
  textContentType: "none",
} as const satisfies TextInputProps;
