import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import { Dimensions, Keyboard, Platform, View, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

// How a screen keeps its content above the keyboard, on both platforms.
//
// The app draws behind the system bars. Android then no longer shrinks a
// window for the keyboard, whatever `adjustResize` in the manifest says, so the
// phone's own code has to make the room, as it always has on iOS.
//
// `KeyboardRoom` pads its foot by what the keyboard covers. It reaches the
// bottom of its window, so the keyboard's height is the whole of the sum.

/** The keyboard's height as the platform last reported it, or 0 while it is away. */
let reported = 0;
const listeners = new Set<() => void>();

function report(height: number) {
  if (height === reported) return;
  reported = height;
  for (const listener of listeners) listener();
}

const ios = Platform.OS === "ios";
Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", (event) => {
  const { height, screenY } = event.endCoordinates;
  // iOS moves with the keyboard, on its curve. Where the person prefers a
  // cross-fade it reports the keyboard at 0, and its height still holds.
  if (ios) Keyboard.scheduleLayoutAnimation(event);
  report(ios && screenY > 0 ? Math.max(0, Dimensions.get("window").height - screenY) : height);
});
Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", (event) => {
  if (ios) Keyboard.scheduleLayoutAnimation(event);
  report(0);
});

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/**
 * How much of the window's foot the keyboard covers now, in points: 0 while it
 * is away. Android reports the keyboard's height above the navigation bar, so
 * the bar's own inset is added; iOS counts the home indicator's strip already.
 */
export function useKeyboardCover(): number {
  const insets = useSafeAreaInsets();
  const height = useSyncExternalStore(subscribe, () => reported);
  if (height === 0) return 0;
  return ios ? height : height + insets.bottom;
}

/**
 * The bottom safe-area inset for something at the foot of a window: 0 while the
 * keyboard is up, since the keyboard covers that strip and the room made for it
 * includes it.
 */
export function useFootInset(): number {
  const insets = useSafeAreaInsets();
  return useKeyboardCover() > 0 ? 0 : insets.bottom;
}

const InRoom = createContext(false);

/**
 * A view that ends above the keyboard. Inside another one it does nothing, so
 * the room is never made twice. `ownWindow` is for the content of a `Modal`: a
 * modal is a window of its own, and the room made in the screen under it does
 * not reach it.
 */
export function KeyboardRoom({
  children,
  ownWindow = false,
  pointerEvents,
  style,
}: {
  children: ReactNode;
  ownWindow?: boolean;
  pointerEvents?: "box-none";
  style?: StyleProp<ViewStyle>;
}) {
  const nested = useContext(InRoom) && !ownWindow;
  const cover = useKeyboardCover();
  return (
    <InRoom.Provider value={true}>
      <View pointerEvents={pointerEvents} style={[style, cover > 0 && !nested ? { paddingBottom: cover } : null]}>
        {children}
      </View>
    </InRoom.Provider>
  );
}
