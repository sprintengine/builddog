import { useState, type ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ScreenHeader } from "../../components/ScreenHeader";
import {
  AgentsGlyph,
  ArtifactGlyph,
  BrowserGlyph,
  ChevronIcon,
  CliLogo,
  DiffGlyph,
  FolderGlyph,
  LibraryGlyph,
} from "../../components/glyphs";
import { useReducedMotion } from "../../components/motion";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { iconSize, radius, raisedCard, raisedControl, space, typography, type Theme } from "../../theme/tokens";
import { urlHost, type ChatActivity, type ChatActivityKind } from "./chatActivity";
import { ConversationPicture, type ChatImages, type SentImages } from "./ConversationImage";
import { SentPhotoSquares } from "./SentPhotoSquares";
import type { OpenArtifact } from "./ArtifactCard";
import type { StudioArtifact } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";

// The chat's own page: what the title pill at the top of a chat opens, in
// place of the header bar the chat screen no longer has. Who and where the
// chat is (its runtime's mark, title, project, machine and model), then what
// its agent touched — the desktop card's rows, in the same order — then the
// actions the header's More menu used to hold.
//
// Changes and Agents open the screens the phone already has. The Library, and
// what the agent did in the browser, are views of this page, and so is the list
// of what it made and named (`artifact.save`), each of which opens full screen.

type View_ = "page" | "library" | "artifacts" | "browser" | "usage";

/**
 * A fact of the chat that is a control of its own, as the desktop's panel
 * lists them: its branch, pull request, servers, model, permissions, context
 * and usage. `view: "usage"` opens the page's own Usage view.
 */
export type ChatPageRow = {
  key: string;
  label: string;
  meta: string | null;
  sub?: string;
  tone?: "muted" | "warn" | "error";
  onPress?: () => void;
  view?: "usage";
};

type ChatPageAction = { label: string; sub?: string; onPress: () => void };
type ChatPageFact = { label: string; value: string };

const GLYPH: Record<ChatActivityKind, typeof DiffGlyph> = {
  changes: DiffGlyph,
  agents: AgentsGlyph,
  browser: BrowserGlyph,
  library: LibraryGlyph,
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export function ChatPage({
  visible,
  onClose,
  title,
  cli,
  chips,
  facts,
  activity,
  diff,
  onOpenChanges,
  onOpenAgents,
  subagents,
  parent,
  rows = [],
  usage = [],
  onDismiss,
  actions,
  sent,
  images,
  panels = [],
  artifacts = [],
  onOpenArtifact,
}: {
  /** What the chat's agent made and named, the newest change first. */
  artifacts?: readonly StudioArtifact[];
  onOpenArtifact?: OpenArtifact;
  /** The surface panels of the desktop's extensions, each opening as a screen of its own. */
  panels?: { key: string; title: string; onPress: () => void }[];
  /** How many subagents the chat has, and how many work: the CLI's and Studio's alike. */
  subagents?: { total: number; working: number };
  /** The chat's facts that are controls, under what its agent touched. */
  rows?: ChatPageRow[];
  /** Each plan's usage windows, for the Usage view. */
  usage?: { plan: string; windows: { id: string; label: string; meta: string; sub: string; tone: "muted" | "warn" | "error" }[] }[];
  /** iOS: told once the page has gone, for a sheet that opens after it (`useSheetHandoff`). */
  onDismiss?: () => void;
  /** The chat a subagent was started from, as a card up to it. */
  parent?: { relation: string; name: string; onPress: () => void };
  visible: boolean;
  onClose: () => void;
  title: string;
  cli: string | null;
  /** The project, the machine and the model, in that order, where known. */
  chips: string[];
  /** The details the header's popover said: machine, address, agent, access. */
  facts: ChatPageFact[];
  activity: ChatActivity;
  /** The chat's changed lines, every turn's added up (`conversationChanges`). */
  diff: { added: number | null; removed: number | null; files: number } | null;
  onOpenChanges?: () => void;
  onOpenAgents?: () => void;
  actions: ChatPageAction[];
  sent: SentImages | null;
  images: ChatImages | null;
}) {
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const words = copy.phone.conversations.chatPage;
  const [view, setView] = useState<View_>("page");
  const [heroEnd, setHeroEnd] = useState(Number.POSITIVE_INFINITY);
  const [titleGone, setTitleGone] = useState(false);
  const show = (next: View_) => {
    setTitleGone(false);
    setView(next);
  };
  const close = () => {
    show("page");
    onClose();
  };
  const listed = artifacts.length > 0 && onOpenArtifact !== undefined;
  const back = view === "page" ? close : () => show("page");
  // Changes and Agents are screens of their own: the page closes first, so
  // back from them lands in the chat.
  const leaveFor = (open: (() => void) | undefined) => () => {
    close();
    open?.();
  };

  const row = (kind: ChatActivityKind): { label: string; meta: string | null; live: boolean; onPress?: () => void } => {
    switch (kind) {
      case "changes":
        return {
          label: copy.phone.conversations.chatPage.changes,
          meta: diff
            ? diff.added !== null && diff.removed !== null
              ? `+${diff.added} −${diff.removed}`
              : diff.files > 0
                ? plural(diff.files, "file")
                : null
            : null,
          live: activity.editing,
          ...(onOpenChanges ? { onPress: leaveFor(onOpenChanges) } : {}),
        };
      case "agents": {
        const agents = subagents ?? activity.agents ?? { total: 0, working: 0 };
        return {
          label: copy.phone.conversations.chatPage.subagents,
          meta: agents.working ? copy.phone.conversations.chatPage.working(agents.working) : copy.phone.conversations.chatPage.allDone,
          live: agents.working > 0,
          ...(onOpenAgents ? { onPress: leaveFor(onOpenAgents) } : {}),
        };
      }
      case "browser":
        return {
          label: copy.phone.conversations.chatPage.browser,
          meta: activity.browser?.live ? copy.phone.conversations.chatPage.agentHere : urlHost(activity.browser?.url ?? null),
          live: activity.browser?.live ?? false,
          onPress: () => show("browser"),
        };
      case "library":
        return {
          label: copy.phone.conversations.chatPage.library,
          meta: plural(activity.sent.length + activity.steps.length, "picture"),
          live: false,
          onPress: () => show("library"),
        };
    }
  };

  return (
    <Modal animationType={reducedMotion ? "none" : "slide"} onDismiss={onDismiss} onRequestClose={back} visible={visible}>
      <View accessibilityViewIsModal style={styles.root}>
        {/* The bar has its own room, so no row scrolls under the back button.
            The page's title is large below it, and moves up here once that
            has scrolled away. */}
        <ScreenHeader
          backLabel={view === "page" ? words.backToTheChat : words.back}
          flush={view === "page" && !titleGone}
          onBack={back}
          title={view === "page" ? (titleGone ? title : undefined) : words[view]}
        />
        <ScrollView
          // Each view starts at its own top.
          key={view}
          onScroll={({ nativeEvent }) => setTitleGone(nativeEvent.contentOffset.y > heroEnd)}
          scrollEventThrottle={32}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space["4xl"] }]}
        >
          {view === "page" ? (
            <>
              <View onLayout={({ nativeEvent }) => setHeroEnd(nativeEvent.layout.height - space["2xl"])} style={styles.hero}>
                <View style={styles.mark}>
                  <CliLogo cli={cli} size={34} />
                </View>
                <Text accessibilityRole="header" style={styles.title}>
                  {title}
                </Text>
                {chips.length ? (
                  <View style={styles.chips}>
                    {chips.map((chip, index) => (
                      <View key={chip} style={styles.chip}>
                        {index === 0 ? <FolderGlyph size={iconSize.xs} /> : null}
                        <Text numberOfLines={1} style={styles.chipText}>
                          {chip}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>

              {parent ? (
                <Group>
                  <GroupRow first label={parent.name} sub={parent.relation} onPress={leaveFor(parent.onPress)} />
                </Group>
              ) : null}
              <Group>
                {activity.order.length || listed ? (
                  activity.order.map((kind, index) => {
                    const { label, meta, live, onPress } = row(kind);
                    const Glyph = GLYPH[kind];
                    return (
                      <GroupRow
                        key={kind}
                        first={index === 0}
                        inset
                        glyph={<Glyph size={iconSize.md} tone={live ? "markViolet" : "textMuted"} />}
                        label={label}
                        meta={meta}
                        metaTone={live ? "live" : kind === "changes" && diff ? "diff" : "muted"}
                        onPress={onPress}
                      />
                    );
                  })
                ) : (
                  <Text style={styles.quiet}>{copy.phone.conversations.chatPage.whatTheAgentTouchesShows}</Text>
                )}
                {listed ? (
                  <GroupRow
                    first={!activity.order.length}
                    inset
                    glyph={<ArtifactGlyph format={artifacts[0].format} size={iconSize.md} />}
                    label={words.artifacts}
                    meta={String(artifacts.length)}
                    onPress={() => show("artifacts")}
                  />
                ) : null}
              </Group>

              {rows.length ? (
                <Group>
                  {rows.map((item, index) => (
                    <GroupRow
                      key={item.key}
                      first={index === 0}
                      label={item.label}
                      sub={item.sub}
                      meta={item.meta}
                      metaTone={item.tone === "warn" ? "warn" : item.tone === "error" ? "error" : "diff"}
                      onPress={
                        item.view === "usage"
                          ? () => show("usage")
                          : item.onPress
                            ? leaveFor(item.onPress)
                            : undefined
                      }
                    />
                  ))}
                </Group>
              ) : null}

              {panels.length ? (
                <Group>
                  {panels.map((panel, index) => (
                    <GroupRow key={panel.key} first={index === 0} label={panel.title} onPress={leaveFor(panel.onPress)} />
                  ))}
                </Group>
              ) : null}

              {facts.length ? (
                <Group>
                  {facts.map((fact, index) => (
                    <View key={fact.label} style={[styles.fact, index === 0 ? null : styles.divided]}>
                      <Text style={styles.factLabel}>{fact.label}</Text>
                      <Text selectable numberOfLines={2} style={styles.factValue}>
                        {fact.value}
                      </Text>
                    </View>
                  ))}
                </Group>
              ) : null}

              {actions.length ? (
                <Group>
                  {actions.map((action, index) => (
                    <GroupRow
                      key={action.label}
                      first={index === 0}
                      label={action.label}
                      sub={action.sub}
                      onPress={leaveFor(action.onPress)}
                    />
                  ))}
                </Group>
              ) : null}
            </>
          ) : view === "library" ? (
            <>
              {activity.sent.length ? (
                <>
                  <Text style={styles.section}>{copy.phone.conversations.chatPage.fromYou}</Text>
                  <SentPhotoSquares images={activity.sent} sent={sent} />
                </>
              ) : null}
              {activity.steps.length ? (
                <>
                  <Text style={styles.section}>{copy.phone.conversations.chatPage.fromTheAgent}</Text>
                  {images ? (
                    activity.steps.map(({ tool, picture }) => (
                      <View key={tool.id} style={styles.picture}>
                        <ConversationPicture images={images} picture={picture} toolUseId={tool.id} />
                        <Text numberOfLines={1} style={styles.caption}>
                          {picture.caption ?? picture.label}
                        </Text>
                      </View>
                    ))
                  ) : (
                    <Text style={styles.quiet}>{copy.phone.conversations.chatPage.thisDesktopDoesnTSend}</Text>
                  )}
                </>
              ) : null}
            </>
          ) : view === "artifacts" ? (
            <View style={styles.listed}>
            <Group>
              {artifacts.map((artifact, index) => (
                <GroupRow
                  key={artifact.id}
                  first={index === 0}
                  inset
                  glyph={<ArtifactGlyph format={artifact.format} size={iconSize.md} />}
                  label={artifact.title}
                  meta={copy.panels.agentChat.artifacts.version(artifact.versions[0]?.version ?? 1)}
                  onPress={leaveFor(() => onOpenArtifact?.({ artifactId: artifact.id, title: artifact.title, format: artifact.format }))}
                />
              ))}
            </Group>
            </View>
          ) : view === "usage" ? (
            <>
              {usage.map((plan) => (
                <View key={plan.plan}>
                  <Text style={styles.section}>{plan.plan}</Text>
                  <Group>
                    {plan.windows.map((window, index) => (
                      <GroupRow
                        key={window.id}
                        first={index === 0}
                        label={window.label}
                        sub={window.sub || undefined}
                        meta={window.meta}
                        metaTone={window.tone === "muted" ? "diff" : window.tone}
                      />
                    ))}
                  </Group>
                </View>
              ))}
            </>
          ) : (
            <>
              <Group>
                <GroupRow
                  first
                  glyph={<BrowserGlyph size={iconSize.md} tone={activity.browser?.live ? "markViolet" : "textMuted"} />}
                  label={activity.browser?.url ?? copy.phone.conversations.chatPage.aPageInTheDesktop}
                  meta={activity.browser?.live ? copy.phone.conversations.chatPage.agentHere : null}
                  metaTone="live"
                />
              </Group>
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

function Group({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  return <View style={styles.group}>{children}</View>;
}

function GroupRow({
  first,
  inset = false,
  glyph,
  label,
  sub,
  meta,
  metaTone = "muted",
  onPress,
}: {
  first: boolean;
  /** The divider starts at the label, past the glyph. */
  inset?: boolean;
  glyph?: ReactNode;
  label: string;
  sub?: string;
  meta?: string | null;
  metaTone?: "muted" | "live" | "diff" | "warn" | "error";
  onPress?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityLabel={[label, meta, sub].filter(Boolean).join(", ")}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
    >
      {first ? null : <View style={[styles.rule, inset ? styles.ruleInset : null]} />}
      {glyph ? <View style={styles.glyph}>{glyph}</View> : null}
      <View style={styles.rowCopy}>
        <Text numberOfLines={1} style={styles.rowLabel}>
          {label}
        </Text>
        {sub ? (
          <Text numberOfLines={2} style={styles.rowSub}>
            {sub}
          </Text>
        ) : null}
      </View>
      {meta ? (
        <Text
          numberOfLines={1}
          style={[
            styles.rowMeta,
            metaTone === "live"
              ? styles.live
              : metaTone === "diff"
                ? styles.diff
                : metaTone === "warn"
                  ? styles.warn
                  : metaTone === "error"
                    ? styles.error
                    : null,
          ]}
        >
          {meta}
        </Text>
      ) : null}
      {onPress ? <ChevronIcon direction="right" size={iconSize.sm} tone="textSubtle" /> : null}
    </Pressable>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bgApp },
    content: { paddingHorizontal: space.xl },
    hero: { alignItems: "center", gap: space.sm, paddingTop: space.lg, paddingBottom: space["2xl"] },
    mark: {
      width: 72,
      height: 72,
      ...raisedControl(theme),
      borderRadius: radius.shell,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: space["2xs"],
    },
    title: { ...typography.title, color: colors.textPrimary, textAlign: "center" },
    chips: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: space.lg },
    chip: { flexDirection: "row", alignItems: "center", gap: space["2xs"], maxWidth: 200 },
    chipText: { ...typography.meta, color: colors.textMuted },
    group: {
      ...raisedCard(theme),
      overflow: "hidden",
      marginBottom: space.lg,
    },
    row: { flexDirection: "row", alignItems: "center", gap: space.lg, minHeight: 52, paddingHorizontal: space.lg },
    pressed: { backgroundColor: colors.bgHover },
    rule: { position: "absolute", top: 0, left: space.lg, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: colors.borderSubtle },
    ruleInset: { left: space.lg + iconSize.md + space.lg },
    glyph: { width: iconSize.md, alignItems: "center" },
    rowCopy: { flex: 1, minWidth: 0, paddingVertical: space.sm },
    rowLabel: { ...typography.body, color: colors.textPrimary },
    rowSub: { ...typography.meta, color: colors.textMuted },
    rowMeta: { ...typography.meta, color: colors.textMuted, maxWidth: 160 },
    live: { color: colors.markViolet },
    diff: { color: colors.textDefault },
    warn: { color: colors.toneWarn },
    error: { color: colors.toneError },
    quiet: { ...typography.meta, color: colors.textSubtle, padding: space.lg },
    fact: { paddingHorizontal: space.lg, paddingVertical: space.sm, gap: space["3xs"] },
    divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
    factLabel: { ...typography.micro, color: colors.textSubtle },
    factValue: { ...typography.meta, color: colors.textDefault },
    section: { ...typography.heading, color: colors.textMuted, marginTop: space.lg, marginBottom: space.sm },
    listed: { marginTop: space.lg },
    picture: { marginBottom: space.lg },
    caption: { ...typography.meta, color: colors.textMuted, marginTop: space["2xs"] },
  });
};
