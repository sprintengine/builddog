import * as Haptics from "expo-haptics";

// The phone's few taps, by what they mean, so that the same thing feels the
// same everywhere. They are unsupported in a browser, where the call rejects:
// that is never a failure of what the person did.

const quietly = (tap: Promise<void>) => void tap.catch(() => undefined);

export const haptics = {
  /** Something was sent on its way: a message, a stop, a choice. */
  tap: () => quietly(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** It went through: a request approved, a code read. */
  success: () => quietly(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  /** It was turned down, or cannot be done: a request denied, a wrong code. */
  warning: () => quietly(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  /** It went wrong. */
  error: () => quietly(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
};
