import { createContext, useContext, useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View, type TextStyle } from "react-native";

import type { RelativeTimeFormat } from "../../../../../packages/extension-sdk/src/components/catalog";
import type { ComponentChild, ComponentNode } from "../../../../../packages/extension-sdk/src/components/tree";
import { componentGestureId } from "../../../../../packages/surface-reader/src/stationary";
import { CliLogo } from "../../../components/glyphs";
import { SourceBlock } from "../../../components/document/SourceBlock";
import { MarkdownDocument } from "../../../components/document/MarkdownDocument";
import { SkeletonBlock } from "../../../components/Skeleton";
import { monoFontFamily } from "../../../theme/fonts";
import { useTheme } from "../../../theme/ThemeProvider";
import { fontWeight, iconSize, radius, space, typography } from "../../../theme/tokens";
import { copy } from "../../../../../src/shared/copy";
import {
  MAX_HEIGHT_POINTS,
  TONE_INK,
  TONE_SOFT,
  callbackOf,
  formatRelativeTime,
  relativeTimeTickMs,
  toneOf,
} from "../panelLogic";
import { ColumnContext, FooterContext, textOf, usePanelView } from "./context";
import { PhoneGesturesContext, isControlSettled, useGestureRef } from "./gestures";
import { PanelIcon } from "./icons";

// A surface panel's text and content on the phone: what the data holds,
// shown in the phone's own type and inks. Text that comes from an agent or a
// web page is shown as text, never run: Markdown draws no HTML.

type Props = { node: ComponentNode; path: string };

/** Inside a Text or a Heading: a Text, a Link or a Code is a run of the same line, not a block of its own. */
const InlineContext = createContext(false);

const TEXT_SIZE: Record<string, TextStyle> = {
  xs: typography.micro,
  sm: typography.meta,
  md: typography.body,
};
const WEIGHT: Record<string, TextStyle["fontWeight"]> = {
  regular: fontWeight.regular,
  medium: fontWeight.medium,
  semibold: fontWeight.emphasis,
};

/** The gesture id of a Link: its address, or its handler; null for a link that does nothing. */
function linkGestureId(node: ComponentNode): string | null {
  if (typeof node.props.href === "string") return componentGestureId.href(node.props.href);
  const callback = callbackOf(node.props.onPress);
  return callback ? componentGestureId.callback(callback) : null;
}

/** The gesture ids of the links in a run of text, which the run's own block stands in for. */
function linkIdsOf(children: ComponentChild[]): string[] {
  const ids: string[] = [];
  for (const child of children) {
    if (typeof child === "string" || child.type === "Unsupported") continue;
    const id = child.type === "Link" ? linkGestureId(child) : null;
    if (id !== null) ids.push(id);
    ids.push(...linkIdsOf(child.children));
  }
  return ids;
}

/** The ink a tone prop names, or undefined for none. */
export function useToneInk(tone: unknown): string | undefined {
  const { colors } = useTheme();
  const named = toneOf(tone);
  return named && named !== "neutral" ? colors[TONE_INK[named]] : undefined;
}

export function TextView({ node, path }: Props) {
  const view = usePanelView();
  const { colors } = useTheme();
  const inline = useContext(InlineContext);
  const footer = useContext(FooterContext);
  const { muted, size, weight, truncate } = node.props;
  const ink = useToneInk(node.props.tone) ?? (muted || footer ? colors.textMuted : undefined);
  const ref = useGestureRef(inline ? null : linkIdsOf(node.children));
  const style: TextStyle[] = [
    inline ? {} : { ...(footer ? typography.meta : typography.body), color: colors.textDefault },
    TEXT_SIZE[String(size)] ?? {},
    WEIGHT[String(weight)] ? { fontWeight: WEIGHT[String(weight)] } : {},
    ink ? { color: ink } : {},
    // A line of text in a row shrinks and wraps, as it does on the web, rather than pushing what follows it off the edge.
    inline ? {} : { flexShrink: 1 },
  ];
  return (
    <Text ref={ref as never} style={style} {...(truncate || footer ? { numberOfLines: 1 } : {})}>
      <InlineContext.Provider value={true}>{view.renderChildren(node.children, path)}</InlineContext.Provider>
    </Text>
  );
}

const HEADING: Record<number, TextStyle> = {
  1: { ...typography.heading, fontSize: typography.title.fontSize - 4, lineHeight: typography.title.lineHeight - 4 },
  2: typography.heading,
  3: { ...typography.meta, fontWeight: fontWeight.emphasis },
};

export function HeadingView({ node, path }: Props) {
  const view = usePanelView();
  const { colors } = useTheme();
  const level = Number(node.props.level ?? 1);
  const ref = useGestureRef(linkIdsOf(node.children));
  return (
    <Text ref={ref as never} accessibilityRole="header" style={[HEADING[level] ?? HEADING[1], { color: colors.textPrimary, flexShrink: 1 }]}>
      <InlineContext.Provider value={true}>{view.renderChildren(node.children, path)}</InlineContext.Provider>
    </Text>
  );
}

export function BadgeView({ node }: Props) {
  const { colors } = useTheme();
  const inline = useContext(InlineContext);
  const tone = toneOf(node.props.tone) ?? "neutral";
  const pill = (
    <Text
      style={[
        typography.micro,
        styles.badge,
        { color: tone === "neutral" ? colors.textDefault : colors[TONE_INK[tone]], backgroundColor: colors[TONE_SOFT[tone]] },
      ]}
    >
      {` ${textOf(node.children)} `}
    </Text>
  );
  return inline ? pill : <View style={styles.selfStart}>{pill}</View>;
}

export function CodeTextView({ node }: Props) {
  const { colors } = useTheme();
  const inline = useContext(InlineContext);
  const code = textOf(node.children);
  if (node.props.block === true && !inline) return <SourceBlock content={code} copyable={false} />;
  return <Text style={{ fontFamily: monoFontFamily, color: colors.textPrimary, backgroundColor: colors.bgHover }}>{code}</Text>;
}

/**
 * A Link: its `href` opens after the person is asked, and its `onPress`
 * runs, but only once the link has stood still. A tap on a link that had not
 * stood still runs nothing, and takes back a grant still open.
 */
export function LinkView({ node, path }: Props) {
  const view = usePanelView();
  const { colors } = useTheme();
  const gestures = useContext(PhoneGesturesContext);
  const inline = useContext(InlineContext);
  const href = typeof node.props.href === "string" ? node.props.href : undefined;
  const callback = callbackOf(node.props.onPress);
  const id = linkGestureId(node);
  const ref = useGestureRef(inline ? null : id);
  const press = () => {
    if (view.inert || id === null) return;
    if (!gestures || !isControlSettled(gestures, id)) return view.grantGesture(false);
    if (href) view.openLink(href);
    else view.grantGesture(true);
    if (callback) view.send(callback, []);
  };
  const link = (
    <Text
      accessibilityRole="link"
      onPress={id === null ? undefined : press}
      style={{ color: colors.accentPrimary, textDecorationLine: "underline" }}
    >
      <InlineContext.Provider value={true}>{view.renderChildren(node.children, path)}</InlineContext.Provider>
    </Text>
  );
  if (inline) return link;
  return (
    <View ref={ref as never} collapsable={false} style={styles.selfStart}>
      <Text style={typography.body}>{link}</Text>
    </View>
  );
}

export function MarkdownView({ node }: Props) {
  const view = usePanelView();
  const gestures = useContext(PhoneGesturesContext);
  const content = String(node.props.content ?? "");
  const id = componentGestureId.markdown(content);
  const ref = useGestureRef(id);
  return (
    <View ref={ref as never} collapsable={false}>
      <MarkdownDocument
        body={content}
        onLinkBlocked={() => undefined}
        onLinkPress={(url) => {
          if (view.inert) return;
          // A link in a block that had not stood still opens nothing.
          if (!gestures || !isControlSettled(gestures, id)) return;
          view.openLink(url);
        }}
      />
    </View>
  );
}

export function CodeViewView({ node }: Props) {
  const max = MAX_HEIGHT_POINTS[String(node.props.maxHeight ?? "md")];
  const label = typeof node.props.label === "string" ? node.props.label : undefined;
  const block = (
    <SourceBlock
      content={String(node.props.code ?? "")}
      {...(typeof node.props.language === "string" ? { language: node.props.language } : {})}
      {...(label ? { header: label } : {})}
      copyable={label !== undefined}
    />
  );
  if (max === undefined) return block;
  return (
    <ScrollView nestedScrollEnabled style={{ maxHeight: max }}>
      {block}
    </ScrollView>
  );
}

const IMAGE_SIZE: Record<string, number | "100%"> = { xs: 24, sm: 48, md: 96, lg: 192, full: "100%" };

/** A surface panel does not draw an extension's image yet: an empty frame, named by its `alt`, as the window shows. */
export function ImageView({ node }: Props) {
  const { colors } = useTheme();
  const size = IMAGE_SIZE[String(node.props.size ?? "md")] ?? 96;
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={String(node.props.alt ?? "")}
      style={{
        width: size,
        height: size === "100%" ? 160 : size,
        borderRadius: node.props.rounded === true ? radius.overlay : radius.control,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.borderDefault,
        backgroundColor: colors.bgHover,
      }}
    />
  );
}

type KeyValueItem = { label: string; value: string | number | boolean | null; tone?: string; code?: boolean };

export function KeyValueView({ node }: Props) {
  const { colors } = useTheme();
  const items = (node.props.items ?? []) as KeyValueItem[];
  return (
    <View accessibilityLabel={typeof node.props.label === "string" ? node.props.label : undefined} style={styles.keyValues}>
      {items.map((item, index) => (
        <KeyValueRow key={`${index}:${item.label}`} item={item} first={index === 0} muted={colors.textMuted} />
      ))}
    </View>
  );
}

function KeyValueRow({ item, first, muted }: { item: KeyValueItem; first: boolean; muted: string }) {
  const { colors } = useTheme();
  const ink = useToneInk(item.tone) ?? colors.textDefault;
  const value =
    typeof item.value === "boolean"
      ? item.value
        ? copy.extensions.components.componentsContent.yes
        : copy.extensions.components.componentsContent.no
      : item.value === null
        ? ""
        : String(item.value);
  return (
    <View style={[styles.keyValue, first ? null : { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle }]}>
      <Text style={[typography.meta, { color: muted, flexShrink: 0, maxWidth: "45%" }]}>{item.label}</Text>
      <Text selectable style={[typography.meta, styles.keyValueValue, { color: ink }, item.code ? { fontFamily: monoFontFamily } : null]}>
        {value}
      </Text>
    </View>
  );
}

export function CalloutView({ node, path }: Props) {
  const view = usePanelView();
  const { colors } = useTheme();
  const tone = toneOf(node.props.tone) ?? "neutral";
  const ink = tone === "neutral" ? colors.textMuted : colors[TONE_INK[tone]];
  const icon = typeof node.props.icon === "string" ? node.props.icon : null;
  return (
    <View style={[styles.callout, { backgroundColor: colors[TONE_SOFT[tone]] }]}>
      {icon ? <PanelIcon name={icon} color={ink} size={iconSize.sm} /> : null}
      <View style={styles.grow}>
        {typeof node.props.title === "string" ? (
          <Text style={[typography.body, { fontWeight: fontWeight.emphasis, color: colors.textPrimary }]}>{node.props.title}</Text>
        ) : null}
        <ColumnContext.Provider value={true}>{view.renderChildren(node.children, path)}</ColumnContext.Provider>
      </View>
    </View>
  );
}

export function SkeletonView({ node }: Props) {
  const label = typeof node.props.label === "string" ? node.props.label : copy.phone.panels.loading;
  const shape = String(node.props.shape ?? "text");
  if (shape === "circle") return <SkeletonBlock label={label} style={{ width: 40, height: 40, borderRadius: radius.chip }} />;
  if (shape === "block") return <SkeletonBlock label={label} style={{ height: 96 }} />;
  const lines = typeof node.props.lines === "number" ? node.props.lines : 1;
  return (
    <View accessibilityLabel={label} style={styles.column}>
      {Array.from({ length: lines }, (_, index) => (
        <SkeletonBlock key={index} label={label} style={{ height: 14, width: index === lines - 1 && lines > 1 ? "60%" : "100%" }} />
      ))}
    </View>
  );
}

export function SpinnerView({ node }: Props) {
  const { colors } = useTheme();
  const label = String(node.props.label ?? "");
  return (
    <View accessibilityLabel={label} accessibilityRole="progressbar" style={styles.inlineRow}>
      <ActivityIndicator color={colors.textMuted} size="small" />
      {node.props.labelHidden === true ? null : <Text style={[typography.meta, { color: colors.textMuted }]}>{label}</Text>}
    </View>
  );
}

export function ProgressView({ node }: Props) {
  const { colors } = useTheme();
  const label = String(node.props.label ?? "");
  const value = typeof node.props.value === "number" ? Math.max(0, Math.min(100, node.props.value)) : null;
  return (
    <View
      accessibilityLabel={label}
      accessibilityRole="progressbar"
      accessibilityValue={value === null ? undefined : { min: 0, max: 100, now: value }}
      style={styles.column}
    >
      {node.props.labelHidden === true ? null : <Text style={[typography.meta, { color: colors.textDefault }]}>{label}</Text>}
      {value === null ? (
        <ActivityIndicator color={colors.textMuted} size="small" style={styles.selfStart} />
      ) : (
        <View style={[styles.track, { backgroundColor: colors.borderSubtle }]}>
          <View style={[styles.fill, { width: `${value}%`, backgroundColor: colors.toneAccent }]} />
        </View>
      )}
    </View>
  );
}

export function EmptyStateView({ node, path }: Props) {
  const view = usePanelView();
  const { colors } = useTheme();
  const icon = typeof node.props.icon === "string" ? node.props.icon : null;
  return (
    <View style={styles.empty}>
      {icon ? <PanelIcon name={icon} color={colors.textSubtle} size={iconSize.lg} /> : null}
      <Text style={[typography.body, { color: colors.textPrimary, fontWeight: fontWeight.emphasis, textAlign: "center" }]}>
        {String(node.props.title ?? "")}
      </Text>
      {typeof node.props.description === "string" ? (
        <Text style={[typography.meta, { color: colors.textMuted, textAlign: "center" }]}>{node.props.description}</Text>
      ) : null}
      {view.renderChildren(node.children, path)}
    </View>
  );
}

/** Relative words for a moment, kept current by a timer that wakes when they would change. */
export function RelativeTimeText({ at, format, locale, style }: { at: number; format: RelativeTimeFormat; locale: string; style?: TextStyle }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setTimeout(() => setNow(Date.now()), relativeTimeTickMs(at - now));
    return () => clearTimeout(timer);
  }, [at, now]);
  return <Text style={style}>{formatRelativeTime(at, now, format, locale)}</Text>;
}

export function RelativeTimeView({ node }: Props) {
  const view = usePanelView();
  const { colors } = useTheme();
  const inline = useContext(InlineContext);
  const footer = useContext(FooterContext);
  const ink = useToneInk(node.props.tone) ?? (node.props.muted === true || footer ? colors.textMuted : colors.textDefault);
  const at = typeof node.props.at === "number" ? node.props.at : 0;
  const format = (typeof node.props.format === "string" ? node.props.format : "short") as RelativeTimeFormat;
  const style: TextStyle = inline ? { color: ink } : { ...(footer ? typography.meta : typography.body), color: ink };
  return <RelativeTimeText at={at} format={format} locale={view.locale} style={style} />;
}

export function IconView({ node }: Props) {
  const { colors } = useTheme();
  const footer = useContext(FooterContext);
  const ink = useToneInk(node.props.tone);
  const label = typeof node.props.label === "string" && node.props.label ? node.props.label : undefined;
  return (
    <PanelIcon
      name={String(node.props.name ?? "")}
      color={ink ?? (footer ? colors.textMuted : colors.textDefault)}
      size={footer ? iconSize.xs : iconSize.sm}
      inked={ink !== undefined}
      {...(label ? { label } : {})}
    />
  );
}

/** A runtime's mark; the model it drives is part of its name. */
export function AgentIconView({ node }: Props) {
  const footer = useContext(FooterContext);
  const cli = String(node.props.cli ?? "");
  const model = typeof node.props.model === "string" ? node.props.model : undefined;
  const words = model ? copy.extensions.components.componentsBoard.agent(cli, model) : cli;
  return <CliLogo cli={cli} size={footer ? iconSize.xs : iconSize.sm} label={words} />;
}

const amount = (value: unknown): number => (typeof value === "number" && value > 0 ? value : 0);

export function StackedProgressView({ node }: Props) {
  const { colors } = useTheme();
  const label = String(node.props.label ?? "");
  const parts = [
    { key: "done", value: amount(node.props.done), color: colors.toneGood },
    { key: "review", value: amount(node.props.inReview), color: colors.toneWarn },
    { key: "progress", value: amount(node.props.inProgress), color: colors.toneAccent },
    { key: "remaining", value: amount(node.props.remaining), color: colors.borderDefault },
  ];
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  return (
    <View accessibilityLabel={label} accessibilityRole="progressbar" style={styles.column}>
      {node.props.labelHidden === true ? null : <Text style={[typography.meta, { color: colors.textMuted }]}>{label}</Text>}
      <View style={[styles.track, styles.stacked, { backgroundColor: colors.borderSubtle }]}>
        {total > 0
          ? parts.map((part) =>
              part.value > 0 ? <View key={part.key} style={{ flexGrow: part.value, flexBasis: 0, backgroundColor: part.color }} /> : null,
            )
          : null}
      </View>
    </View>
  );
}

/** A component the phone does not draw: one plain sentence that names it. */
export function UnsupportedView({ name }: { name: string }) {
  const { colors } = useTheme();
  return <Text style={[typography.meta, { color: colors.textMuted }]}>{copy.phone.panels.notDrawn(name)}</Text>;
}

/** Words that a node holds: a run of its Text, or a line of their own outside one. */
export function TextRun({ words }: { words: string }) {
  const inline = useContext(InlineContext);
  const footer = useContext(FooterContext);
  const { colors } = useTheme();
  if (inline) return <>{words}</>;
  return (
    <Text
      numberOfLines={footer ? 1 : undefined}
      style={[footer ? typography.meta : typography.body, { color: footer ? colors.textMuted : colors.textDefault, flexShrink: 1 }]}
    >
      {words}
    </Text>
  );
}

const styles = StyleSheet.create({
  selfStart: { alignSelf: "flex-start" },
  badge: { borderRadius: radius.control, overflow: "hidden" },
  keyValues: { gap: 0 },
  keyValue: { flexDirection: "row", justifyContent: "space-between", gap: space.lg, paddingVertical: space.sm },
  keyValueValue: { flexShrink: 1, textAlign: "right" },
  callout: { flexDirection: "row", gap: space.md, padding: space.lg, borderRadius: radius.control },
  grow: { flex: 1, minWidth: 0, gap: space.xs },
  column: { gap: space.xs },
  inlineRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  track: { height: 6, borderRadius: radius.chip, overflow: "hidden" },
  fill: { height: "100%", borderRadius: radius.chip },
  stacked: { flexDirection: "row" },
  empty: { alignItems: "center", gap: space.sm, paddingVertical: space["2xl"] },
});
