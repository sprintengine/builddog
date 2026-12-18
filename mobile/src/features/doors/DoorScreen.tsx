import { useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, StyleSheet, Text, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { WebView } from "react-native-webview";

import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame } from "../../components/Screen";
import { SkeletonRows } from "../../components/Skeleton";
import { useToast, type ToastTone } from "../../components/Toast";
import { useSessionData } from "../../navigation/SessionDataProvider";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { doorRowToRestore, type SurfacePanelSession } from "../../../../packages/surface-reader/src/session";
import type { ExtensionDoorNavEventName, ExtensionDoorNavEvents } from "../../../../packages/extension-sdk/src/door-nav";
import { askToOpenLink } from "../panels/askToOpenLink";
import { SurfacePanelBody } from "../panels/SurfacePanelScreen";
import { createDoorHost, type DoorHost } from "./doorHost";
import {
  DOOR_PAGE_BRIDGE,
  createDoorNavigationGate,
  doorDeliverScript,
  doorPageHtml,
  doorTheme,
  doorThemeId,
  type DoorNav,
  type PhoneDoor,
} from "./doorLogic";
import { DoorNavList } from "./DoorNavList";
import { useDoorSource } from "./DoorSourceContext";
import { doorOriginKey, doorTitleOf, type DoorMachine, type DoorOrigin } from "./machineDoors";

// One door of an extension on a paired desktop, full screen, drawn from the
// same document and through the same host calls as the desktop's own window
// draws it. The frame runs in a WebView, inside the phone's wrapper page
// (`doorPageHtml`), and the phone passes its host calls to the desktop over
// its one connection there (`doorHost.ts`), where each is checked as the
// extension and as this phone's pairing.
//
// A door that keeps its navigation in the sidebar (`sidebar: true`) opens on
// that list, drawn by the phone. Its frame loads behind the list, so that it
// can set the list and so that a row opens at once. A press on a row selects
// it in the door and shows the door; Back from the door returns to the list.
//
// A surface door (`ui: "surface"`) has no frame and no WebView: the phone
// draws it in its own controls, with the body that draws a surface panel, in
// no workspace. Its list is the door's model at `/nav`, which the session
// reads, and a press on the list goes to its worker as an action.
//
// A door of one of the desktop's WSL distributions or SSH machines
// (`machine`) is drawn from the server there, which hosts its extension: every
// call for it goes over the connection that the desktop carries to that
// server (machineDoors.ts), never over the desktop's own.

/** The last navigation that each door set, so that the list shows at once when the door is opened again. */
const lastNav = new Map<string, DoorNav>();

const TOAST_TONES: Record<string, ToastTone> = { good: "success", warn: "warn", error: "error" };

/** A door to open: of a paired desktop, and of one of its machines when `machine` names one. */
export type DoorToOpen = { deviceId: string; machine?: DoorMachine; extensionId: string; doorId: string; title: string };

export type DoorScreenProps = {
  deviceId: string;
  /** The desktop's WSL distribution or SSH machine whose server hosts the door; absent for the desktop's own door. */
  machine?: DoorMachine;
  extensionId: string;
  doorId: string;
  /** The door's title, shown until the desktop has said it. */
  title?: string;
  onBack: () => void;
  /** Another door of the same server, which a door's frame asked to open. */
  onOpenDoor: (door: DoorToOpen) => void;
  /**
   * A chat of the desktop, by its workspace and its agent's id, which a surface
   * door asked to open. Absent where the phone cannot open the door's chats,
   * and the door then says that the chat could not be opened.
   */
  onOpenChat?: (target: { workspaceId: string; agentId: string }) => void;
};

export function DoorScreen({ deviceId, machine, extensionId, doorId, title, onBack, onOpenDoor, onOpenChat }: DoorScreenProps) {
  const styles = useThemedStyles(createStyles);
  const theme = useTheme();
  const toast = useToast();
  const source = useDoorSource();
  const navigation = useNavigation();
  const { sessions } = useSessionData();
  const found = sessions.find((entry) => entry.deviceId === deviceId) ?? null;
  // The same desktop and machine from one session read to the next: a status
  // or a last-seen stamp moving is no reason to draw the door again.
  const reach = found ? [found.baseUrl, found.deviceToken, machine?.environmentId ?? ""].join("\u0000") : "";
  const origin = useMemo<DoorOrigin | null>(
    () => (found ? { session: found, machine: machine ?? null } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reach],
  );
  const originKey = doorOriginKey({ session: { deviceId }, machine: machine ?? null });

  const navKey = `${originKey}\n${extensionId}\n${doorId}`;
  // The door holds its server's connection while it is on screen, and lets it go when it closes.
  useEffect(() => (origin ? source.hold(origin) : undefined), [origin, source]);
  const [doors, setDoors] = useState<PhoneDoor[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState<string | null>(null);
  const [nav, setNav] = useState<DoorNav | null>(() => lastNav.get(navKey) ?? null);
  const [inDoor, setInDoor] = useState(false);
  const webViewRef = useRef<WebView>(null);
  const hostRef = useRef<DoorHost | null>(null);
  const themeId = doorThemeId(theme.isDark);
  const themeRef = useRef(themeId);
  themeRef.current = themeId;
  const locale = useMemo(() => Intl.DateTimeFormat().resolvedOptions().locale, []);
  const latest = useRef({ onOpenDoor, toast, doors });
  latest.current = { onOpenDoor, toast, doors };
  // Each page is a new document with its own gate.
  const gate = useMemo(() => {
    void page;
    return createDoorNavigationGate();
  }, [page]);

  const door = doors?.find((each) => each.extensionId === extensionId && each.doorId === doorId) ?? null;
  const sidebar = door?.sidebar ?? false;
  const surface = door?.surface ?? false;
  const [surfaceSession, setSurfaceSession] = useState<SurfacePanelSession | null>(null);
  // Whether a surface door cannot be drawn now: with no list to show, its sentence and its retry button show instead.
  const [surfaceDown, setSurfaceDown] = useState(false);
  // What the person pressed in a surface door's list before the door was drawn, sent once it is.
  const heldPresses = useRef<{ event: ExtensionDoorNavEventName; payload: unknown }[]>([]);

  // What the desktop's extensions offer now: whether the door is still there,
  // its title, and whether it keeps a navigation list.
  useEffect(() => {
    if (!origin) return;
    let live = true;
    setFailure(null);
    void source.list(origin).then((listed) => {
      if (!live) return;
      if (!listed.ok) return setFailure(listed.message ?? copy.phone.doors.couldNotOpen);
      const doorsThere = listed.data ?? [];
      setDoors(doorsThere);
      const opened = doorsThere.find((each) => each.extensionId === extensionId && each.doorId === doorId);
      if (!opened) setFailure(machine ? copy.phone.doors.onMachine.gone(machine.name) : copy.phone.doors.gone);
      else setInDoor(!opened.sidebar);
    });
    return () => {
      live = false;
    };
  }, [origin, source, machine, extensionId, doorId, attempt]);

  // A surface door's list, from its session, and what was pressed while it loaded, to its worker.
  useEffect(() => {
    if (!surfaceSession) return;
    let shown = "";
    // The row that the person chose when the door was open before. The phone keeps the list while it runs, and
    // the door is told the row again once it is drawn, since a viewer starts with fresh data each time.
    let remembered = lastNav.get(navKey)?.selected ?? null;
    const follow = () => {
      if (surfaceSession.state().view?.ok) {
        const restore = doorRowToRestore(surfaceSession.state().nav, remembered);
        remembered = null;
        if (restore !== null) surfaceSession.navigate("nav.select", { id: restore });
        for (const held of heldPresses.current.splice(0)) surfaceSession.navigate(held.event, held.payload as never);
      }
      // Read after sending: what was sent has changed the list's selection.
      const state = surfaceSession.state();
      if (state.nav) {
        const next: DoorNav = { ...state.nav, selected: state.nav.selected ?? null, create: state.nav.create ?? null };
        const text = JSON.stringify(next);
        if (text !== shown) {
          shown = text;
          lastNav.set(navKey, next);
          setNav(next);
        }
      }
    };
    follow();
    return surfaceSession.subscribe(follow);
  }, [surfaceSession, navKey]);

  /** The person used the list: a frame door's frame hears it, and a surface door's worker. */
  function tellDoor<E extends ExtensionDoorNavEventName>(event: E, payload: ExtensionDoorNavEvents[E]): void {
    if (!surface) {
      if (event === "nav.select") hostRef.current?.select((payload as { id: string }).id);
      else if (event === "nav.create") hostRef.current?.create();
      else {
        const { id, action } = payload as { id: string; action: string };
        hostRef.current?.menu(id, action);
      }
      return;
    }
    if (surfaceSession?.state().view?.ok) surfaceSession.navigate(event, payload);
    else heldPresses.current.push({ event, payload });
  }

  const doorFound = door !== null && !surface;
  useEffect(() => {
    if (!origin || !doorFound) return;
    const studio = source.studio(origin);
    let closed = false;
    let hash = "";
    const fail = (error: unknown) => {
      if (closed) return;
      setFailure(error instanceof Error ? error.message : String(error) || copy.phone.doors.couldNotOpen);
    };
    const host = createDoorHost({
      post: (message) => webViewRef.current?.injectJavaScript(doorDeliverScript(message)),
      async call(method, params) {
        const answer = await studio.call({ moduleId: extensionId, frame: hash, method, params });
        if (answer.ok || answer.code !== "frame_outdated") return answer;
        // Drawn before the extension's access changed: draw it again from the extension as it is now.
        if (!closed) setAttempt((count) => count + 1);
        return { ok: false, code: "unavailable", message: answer.message };
      },
      client: {
        toast: (params) =>
          latest.current.toast.show({
            title: String(params.message ?? ""),
            ...(typeof params.detail === "string" ? { message: params.detail } : {}),
            tone: TOAST_TONES[String(params.tone)] ?? "neutral",
          }),
        openDoor(id) {
          const other = latest.current.doors?.find((each) => each.extensionId === extensionId && each.doorId === id);
          if (!other) return false;
          latest.current.onOpenDoor({
            deviceId,
            ...(machine ? { machine } : {}),
            extensionId,
            doorId: id,
            title: doorTitleOf(other.title, machine ?? null),
          });
          return true;
        },
        // The editor's typography is a desktop window's own; the extension's
        // settings changing, and the rest, are the desktop's stream.
        followStudioEvent: (event, deliver) =>
          event === "editor.typography.changed"
            ? () => undefined
            : event === "settings.changed"
              ? studio.onSettingsChanged((moduleId) => {
                  if (moduleId === null || moduleId === extensionId) deliver({});
                })
              : studio.onStudioEvents(extensionId, event, deliver),
        openLink: (url) =>
          askToOpenLink(
            {
              // The links that a person allowed are kept for this server's extension, not for one of the same id elsewhere.
              deviceId: originKey,
              extensionId,
              extensionName: latest.current.doors?.find((each) => each.extensionId === extensionId)?.extensionName ?? extensionId,
            },
            url,
          ),
        nav(next) {
          lastNav.set(navKey, next);
          setNav(next);
        },
        navSelected(id) {
          setNav((current) => {
            if (!current) return current;
            const next = { ...current, selected: id !== null && current.items.some((item) => item.id === id) ? id : null };
            lastNav.set(navKey, next);
            return next;
          });
        },
      },
      theme: () => doorTheme(themeRef.current),
      locale,
      onReady: () => undefined,
      onFailed: (message) => fail(new Error(message)),
      onLeft: () => fail(new Error(copy.extensions.extensionSurfaceMount.itTriedToLoadAnother)),
    });
    hostRef.current = host;
    const stopEvents = studio.onEvents(extensionId, (event) => host.push(event.topic, event.payload));
    studio.frame({ moduleId: extensionId, point: "doors", id: doorId, theme: themeRef.current }).then((document) => {
      hash = document.hash;
      if (!closed) setPage(doorPageHtml(document.html, doorTheme(themeRef.current)));
    }, fail);
    return () => {
      closed = true;
      host.dispose();
      stopEvents();
      hostRef.current = null;
      setPage(null);
    };
  }, [origin, source, doorFound, extensionId, doorId, deviceId, machine, originKey, navKey, locale, attempt]);

  // The phone's theme moved: the frame is told, as a window tells its frames.
  useEffect(() => {
    hostRef.current?.sendTheme();
  }, [themeId]);

  // In a door with a list, Back (the header's, the system's and the edge
  // swipe) returns to the list rather than leaving the door.
  const backToList = sidebar && inDoor;
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !backToList });
    if (!backToList) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setInDoor(false);
      return true;
    });
    return () => subscription.remove();
  }, [navigation, backToList]);

  // A machine's surface door says that its machine is out of reach, not the desktop.
  const surfaceWords = useMemo(
    () => (machine ? { ...copy.phone.doors.surface, away: copy.phone.doors.onMachine.away(machine.name) } : copy.phone.doors.surface),
    [machine],
  );
  const doorTitle = door ? doorTitleOf(door.title, machine ?? null) : (title ?? "");
  const selectedLabel = nav?.selected ? (nav.items.find((item) => item.id === nav.selected)?.label ?? null) : null;
  const opening = copy.phone.doors.opening(doorTitle);
  const showList = sidebar && !inDoor && !failure && !(surfaceDown && !nav);

  return (
    <ScreenFrame
      backLabel={copy.phone.doors.back}
      onBack={backToList ? () => setInDoor(false) : onBack}
      title={backToList ? (selectedLabel ?? doorTitle) : doorTitle}
    >
      <View style={styles.body}>
        {surface && door && !failure ? (
          <View
            accessibilityElementsHidden={showList}
            importantForAccessibility={showList ? "no-hide-descendants" : "auto"}
            style={styles.fill}
          >
            <SurfacePanelBody
              deviceId={deviceId}
              {...(machine ? { machine: machine.environmentId } : {})}
              extensionId={extensionId}
              extensionName={door.extensionName}
              onOpenChat={onOpenChat}
              onDown={setSurfaceDown}
              onSession={setSurfaceSession}
              panelId={doorId}
              words={surfaceWords}
              workspaceId={null}
            />
          </View>
        ) : null}
        {page && !failure ? (
          <View
            accessibilityElementsHidden={showList}
            importantForAccessibility={showList ? "no-hide-descendants" : "auto"}
            style={styles.fill}
          >
            <WebView
              allowFileAccess={false}
              allowFileAccessFromFileURLs={false}
              allowUniversalAccessFromFileURLs={false}
              allowsLinkPreview={false}
              cacheEnabled={false}
              domStorageEnabled={false}
              geolocationEnabled={false}
              incognito
              injectedJavaScript={DOOR_PAGE_BRIDGE}
              javaScriptCanOpenWindowsAutomatically={false}
              javaScriptEnabled
              mediaPlaybackRequiresUserAction
              mixedContentMode="never"
              onContentProcessDidTerminate={() => setAttempt((count) => count + 1)}
              onLoadStart={() => {
                if (gate.noteLoadStart() === "unauthorized") webViewRef.current?.stopLoading();
              }}
              onMessage={(event) => hostRef.current?.receive(event.nativeEvent.data)}
              onOpenWindow={() => undefined}
              onRenderProcessGone={() => setAttempt((count) => count + 1)}
              onShouldStartLoadWithRequest={(request) => gate.allowRequest(request)}
              // Everything passes the list, so that the gate above is the only way out.
              originWhitelist={["*"]}
              ref={webViewRef}
              setSupportMultipleWindows={false}
              source={{ html: page, baseUrl: "" }}
              style={styles.page}
              textZoom={100}
              thirdPartyCookiesEnabled={false}
            />
          </View>
        ) : null}
        {failure ? (
          <View style={styles.center}>
            <Text style={styles.heading}>{copy.phone.doors.couldNotOpen}</Text>
            <Text style={styles.sentence}>{failure}</Text>
            <PrimaryButton label={copy.phone.doors.tryAgain} onPress={() => setAttempt((count) => count + 1)} variant="secondary" />
          </View>
        ) : showList ? (
          <View style={styles.cover}>
            <DoorNavList
              loadingLabel={opening}
              nav={nav}
              onCreate={() => {
                tellDoor("nav.create", {});
                setInDoor(true);
              }}
              onMenu={(id, action) => tellDoor("nav.menu", { id, action })}
              onSelect={(id) => {
                setNav((current) => (current ? { ...current, selected: id } : current));
                tellDoor("nav.select", { id });
                setInDoor(true);
              }}
            />
          </View>
        ) : !page && !surface ? (
          <View style={styles.cover}>
            <SkeletonRows label={opening} />
          </View>
        ) : null}
      </View>
    </ScreenFrame>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    body: { flex: 1 },
    fill: { flex: 1 },
    page: { flex: 1, backgroundColor: colors.bgSurface },
    cover: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.bgApp },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg, padding: space["2xl"] },
    heading: { ...typography.body, color: colors.textPrimary, textAlign: "center" },
    sentence: { ...typography.meta, color: colors.textMuted, textAlign: "center", maxWidth: 320 },
  });
