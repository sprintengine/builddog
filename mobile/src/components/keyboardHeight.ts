import type { KeyboardEvent } from "react-native";

// Where the phone hears how tall the keyboard is, for `KeyboardRoom`. It takes
// the platform as an argument, so that its test runs without React Native.

/** The app's own Android module, `modules/keyboard-inset`. */
export interface KeyboardInsetNative {
  addListener(name: "onHeightChange", listener: (event: { height: number }) => void): unknown;
}

export interface KeyboardPlatform {
  os: string;
  /** Null on iOS, and in a build that was made before the module existed. */
  inset: KeyboardInsetNative | null;
  keyboard: {
    addListener(
      name: "keyboardWillShow" | "keyboardDidShow" | "keyboardWillHide" | "keyboardDidHide",
      listener: (event: KeyboardEvent) => void,
    ): unknown;
    scheduleLayoutAnimation(event: KeyboardEvent): void;
  };
  windowHeight(): number;
}

/** The first Android whose keyboard React Native reports only as it comes and goes: Android 11. */
export const INSET_API_LEVEL = 30;

/**
 * Calls `report` with the keyboard's height each time it changes, and with 0
 * when it goes away. Android gives the height above the system bars, and iOS
 * gives it from the window's foot.
 *
 * From Android 11 on, React Native sends the height once, as the keyboard
 * becomes visible, and says nothing when it changes after that. So the height
 * comes from the app's own module there. React Native reports each new height
 * on an older Android and on iOS.
 */
export function watchKeyboardHeight(platform: KeyboardPlatform, report: (height: number) => void): void {
  const { inset, keyboard } = platform;
  if (inset) {
    inset.addListener("onHeightChange", ({ height }) => report(height));
    return;
  }
  const ios = platform.os === "ios";
  keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", (event) => {
    const { height, screenY } = event.endCoordinates;
    // iOS moves with the keyboard, on its curve. Where the person prefers a
    // cross-fade it reports the keyboard at 0, and its height still holds.
    if (ios) keyboard.scheduleLayoutAnimation(event);
    report(ios && screenY > 0 ? Math.max(0, platform.windowHeight() - screenY) : height);
  });
  keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", (event) => {
    if (ios) keyboard.scheduleLayoutAnimation(event);
    report(0);
  });
}
