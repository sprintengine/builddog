import * as Crypto from "expo-crypto";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import type { SurfacePanelSession, SurfacePanelState, SurfacePanelWords } from "../../../../packages/surface-reader/src/session";
import { desktopStudio, studioFailure, type DesktopTarget } from "../../api/desktopStudio";
import { openSurfacePanel, servesSurfacePanels, watchPanelDesktop, type PressedChat } from "../../api/surfacePanels";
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
// A surface door is drawn by the same view (`SurfaceSessionView`) inside the
// door's own screen, from the session that merges the door from every server
// that has it (DoorScreen.tsx), in no workspace and with the door's words.

/** A panel quicker than this shows no spinner at all. */
const LOADING_GRACE_MS = 300;

const NO_STATE: SurfacePanelState = {
  view: null,
  revision: 0,
  run: "",
  unavailable: null,
  refused: null,
  pendingEdits: [],
  nav: null,
  drawn: new Map(),
  layout: "",
};
const noSubscribe = () => () => undefined;

function usePanelState(panel: SurfacePanelSession | null): SurfacePanelState {
  return useSyncExternalStore(panel ? panel.subscribe : noSubscribe, panel ? panel.state : () => NO_STATE);
}

export type SurfacePanelScreenProps = {
  deviceId: string;
  /** The chat's workspace on the desktop, which the panel keeps its data for. */
  workspaceId: string;
  /** The agent whose chat the panel was opened from. */
  agentId: string;
  extensionId: string;
  panelId: string;
  title: string;
  onBack: () => void;
  /** A chat of the panel's workspace, by its agent id, which the panel asked to bring forward. */
  onOpenChat: (target: PressedChat) => void;
};

export function SurfacePanelScreen({ deviceId, workspaceId, agentId, extensionId, panelId, title, onBack, onOpenChat }: SurfacePanelScreenProps) {
  return (
    <ScreenFrame title={title} onBack={onBack} backLabel={copy.phone.panels.back}>
      <SurfacePanelBody
        deviceId={deviceId}
        extensionId={extensionId}
        extensionName={title}
        onOpenChat={onOpenChat}
        panelId={panelId}
        workspaceId={workspaceId}
        agentId={agentId}
      />
    </ScreenFrame>
  );
}

/** The sentences that a surface says itself on the phone: a panel's, or a door's. */
export type PhoneSurfaceWords = SurfacePanelWords & { away: string; loading: string };

export type SurfacePanelBodyProps = {
  deviceId: string;
  /** The chat's workspace on the desktop. */
  workspaceId: string;
  /** The agent whose chat the panel was opened from. */
  agentId: string;
  extensionId: string;
  panelId: string;
  /** What the question before opening a link calls the extension. */
  extensionName: string;
  /** A chat of the panel's workspace, by its agent id, which the panel asked to bring forward. */
  onOpenChat: (target: PressedChat) => void;
};

/** A surface panel of the desktop's own Studio, drawn in the phone's own controls. */
export function SurfacePanelBody({ deviceId, workspaceId, agentId, extensionId, panelId, extensionName, onOpenChat }: SurfacePanelBodyProps) {
  const { sessions } = useSessionData();
  const { apiFor } = useChats();
  const session = sessions.find((entry) => entry.deviceId === deviceId);
  const baseUrl = session?.baseUrl;
  const deviceToken = session?.deviceToken;
  // A panel is drawn by the desktop's own Studio, never a chat container's or a machine's.
  const target = useMemo<DesktopTarget | null>(
    () => (baseUrl && deviceToken ? { baseUrl, deviceToken } : null),
    [baseUrl, deviceToken],
  );
  const [panel, setPanel] = useState<SurfacePanelSession | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [away, setAway] = useState<string | null>(null);
  const [runtimes, setRuntimes] = useState<readonly CliRuntime[]>([]);
  const locale = useMemo(() => Intl.DateTimeFormat().resolvedOptions().locale, []);
  const latestOpenChat = useRef(onOpenChat);
  latestOpenChat.current = onOpenChat;

  /** Open `url`, after asking the person when it is a web address. A mail address opens without a question. */
  const openUrl = useCallback(
    (url: string) => void askToOpenLink({ deviceId, extensionId, extensionName }, url),
    [deviceId, extensionId, extensionName],
  );

  useEffect(() => {
    if (!target) return;
    let live = true;
    let opened: SurfacePanelSession | null = null;
    setFailure(null);
    desktopStudio(target).then(
      (client) => {
        if (!live) return;
        if (!servesSurfacePanels(client)) {
          setFailure(copy.phone.panels.ended);
          return;
        }
        opened = openSurfacePanel({
          client,
          extensionId,
          panelId,
          workspaceId,
          agentId,
          commandId: () => Crypto.randomUUID(),
          openUrl,
          openChat: (chat) => latestOpenChat.current(chat),
          locale,
        });
        setPanel(opened);
      },
      (error: unknown) => {
        if (live) setFailure(studioFailure(error).message);
      },
    );
    return () => {
      live = false;
      opened?.close();
      setPanel(null);
    };
  }, [target, extensionId, panelId, workspaceId, agentId, attempt, openUrl, locale]);

  // While the desktop is out of reach, the panel says so and takes no presses, which would go nowhere.
  useEffect(() => {
    if (!target) return;
    const stop = watchPanelDesktop(target, setAway);
    return () => {
      stop();
      setAway(null);
    };
  }, [target]);

  // The runtimes that an AgentPicker offers: the desktop's list.
  useEffect(() => {
    let live = true;
    void apiFor(deviceId)
      ?.listCliRuntimes()
      .then((result) => {
        if (live && result.ok && result.data) setRuntimes(result.data);
      });
    return () => {
      live = false;
    };
  }, [apiFor, deviceId]);

  return (
    <SurfaceSessionView
      away={away}
      failure={failure}
      locale={locale}
      onRetry={() => {
        if (panel && !failure) panel.retry();
        else setAttempt((count) => count + 1);
      }}
      openUrl={openUrl}
      runtimes={runtimes}
      session={panel}
      words={copy.phone.panels}
    />
  );
}

export type SurfaceSessionViewProps = {
  /** The session to draw: one panel's, or a door's that is merged from several servers. Null while it opens. */
  session: SurfacePanelSession | null;
  /** Why no session could be opened, in one sentence; null while one is open or opening. */
  failure: string | null;
  /** The sentence that says that a server is out of reach; null while every server answers. */
  away: string | null;
  /** Whether the surface takes no press while `away` is said, as when its only server is out of reach. */
  awayInert?: boolean;
  locale: string;
  /** The runtimes that an AgentPicker offers. */
  runtimes: readonly CliRuntime[];
  /** Opens a link that the person pressed, after asking when it is a web address. */
  openUrl: (url: string) => void;
  /** Tries the session again, or opens it again when it could not be opened. */
  onRetry: () => void;
  words: PhoneSurfaceWords;
  /** Hears whether the surface cannot be drawn now, so that a door can show this sentence in place of its list. */
  onDown?: (down: boolean) => void;
};

/** A surface session drawn in the phone's own controls, with its notices and its loading state. */
export function SurfaceSessionView({
  session,
  failure,
  away,
  awayInert = true,
  locale,
  runtimes,
  openUrl,
  onRetry,
  words,
  onDown,
}: SurfaceSessionViewProps) {
  const styles = useThemedStyles(createStyles);
  const [waited, setWaited] = useState(false);
  // The gesture grant goes with the press that it was granted to, and only that one.
  const granted = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), LOADING_GRACE_MS);
    return () => clearTimeout(timer);
  }, []);

  const state = usePanelState(session);
  const send = useCallback(
    (callback: string, args: unknown[], edit?: number) => {
      const gesture = granted.current;
      granted.current = false;
      session?.dispatch(callback, args, { ...(edit === undefined ? {} : { edit }), gesture });
    },
    [session],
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
  const retry = <PrimaryButton label={copy.phone.panels.tryAgain} variant="secondary" onPress={onRetry} />;
  const notice = unavailable ?? away ?? state.refused;
  return (
    <>
      {tree ? (
        <SurfaceTree
          tree={tree}
          revision={state.revision}
          pendingEdits={state.pendingEdits}
          run={state.run}
          inert={unavailable !== null || (away !== null && awayInert)}
          locale={locale}
          runtimes={runtimes}
          send={send}
          grantGesture={grantGesture}
          openLink={openUrl}
          {...(session?.savesSecrets() ? { saveSecret: session.saveSecret } : {})}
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
