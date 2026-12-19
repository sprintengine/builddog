import * as Crypto from "expo-crypto";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ExtensionDoorMerge } from "../../../../packages/extension-sdk/src/door-merge";
import {
  createMergedDoorSession,
  type MergedDoorServer,
  type MergedDoorSession,
} from "../../../../packages/surface-reader/src/merge";
import type { SurfacePanelSession } from "../../../../packages/surface-reader/src/session";
import { copy } from "../../../../src/shared/copy";
import { desktopStudio, studioFailure } from "../../api/desktopStudio";
import { openSurfacePanel, servesSurfacePanels, watchPanelDesktop } from "../../api/surfacePanels";
import { createTailnetWorkspacesApi } from "../../api/tailnetWorkspaces";
import type { MobileSession } from "../../api/types";
import { useChats } from "../conversations/ChatsContext";
import type { CliRuntime } from "../conversations/launchLogic";
import { askToOpenLink } from "../panels/askToOpenLink";
import { doorOriginKey, doorOriginName, doorTargetOf, type DoorOrigin } from "./machineDoors";

// One surface door, merged from every server that has it
// (docs/decisions/0002-one-door-for-each-extension.md). The phone opens one
// surface session for each server, over that server's Studio client, and
// hands them to the merging layer that every client shares
// (packages/surface-reader/src/merge.ts), which draws one tree over them. The
// layer owns those sessions: it closes a server's session when the server is
// left out, and all of them when the door closes.
//
// A press goes to the server that the layer sends it to, through that
// server's own session. Only a session over a desktop's own server can open a
// chat on the phone, since a chat on one of the desktop's machines is not
// among the desktop's chats.

/** An origin of a door, with the pairing that reaches it. */
export type MergedDoorOrigin = DoorOrigin & { session: MobileSession };

export type MergedDoor = {
  /** The merged session; null while the door is not a surface door, or before it opens. */
  session: MergedDoorSession | null;
  /** Why the door could not be opened on any server, in one sentence; null otherwise. */
  failure: string | null;
  /** The sentence that says which servers are out of reach; null while every one answers. */
  away: string | null;
  /** Whether every server is out of reach, so that the door takes no press. */
  awayInert: boolean;
  /** The runtimes that an AgentPicker offers: the first server's. */
  runtimes: readonly CliRuntime[];
  /** Opens a link of the door, asking first as the first server's extension. */
  openUrl: (url: string) => void;
  retry: () => void;
  locale: string;
};

const NO_ORIGINS: readonly MergedDoorOrigin[] = [];

/** What the phone holds for one merged session: each server's own session, and the servers being opened. */
type Held = {
  merged: MergedDoorSession;
  sessions: Map<string, { origin: MergedDoorOrigin; session: SurfacePanelSession }>;
  opening: Set<string>;
};

export function useMergedDoorSession({
  origins,
  merge,
  extensionId,
  doorId,
  extensionName,
  onOpenChat,
}: {
  /** Every origin that has the door, in the phone's order; null when the door is not a surface door. */
  origins: readonly MergedDoorOrigin[] | null;
  /** What the lead origin's listing declares about merging the door. */
  merge: ExtensionDoorMerge | null;
  extensionId: string;
  doorId: string;
  extensionName: string;
  /** Opens a chat of a desktop; absent where the phone cannot open the door's chats. */
  onOpenChat?: (target: { deviceId: string; workspaceId: string; agentId: string }) => void;
}): MergedDoor {
  const { apiFor } = useChats();
  const enabled = origins !== null;
  const [attempt, setAttempt] = useState(0);
  const [merged, setMerged] = useState<MergedDoorSession | null>(null);
  const [failures, setFailures] = useState<Readonly<Record<string, string>>>({});
  const [awayKeys, setAwayKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [runtimes, setRuntimes] = useState<readonly CliRuntime[]>([]);
  const locale = useMemo(() => Intl.DateTimeFormat().resolvedOptions().locale, []);
  const latest = useRef({ onOpenChat, extensionName });
  latest.current = { onOpenChat, extensionName };
  const opensChats = onOpenChat !== undefined;

  // The same servers from one read to the next: a status or a last-seen stamp moving is no reason to open them again.
  const reach = (origins ?? NO_ORIGINS)
    .map((origin) =>
      [doorOriginKey(origin), origin.session.baseUrl, origin.session.deviceToken, doorOriginName(origin)].join("\u0000"),
    )
    .join("\n");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const wanted = useMemo(() => origins ?? NO_ORIGINS, [reach]);
  const wantedRef = useRef(wanted);
  wantedRef.current = wanted;
  const mergeText = JSON.stringify(merge ?? null);

  // The merged session, made again only when the door's merge declaration changes, or on a retry.
  useEffect(() => {
    if (!enabled) return;
    const session = createMergedDoorSession({
      merge: JSON.parse(mergeText) as ExtensionDoorMerge | null,
      words: { onMachine: copy.modules.machineDoors.onMachine },
      warn: (message) => console.warn(`The door ${doorId} of ${extensionId}: ${message}`),
    });
    setMerged(session);
    setFailures({});
    return () => {
      session.close();
      setMerged(null);
    };
  }, [enabled, mergeText, extensionId, doorId, attempt]);

  const held = useRef<Held | null>(null);
  // Each server that has the door gets its own session, and one that no longer has it is let go.
  useEffect(() => {
    if (!merged) return;
    if (held.current?.merged !== merged) held.current = { merged, sessions: new Map(), opening: new Set() };
    const mine = held.current;
    const hand = () => {
      const servers: MergedDoorServer[] = wantedRef.current.flatMap((origin) => {
        const one = mine.sessions.get(doorOriginKey(origin));
        return one ? [{ key: doorOriginKey(origin), name: doorOriginName(origin), session: one.session }] : [];
      });
      mine.merged.setServers(servers);
    };
    const keys = new Set(wanted.map(doorOriginKey));
    // The layer closes the session of a server that it is no longer handed.
    for (const key of [...mine.sessions.keys()]) if (!keys.has(key)) mine.sessions.delete(key);
    for (const origin of wanted) {
      const key = doorOriginKey(origin);
      if (mine.sessions.has(key) || mine.opening.has(key)) continue;
      mine.opening.add(key);
      desktopStudio(doorTargetOf(origin)).then(
        (client) => {
          mine.opening.delete(key);
          const current = held.current === mine && wantedRef.current.some((each) => doorOriginKey(each) === key);
          if (!current) return;
          if (!servesSurfacePanels(client)) {
            setFailures((now) => ({ ...now, [key]: copy.phone.doors.surface.ended }));
            return;
          }
          const session = openSurfacePanel({
            client,
            extensionId,
            panelId: doorId,
            workspaceId: null,
            words: copy.phone.doors.surface,
            commandId: () => Crypto.randomUUID(),
            // The links that a person allowed are kept for this server's extension, not for one of the same id elsewhere.
            openUrl: (url) =>
              void askToOpenLink({ deviceId: key, extensionId, extensionName: latest.current.extensionName }, url),
            ...(opensChats && origin.machine === null
              ? {
                  openChat: (chat: { workspaceId: string; agentId: string }) =>
                    latest.current.onOpenChat?.({ deviceId: origin.session.deviceId, ...chat }),
                }
              : {}),
            locale,
            warn: (message) => console.warn(`The door ${doorId} of ${extensionId} on ${doorOriginName(origin)}: ${message}`),
          });
          mine.sessions.set(key, { origin, session });
          hand();
        },
        (error: unknown) => {
          mine.opening.delete(key);
          if (held.current === mine) setFailures((now) => ({ ...now, [key]: studioFailure(error).message }));
        },
      );
    }
    hand();
  }, [merged, wanted, extensionId, doorId, locale, opensChats]);

  // While a server is out of reach, the door says so. The client resumes each subscription by itself.
  useEffect(() => {
    const stops = wanted.map((origin) => {
      const key = doorOriginKey(origin);
      return watchPanelDesktop(doorTargetOf(origin), (away) =>
        setAwayKeys((current) => {
          if ((away !== null) === current.has(key)) return current;
          const next = new Set(current);
          if (away !== null) next.add(key);
          else next.delete(key);
          return next;
        }),
      );
    });
    return () => {
      for (const stop of stops) stop();
      setAwayKeys(new Set());
    };
  }, [wanted]);

  // The runtimes that an AgentPicker offers: the list of the first server that has the door.
  const first = wanted[0] ?? null;
  useEffect(() => {
    if (!first) return;
    let live = true;
    void (first.machine ? createTailnetWorkspacesApi(doorTargetOf(first)) : apiFor(first.session.deviceId))
      ?.listCliRuntimes()
      .then((result) => {
        if (live && result.ok && result.data) setRuntimes(result.data);
      });
    return () => {
      live = false;
    };
  }, [apiFor, first]);

  const openUrl = useCallback(
    (url: string) => {
      if (first) void askToOpenLink({ deviceId: doorOriginKey(first), extensionId, extensionName: latest.current.extensionName }, url);
    },
    [first, extensionId],
  );

  const failed = wanted.flatMap((origin) => failures[doorOriginKey(origin)] ?? []);
  const failure = wanted.length > 0 && failed.length === wanted.length ? (failed[0] ?? null) : null;
  const awayOrigins = wanted.filter((origin) => awayKeys.has(doorOriginKey(origin)));
  // One server that is out of reach says so as a panel does; several name each machine that is out of reach.
  const away =
    awayOrigins.length === 0
      ? null
      : wanted.length === 1
        ? awayOrigins[0]!.machine
          ? copy.phone.doors.onMachine.away(awayOrigins[0]!.machine.name)
          : copy.phone.doors.surface.away
        : awayOrigins.map((origin) => copy.phone.doors.onMachine.away(doorOriginName(origin))).join(" ");
  const hasFailures = Object.keys(failures).length > 0;
  const retry = useCallback(() => {
    if (merged && !hasFailures) merged.retry();
    else setAttempt((count) => count + 1);
  }, [merged, hasFailures]);

  return {
    session: enabled ? merged : null,
    failure,
    away,
    awayInert: awayOrigins.length > 0 && awayOrigins.length === wanted.length,
    runtimes,
    openUrl,
    retry,
    locale,
  };
}
