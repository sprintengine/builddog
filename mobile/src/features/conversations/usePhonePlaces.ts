import { useContext, useEffect, useMemo } from "react";
import { AppState } from "react-native";

import { holdCarriedWhileInFront } from "../../api/desktopStudio";
import type { MobileSession } from "../../api/types";
import { SessionDataContext } from "../../navigation/SessionDataProvider";
import { ChatsContext } from "./ChatsContext";
import type { PhonePlaces } from "./chatArtifacts";

/** Where the phone knows chats to be, for whoever looks for one by its machine (`deviceIdOfEnvironment`). */
export function usePhonePlaces(): PhonePlaces {
  const rows = useContext(ChatsContext)?.chats;
  const session = useContext(SessionDataContext);
  const sessions = session?.sessions;
  const shared = session?.sharedPlaces ?? null;
  return useMemo(() => ({ rows: rows ?? [], sessions: sessions ?? [], shared }), [rows, sessions, shared]);
}

/**
 * Holds the connection to a chat's server while this is on screen and the app
 * is in front. A chat container's server, or one on a machine that the desktop
 * leads to, is reached through the desktop only while something holds it.
 * Nothing is held for the desktop's own chats.
 */
export function useHeldWhileInFront(session: MobileSession | null | undefined): void {
  const { container, machine, baseUrl, deviceToken } = session ?? {};
  useEffect(() => {
    if ((!container && !machine) || !baseUrl || !deviceToken) return;
    return holdCarriedWhileInFront(AppState, container ? { baseUrl, deviceToken, container } : { baseUrl, deviceToken, machine });
  }, [baseUrl, deviceToken, container, machine]);
}
