import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import {
  desktopSpeechNow,
  onDesktopSpeech,
  speechOffers,
  watchDesktopSpeech,
} from "../../api/desktopSpeech";
import type { DesktopTarget } from "../../api/desktopStudio";

/**
 * Whether a chat's desktop was last heard to offer a speech provider to this
 * phone, kept current while the composer is on screen. False before anything
 * is heard, and for no desktop at all.
 */
export function useDesktopSpeechOffers(target: DesktopTarget | null | undefined): boolean {
  const baseUrl = target?.baseUrl;
  const deviceToken = target?.deviceToken;
  const offers = useSyncExternalStore(
    (changed) =>
      baseUrl !== undefined && deviceToken !== undefined ? onDesktopSpeech({ baseUrl, deviceToken }, changed) : () => {},
    () => {
      if (baseUrl === undefined || deviceToken === undefined) return false;
      const heard = desktopSpeechNow({ baseUrl, deviceToken });
      return !!heard?.served && speechOffers(heard.status);
    },
  );
  useEffect(() => {
    if (baseUrl === undefined || deviceToken === undefined) return;
    return watchDesktopSpeech({ baseUrl, deviceToken });
  }, [baseUrl, deviceToken]);
  return offers;
}

/** The names of the paired desktops that offer a speech provider to this phone, in the order given, kept current. */
export function useSpeechDesktops(desktops: readonly (DesktopTarget & { desktopName: string })[]): string[] {
  const [heard, setHeard] = useState(0);
  const keys = desktops.map((desktop) => `${desktop.baseUrl}\n${desktop.deviceToken}`).join("\n\n");
  useEffect(() => {
    const stops = desktops.flatMap((desktop) => [
      watchDesktopSpeech(desktop),
      onDesktopSpeech(desktop, () => setHeard((count) => count + 1)),
    ]);
    return () => {
      for (const stop of stops) stop();
    };
    // `keys` names the desktops: a new array of the same desktops follows nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);
  return useMemo(
    () =>
      desktops
        .filter((desktop) => {
          const now = desktopSpeechNow(desktop);
          return !!now?.served && speechOffers(now.status);
        })
        .map((desktop) => desktop.desktopName),
    // `heard` is what reads the desktops again after one of them says something new.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keys, heard, desktops.map((desktop) => desktop.desktopName).join("\n")],
  );
}
