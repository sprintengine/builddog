import * as Crypto from "expo-crypto";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Alert, Linking, StyleSheet, Text, View } from "react-native";

import type { SurfacePanelSession, SurfacePanelState } from "../../../../packages/surface-reader/src/session";
import { desktopStudio, studioFailure, studioTargetOf } from "../../api/desktopStudio";
import { openSurfacePanel, servesSurfacePanels, watchPanelDesktop } from "../../api/surfacePanels";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame } from "../../components/Screen";
import { useSessionData } from "../../navigation/SessionDataProvider";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { radius, space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { useChats } from "../conversations/ChatsContext";
import type { CliRuntime } from "../conversations/launchLogic";
import { SurfaceTree } from "./surface/SurfaceView";

// One surface panel of an extension on a paired desktop, drawn in the phone's
// own controls. The phone holds the panel's subscription while the screen is
// open, and each press or edit goes to the desktop numbered, as a window's
// does. What the phone may do is its pairing's grant: the desktop refuses an
// action of a pairing that may only look, and the sentence it sends shows
// above the panel.

/** A panel quicker than this shows no spinner at all. */
const LOADING_GRACE_MS = 300;

/** The hosts that a person allowed an extension to open without asking, for as long as the app runs. */
const allowedHosts = new Map<string, Set<string>>();

const NO_STATE: SurfacePanelState = { view: null, revision: 0, run: "", unavailable: null, refused: null, pendingEdits: [] };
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
  const styles = useThemedStyles(createStyles);
  const { sessions } = useSessionData();
  const { apiFor } = useChats();
  const session = sessions.find((entry) => entry.deviceId === deviceId);
  const baseUrl = session?.baseUrl;
  const deviceToken = session?.deviceToken;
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

  /** Open `url`, after asking the person when it is a web address. A mail address opens without a question. */
  const openUrl = useCallback(
    (url: string) => {
      if (/^mailto:/iu.test(url)) {
        void Linking.openURL(url).catch(() => undefined);
        return;
      }
      let host: string;
      try {
        const target = new URL(url);
        if (target.protocol !== "https:" && target.protocol !== "http:") return;
        host = target.host;
      } catch {
        return;
      }
      const key = `${deviceId}\u0000${extensionId}`;
      const open = () => void Linking.openURL(url).catch(() => undefined);
      if (allowedHosts.get(key)?.has(host)) return open();
      const words = copy.extensions.extensionOpener;
      Alert.alert(words.wantsToOpen(title, host), url.length > 300 ? `${url.slice(0, 300)}…` : url, [
        { text: words.cancel, style: "cancel" },
        {
          text: words.alwaysAllow(host),
          onPress: () => {
            let hosts = allowedHosts.get(key);
            if (!hosts) allowedHosts.set(key, (hosts = new Set()));
            hosts.add(host);
            open();
          },
        },
        { text: words.open, onPress: open },
      ]);
    },
    [deviceId, extensionId, title],
  );

  useEffect(() => {
    if (!baseUrl || !deviceToken) return;
    let live = true;
    let opened: SurfacePanelSession | null = null;
    setFailure(null);
    desktopStudio(studioTargetOf({ baseUrl, deviceToken })).then(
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
          commandId: () => Crypto.randomUUID(),
          openUrl,
          openChat: (agentId) => latestOpenChat.current({ workspaceId, agentId }),
          // The phone has no editor to bring a file forward in, so a panel's openFile does nothing here.
          openFile: () => undefined,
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
  }, [baseUrl, deviceToken, extensionId, panelId, workspaceId, attempt, openUrl, locale]);

  // While the desktop is out of reach, the panel says so and takes no presses, which would go nowhere.
  useEffect(() => {
    if (!baseUrl || !deviceToken) return;
    const stop = watchPanelDesktop({ baseUrl, deviceToken }, setAway);
    return () => {
      stop();
      setAway(null);
    };
  }, [baseUrl, deviceToken]);

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), LOADING_GRACE_MS);
    return () => clearTimeout(timer);
  }, []);

  // The runtimes that an AgentPicker offers: the desktop's own list.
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
    <ScreenFrame title={title} onBack={onBack} backLabel={copy.phone.panels.back}>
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
            <ActivityIndicator accessibilityLabel={copy.phone.panels.loading} />
          ) : null}
        </View>
      )}
    </ScreenFrame>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg, padding: space["2xl"] },
    sentence: { ...typography.body, color: colors.textMuted, textAlign: "center", maxWidth: 320 },
    notice: { gap: space.sm, padding: space.lg, borderRadius: radius.control, backgroundColor: colors.toneWarnSoft },
    noticeText: { ...typography.meta, color: colors.textPrimary },
  });
