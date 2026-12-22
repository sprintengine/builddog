import * as Haptics from "expo-haptics";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Animated,
  ScrollView,
  StyleSheet,
  Text,
  View,
  Pressable,
  useWindowDimensions,
  type AccessibilityActionInfo,
  type GestureResponderEvent,
} from "react-native";

import type { ComponentNode } from "../../../../../packages/extension-sdk/src/components/tree";
import { copy } from "../../../../../src/shared/copy";
import { useTheme } from "../../../theme/ThemeProvider";
import { fontWeight, iconSize, radius, space, typography } from "../../../theme/tokens";
import {
  DRAG_SLOP,
  EDGE_SCROLL_STEP,
  accepts,
  applyBoardMove,
  availableSteps,
  cardIdOf,
  cardsOf,
  dropMove,
  dropTarget,
  edgeScroll,
  laneFeetOf,
  laneIdOf,
  lanesOf,
  locateCard,
  moveTargets,
  moveToEnd,
  stepMove,
  type BoardMove,
  type LaneGeometry,
  type StepDirection,
} from "../boardLogic";
import { callbackOf, isAwayItem } from "../panelLogic";
import { ColumnContext, FooterContext, usePanelView } from "./context";
import type { Measurable } from "./gestures";
import { PanelIcon } from "./icons";
import { useContextMenu, withoutContextMenu } from "./overlays";

// A surface panel's board on the phone: its lanes side by side in a row that
// scrolls sideways, each lane a column of cards.
//
// A card is moved by holding it until it lifts, then dragging it. The board
// draws the card in flight and a line where it would land, scrolls sideways
// when the card is held at its edge, and sends one `onMove` on the drop. A
// card that is held and let go without moving opens its menu: the panel's
// own items, then "Move to" each other lane that takes cards. A screen reader
// offers the same moves as the card's actions, one step at a time, as the
// window's Alt and an arrow key make them.
//
// The board draws the tree that it is given and keeps no moves of its own.
// Each move goes out counted, and the reader draws it at once as a pending
// edit. A step that a screen reader asked for is followed until the worker
// deals with it: when the worker puts the card somewhere else, the board says
// where the card is now.

type Props = { node: ComponentNode; path: string };

const t = copy.extensions.components.componentsBoard;
const words = copy.phone.panels;

/** How long a card is held before it lifts. */
const LIFT_MS = 350;
/** How often a card held at the board's edge scrolls it. */
const EDGE_SCROLL_MS = 16;

type Drag = { cardId: string; fromLaneId: string; over: { laneId: string; rawIndex: number } | null };

type BoardContextValue = {
  drag: Drag | null;
  /** The board has an `onMove`: without one, its cards stay where the panel puts them. */
  movable: boolean;
  /** The lanes are the groups of one list, rather than columns side by side. */
  list: boolean;
  /** The lanes as drawn: what a move is worked out against. */
  lanes: ComponentNode[];
  registerLane(id: string, view: Measurable | null): void;
  registerCard(id: string, view: Measurable | null): void;
  /** A held card lifts: the board measures where everything is. */
  lift(): void;
  /** A lifted card follows the finger; `grab` is where on the card the finger is. */
  dragTo(cardId: string, pageX: number, pageY: number, grab: { x: number; y: number; width: number }): void;
  /** The finger let go: a drag drops, and a lifted card that did not move is put down. */
  drop(): void;
  cancel(): void;
  send(move: BoardMove | null, follow: boolean): void;
};

const BoardContext = createContext<BoardContextValue | null>(null);

function useBoard(): BoardContextValue {
  const value = useContext(BoardContext);
  if (!value) throw new Error(t.outsideBoard);
  return value;
}

const measure = (view: Measurable): Promise<{ x: number; y: number; width: number; height: number }> =>
  new Promise((resolve) => view.measureInWindow((x, y, width, height) => resolve({ x, y, width, height })));

/** A Board: its lanes side by side, in a row that scrolls sideways. */
export function BoardView({ node, path }: Props) {
  const view = usePanelView();
  const { colors } = useTheme();
  const lanes = useMemo(() => lanesOf(node), [node]);
  const onMove = callbackOf(node.props.onMove);
  const list = node.props.layout === "list";
  const [drag, setDrag] = useState<Drag | null>(null);
  // A card that is held, from the moment it lifts: the board's own sideways
  // scroll is off until it is let go, so that the scroll cannot take the drag.
  const [lifted, setLifted] = useState(false);
  const scroller = useRef<ScrollView | null>(null);
  const frame = useRef<View | null>(null);
  const laneViews = useRef(new Map<string, Measurable>()).current;
  const cardViews = useRef(new Map<string, Measurable>()).current;
  const seq = useRef(0);
  // The board's sideways scroll, its width and its content's, kept as they change.
  const scroll = useRef({ x: 0, width: 0, content: 0 });
  // Where things were when the card lifted: the board's frame in the window,
  // and each lane in the row's own coordinates, so a sideways scroll moves none of them.
  const geometry = useRef<{ frameX: number; frameY: number; frameWidth: number; lanes: LaneGeometry[] } | null>(null);
  const finger = useRef<{ x: number; y: number } | null>(null);
  const floating = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const [floatCard, setFloatCard] = useState<{ id: string; width: number } | null>(null);
  const following = useRef<{ card: string; edit: number; lane: string; index: number } | null>(null);

  const say = useCallback((lanesNow: ComponentNode[], id: string, phrase: typeof t.moved) => {
    const at = locateCard(lanesNow, id);
    if (!at) return;
    const title = String(cardsOf(at.lane)[at.index]?.props.title ?? "");
    AccessibilityInfo.announceForAccessibility(phrase(title, String(at.lane.props.title ?? ""), at.index + 1, cardsOf(at.lane).length));
  }, []);

  // Once the worker dealt with a step, the card is where the worker put it.
  // When that is not where the step put it, the person hears where it is now.
  useEffect(() => {
    const move = following.current;
    if (!move || view.editPending(move.edit)) return;
    following.current = null;
    const at = locateCard(lanes, move.card);
    if (!at || (laneIdOf(at.lane) === move.lane && at.index === move.index)) return;
    say(lanes, move.card, t.isNowIn);
  });

  /** Where the finger would put the card now, in the row's own coordinates. */
  const target = useCallback(() => {
    const now = geometry.current;
    const at = finger.current;
    if (!now || !at) return null;
    return dropTarget(now.lanes, at.x - now.frameX + scroll.current.x, at.y);
  }, []);

  const retarget = useCallback(() => {
    const over = target();
    setDrag((now) =>
      now && (now.over?.laneId !== over?.laneId || now.over?.rawIndex !== over?.rawIndex) ? { ...now, over } : now,
    );
  }, [target]);

  // A card held at the board's edge scrolls it.
  useEffect(() => {
    if (!drag) return;
    const timer = setInterval(() => {
      const now = geometry.current;
      const at = finger.current;
      if (!now || !at) return;
      const direction = edgeScroll(at.x, now.frameX, now.frameX + now.frameWidth);
      if (direction === 0) return;
      const most = Math.max(0, scroll.current.content - scroll.current.width);
      const next = Math.max(0, Math.min(most, scroll.current.x + direction * EDGE_SCROLL_STEP));
      if (next === scroll.current.x) return;
      scroll.current.x = next;
      scroller.current?.scrollTo({ x: next, animated: false });
      retarget();
    }, EDGE_SCROLL_MS);
    return () => clearInterval(timer);
  }, [drag, retarget]);

  const send = useCallback(
    (move: BoardMove | null, follow: boolean) => {
      if (!move || !onMove || view.inert) return;
      const edit = ++seq.current;
      view.send(onMove, [move], edit);
      const moved = applyBoardMove(lanes, move);
      if (follow) {
        const landed = locateCard(moved, move.cardId);
        following.current = landed ? { card: move.cardId, edit, lane: laneIdOf(landed.lane), index: landed.index } : null;
      }
      say(moved, move.cardId, t.moved);
    },
    [lanes, onMove, say, view],
  );

  const endDrag = useCallback(() => {
    geometry.current = null;
    finger.current = null;
    setDrag(null);
    setFloatCard(null);
    setLifted(false);
    view.holdScroll(false);
  }, [view]);

  const value = useMemo<BoardContextValue>(
    () => ({
      drag,
      movable: onMove !== undefined,
      list,
      lanes,
      registerLane: (id, laneView) => {
        if (laneView) laneViews.set(id, laneView);
        else laneViews.delete(id);
      },
      registerCard: (id, cardView) => {
        if (cardView) cardViews.set(id, cardView);
        else cardViews.delete(id);
      },
      lift: () => {
        if (view.inert || !onMove) return;
        view.holdScroll(true);
        setLifted(true);
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
        const box = frame.current as unknown as Measurable | null;
        if (!box) return;
        void (async () => {
          const at = await measure(box);
          const measured: LaneGeometry[] = [];
          for (const lane of lanes) {
            const laneView = laneViews.get(laneIdOf(lane));
            if (!laneView) continue;
            const place = await measure(laneView);
            const middles: number[] = [];
            for (const card of cardsOf(lane)) {
              const cardView = cardViews.get(cardIdOf(card));
              if (!cardView) continue;
              const cardPlace = await measure(cardView);
              middles.push(cardPlace.y + cardPlace.height / 2);
            }
            measured.push({
              id: laneIdOf(lane),
              x: place.x - at.x + scroll.current.x,
              width: place.width,
              accepts: accepts(lane),
              cardMiddles: middles,
            });
          }
          geometry.current = { frameX: at.x, frameY: at.y, frameWidth: at.width, lanes: measured };
          if (finger.current) retarget();
        })();
      },
      dragTo: (cardId, pageX, pageY, grab) => {
        finger.current = { x: pageX, y: pageY };
        const now = geometry.current;
        if (now) floating.setValue({ x: pageX - now.frameX - grab.x, y: pageY - now.frameY - grab.y });
        if (!drag || drag.cardId !== cardId) {
          const from = locateCard(lanes, cardId);
          if (!from) return;
          setDrag({ cardId, fromLaneId: laneIdOf(from.lane), over: null });
          setFloatCard({ id: cardId, width: grab.width });
        }
        retarget();
      },
      drop: () => {
        if (drag && !view.inert) {
          const over = target();
          if (over) send(dropMove(lanes, drag.cardId, over), false);
        }
        endDrag();
      },
      cancel: endDrag,
      send,
    }),
    [drag, onMove, list, lanes, laneViews, cardViews, view, floating, retarget, target, send, endDrag],
  );

  if (list)
    return (
      <BoardContext.Provider value={value}>
        <View accessibilityLabel={String(node.props.label ?? "")} style={styles.groups}>
          <ColumnContext.Provider value={true}>
            {lanes.map((lane) => (
              <LaneGroup key={`lane:${laneIdOf(lane)}`} node={lane} path={`${path}/lane:${laneIdOf(lane)}`} />
            ))}
          </ColumnContext.Provider>
        </View>
      </BoardContext.Provider>
    );
  const floatNode = floatCard ? locateCard(lanes, floatCard.id) : null;
  const floatCardNode = floatNode ? cardsOf(floatNode.lane)[floatNode.index] : undefined;
  return (
    <BoardContext.Provider value={value}>
      <View ref={frame} collapsable={false} accessibilityLabel={String(node.props.label ?? "")}>
        <ScrollView
          ref={scroller}
          horizontal
          scrollEnabled={drag === null && !lifted}
          showsHorizontalScrollIndicator={false}
          onScroll={(event) => {
            scroll.current.x = event.nativeEvent.contentOffset.x;
          }}
          scrollEventThrottle={16}
          onLayout={(event) => {
            scroll.current.width = event.nativeEvent.layout.width;
          }}
          onContentSizeChange={(width) => {
            scroll.current.content = width;
          }}
          contentContainerStyle={styles.lanes}
        >
          <ColumnContext.Provider value={true}>
            {lanes.map((lane) => (
              <LaneView key={`lane:${laneIdOf(lane)}`} node={lane} path={`${path}/lane:${laneIdOf(lane)}`} />
            ))}
          </ColumnContext.Provider>
        </ScrollView>
        {floatCard && floatCardNode ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.floating,
              { width: floatCard.width, shadowColor: colors.cardShadowColor, transform: floating.getTranslateTransform() },
            ]}
          >
            <CardFace node={floatCardNode} path={`${path}/floating`} lifted />
          </Animated.View>
        ) : null}
      </View>
    </BoardContext.Provider>
  );
}

/**
 * A lane as a group of the board's list: its name and count, pressed to fold
 * it, over its cards as rows. A row is not dragged on the phone, where the
 * drag would fight the page's own scroll: holding it offers "Move to".
 */
function LaneGroup({ node, path }: Props) {
  const view = usePanelView();
  const { colors } = useTheme();
  const [open, setOpen] = useState(node.props.defaultOpen !== false);
  const cards = cardsOf(node);
  const title = String(node.props.title ?? "");
  const count = typeof node.props.count === "number" ? node.props.count : cards.length;
  return (
    <View>
      <Pressable
        accessibilityLabel={`${title}, ${count}`}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={styles.groupHead}
      >
        <Text style={[typography.meta, { color: colors.textPrimary, fontWeight: fontWeight.emphasis }]}>{title}</Text>
        <Text style={[typography.meta, { color: colors.textMuted, fontVariant: ["tabular-nums"] }]}>{count}</Text>
      </Pressable>
      {open
        ? cards.map((card) => (
            <BoardCardView
              key={`card:${cardIdOf(card)}`}
              icon={node.props.icon}
              node={card}
              path={`${path}/card:${cardIdOf(card)}`}
            />
          ))
        : null}
      {open
        ? laneFeetOf(node).map((foot, index) => (
            <View key={foot.key ?? `#${index}`} style={styles.foot}>
              {view.renderChildren(foot.children, `${path}/foot:${foot.key ?? index}`)}
            </View>
          ))
        : null}
    </View>
  );
}

function LaneView({ node, path }: Props) {
  const view = usePanelView();
  const board = useBoard();
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const id = laneIdOf(node);
  const cards = cardsOf(node);
  const feet = laneFeetOf(node);
  const open = accepts(node);
  const drag = board.drag;
  const over = drag && open && drag.over?.laneId === id ? drag.over.rawIndex : null;
  const items: ReactNode[] = cards.map((card) => (
    <BoardCardView key={`card:${cardIdOf(card)}`} node={card} path={`${path}/card:${cardIdOf(card)}`} />
  ));
  if (over !== null) {
    items.splice(Math.min(over, items.length), 0, <View key="drop" style={[styles.dropLine, { backgroundColor: colors.borderFocus }]} />);
  }
  const register = board.registerLane;
  const ref = useCallback((laneView: View | null) => register(id, laneView as unknown as Measurable | null), [register, id]);
  const title = String(node.props.title ?? "");
  const count = typeof node.props.count === "number" ? node.props.count : cards.length;
  return (
    <View
      ref={ref}
      collapsable={false}
      style={[
        styles.lane,
        { width: Math.min(width * 0.78, 300), backgroundColor: colors.bgHover },
        drag && !open ? styles.dimmed : null,
        over !== null ? { borderColor: colors.borderFocus } : null,
      ]}
    >
      <View accessibilityRole="header" accessibilityLabel={`${title}, ${count}`} style={styles.laneHead}>
        {typeof node.props.icon === "string" ? <PanelIcon name={node.props.icon} color={colors.textSubtle} size={iconSize.xs} /> : null}
        <Text numberOfLines={1} style={[typography.meta, styles.grow, { color: colors.textPrimary, fontWeight: fontWeight.emphasis }]}>
          {title}
        </Text>
        <Text style={[typography.meta, { color: colors.textMuted, fontVariant: ["tabular-nums"] }]}>{count}</Text>
      </View>
      <View style={styles.cards}>
        {items}
        {cards.length === 0 && typeof node.props.emptyText === "string" && node.props.emptyText ? (
          <Text style={[typography.meta, styles.emptyText, { color: colors.textMuted }]}>{node.props.emptyText}</Text>
        ) : null}
      </View>
      {feet.map((foot, index) => (
        <View key={foot.key ?? `#${index}`} style={styles.foot}>
          {view.renderChildren(foot.children, `${path}/foot:${foot.key ?? index}`)}
        </View>
      ))}
    </View>
  );
}

/** What a card shows: its title, the line under it, and its footer of marks and text. */
function CardFace({ node, path, lifted = false, row = false, icon }: Props & { lifted?: boolean; row?: boolean; icon?: unknown }) {
  const view = usePanelView();
  const { colors } = useTheme();
  const shown = withoutContextMenu(node);
  const description = typeof node.props.description === "string" && node.props.description ? node.props.description : null;
  if (row)
    return (
      <View style={[styles.row, node.props.selected === true ? { backgroundColor: colors.bgSelected } : null]}>
        {typeof icon === "string" ? <PanelIcon name={icon} color={colors.textSubtle} size={iconSize.sm} /> : null}
        <View style={styles.grow}>
          <Text numberOfLines={2} style={[typography.body, { color: colors.textPrimary }]}>
            {String(node.props.title ?? "")}
          </Text>
          {description ? (
            <Text numberOfLines={1} style={[typography.meta, { color: colors.textMuted }]}>
              {description}
            </Text>
          ) : null}
          {shown.length > 0 ? (
            <FooterContext.Provider value={true}>
              <View style={styles.footer}>{view.renderChildren(shown, `${path}/foot`)}</View>
            </FooterContext.Provider>
          ) : null}
        </View>
      </View>
    );
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: node.props.selected === true ? colors.bgSelected : colors.bgSurface, borderColor: colors.cardRing },
        lifted ? { borderColor: colors.borderStrong } : null,
      ]}
    >
      <Text style={[typography.body, { color: colors.textPrimary, fontWeight: fontWeight.medium }]}>{String(node.props.title ?? "")}</Text>
      {description ? <Text style={[typography.meta, { color: colors.textMuted }]}>{description}</Text> : null}
      {shown.length > 0 ? (
        <FooterContext.Provider value={true}>
          <View style={styles.footer}>{view.renderChildren(shown, `${path}/foot`)}</View>
        </FooterContext.Provider>
      ) : null}
    </View>
  );
}

const STEP_WORDS: Record<StepDirection, string> = {
  up: words.moveUp,
  down: words.moveDown,
  before: words.moveToLaneBefore,
  after: words.moveToLaneAfter,
};

function BoardCardView({ node, path, icon }: Props & { icon?: unknown }) {
  const view = usePanelView();
  const board = useBoard();
  const id = cardIdOf(node);
  const callback = callbackOf(node.props.onPress);
  const draggable = node.props.draggable === true && board.movable && !view.inert;
  const moves = draggable
    ? moveTargets(board.lanes, id).map((lane) => ({
        key: `move:${lane.id}`,
        label: t.moveTo(lane.title),
        choose: () => board.send(moveToEnd(board.lanes, id, lane.id), false),
      }))
    : [];
  const context = useContextMenu(node, false, moves);
  const register = board.registerCard;
  const ref = useCallback((cardView: View | null) => register(id, cardView as unknown as Measurable | null), [register, id]);

  const press = () => {
    if (!callback || view.inert) return;
    // A card moves, so its press grants no gesture, and takes back one still open.
    view.grantGesture(false);
    view.send(callback, []);
  };

  // One touch, from the finger going down to it coming up.
  const touch = useRef<{
    x: number;
    y: number;
    grab: { x: number; y: number; width: number };
    lifted: boolean;
    dragging: boolean;
    moved: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const width = useRef(0);
  const clear = () => {
    if (touch.current?.timer) clearTimeout(touch.current.timer);
    touch.current = null;
  };
  useEffect(() => clear, []);
  const holdable = draggable || context.offered;

  const steps = draggable ? availableSteps(board.lanes, id) : [];
  const actions: AccessibilityActionInfo[] = [
    ...(callback ? [{ name: "activate" }] : []),
    ...(context.offered ? [{ name: "longpress", label: context.label || words.choose }] : []),
    ...steps.map((step) => ({ name: `move-${step}`, label: STEP_WORDS[step] })),
  ];
  const dragging = board.drag?.cardId === id;
  const away = isAwayItem(node);
  return (
    <View
      ref={ref}
      collapsable={false}
      accessible
      accessibilityRole={callback ? "button" : undefined}
      accessibilityLabel={[node.props.title, node.props.description].filter((part) => typeof part === "string" && part).join(", ")}
      accessibilityState={{ selected: node.props.selected === true }}
      accessibilityActions={actions}
      onAccessibilityAction={(event) => {
        const name = event.nativeEvent.actionName;
        if (name === "activate") press();
        else if (name === "longpress") context.open();
        else if (name.startsWith("move-")) board.send(stepMove(board.lanes, id, name.slice(5) as StepDirection), true);
      }}
      onLayout={(event) => {
        width.current = event.nativeEvent.layout.width;
      }}
      onStartShouldSetResponder={() => callback !== undefined || holdable}
      onResponderGrant={(event: GestureResponderEvent) => {
        const { pageX, pageY, locationX, locationY } = event.nativeEvent;
        clear();
        touch.current = {
          x: pageX,
          y: pageY,
          grab: { x: locationX, y: locationY, width: width.current },
          lifted: false,
          dragging: false,
          moved: false,
          timer: holdable
            ? setTimeout(() => {
                const now = touch.current;
                if (!now || now.moved) return;
                now.lifted = true;
                if (draggable && !board.list) board.lift();
                else {
                  // A card that is not dragged opens its menu as soon as it is held.
                  clear();
                  context.open();
                }
              }, LIFT_MS)
            : null,
        };
      }}
      onResponderMove={(event: GestureResponderEvent) => {
        const now = touch.current;
        if (!now) return;
        const { pageX, pageY } = event.nativeEvent;
        const far = Math.hypot(pageX - now.x, pageY - now.y) > DRAG_SLOP;
        if (now.dragging || (now.lifted && far)) {
          now.dragging = true;
          board.dragTo(id, pageX, pageY, now.grab);
        } else if (!now.lifted && far) {
          now.moved = true;
          if (now.timer) clearTimeout(now.timer);
          now.timer = null;
        }
      }}
      onResponderRelease={() => {
        const now = touch.current;
        clear();
        if (!now) return;
        if (now.dragging) board.drop();
        else if (now.lifted) {
          board.cancel();
          context.open();
        } else if (!now.moved) press();
      }}
      onResponderTerminationRequest={() => !touch.current?.lifted}
      onResponderTerminate={() => {
        const now = touch.current;
        clear();
        if (now?.lifted) board.cancel();
      }}
      // A card of a merged door's server that is out of reach is drawn dimmed, and it takes no touch.
      pointerEvents={away ? "none" : "auto"}
      style={dragging ? styles.inFlight : away ? styles.away : null}
    >
      <CardFace node={node} path={path} row={board.list} icon={icon} />
      {context.sheet}
    </View>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  groups: { gap: space.lg },
  groupHead: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 44, paddingHorizontal: space.sm },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.md,
    minHeight: 44,
    paddingHorizontal: space.sm,
    paddingVertical: space.md,
    borderRadius: radius.overlay,
  },
  lanes: { flexDirection: "row", gap: space.lg, alignItems: "flex-start" },
  lane: {
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.overlay,
    borderWidth: 1,
    borderColor: "transparent",
  },
  dimmed: { opacity: 0.5 },
  laneHead: { flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space["2xs"], minHeight: 28 },
  cards: { gap: space.sm },
  emptyText: { paddingHorizontal: space["2xs"], paddingVertical: space.sm },
  foot: { gap: space.xs },
  dropLine: { height: 2, borderRadius: radius.chip },
  card: { gap: space["2xs"], padding: space.lg, borderRadius: radius.overlay, borderWidth: 1 },
  footer: { flexDirection: "row", alignItems: "center", gap: space.xs, marginTop: space["2xs"], minWidth: 0 },
  inFlight: { opacity: 0.35 },
  away: { opacity: 0.5 },
  floating: {
    position: "absolute",
    left: 0,
    top: 0,
    opacity: 0.95,
    shadowOpacity: 0.25,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
});
