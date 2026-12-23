import { useEffect, useMemo, useState } from "react";

import { desktopAgents, watchDesktopAgents, type DesktopAgents } from "../../api/residents";
import type { MobileSession } from "../../api/types";

/** One paired desktop, and what it has for the Agents screens. */
export type DesktopWithAgents = { session: MobileSession; agents: DesktopAgents };

/**
 * What each paired desktop has for the Agents screens, heard as it changes. A
 * pairing that was revoked has nothing. A desktop that has not answered says
 * nothing until it does.
 */
export function useDesktopsAgents(sessions: readonly MobileSession[]): DesktopWithAgents[] {
  const [, setChanges] = useState(0);
  const usable = useMemo(
    () => sessions.filter((session) => session.status !== "revoked" && !session.container && !session.machine),
    [sessions],
  );
  // By address and token: a session is rebuilt whenever anything about its
  // pairing is read again, which is no reason to follow the desktop afresh.
  const targets = JSON.stringify(usable.map(({ baseUrl, deviceToken }) => ({ baseUrl, deviceToken })));
  useEffect(() => {
    const heard = () => setChanges((count) => count + 1);
    const stops = (JSON.parse(targets) as { baseUrl: string; deviceToken: string }[]).map((target) =>
      watchDesktopAgents(target, heard),
    );
    heard();
    return () => {
      for (const stop of stops) stop();
    };
  }, [targets]);
  return usable.map((session) => ({ session, agents: desktopAgents(session) }));
}

const NO_SESSIONS: readonly MobileSession[] = [];

/** One desktop's agents; null while it is not paired. */
export function useDesktopAgents(session: MobileSession | undefined): DesktopAgents | null {
  const one = useMemo(() => (session ? [session] : NO_SESSIONS), [session]);
  return useDesktopsAgents(one)[0]?.agents ?? null;
}
