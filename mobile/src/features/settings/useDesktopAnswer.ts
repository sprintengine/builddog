import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { AppState } from "react-native";

import { studioTargetOf, type DesktopTarget } from "../../api/desktopStudio";
import type { ApiResult, MobileSession } from "../../api/types";

/**
 * What a paired desktop answers one of its Settings sections, read when the
 * section shows and again on a timer. Null until it answers; an answer that
 * does not come leaves the last one. `read` is one of the desktop reads.
 */
export function useDesktopAnswer<T>(
  session: MobileSession,
  ask: (target: DesktopTarget) => Promise<ApiResult<T | null>>,
  pollMs: number,
): { target: DesktopTarget; answer: T | null; setAnswer: Dispatch<SetStateAction<T | null>>; read: () => Promise<void> } {
  const [answer, setAnswer] = useState<T | null>(null);
  const target = studioTargetOf(session);

  const read = useCallback(async () => {
    const result = await ask(target);
    if (result.ok) setAnswer(result.data ?? null);
  }, [ask, target.baseUrl, target.deviceToken]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void read();
    // A phone with the app out of front does not ask: nobody is looking.
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void read();
    }, pollMs);
    return () => clearInterval(timer);
  }, [read, pollMs]);

  return { target, answer, setAnswer, read };
}
