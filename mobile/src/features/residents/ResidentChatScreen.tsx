import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { useIsFocused } from "@react-navigation/native";

import { createResidentsApi, readResidentThread } from "../../api/residents";
import type { ConversationThread } from "../../api/desktopConversations";
import { holdCarriedWhileInFront, studioTargetOf } from "../../api/desktopStudio";
import type { Resident, ResidentsSnapshot } from "../../../../packages/studio-protocol/src/public";
import { watchReturnFromBackground } from "../../components/appForeground";
import { CircleButton } from "../../components/CircleButton";
import { ChevronIcon, iconSize, ScheduleIcon } from "../../components/glyphs";
import { PrimaryButton } from "../../components/PrimaryButton";
import { ScreenFrame } from "../../components/Screen";
import { useSessionData } from "../../navigation/SessionDataProvider";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { radius, raisedCard, space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { chatSessionOf, containerChatDeviceId } from "../conversations/containerChats";
import { ConversationScreen } from "../conversations/ConversationScreen";
import { computerStep } from "./residentLines";
import { ResidentBrowserCard } from "./ResidentBrowserCard";
import { ResidentAskCards } from "./ResidentAsks";
import { ResidentFigure } from "./ResidentFigure";
import { ResidentPainting } from "./ResidentPainting";

const words = copy.phone.residents.chat;

/** The chat once it was found: the id that its container's server is reached under, and its thread there. */
type Found = { deviceId: string; thread: ConversationThread };

/**
 * One agent's chat: the phone's own chat screen, on the agent's painting, with
 * its browser at the foot. The agents' computer sleeps, so opening the chat
 * wakes it first, and makes it the first time. Each step is said meanwhile,
 * and a failure says why, with a way to try again.
 */
export function ResidentChatScreen({
  deviceId,
  resident,
  snapshot,
  onBack,
  onOpenRoutines,
  onOpenBrowser,
  chatRoutes,
}: {
  /** The paired desktop whose agent it is. */
  deviceId: string;
  /** Undefined once it was deleted. */
  resident: Resident | undefined;
  snapshot: ResidentsSnapshot | null;
  onBack: () => void;
  onOpenRoutines: () => void;
  onOpenBrowser: (chatDeviceId: string, take: boolean) => void;
  /** What the chat pushes over itself, given the id that its server is reached under. */
  chatRoutes: (
    chatDeviceId: string,
    thread: ConversationThread,
  ) => Omit<ComponentProps<typeof ConversationScreen>, "deviceId" | "thread" | "onBack" | "resident">;
}) {
  const styles = useThemedStyles(createStyles);
  const { sessions } = useSessionData();
  const desktop = sessions.find((session) => session.deviceId === deviceId);
  const baseUrl = desktop?.baseUrl;
  const deviceToken = desktop?.deviceToken;
  const api = useMemo(
    () => (baseUrl && deviceToken ? createResidentsApi({ baseUrl, deviceToken }) : null),
    [baseUrl, deviceToken],
  );
  const id = resident?.id;
  const [found, setFound] = useState<Found | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Deleting the computer from a desktop takes the open chat away. Opening it
  // again would make a new computer, so that waits for the person.
  const [deleted, setDeleted] = useState(false);
  const hasChat = resident ? resident.chat !== null : null;
  const hadChat = useRef(hasChat);
  useEffect(() => {
    if (hasChat === null) return;
    const went = hadChat.current === true && !hasChat;
    hadChat.current = hasChat;
    if (hasChat) setDeleted(false);
    else if (went && found) {
      setFound(null);
      setDeleted(true);
    }
  }, [hasChat, found]);

  useEffect(() => {
    if (!api || !id || !baseUrl || !deviceToken || deleted) return;
    let live = true;
    let release: (() => void) | undefined;
    setFailure(null);
    const open = async () => {
      const opened = await api.open(id);
      if (!live) return;
      const chat = opened.data?.chat;
      if (!opened.ok || !chat) return setFailure(opened.message ?? words.notListedYet);
      const target = { baseUrl, deviceToken, container: chat.environmentId };
      release = holdCarriedWhileInFront(AppState, target);
      const read = await readResidentThread(target, chat);
      if (!live) return;
      if (!read.ok || !read.data) return setFailure(read.message ?? words.notListedYet);
      setFound({ deviceId: containerChatDeviceId(deviceId, chat.environmentId), thread: read.data });
    };
    void open();
    return () => {
      live = false;
      release?.();
    };
  }, [api, id, baseUrl, deviceToken, deviceId, attempt, deleted]);

  // The computer may have gone to rest while the phone was away. One that was deleted meanwhile is not made again.
  useEffect(() => {
    if (!api || !id || !found) return;
    return watchReturnFromBackground(AppState, () => void api.wake(id));
  }, [api, id, found]);

  // Read here is read everywhere, for the message that is there now and each one that comes while it is open.
  const focused = useIsFocused();
  const unread = resident?.unread === true;
  const lastAt = resident?.lastAt;
  useEffect(() => {
    if (api && id && found && focused && unread) void api.seen(id);
  }, [api, id, found, focused, unread, lastAt]);

  const openBrowser = useCallback(
    (take: boolean) => found && onOpenBrowser(found.deviceId, take),
    [found, onOpenBrowser],
  );
  const session = found ? chatSessionOf(sessions, found.deviceId) : undefined;

  if (resident && found && session)
    return (
      <ConversationScreen
        key={found.deviceId}
        {...chatRoutes(found.deviceId, found.thread)}
        deviceId={found.deviceId}
        onBack={onBack}
        resident={{
          name: resident.name,
          look: resident.look,
          backdrop: <ResidentPainting id={resident.painting} />,
          actions: (
            <CircleButton
              icon={<ScheduleIcon size={iconSize.md} tone="textPrimary" />}
              label={words.routines}
              onPress={onOpenRoutines}
              variant="floating"
            />
          ),
          keepsKeys: resident.keys !== undefined,
          foot: (
            <>
              {desktop ? <ResidentAskCards resident={resident} target={desktop} /> : null}
              <ResidentBrowserCard onOpen={openBrowser} residentId={resident.id} target={studioTargetOf(session)} />
            </>
          ),
        }}
        thread={found.thread}
      />
    );

  const gone = !resident && snapshot !== null;
  return (
    <ScreenFrame backdrop={<ResidentPainting id={resident?.painting ?? ""} />}>
      <View style={styles.top}>
        <CircleButton
          icon={<ChevronIcon direction="left" size={iconSize.md} tone="textPrimary" />}
          label={copy.phone.residents.maker.back}
          onPress={onBack}
          variant="floating"
        />
      </View>
      <View style={styles.middle}>
        {resident ? <ResidentFigure clip={failure ? "waiting-for-input" : "sleep"} look={resident.look} size={160} /> : null}
        <View accessibilityLiveRegion="polite" style={styles.card}>
          {gone ? (
            <Text style={styles.text}>{words.gone}</Text>
          ) : deleted && resident ? (
            <>
              <Text accessibilityRole="alert" style={styles.title}>
                {copy.residents.computerWasDeleted}
              </Text>
              <Text style={styles.text}>{copy.residents.chatWentWithIt(resident.name)}</Text>
              <PrimaryButton label={copy.residents.startAgain} onPress={() => setDeleted(false)} />
            </>
          ) : failure && resident ? (
            <>
              <Text accessibilityRole="alert" style={styles.title}>
                {words.failed(resident.name)}
              </Text>
              <Text style={styles.text}>{failure}</Text>
              <PrimaryButton label={words.tryAgain} onPress={() => setAttempt((count) => count + 1)} />
            </>
          ) : (
            <Text style={styles.text}>{computerStep(snapshot?.computer) ?? words.opening}</Text>
          )}
        </View>
      </View>
    </ScreenFrame>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    top: { flexDirection: "row", paddingHorizontal: space.lg, paddingTop: space.xs },
    middle: { flex: 1, alignItems: "center", justifyContent: "center", gap: space["2xl"], padding: space["2xl"] },
    card: { ...raisedCard(theme), borderRadius: radius.shell, maxWidth: "100%", gap: space.lg, padding: space.xl },
    title: { ...typography.heading, color: theme.colors.textPrimary, textAlign: "center" },
    text: { ...typography.body, color: theme.colors.textDefault, textAlign: "center" },
  });
