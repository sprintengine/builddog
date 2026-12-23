import { useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, StyleSheet, Text, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { WebView } from "react-native-webview";

import type { PressedChat } from "../../api/surfacePanels";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame, useScreenBottomInset } from "../../components/Screen";
import { SkeletonRows } from "../../components/Skeleton";
import { useToast, type ToastTone } from "../../components/Toast";
import { useSessionData } from "../../navigation/SessionDataProvider";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { doorRowToRestore } from "../../../../packages/surface-reader/src/session";
import {
  createJoinedFrameDoor,
  type JoinedFrameDelivery,
} from "../../../../packages/surface-reader/src/frame-door";
import type { ExtensionDoorNavEventName, ExtensionDoorNavEvents } from "../../../../packages/extension-sdk/src/door-nav";
import { askToOpenLink } from "../panels/askToOpenLink";
import { SurfaceSessionView } from "../panels/SurfacePanelScreen";
import { createDoorHost, type DoorHost } from "./doorHost";
import {
  DOOR_PAGE_BRIDGE,
  createDoorNavigationGate,
  doorDeliverScript,
  doorPageHtml,
  doorTheme,
  doorThemeId,
  readDoorNav,
  type DoorNav,
  type PhoneDoor,
} from "./doorLogic";
import { DoorNavList } from "./DoorNavList";
import { useDoorSource } from "./DoorSourceContext";
import {
  doorEntriesOf,
  doorEntryKey,
  doorEntryTitle,
  doorOriginKey,
  doorOriginName,
  doorOriginsOf,
  doorTitleOf,
  joinsDoors,
  type DoorToOpen,
} from "./machineDoors";
import { useMergedDoorSession, type MergedDoorOrigin } from "./useMergedDoorSession";

// One door of an extension, full screen, drawn from the same document and
// through the same host calls as a desktop's own window draws it.
//
// A surface door (`ui: "surface"`) of the owner's own machines is one door,
// merged from every server that the phone reaches and that has it: each
// paired desktop that is the owner's own, and each of its WSL distributions
// and SSH machines (machineDoors.ts). The screen lists every one of those
// servers while it is open, and draws through the layer that merges one door
// from a session for each server (`useMergedDoorSession`), handing it servers
// as they come and go. Its list is the merged `/nav`, in which each machine's
// rows stand under the machine's name. The phone draws it in its own
// controls, with the view that draws a surface panel, in no workspace.
//
// A frame door (any other `ui`) cannot be merged, since its page is the
// extension's own code. It is one door for each server, named for its
// machine. Its frame runs in a WebView, inside the phone's wrapper page
// (`doorPageHtml`), and the phone passes its host calls to that server over
// its one connection there (`doorHost.ts`), where each is checked as the
// extension and as this phone's pairing. A door of a desktop that is not the
// owner's own is one door for that desktop alone, in the same way.
//
// A frame door whose worker sets its list (`sidebarFromWorker`) is one door
// of the owner's own machines all the same. Its list joins the list that
// each server's worker set, with each machine's rows under its name
// (`createJoinedFrameDoor`). Its page is one server's at a time: the server
// of the row that the person chose, or the first server that set a list. A
// press goes to the page of the row's server, which is drawn first when
// another server's page was. "New …" goes to the first server's page.
//
// A door that keeps its navigation in the sidebar (`sidebar: true`) opens on
// that list, drawn by the phone. Its door loads behind the list, so that it
// can set the list and so that a row opens at once. A press on a row selects
// it in the door and shows the door; Back from the door returns to the list.

/** The last navigation that each door set, by the door's entry (`doorEntryKey`), so that the list shows at once when the door is opened again. */
const lastNav = new Map<string, DoorNav>();

const TOAST_TONES: Record<string, ToastTone> = { good: "success", warn: "warn", error: "error" };

/** One origin's answer to the screen's listing: its doors, or why it could not list them. */
type Listed = { ok: true; doors: PhoneDoor[] } | { ok: false; message: string };

export type DoorScreenProps = DoorToOpen & {
  onBack: () => void;
  /** Another door of the same extension, which a door's frame asked to open. */
  onOpenDoor: (door: DoorToOpen) => void;
  /**
   * A chat of a desktop, by the desktop, its workspace and its agent's id,
   * which a surface door asked to open. The door hands this only a press that
   * went to a desktop's own server. Absent where the phone cannot open the
   * door's chats, and the door then says that the chat could not be opened.
   */
  onOpenChat?: (target: PressedChat & { deviceId: string }) => void;
};

export function DoorScreen({ deviceId, machine, extensionId, doorId, title, onBack, onOpenDoor, onOpenChat }: DoorScreenProps) {
  const styles = useThemedStyles(createStyles);
  const footInset = useScreenBottomInset();
  const theme = useTheme();
  const toast = useToast();
  const source = useDoorSource();
  const navigation = useNavigation();
  const { sessions, sharedPlaces } = useSessionData();
  // A door that names its server is drawn from that server alone. Otherwise every server of the owner's that the
  // phone reaches is asked whether it has the door.
  const pinnedKey = deviceId ? doorOriginKey({ session: { deviceId }, machine: machine ?? null }) : null;
  const all = useMemo<MergedDoorOrigin[]>(() => {
    if (deviceId) {
      const found = sessions.find((entry) => entry.deviceId === deviceId);
      return found ? [{ session: found, machine: machine ?? null }] : [];
    }
    return doorOriginsOf(sessions, sharedPlaces).filter((origin) => joinsDoors(origin.session));
  }, [sessions, sharedPlaces, deviceId, machine]);
  // The same servers from one session read to the next: a status or a last-seen stamp moving is no reason to
  // ask them again or to draw the door again.
  const reach = all
    .map(({ session, machine: on }) => [session.deviceId, session.baseUrl, session.deviceToken, on?.environmentId ?? "", on?.name ?? ""].join("\u0000"))
    .join("\n");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const origins = useMemo(() => all, [reach]);

  const navKey = doorEntryKey(extensionId, doorId, pinnedKey);
  const [listed, setListed] = useState<Readonly<Record<string, Listed>>>({});
  const [frameFailure, setFrameFailure] = useState<string | null>(null);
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
  // Each page is a new document with its own gate.
  const gate = useMemo(() => {
    void page;
    return createDoorNavigationGate();
  }, [page]);

  // What each server's extensions offer now: whether the door is still there, its title, and whether it keeps a
  // navigation list. A server that could not answer is asked again on a retry.
  useEffect(() => {
    let live = true;
    setFrameFailure(null);
    setListed((current) => Object.fromEntries(Object.entries(current).filter(([, answer]) => answer.ok)));
    for (const origin of origins)
      void source.list(origin).then((answer) => {
        if (!live) return;
        const key = doorOriginKey(origin);
        setListed((current) => ({
          ...current,
          [key]: answer.ok
            ? { ok: true, doors: answer.data ?? [] }
            : { ok: false, message: answer.message ?? copy.phone.doors.couldNotOpen },
        }));
      });
    return () => {
      live = false;
    };
  }, [origins, source, attempt]);

  // The door, from every server that has it: merged for a surface door of the owner's own servers, and the first
  // server's alone otherwise.
  const entries = doorEntriesOf(
    origins.flatMap((origin) => {
      const answer = listed[doorOriginKey(origin)];
      return answer?.ok ? [{ origin, doors: answer.doors }] : [];
    }),
  );
  const matches = entries.filter((each) => each.door.extensionId === extensionId && each.door.doorId === doorId);
  const entry = matches.find((each) => each.merged) ?? matches[0] ?? null;
  const door = entry?.door ?? null;
  const sidebar = door?.sidebar ?? false;
  const surface = door?.surface ?? false;
  const holdingKey = (entry?.origins ?? []).map(doorOriginKey).join("\n");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const holding = useMemo(() => entry?.origins ?? [], [holdingKey]);
  // A frame door whose worker sets its list: one list joined from every server that has it, and the page of the
  // server that the list shows. A door of a pairing that is not the owner's own has one server, whose list it is.
  const joined = !surface && (door?.joinsFrames ?? false);
  // A new door on the same screen starts a new list.
  const join = useMemo(() => {
    void navKey;
    return joined ? createJoinedFrameDoor({ onMachine: copy.modules.machineDoors.onMachine }) : null;
  }, [joined, navKey]);
  const [shownKey, setShownKey] = useState<string | null>(null);
  const frameOrigin = surface
    ? null
    : join
      ? (holding.find((origin) => doorOriginKey(origin) === shownKey) ?? null)
      : (holding[0] ?? null);
  const frameKey = frameOrigin ? doorOriginKey(frameOrigin) : null;
  // The page whose host is drawn now, and what the list sent to a page that is not drawn yet.
  const hostKey = useRef<string | null>(null);
  const toFrame = useRef<JoinedFrameDelivery[]>([]);
  const frameDoors = frameKey ? listed[frameKey] : undefined;
  const latest = useRef({ onOpenDoor, toast, frameDoors });
  latest.current = { onOpenDoor, toast, frameDoors };

  // Once every server has answered and none has the door, the door is gone, or could not be listed.
  const settled = origins.length > 0 && origins.every((origin) => listed[doorOriginKey(origin)] !== undefined);
  let failure = frameFailure;
  if (!entry && settled) {
    const refused = origins.map((origin) => listed[doorOriginKey(origin)]).find((answer) => answer && !answer.ok);
    failure =
      refused && !refused.ok
        ? refused.message
        : pinnedKey && machine
          ? copy.phone.doors.onMachine.gone(machine.name)
          : copy.phone.doors.gone;
  }

  // The door holds the connection of each server that has it while it is on screen, and lets each go when it
  // closes or the server no longer has it.
  useEffect(() => {
    const releases = holding.map((origin) => source.hold(origin));
    return () => {
      for (const release of releases) release();
    };
  }, [holding, source]);

  // A door with a list opens on it, once the door is found.
  const opensOn = door ? (door.sidebar ? "list" : "door") : null;
  useEffect(() => {
    if (opensOn) setInDoor(opensOn === "door");
  }, [opensOn, attempt]);

  const merged = useMergedDoorSession({
    origins: surface ? holding : null,
    merge: door?.merge ?? null,
    extensionId,
    doorId,
    extensionName: door?.extensionName ?? extensionId,
    onOpenChat,
  });
  const surfaceSession = merged.session;
  // Whether a surface door cannot be drawn now: with no list to show, its sentence and its retry button show instead.
  const [surfaceDown, setSurfaceDown] = useState(false);
  // What the person pressed in a surface door's list before the door was drawn, sent once it is.
  const heldPresses = useRef<{ event: ExtensionDoorNavEventName; payload: unknown }[]>([]);

  // The row that the person chose when the door was open before. The phone keeps the list while it runs, and the
  // door is told the row again once the row is drawn, since a viewer starts with fresh data each time. A merged
  // door's rows come in as each server answers, so the row is waited for until the person uses the list.
  const remembered = useRef<string | null>(null);
  // A surface door's list, from its session, and what was pressed while it loaded, to its worker.
  useEffect(() => {
    if (!surfaceSession) return;
    let shown = "";
    remembered.current = lastNav.get(navKey)?.selected ?? null;
    const follow = () => {
      if (surfaceSession.state().view?.ok) {
        const restore = doorRowToRestore(surfaceSession.state().nav, remembered.current);
        if (restore !== null || surfaceSession.state().nav?.selected) remembered.current = null;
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

  // A joined frame door's servers, the list that each one's worker set, and the joined list and page that follow.
  useEffect(() => {
    join?.setServers(holding.map((origin) => ({ key: doorOriginKey(origin), name: doorOriginName(origin) })));
  }, [join, holding]);
  useEffect(() => {
    if (!join) return;
    const stops = holding.map((origin) => {
      const key = doorOriginKey(origin);
      return source.studio(origin).onDoorNav(extensionId, doorId, (given) => {
        const read = given === null ? null : readDoorNav(given);
        join.setList(key, read ? { items: read.items, ...(read.create ? { create: read.create } : {}) } : null);
      });
    });
    return () => {
      for (const stop of stops) stop();
    };
  }, [join, holding, source, extensionId, doorId]);
  useEffect(() => {
    if (!join) return;
    let shown = "";
    const follow = () => {
      const state = join.state();
      setShownKey(state.shown);
      if (!state.nav) return;
      const next: DoorNav = { items: state.nav.items, selected: state.nav.selected ?? null, create: state.nav.create ?? null };
      const text = JSON.stringify(next);
      if (text === shown) return;
      shown = text;
      lastNav.set(navKey, next);
      setNav(next);
    };
    follow();
    return join.subscribe(follow);
  }, [join, navKey]);

  /** One use of a joined list, to its server's page: now when it is drawn, and once it is otherwise. */
  function deliver({ key, event, payload }: JoinedFrameDelivery): void {
    const host = hostRef.current;
    if (!host || hostKey.current !== key) {
      toFrame.current.push({ key, event, payload });
      return;
    }
    if (event === "nav.select") host.select((payload as { id: string }).id);
    else if (event === "nav.create") host.create();
    else {
      const { id, action } = payload as { id: string; action: string };
      host.menu(id, action);
    }
  }

  /** The person used the list: a frame door's frame hears it, and a surface door's worker. */
  function tellDoor<E extends ExtensionDoorNavEventName>(event: E, payload: ExtensionDoorNavEvents[E]): void {
    remembered.current = null;
    if (join) {
      for (const delivery of join.use(event, payload)) deliver(delivery);
      return;
    }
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

  // A frame door's page, from its one server.
  useEffect(() => {
    if (!frameOrigin || !frameKey) return;
    const studio = source.studio(frameOrigin);
    const on = frameOrigin.machine;
    let closed = false;
    let hash = "";
    const fail = (error: unknown) => {
      if (closed) return;
      setFrameFailure(error instanceof Error ? error.message : String(error) || copy.phone.doors.couldNotOpen);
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
          const listedThere = latest.current.frameDoors;
          const other = listedThere?.ok
            ? listedThere.doors.find((each) => each.extensionId === extensionId && each.doorId === id)
            : undefined;
          if (!other) return false;
          // Another door of the owner's own servers that is one door for all of them opens so, and any other door
          // on this server.
          const joins = (other.surface || other.joinsFrames) && joinsDoors(frameOrigin.session);
          latest.current.onOpenDoor({
            extensionId,
            doorId: id,
            title: joins ? other.title : doorTitleOf(other.title, on),
            ...(joins ? {} : { deviceId: frameOrigin.session.deviceId, ...(on ? { machine: on } : {}) }),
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
              deviceId: frameKey,
              extensionId,
              extensionName: door?.extensionName ?? extensionId,
            },
            url,
          ),
        // A joined door's list is its workers': its page says only which row it shows.
        nav(next) {
          if (join) {
            if (next.selected) join.follow(frameKey, next.selected);
            return;
          }
          lastNav.set(navKey, next);
          setNav(next);
        },
        navSelected(id) {
          if (join) {
            join.follow(frameKey, id);
            return;
          }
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
    hostKey.current = frameKey;
    // What the list sent to this page before it was drawn, after the row that is chosen on its server, unless
    // what waits chooses a row itself. The host holds it all until the page is ready.
    const waiting = toFrame.current.splice(0).filter((held) => held.key === frameKey);
    const chosenRow = join?.chosen(frameKey) ?? null;
    if (chosenRow !== null && waiting[0]?.event !== "nav.select" && waiting[0]?.event !== "nav.create") host.select(chosenRow);
    for (const held of waiting) deliver(held);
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
      hostKey.current = null;
      setPage(null);
    };
    // The door's extension name is read when a link is pressed, and changes nothing that the page holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameOrigin, frameKey, source, extensionId, doorId, navKey, locale, attempt, join]);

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

  const doorTitle = entry ? doorEntryTitle(entry) : (title ?? "");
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
            <SurfaceSessionView
              away={merged.away}
              awayInert={merged.awayInert}
              failure={merged.failure}
              locale={merged.locale}
              onDown={setSurfaceDown}
              onRetry={merged.retry}
              openUrl={merged.openUrl}
              runtimes={merged.runtimes}
              session={surfaceSession}
              words={copy.phone.doors.surface}
            />
          </View>
        ) : null}
        {page && !failure ? (
          <View
            accessibilityElementsHidden={showList}
            importantForAccessibility={showList ? "no-hide-descendants" : "auto"}
            // The page fills its view to the edge, so the view ends above the navigation bar.
            style={[styles.fill, { paddingBottom: footInset }]}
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
