import * as Crypto from "expo-crypto";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import type { SurfacePanelSession, SurfacePanelState, SurfacePanelWords } from "../../../../packages/surface-reader/src/session";
import { desktopStudio, studioFailure, type DesktopTarget } from "../../api/desktopStudio";
import { createTailnetWorkspacesApi } from "../../api/tailnetWorkspaces";
import { openSurfacePanel, servesSurfacePanels, watchPanelDesktop } from "../../api/surfacePanels";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame } from "../../components/Screen";
import { useSessionData } from "../../navigation/SessionDataProvider";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { radius, space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { useChats } from "../conversations/ChatsContext";
import type { CliRuntime } from "../conversations/launchLogic";
import { askToOpenLink } from "./askToOpenLink";
import { SurfaceTree } from "./surface/SurfaceView";

// One surface panel of an extension on a paired desktop, drawn in the phone's
// own controls. The phone holds the panel's subscription while the screen is
// open, and each press or edit goes to the desktop numbered, as a window's
// does. What the phone may do is its pairing's grant: the desktop refuses an
// action of a pairing that may only look, and the sentence it sends shows
// above the panel.
//
// A surface door is drawn by the same body (`SurfacePanelBody`) inside the
// door's own screen, in no workspace, with the door's words. A door of one of
// the desktop's WSL distributions or SSH machines (`machine`) is drawn from
// the server there, over the connection that the desktop carries to it.

/** A panel quicker than this shows no spinner at all. */
const LOADING_GRACE_MS = 300;

const NO_STATE: SurfacePanelState = { view: null, revision: 0, run: "", unavailable: null, refused: null, pendingEdits: [], nav: null };
const noSubscribe = () => () => undefined;

function usePanelState(panel: SurfacePanelSession | null): SurfacePanelState {
  return useSyncExternalStore(panel ? panel.subscribe : noSubscribe, panel ? panel.state : () => NO_STATE);
}

export type SurfacePanelScreenProps = {
  deviceId: string;
  /** The chat's workspace on the desktop, which the panel keeps its data for. */
  workspaceId: string;
  extensionId: string;
  panelId: string;
  title: string;
  onBack: () => void;
  /** A chat of the panel's workspace, by its agent id, which the panel asked to bring forward. */
  onOpenChat: (target: { workspaceId: string; agentId: string }) => void;
};

export function SurfacePanelScreen({ deviceId, workspaceId, extensionId, panelId, title, onBack, onOpenChat }: SurfacePanelScreenProps) {
  return (
    <ScreenFrame title={title} onBack={onBack} backLabel={copy.phone.panels.back}>
      <SurfacePanelBody
        deviceId={deviceId}
        extensionId={extensionId}
        extensionName={title}
        onOpenChat={onOpenChat}
        panelId={panelId}
        workspaceId={workspaceId}
      />
    </ScreenFrame>
  );
}

/** The sentences that a surface says itself on the phone: a panel's, or a door's. */
export type PhoneSurfaceWords = SurfacePanelWords & { away: string; loading: string };

export type SurfacePanelBodyProps = {
  deviceId: string;
  /**
   * The environment id of the desktop's WSL distribution or SSH machine whose
   * server hosts the surface. Every call then goes over the connection that
   * the desktop carries there. Absent, the desktop's own Studio.
   */
  machine?: string;
  /** The chat's workspace on the desktop; null for a door, which is in none. */
  workspaceId: string | null;
  extensionId: string;
  panelId: string;
  /** What the question before opening a link calls the extension. */
  extensionName: string;
  /** Absent where the phone cannot open the surface's chats, and a press that names one then says so. */
  onOpenChat?: (target: { workspaceId: string; agentId: string }) => void;
  /** A door's sentences; a panel's when absent. */
  words?: PhoneSurfaceWords;
  /** Hears the session each time that one is opened, and null when it goes: a door reads its list from it. */
  onSession?: (session: SurfacePanelSession | null) => void;
  /** Hears whether the surface cannot be drawn now, so that a door can show this sentence in place of its list. */
  onDown?: (down: boolean) => void;
};

/** A surface drawn in the phone's own controls, with its notices and its loading state. */
export function SurfacePanelBody({
  deviceId,
  machine,
  workspaceId,
  extensionId,
  panelId,
  extensionName,
  onOpenChat,
  words = copy.phone.panels,
  onSession,
  onDown,
}: SurfacePanelBodyProps) {
  const styles = useThemedStyles(createStyles);
  const { sessions } = useSessionData();
  const { apiFor } = useChats();
  const session = sessions.find((entry) => entry.deviceId === deviceId);
  const baseUrl = session?.baseUrl;
  const deviceToken = session?.deviceToken;
  // The Studio that draws the surface: the desktop's own, or a machine's that the desktop carries the phone to.
  // Never a chat container's, which this body is not opened for.
  const target = useMemo<DesktopTarget | null>(
    () => (baseUrl && deviceToken ? { baseUrl, deviceToken, ...(machine ? { machine } : {}) } : null),
    [baseUrl, deviceToken, machine],
  );
  const [panel, setPanel] = useState<SurfacePanelSession | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [waited, setWaited] = useState(false);
  const [away, setAway] = useState<string | null>(null);
  const [runtimes, setRuntimes] = useState<readonly CliRuntime[]>([]);
  // The gesture grant goes with the press that it was granted to, and only that one.
  const granted = useRef(false);
  const locale = useMemo(() => Intl.DateTimeFormat().resolvedOptions().locale, []);
  const latestOpenChat = useRef(onOpenChat);
  latestOpenChat.current = onOpenChat;
  const opensChats = onOpenChat !== undefined;

  /** Open `url`, after asking the person when it is a web address. A mail address opens without a question. */
  const openUrl = useCallback(
    // The links that a person allowed are kept for this server's extension, not for one of the same id elsewhere.
    (url: string) => void askToOpenLink({ deviceId: machine ? `${deviceId}\n${machine}` : deviceId, extensionId, extensionName }, url),
    [deviceId, machine, extensionId, extensionName],
  );
  const latestOnSession = useRef(onSession);
  latestOnSession.current = onSession;
  const wordsRef = useRef(words);
  wordsRef.current = words;

  useEffect(() => {
    if (!target) return;
    let live = true;
    let opened: SurfacePanelSession | null = null;
    setFailure(null);
    desktopStudio(target).then(
      (client) => {
        if (!live) return;
        if (!servesSurfacePanels(client)) {
          setFailure(wordsRef.current.ended);
          return;
        }
        opened = openSurfacePanel({
          client,
          extensionId,
          panelId,
          workspaceId,
          words: wordsRef.current,
          commandId: () => Crypto.randomUUID(),
          openUrl,
          ...(opensChats ? { openChat: (chat: { workspaceId: string; agentId: string }) => latestOpenChat.current?.(chat) } : {}),
          locale,
        });
        setPanel(opened);
        latestOnSession.current?.(opened);
      },
      (error: unknown) => {
        if (live) setFailure(studioFailure(error).message);
      },
    );
    return () => {
      live = false;
      opened?.close();
      setPanel(null);
      latestOnSession.current?.(null);
    };
  }, [target, extensionId, panelId, workspaceId, attempt, openUrl, locale, opensChats]);

  // While the desktop is out of reach, the panel says so and takes no presses, which would go nowhere.
  useEffect(() => {
    if (!target) return;
    const stop = watchPanelDesktop(target, setAway, wordsRef.current.away);
    return () => {
      stop();
      setAway(null);
    };
  }, [target]);

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), LOADING_GRACE_MS);
    return () => clearTimeout(timer);
  }, []);

  // The runtimes that an AgentPicker offers: the list of the server that draws the surface.
  useEffect(() => {
    let live = true;
    void (machine && target ? createTailnetWorkspacesApi(target) : apiFor(deviceId))
      ?.listCliRuntimes()
      .then((result) => {
        if (live && result.ok && result.data) setRuntimes(result.data);
      });
    return () => {
      live = false;
    };
  }, [apiFor, deviceId, machine, target]);

  const state = usePanelState(panel);
  const send = useCallback(
    (callback: string, args: unknown[], edit?: number) => {
      const gesture = granted.current;
      granted.current = false;
      panel?.dispatch(callback, args, { ...(edit === undefined ? {} : { edit }), gesture });
    },
    [panel],
  );
  const grantGesture = useCallback((stood: boolean) => {
    granted.current = stood;
  }, []);

  const tree = state.view?.ok ? state.view.tree : null;
  const unavailable = failure ?? state.unavailable;
  const down = unavailable !== null;
  useEffect(() => {
    onDown?.(down);
  }, [onDown, down]);
  const retry = (
    <PrimaryButton
      label={copy.phone.panels.tryAgain}
      variant="secondary"
      onPress={() => {
        if (panel && !failure) panel.retry();
        else setAttempt((count) => count + 1);
      }}
    />
  );
  const notice = unavailable ?? away ?? state.refused;
  return (
    <>
      {tree ? (
        <SurfaceTree
          tree={tree}
          revision={state.revision}
          pendingEdits={state.pendingEdits}
          run={state.run}
          inert={unavailable !== null || away !== null}
          locale={locale}
          runtimes={runtimes}
          send={send}
          grantGesture={grantGesture}
          openLink={openUrl}
          header={
            notice ? (
              <View accessibilityLiveRegion="polite" style={styles.notice}>
                <Text style={styles.noticeText}>{notice}</Text>
                {/* A refusal answers one action, and the panel goes on: only a panel that stopped is tried again. */}
                {unavailable ? retry : null}
              </View>
            ) : null
          }
        />
      ) : (
        <View accessibilityState={{ busy: !unavailable }} style={styles.center}>
          {unavailable ? (
            <>
              <Text style={styles.sentence}>{unavailable}</Text>
              {retry}
            </>
          ) : waited ? (
            <ActivityIndicator accessibilityLabel={words.loading} />
          ) : null}
        </View>
      )}
    </>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg, padding: space["2xl"] },
    sentence: { ...typography.body, color: colors.textMuted, textAlign: "center", maxWidth: 320 },
    notice: { gap: space.sm, padding: space.lg, borderRadius: radius.control, backgroundColor: colors.toneWarnSoft },
    noticeText: { ...typography.meta, color: colors.textPrimary },
  });
