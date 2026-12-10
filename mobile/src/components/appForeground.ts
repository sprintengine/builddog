import type { AppStateStatus } from "react-native";

/**
 * How long the app has to be out of the front before coming back counts as a
 * return from a real spell in the background. A glance at the control panel or
 * the notification shade makes the app inactive and active again within a
 * second, and nothing that the phone holds has gone stale in that time. Away
 * for longer, the system may have dropped the phone's sockets and the
 * desktops may have moved on.
 */
export const REAL_BACKGROUND_MS = 10_000;

/**
 * What these watches need of React Native's `AppState`. The caller passes
 * `AppState` itself, which keeps this module free of React Native, so that the
 * tests can load it and pass their own.
 */
export interface AppStateSource {
  currentState: AppStateStatus;
  addEventListener(type: "change", listener: (next: AppStateStatus) => void): { remove(): void };
}

/**
 * Calls back each time that the app comes back to the front, with how long it
 * was away. Away starts at the first state that is not `active`, whether that
 * is `inactive` or `background`, and an app that is not in front when the
 * watch starts is counted as away from then. Returns how to stop.
 */
export function watchForeground(
  appState: AppStateSource,
  onForeground: (awayMs: number) => void,
  now: () => number = () => Date.now(),
): () => void {
  let awayAt: number | null = appState.currentState === "active" ? null : now();
  const subscription = appState.addEventListener("change", (next) => {
    if (next === "active" && awayAt !== null) {
      const awayMs = now() - awayAt;
      awayAt = null;
      onForeground(awayMs);
    } else if (next !== "active" && awayAt === null) awayAt = now();
  });
  return () => subscription.remove();
}

/**
 * Calls back each time that the app comes back to the front from a real spell
 * in the background (`REAL_BACKGROUND_MS`), and not after a short one. Returns
 * how to stop.
 */
export function watchReturnFromBackground(
  appState: AppStateSource,
  onReturn: () => void,
  now: () => number = () => Date.now(),
): () => void {
  return watchForeground(
    appState,
    (awayMs) => {
      if (awayMs >= REAL_BACKGROUND_MS) onReturn();
    },
    now,
  );
}
