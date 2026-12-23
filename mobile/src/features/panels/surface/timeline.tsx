import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Svg, { Line, Path } from "react-native-svg";

import type { TimelineItemData } from "../../../../../packages/extension-sdk/src/components/catalog";
import type { ComponentNode } from "../../../../../packages/extension-sdk/src/components/tree";
import { copy } from "../../../../../src/shared/copy";
import {
  timelineEntries,
  timelineFoldedAround,
  timelineList,
  timelineModel,
  timelineSaysMore,
  type TimelineListRow,
  type TimelineStroke,
} from "../../../../../src/shared/timeline-layout";
import { ChevronIcon, LifecycleGlyph } from "../../../components/glyphs";
import { useSecondsClock } from "../../../components/useNow";
import { WorkingMark } from "../../../components/WorkingMark";
import { useTheme } from "../../../theme/ThemeProvider";
import { controlSize, fontWeight, iconSize, radius, space, typography } from "../../../theme/tokens";
import { formatElapsed } from "../../conversations/subagentLogic";
import { MAX_HEIGHT_POINTS, callbackOf } from "../panelLogic";
import { TIMELINE_EARLIER_ROWS, atEnd, staysAtEnd, timelineCountsFrom, timelineSpoken, timelineStart, timelineTook } from "../timelineLogic";
import { editAckOf, useHostValue, usePanelView } from "./context";
import { PanelIcon } from "./icons";

// A surface panel's Timeline on the phone: always the list, whose branches
// are indented under their headers. The order, the indents and the lines are
// the window's (src/shared/timeline-layout.ts), so both show the same
// structure. It scrolls in a box of its own, because only a list that scrolls
// itself can leave out the rows that nobody sees, and a timeline may hold
// thousands.

const words = copy.ui.timeline;
const NO_ITEMS: TimelineItemData[] = [];

const INDENT = 22;
const RAIL = 11;
const GAP = space.lg;
const HEADER_HEIGHT = controlSize.xs;
const CARD_PADDING = space.md;
const LINE = 1.5;
const BEND = 8;
/** How much of the screen a timeline takes at most, when its panel sets no height. */
const SCREEN_SHARE = 0.75;
/** How many rows show above one that the list was started beside. */
const LEAD = 2;

export function TimelineView({ node }: { node: ComponentNode; path: string }) {
  const view = usePanelView();
  const screen = useWindowDimensions();
  const items = (node.props.items as TimelineItemData[] | undefined) ?? NO_ITEMS;
  const selection = useHostValue<string>({
    value: typeof node.props.selected === "string" ? node.props.selected : undefined,
    defaultValue: typeof node.props.defaultSelected === "string" ? node.props.defaultSelected : undefined,
    fallback: "",
    acked: editAckOf(node),
    callback: callbackOf(node.props.onSelect),
    send: (callback, key, edit) => view.send(callback, [{ key }], edit),
  });
  const selected = selection.value;
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const model = useMemo(() => timelineModel(items), [items]);
  const rows = useMemo(() => timelineList(timelineEntries(model, folded)), [model, folded]);

  // What a selection from outside hides behind is opened before it is shown.
  const [shown, setShown] = useState(selected);
  if (shown !== selected) {
    setShown(selected);
    setFolded(timelineFoldedAround(model, folded, selected));
  }

  const list = useRef<FlatList<TimelineListRow>>(null);
  const scroll = useRef({ offset: 0, height: 0, content: 0 });
  const follow = node.props.follow === true;
  const following = useRef(follow);
  /** The first row that the list holds, and how often it has been started afresh. */
  const [start, setStart] = useState(() => ({ at: follow ? Math.max(0, rows.length - TIMELINE_EARLIER_ROWS) : 0, times: 0 }));
  // In the same render as the rows go, so that the list holds the row at the top of the view still.
  const [count, setCount] = useState(rows.length);
  if (count !== rows.length) {
    setCount(rows.length);
    setStart(({ at, times }) => ({ at: timelineStart(at, count, rows.length), times }));
  }
  // Rows that the list has not measured can only be reached by drawing every row before them. So for one that is
  // far away the list starts again beside it, and gains the rows above it as the person scrolls up.
  const startBeside = (row: number) => {
    scroll.current = { offset: 0, height: 0, content: 0 };
    setStart(({ times }) => ({ at: Math.max(0, row - LEAD), times: times + 1 }));
  };
  // From what has been laid out: the list's own way to its end works from rows that it may not have measured yet, and
  // stops short of the last one.
  const toEnd = () => {
    const { content, height } = scroll.current;
    if (height > 0) list.current?.scrollToOffset({ offset: Math.max(0, content - height), animated: false });
  };
  /** The selection that is already where the person sees it: the first one, and any that they pressed. */
  const seen = useRef(selected);
  const begin = Math.min(start.at, Math.max(0, rows.length - 1));
  const addEarlier = () => {
    if (begin > 0) setStart(({ times }) => ({ at: Math.max(0, begin - TIMELINE_EARLIER_ROWS), times }));
  };
  const drawn = useMemo(() => (begin === 0 ? rows : rows.slice(begin)), [rows, begin]);
  const at = rows.findIndex((row) => row.entry.item.key === selected);
  useEffect(() => {
    if (seen.current === selected) return;
    seen.current = selected;
    if (at < 0) return;
    following.current = false;
    if (at < begin) startBeside(at);
    else list.current?.scrollToIndex({ index: at - begin, viewPosition: 0.5, animated: false });
  }, [selected, at, begin]);

  const select = (key: string) => {
    if (view.inert || selection.readOnly) return;
    seen.current = key;
    selection.change(key);
  };
  const fold = (key: string) => {
    // The person is looking at the header that they pressed, not at the end.
    following.current = false;
    setFolded((now) => {
      const next = new Set(now);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };

  return (
    <FlatList
      key={start.times}
      ref={list}
      accessibilityLabel={String(node.props.label ?? "")}
      data={drawn}
      keyExtractor={(row) => row.entry.item.key}
      renderItem={({ item: row, index }) => (
        <Row row={row} first={begin + index === 0} selected={row.entry.item.key === selected} onSelect={select} onFold={fold} />
      )}
      extraData={selected}
      nestedScrollEnabled
      // Someone who has scrolled up stays where they are when a branch above them grows.
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      style={{ maxHeight: MAX_HEIGHT_POINTS[String(node.props.maxHeight ?? "none")] ?? screen.height * SCREEN_SHARE }}
      scrollEventThrottle={32}
      // Only the person's own move brings the earlier rows, so that adding them cannot ask for more.
      onScrollBeginDrag={addEarlier}
      onScroll={({ nativeEvent }) => {
        const { y } = nativeEvent.contentOffset;
        const before = scroll.current.offset;
        if (y < before && y < scroll.current.height) addEarlier();
        scroll.current.offset = y;
        following.current = staysAtEnd(following.current, before, scroll.current);
      }}
      onLayout={({ nativeEvent }) => {
        scroll.current.height = nativeEvent.layout.height;
        if (following.current) toEnd();
        else following.current = atEnd(scroll.current);
      }}
      onContentSizeChange={(_, content) => {
        scroll.current.content = content;
        if (following.current) toEnd();
        else following.current = atEnd(scroll.current);
      }}
      // The row is too far away to have been measured. Walking there would draw every row between, so the
      // list starts again beside it.
      onScrollToIndexFailed={({ index }) => startBeside(begin + index)}
    />
  );
}

/** A row's own piece of the lines. */
function Lines({ row, first }: { row: TimelineListRow; first: boolean }) {
  const { colors } = useTheme();
  const { entry, indent, rails, above, bend } = row;
  const header = entry.item.kind === "branch";
  const gap = first ? 0 : GAP;
  const x = (step: number) => step * INDENT + RAIL;
  const ink = (stroke: TimelineStroke, main: boolean) => ({
    stroke: main ? colors.borderStrong : colors.timelineBranch,
    strokeWidth: LINE,
    strokeOpacity: main ? 1 : 0.65,
    fill: "none",
    ...(stroke === "dashed" ? { strokeDasharray: [4, 3] } : {}),
  });
  // The middle of the title's first line, which the bend runs into.
  const into = gap + (header ? HEADER_HEIGHT / 2 : CARD_PADDING + typography.body.lineHeight / 2);
  const from = x(indent - 1);
  const end = indent * INDENT + (header ? 2 : 0);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%">
        {rails.map((stroke, step) =>
          stroke === "none" ? null : <Line key={step} x1={x(step)} x2={x(step)} y1={0} y2="100%" {...ink(stroke, step === 0)} />,
        )}
        {above === "none" ? null : <Line x1={x(indent)} x2={x(indent)} y1={0} y2={gap} {...ink(above, indent === 0)} />}
        {bend === "none" ? null : (
          <Path
            d={`M${from} 0V${into - BEND}Q${from} ${into} ${from + BEND} ${into}H${end}`}
            {...ink(bend, !header && indent === 1)}
          />
        )}
        {header && entry.open ? (
          <Line
            x1={x(indent)}
            x2={x(indent)}
            y1={gap + HEADER_HEIGHT - space["2xs"]}
            y2="100%"
            {...ink(entry.item.state === "abandoned" ? "dashed" : "line", false)}
          />
        ) : null}
      </Svg>
    </View>
  );
}

function Row({
  row,
  first,
  selected,
  onSelect,
  onFold,
}: {
  row: TimelineListRow;
  first: boolean;
  selected: boolean;
  onSelect(key: string): void;
  onFold(key: string): void;
}) {
  const { colors } = useTheme();
  const { item, folds, open } = row.entry;
  const abandoned = item.state === "abandoned";
  const title = (
    <Text
      numberOfLines={2}
      style={[
        styles.title,
        {
          color: abandoned || item.state === "pending" ? colors.textMuted : item.kind === "branch" ? colors.timelineBranch : colors.textPrimary,
        },
        abandoned ? styles.struck : null,
      ]}
    >
      {item.title}
    </Text>
  );
  const says = timelineSaysMore(item);
  const header = item.kind === "branch";
  const mark = hasMark(item) ? (
    <View style={styles.mark}>
      <Mark item={item} />
    </View>
  ) : null;
  // What is under a header's title starts where the title does, so the branch's line passes clear of it.
  const body = (
    <View style={styles.body}>
      <View style={styles.titleRow}>
        {header || says ? null : mark}
        {title}
        {header || !says ? <Took item={item} beside /> : null}
      </View>
      {says ? <Quiet item={item} /> : null}
    </View>
  );
  const states = { selected, ...(folds ? { expanded: open } : {}) };
  return (
    <View style={{ paddingTop: first ? 0 : GAP, paddingLeft: row.indent * INDENT }}>
      <Lines row={row} first={first} />
      {header ? (
        <View style={[styles.header, selected ? { backgroundColor: colors.bgSelected } : null]}>
          {folds ? (
            <Pressable
              accessibilityLabel={open ? words.collapse(item.title) : words.expand(item.title)}
              accessibilityRole="button"
              hitSlop={space["2xs"]}
              onPress={() => onFold(item.key)}
              style={styles.chevron}
            >
              <ChevronIcon direction={open ? "down" : "right"} size={iconSize.xs} />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityLabel={timelineSpoken(item)}
            accessibilityRole="button"
            accessibilityState={states}
            onPress={() => onSelect(item.key)}
            style={[styles.headerWords, folds ? null : styles.unfolding]}
          >
            {mark}
            {body}
          </Pressable>
        </View>
      ) : (
        <Pressable
          accessibilityLabel={timelineSpoken(item)}
          accessibilityRole="button"
          accessibilityState={states}
          onPress={() => onSelect(item.key)}
          style={({ pressed }) => [
            styles.card,
            item.kind === "note"
              ? { backgroundColor: colors.bgWell, borderColor: "transparent" }
              : { backgroundColor: abandoned ? "transparent" : colors.composerSurface, borderColor: abandoned ? colors.borderStrong : colors.borderDefault },
            abandoned ? styles.dashed : null,
            pressed ? { backgroundColor: colors.bgHover } : null,
            selected ? { backgroundColor: colors.bgSelected, borderColor: colors.borderStrong } : null,
          ]}
        >
          {body}
        </Pressable>
      )}
    </View>
  );
}

const hasMark = (item: TimelineItemData): boolean =>
  item.state === "running" || item.state === "failed" || item.state === "pending" || Boolean(item.icon);

/** How an item stands takes the place of its glyph: one mark, not two. */
function Mark({ item }: { item: TimelineItemData }) {
  const { colors } = useTheme();
  if (item.state === "running") return <WorkingMark />;
  if (item.state === "failed") return <LifecycleGlyph state="failed" />;
  if (item.state === "pending") return <LifecycleGlyph state="todo" />;
  if (!item.icon) return null;
  const ink = item.kind === "branch" && item.state !== "abandoned" ? colors.timelineBranch : colors.textMuted;
  return <PanelIcon name={item.icon} color={ink} size={iconSize.sm} />;
}

/** How long an item took, or has run for, at the right of its line. */
function Took({ item, beside = false }: { item: TimelineItemData; beside?: boolean }) {
  const { colors } = useTheme();
  const took = timelineTook(item);
  const since = timelineCountsFrom(item);
  if (!took && since === undefined) return null;
  return (
    <Text numberOfLines={1} style={[typography.meta, { color: colors.textMuted }, styles.digits, styles.took, beside ? styles.beside : null]}>
      {since === undefined ? took : <Counting since={since} />}
    </Text>
  );
}

/** Under a title, the quiet line: what was done and what changed, and on a card how long it took. */
function Quiet({ item }: { item: TimelineItemData }) {
  const { colors } = useTheme();
  const lines = Boolean(item.added || item.removed);
  return (
    // The counts take a line of their own before they cut the words off.
    <View style={[styles.quiet, lines ? styles.wraps : null]}>
      <View style={styles.did}>
        {item.kind === "branch" ? null : <Mark item={item} />}
        {item.state === "failed" ? <Text style={[typography.meta, { color: colors.toneError }]}>{words.state.failed}</Text> : null}
        {item.description ? (
          <Text numberOfLines={1} style={[typography.meta, { color: colors.textMuted }, styles.shrink]}>
            {item.description}
          </Text>
        ) : null}
      </View>
      {lines || item.kind !== "branch" ? (
        <View style={styles.counts}>
          {lines ? (
            <Text style={[typography.meta, styles.digits]}>
              {item.added ? <Text style={{ color: colors.toneGood }}>+{item.added}</Text> : null}
              {item.added && item.removed ? " " : null}
              {item.removed ? <Text style={{ color: colors.toneError }}>−{item.removed}</Text> : null}
            </Text>
          ) : null}
          {item.kind === "branch" ? null : <Took item={item} />}
        </View>
      ) : null}
    </View>
  );
}

function Counting({ since }: { since: number }) {
  const now = useSecondsClock(true);
  return <>{formatElapsed(now - since)}</>;
}

const styles = StyleSheet.create({
  title: { ...typography.body, fontWeight: fontWeight.medium, flexShrink: 1 },
  body: { justifyContent: "center", flexGrow: 1, flexShrink: 1, minWidth: 0, gap: space["2xs"] },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  mark: { height: typography.body.lineHeight, justifyContent: "center" },
  struck: { textDecorationLine: "line-through" },
  header: { flexDirection: "row", alignItems: "flex-start", minHeight: HEADER_HEIGHT, borderRadius: radius.control },
  chevron: { width: INDENT, minHeight: HEADER_HEIGHT, alignItems: "center", justifyContent: "center" },
  headerWords: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "flex-start", gap: space.sm, minHeight: HEADER_HEIGHT, paddingVertical: (HEADER_HEIGHT - typography.body.lineHeight) / 2, paddingLeft: space["2xs"], paddingRight: space.lg },
  unfolding: { paddingLeft: space.sm },
  card: { borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space.lg, paddingVertical: CARD_PADDING - 1, minHeight: controlSize.md },
  dashed: { borderStyle: "dashed" },
  quiet: { flexDirection: "row", alignItems: "center", columnGap: space.sm, rowGap: space["2xs"], minWidth: 0 },
  wraps: { flexWrap: "wrap" },
  did: { flexDirection: "row", alignItems: "center", gap: space.sm, flexShrink: 1, minWidth: 0, maxWidth: "100%" },
  counts: { flexDirection: "row", alignItems: "center", gap: space.sm, flexGrow: 1, flexShrink: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  digits: { fontVariant: ["tabular-nums"] },
  took: { marginLeft: "auto", flexShrink: 0 },
  beside: { lineHeight: typography.body.lineHeight },
});
