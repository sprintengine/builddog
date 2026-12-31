import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { AppState, Linking, StatusBar } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { MobileSession } from "./src/api/types";
import { isPairingDeepLink } from "./src/features/pairing/pairingPayload";
import { PairingLinkProvider, type PairingLinkValue } from "./src/navigation/PairingLinkContext";
import { readEach } from "./src/navigation/readEach";
import { RootNavigator } from "./src/navigation/RootNavigator";
import { SessionDataProvider } from "./src/navigation/SessionDataProvider";
import { ChatsProvider } from "./src/features/conversations/ChatsContext";
import { NoticesProvider } from "./src/features/notices/NoticesContext";
import { readTailnetIdentity, withTailnetScopes } from "./src/api/tailnetControlClient";
import { withDesktopName, withEnvironmentId, withMachineMark, withoutPendingName, withTransportDeclaration } from "./src/api/tailnetTransport";
import { renameDesktop } from "./src/api/desktopReads";
import { wakeDesktopStudios } from "./src/api/desktopStudio";
import { ToastProvider } from "./src/components/Toast";
import { watchReturnFromBackground } from "./src/components/appForeground";
import { AppUpdateProvider } from "./src/features/updates/useAppUpdate";
import { savedChatList, savedProjects } from "./src/storage/savedChatList";
import { startSentPhotoCopies } from "./src/storage/sentPhotoCopies";
import { OpeningScreen } from "./src/components/OpeningScreen";
import { PictureMarkerHost } from "./src/components/document/PictureMarkerHost";
import { RichRendererHost } from "./src/components/document/rich/RichRendererHost";
import {
  createSecureDeviceNotesStore,
  createSecureSessionListStore,
  createSecureThemePreferenceStore,
} from "./src/storage/secureTokenStore";
import type { StoredSessionList } from "./src/storage/sessionStore";
import { ThemeProvider, useTheme } from "./src/theme/ThemeProvider";

// The screenshot harness (src/__verify__) stands in for the app only in a build
// made with EXPO_PUBLIC_VERIFY_HARNESS=1. Babel inlines the variable, so a
// normal build folds this to `null` and never bundles the harness or its fixture.
const VerifyHarness: ComponentType | null = process.env.EXPO_PUBLIC_VERIFY_HARNESS
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require("./src/__verify__/VerifyHarness").default as ComponentType)
  : null;

export default function App() {
  return VerifyHarness ? <VerifyHarness /> : <BuildDogApp />;
}

function BuildDogApp() {

  const themeStore = useMemo(() => createSecureThemePreferenceStore(), []);

  return (
    <ThemeProvider store={themeStore}>
      <SafeAreaProvider>
        <AppShell />
        {/* The hidden page replies' diagrams and formulas are drawn in,
            mounted the first time one is wanted. */}
        <RichRendererHost />
        <PictureMarkerHost />
      </SafeAreaProvider>
    </ThemeProvider>
  );
}

/**
 * Owns the durable state, which is the paired desktop list, and nothing about
 * which screen is showing. Navigation is React Navigation's job
 * from `RootNavigator` down.
 */
function AppShell() {
  const theme = useTheme();
  const sessionListStore = useMemo(() => createSecureSessionListStore(), []);
  // What this phone has seen: which chats it opened, which notices it read,
  // and whether the needs-you push is on.
  const notesStore = useMemo(() => createSecureDeviceNotesStore(), []);
  const [sessions, setSessions] = useState<MobileSession[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [removedPlaceIds, setRemovedPlaceIds] = useState<string[]>([]);
  const [pendingPairingLink, setPendingPairingLink] = useState<{ url: string; sequence: number } | null>(null);
  // Whether the stored pairings have been read. Until then nothing knows
  // whether this phone is paired, and the navigators wait: drawn before it,
  // a paired phone opened on the welcome screen, mounting its stack (and
  // loading its modules) only to swap it for the chat list a moment later.
  const [pairingsRead, setPairingsRead] = useState(false);
  // Monotonic so that the same link, tapped twice, is two deliveries.
  const pairingLinkSequence = useRef(0);
  const session = activeDeviceId
    ? sessions.find((candidate) => candidate.deviceId === activeDeviceId) ?? null
    : null;

  useEffect(() => {
    let isMounted = true;
    // Where the photos this phone sent are, so their messages show them.
    startSentPhotoCopies();

    void sessionListStore
      .getSessionList()
      .then((storedList) => {
        if (!isMounted) {
          return;
        }

        setSessions(storedList.sessions);
        setActiveDeviceId(storedList.activeDeviceId);
        setRemovedPlaceIds(storedList.removedPlaceIds ?? []);
      })
      // Unreadable storage is a phone with no pairings, as it always was.
      .catch(() => undefined)
      .finally(() => {
        if (isMounted) setPairingsRead(true);
      });

    return () => {
      isMounted = false;
    };
  }, [sessionListStore]);

  // The one thing a registered scheme hands this shell: a pairing link the
  // desktop minted, held for the pairing screen, which parses it and asks for
  // confirmation before anything is spent. Conversation links are the root
  // navigator's own.
  const handleIncomingUrl = (url: string) => {
    if (isPairingDeepLink(url)) {
      pairingLinkSequence.current += 1;
      setPendingPairingLink({ url, sequence: pairingLinkSequence.current });
    }
  };

  useEffect(() => {
    const subscription = Linking.addEventListener("url", ({ url }) => {
      handleIncomingUrl(url);
    });

    void Linking.getInitialURL().then((initialUrl) => {
      if (initialUrl) {
        handleIncomingUrl(initialUrl);
      }
    });

    return () => subscription.remove();
  }, []);

  const applySessionList = (list: StoredSessionList) => {
    setSessions(list.sessions);
    setActiveDeviceId(list.activeDeviceId);
    setRemovedPlaceIds(list.removedPlaceIds ?? []);
  };

  // What each tailnet desktop says it speaks, re-read as the app opens and on foreground. A Studio updates under a standing pairing, so the pair-time answer
  // goes stale; one GET per desktop per foreground keeps the desktop's row
  // honest about which side is behind, and is how the chat list learns that a
  // desktop now streams chats (`conversations`). Nothing is written when
  // nothing moved.
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  useEffect(() => {
    // Before the stored pairings are read there is no desktop to ask.
    if (!pairingsRead) return;
    let live = true;
    const refreshDeclarations = async () => {
      const paired = sessionsRef.current.filter((candidate) => candidate.status !== "revoked");
      // Every desktop is asked at once; the answers are written one at a time.
      await readEach(
        paired,
        (candidate) => readTailnetIdentity({ baseUrl: candidate.baseUrl, deviceToken: candidate.deviceToken }),
        async (candidate, identity) => {
          if (!live || !identity.ok || !identity.data) return;
          // A rename made here that has not reached the desktop is sent again,
          // and until it lands the desktop's older name does not replace it.
          // The session is read after the send, so a rename made meanwhile is kept.
          const held = sessionsRef.current.find((entry) => entry.deviceId === candidate.deviceId)?.pendingDesktopName;
          const sent = held ? (await renameDesktop(candidate, held)).ok : false;
          const current = sessionsRef.current.find((entry) => entry.deviceId === candidate.deviceId);
          if (!live || !current) return;
          // The grant, the declaration, how the desktop draws itself as a
          // machine, then which Studio it is, which chat links name it by. Any
          // may be unchanged; nothing is written when all are.
          const granted = withTailnetScopes(current, identity.data.scopes) ?? current;
          const declared = withTransportDeclaration(granted, identity.data.transport) ?? granted;
          const marked = withMachineMark(declared, identity.data.machine) ?? declared;
          const pending = current.pendingDesktopName;
          const named = pending
            ? sent && pending === held
              ? withoutPendingName(marked)
              : marked
            : (withDesktopName(marked, identity.data.name) ?? marked);
          const identified = withEnvironmentId(named, identity.data.environmentId) ?? named;
          if (identified !== current) applySessionList(await sessionListStore.updateSession(identified));
        },
      );
    };
    void refreshDeclarations();
    // Only a return from a real spell in the background asks again. A glance
    // at the notification shade leaves every desktop as it was.
    const stopWatching = watchReturnFromBackground(AppState, () => void refreshDeclarations());
    return () => {
      live = false;
      stopWatching();
    };
    // Reads the ref, so a new pairing is picked up on the next foreground
    // rather than re-running for every list change.
  }, [sessionListStore, pairingsRead]);

  // Every screen shares the desktops' connections, so the app wakes them,
  // whichever screen is in front: the chat list has none of its own to wake.
  useEffect(() => watchReturnFromBackground(AppState, wakeDesktopStudios), []);

  const pairingLink: PairingLinkValue = {
    pendingPairingLink,
    clearPendingPairingLink: () => setPendingPairingLink(null),
  };

  return (
    <PairingLinkProvider value={pairingLink}>
      <StatusBar barStyle={theme.isDark ? "light-content" : "dark-content"} />
      <ToastProvider>
      {/* Android's in-app updater: checks on open and on foreground, and
          lights the chat list's update glyph. Inert on iOS. */}
      <AppUpdateProvider>
      <SessionDataProvider
        activeDeviceId={activeDeviceId}
        // The store promotes the next paired desktop, so a phone with two
        // desktops stays inside the app instead of falling back to the welcome screen.
        onRemoveSession={async (deviceId, options) =>
          applySessionList(await sessionListStore.removeSession(deviceId, options))
        }
        // The name is kept here at once, and sent to the desktop, which keeps
        // it the same on the owner's other desktops. Those desktops send it to
        // the phones that are paired with them. Until the desktop has it, it
        // is held as pending and sent again each time the desktop is read. A
        // desktop from before names were shared answers that it keeps none,
        // and the name stays this phone's own.
        onRenameSession={async (deviceId, name) => {
          const existing = sessions.find((candidate) => candidate.deviceId === deviceId);
          if (!existing) return;
          applySessionList(await sessionListStore.updateSession({ ...existing, desktopName: name, pendingDesktopName: name }));
          if (!(await renameDesktop(existing, name)).ok) return;
          const latest = sessionsRef.current.find((candidate) => candidate.deviceId === deviceId);
          if (latest?.pendingDesktopName === name) applySessionList(await sessionListStore.updateSession(withoutPendingName(latest)));
        }}
        onSelectSession={async (deviceId) => applySessionList(await sessionListStore.setActiveSession(deviceId))}
        onSessionConnected={async (nextSession) => applySessionList(await sessionListStore.upsertSession(nextSession))}
        onSessionIntroduced={async (introduced) => applySessionList(await sessionListStore.addSession(introduced))}
        onSessionIdentified={async (deviceId, environmentId) => {
          const current = sessionsRef.current.find((candidate) => candidate.deviceId === deviceId);
          const identified = current ? withEnvironmentId(current, environmentId) : null;
          if (identified) applySessionList(await sessionListStore.updateSession(identified));
        }}
        onSessionRevoked={async (revokedSession) => applySessionList(await sessionListStore.updateSession(revokedSession))}
        removedPlaceIds={removedPlaceIds}
        session={session}
        sessions={sessions}
      >
        {/* Every paired tailnet desktop, not just the active one: the chat
            list is one flat list across machines. */}
        <ChatsProvider activeDeviceId={activeDeviceId} notesStore={notesStore} savedChats={savedChatList} savedProjects={savedProjects} sessions={sessions}>
          <NoticesProvider store={notesStore}>
            {pairingsRead ? <RootNavigator /> : <OpeningScreen />}
          </NoticesProvider>
        </ChatsProvider>
      </SessionDataProvider>
      </AppUpdateProvider>
      </ToastProvider>
    </PairingLinkProvider>
  );
}
