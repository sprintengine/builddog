import { useIsFocused } from "@react-navigation/native";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppState, BackHandler, Pressable, StyleSheet, Text, View } from "react-native";

import type { StudioArtifact } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";
import { useChatOffers } from "../../api/chatOffers";
import { createDesktopConversationsApi } from "../../api/desktopConversations";
import { holdCarriedWhileInFront, studioTargetOf } from "../../api/desktopStudio";
import { BottomSheet } from "../../components/BottomSheet";
import { ArtifactGlyph, ChevronIcon, CliLogo, CloseIcon, iconSize } from "../../components/glyphs";
import { IconButton } from "../../components/IconButton";
import { ScreenFrame, useScreenBottomInset } from "../../components/Screen";
import { SegmentedToggle } from "../../components/SegmentedToggle";
import { SheetOption } from "../../components/SheetOption";
import { useToast } from "../../components/Toast";
import { useSessionData } from "../../navigation/SessionDataProvider";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { fontWeight, radius, raisedControl, space, touchSlop, typography, type Theme } from "../../theme/tokens";
import { useCommenting } from "../../components/document/Commenting";
import { visualKey } from "../../../../src/shared/chat-quotes";
import { ArtifactFailed, ArtifactStage, ArtifactWait } from "./ArtifactBody";
import {
  artifactCitation,
  artifactContentKey,
  chatThreadTitle,
  findArtifactOwner,
  knownArtifacts,
  ownerInTime,
  pickedAtOpen,
  shownVersion,
  type ArtifactOwner,
  type ArtifactTarget,
  type ChatArtifacts,
} from "./chatArtifacts";
import { useChats } from "./ChatsContext";
import { chatCommentBox } from "./commentBox";
import { chatSessionOf } from "./containerChats";
import { chatThreadCli } from "./launchLogic";
import { useArtifactList, useArtifactVersion, useChatArtifacts } from "./useChatArtifacts";

const words = copy.panels.agentChat.artifacts;
const phoneWords = copy.phone.conversations.artifactScreen;

/** How long the artifact's server may be quiet before the screen says so. It goes on listening. */
const QUIET_MS = 15_000;
const HEADER_CONTROL = 34;

/**
 * An artifact with the whole screen: its versions, the one before the version
 * on screen, and Comment, which is written right here (`Commenting.tsx`). It is
 * read from the server of the chat that owns it, wherever that chat runs and
 * whichever chat it was opened from.
 *
 * The desktop shows that chat beside the artifact. A phone has no room for it,
 * so the header names it and a tap goes there. A comment goes there too, sent
 * at once or kept in that chat's draft, and the person stays on the artifact.
 */
export function ArtifactScreen({
  target,
  onClose,
  onOpenOwner,
}: {
  target: ArtifactTarget;
  onClose: () => void;
  /** Goes to the chat that owns the artifact, with its thread where it was found. */
  onOpenOwner: (owner: ArtifactOwner | null) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { sessions } = useSessionData();
  const { chats, conversationsApiOverride, offersOverride } = useChats();
  const { deviceId, workspaceId, agentId, artifactId } = target;
  const session = chatSessionOf(sessions, deviceId);
  const { baseUrl, deviceToken, container, machine, status } = session ?? {};
  const studio = useMemo(
    () => (baseUrl && deviceToken && status !== "revoked" ? studioTargetOf({ baseUrl, deviceToken, container, machine }) : null),
    [baseUrl, deviceToken, container, machine, status],
  );
  // A chat container's or a machine's connection stays only while something holds it.
  useEffect(() => (studio && (container || machine) ? holdCarriedWhileInFront(AppState, studio) : undefined), [studio, container, machine]);
  const api = useMemo(
    () => conversationsApiOverride ?? (studio ? createDesktopConversationsApi(studio) : null),
    [conversationsApiOverride, studio],
  );
  const offers = useChatOffers(studio, offersOverride);
  const artifacts = useChatArtifacts(offers, api, { deviceId, workspaceId, agentId });
  const list = useArtifactList(artifacts);
  // What was last heard of the chat's artifacts stands in while its server answers.
  const artifact = (list ?? knownArtifacts({ deviceId, workspaceId, agentId }))?.find((each) => each.id === artifactId) ?? null;

  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    if (list || !studio) return;
    const timer = setTimeout(() => setQuiet(true), QUIET_MS);
    return () => clearTimeout(timer);
  }, [list, studio]);

  // The owning chat: named by whoever opened this, else by its row in the
  // list, else found on its server, which knows the sub-agents no list has.
  const row = chats.find(
    (each) => each.deviceId === deviceId && each.thread.workspaceId === workspaceId && each.thread.agentId === agentId,
  );
  const [found, setFound] = useState<ArtifactOwner | null>(null);
  // One that names its chat may still be a sub-agent's, which opens only by its thread.
  const looks = !row && (!target.owner || Boolean(target.under?.length));
  const looking = useRef<Promise<ArtifactOwner | null> | null>(null);
  const under = target.under?.join(",");
  useEffect(() => {
    if (!looks || !api) return;
    let current = true;
    looking.current = findArtifactOwner(api, { workspaceId, agentId, ...(under ? { under: under.split(",") } : {}) });
    void looking.current
      .then((owner) => {
        if (current) setFound(owner);
      })
      // The header then says "Chat", and opening it says what is wrong.
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [looks, api, workspaceId, agentId, under]);
  const thread = row?.thread ?? found?.thread;
  const ownerName = target.owner?.name || row?.workspaceTitle?.trim() || (thread ? chatThreadTitle(thread) : words.chat);
  const ownerCli = target.owner ? target.owner.cli : chatThreadCli(thread);
  // A sub-agent's chat opens by what was found of it and by nothing less, so a press before that waits.
  const opening = useRef(false);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  const openOwner = () => {
    if (row || found || !looks) return onOpenOwner(row ? { thread: row.thread, ...(row.threadOf ? { parent: row.threadOf } : {}) } : found);
    if (opening.current) return;
    opening.current = true;
    void ownerInTime(looking.current).then((owner) => {
      opening.current = false;
      if (!gone.current) onOpenOwner(owner);
    });
  };

  // Read once: it is what was newest when this was opened that counts.
  const [picked, setPicked] = useState(() => pickedAtOpen(artifact ?? undefined, target.version));
  const [before, setBefore] = useState(false);
  const [picking, setPicking] = useState(false);
  const versions = artifact ? shownVersion(artifact, picked) : null;
  const showsBefore = before && versions?.before != null;
  const shown = versions ? (showsBefore ? versions.before! : versions.version) : null;
  const canComment = offers.operate && artifacts !== null && artifact !== null;
  const { quotes } = offers;
  const box = useMemo(
    () =>
      canComment
        ? chatCommentBox({ chat: { deviceId, workspaceId, agentId }, name: ownerName, desktop: session ?? null, api, quoteTokens: quotes })
        : null,
    [canComment, deviceId, workspaceId, agentId, ownerName, session, api, quotes],
  );
  const commenting = useCommenting({
    chat: box,
    contentKey: visualKey(artifactContentKey(artifactId, shown ?? 0)),
    cite: (place) => artifactCitation(artifact!, shown!, place, shown === target.version ? target.turnId : null),
  });
  const foot = useScreenBottomInset();
  // Android's Back puts the comment's box away first, while this is the screen in front.
  const holdsBack = useIsFocused() && commenting.writing;
  const back = useRef(commenting.back);
  back.current = commenting.back;
  useEffect(() => {
    if (!holdsBack) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => back.current());
    return () => subscription.remove();
  }, [holdsBack]);

  const title = artifact?.title ?? target.title ?? words.artifact;
  return (
    <ScreenFrame>
      <View style={styles.bar}>
        <ArtifactGlyph format={artifact?.format ?? target.format ?? null} size={iconSize.md} />
        <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {title}
        </Text>
        {commenting.button}
        <IconButton icon={<CloseIcon size={iconSize.md} tone="textPrimary" />} label={phoneWords.close} onPress={onClose} />
      </View>
      <View style={styles.controls}>
        <Pressable
          accessibilityLabel={phoneWords.openItsChat(ownerName)}
          accessibilityRole="button"
          hitSlop={touchSlop(HEADER_CONTROL)}
          onPress={openOwner}
          style={({ pressed }) => [styles.pill, pressed ? styles.pressed : null]}
        >
          <CliLogo cli={ownerCli} size={iconSize.sm} />
          <Text numberOfLines={1} style={styles.pillText}>
            {ownerName}
          </Text>
          <ChevronIcon direction="right" size={iconSize.xs} tone="textMuted" />
        </Pressable>
        {artifact && versions ? (
          <VersionPicker artifact={artifact} onOpen={() => setPicking(true)} version={versions.version} />
        ) : null}
        {versions?.before != null ? (
          <SegmentedToggle
            compact
            onChange={(side) => setBefore(side === "before")}
            options={[
              { value: "after", label: words.after },
              { value: "before", label: words.before },
            ]}
            value={showsBefore ? "before" : "after"}
          />
        ) : null}
      </View>
      <View style={styles.stage}>
        {!studio && !conversationsApiOverride ? (
          <ArtifactFailed message={words.machineAway} />
        ) : artifact && artifacts && shown !== null ? (
          <Version artifact={artifact} artifacts={artifacts} commenting={commenting} key={shown} version={shown} />
        ) : list ? (
          <ArtifactFailed message={words.gone} />
        ) : quiet ? (
          <ArtifactFailed message={phoneWords.noAnswerYet} />
        ) : (
          <ArtifactWait style={styles.wait} />
        )}
      </View>
      {commenting.foot ? <View style={{ paddingBottom: foot }}>{commenting.foot}</View> : null}
      <BottomSheet onClose={() => setPicking(false)} title={words.versions} visible={picking}>
        {(artifact?.versions ?? []).map(({ version, note }, index) => (
          <SheetOption
            key={version}
            label={words.version(version)}
            onPress={() => {
              // The newest stays the newest when the agent saves another.
              setPicked(index === 0 ? null : version);
              setBefore(false);
              setPicking(false);
            }}
            selected={version === versions?.version}
            sub={note}
          />
        ))}
      </BottomSheet>
    </ScreenFrame>
  );
}

/** Which version is on screen, and the way to another where there is one. */
function VersionPicker({ artifact, version, onOpen }: { artifact: StudioArtifact; version: number; onOpen: () => void }) {
  const styles = useThemedStyles(createStyles);
  if (artifact.versions.length < 2) return <Text style={styles.version}>{words.version(version)}</Text>;
  return (
    <Pressable
      accessibilityLabel={words.pickVersion(version)}
      accessibilityRole="button"
      hitSlop={touchSlop(HEADER_CONTROL)}
      onPress={onOpen}
      style={({ pressed }) => [styles.picker, pressed ? styles.pressed : null]}
    >
      <Text style={styles.pickerText}>{words.version(version)}</Text>
      <ChevronIcon direction="down" size={iconSize.xs} tone="textMuted" />
    </Pressable>
  );
}

function Version({
  artifact,
  artifacts,
  version,
  commenting,
}: {
  artifact: StudioArtifact;
  artifacts: ChatArtifacts;
  version: number;
  commenting: ReturnType<typeof useCommenting>;
}) {
  const styles = useThemedStyles(createStyles);
  const toast = useToast();
  const foot = useScreenBottomInset() + space["3xl"];
  const { read, again } = useArtifactVersion(artifacts, artifact.id, version);
  if (!read) return <ArtifactWait style={styles.wait} />;
  if (!read.ok) return <ArtifactFailed again={read.gone ? undefined : again} message={read.gone ? words.gone : read.message} />;
  return (
    <ArtifactStage
      commenting={commenting.on}
      content={read}
      foot={foot}
      format={artifact.format}
      onLinkBlocked={() => toast.show({ title: copy.phone.conversations.conversationParts.linkCannotBeOpened, tone: "warn" })}
      onPin={commenting.openPin}
      onPlace={commenting.place}
      pins={commenting.pins}
      title={artifact.title}
    />
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    bar: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingLeft: space.xl, paddingRight: space.xs, paddingTop: space.xs },
    title: { ...typography.heading, color: colors.textPrimary, flex: 1, minWidth: 0 },
    controls: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: space.sm,
      paddingHorizontal: space.xl,
      paddingBottom: space.lg,
    },
    pill: {
      ...raisedControl(theme),
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      height: HEADER_CONTROL,
      maxWidth: "100%",
      paddingHorizontal: space.md,
      borderRadius: radius.chip,
    },
    pillText: { ...typography.meta, color: colors.textPrimary, fontWeight: fontWeight.medium, flexShrink: 1 },
    pressed: { opacity: 0.6 },
    version: { ...typography.meta, color: colors.textMuted, paddingHorizontal: space.xs },
    picker: { flexDirection: "row", alignItems: "center", gap: space["2xs"], height: HEADER_CONTROL, paddingHorizontal: space.sm },
    pickerText: { ...typography.meta, color: colors.textPrimary, fontWeight: fontWeight.medium },
    stage: { flex: 1 },
    wait: { margin: space.xl },
  });
};
