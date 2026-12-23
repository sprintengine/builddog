import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Animated,
  BackHandler,
  Easing,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useNavigation } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { copy } from "../../../src/shared/copy";
import { useTheme, useThemedStyles } from "../theme/ThemeProvider";
import { fontWeight, radius, space, typography, type Theme } from "../theme/tokens";
import { ChevronIcon, iconSize } from "./glyphs";
import { useKeyboardCover } from "./KeyboardRoom";
import { motionDurations, useReducedMotion } from "./motion";
import { placePopout, popoutParts, type PopoutPlacement, type PopoutRect } from "./popoutPlacement";

// The small pop-out over a button. It is drawn inside the screen's own window
// and never in a `Modal`: a modal is a window of its own, which takes the focus
// from the message box on Android and closes the keyboard on both platforms.
// The screen gives it a place to be drawn, over everything else, with
// `PopoutHost`.

/** How far the pop-out rises as it opens. */
const RISE = 8;
/** How far a page comes from the side that it slides in from. */
const SLIDE = 56;

type Host = {
  root: RefObject<View | null>;
  /** The host's size, or null before its first layout. */
  size: { width: number; height: number } | null;
  show: (node: ReactNode) => void;
};

const HostContext = createContext<Host | null>(null);
const InPopout = createContext(false);

/** Whether this is drawn in a pop-out, where a row is quieter than in a sheet. */
export function useInPopout(): boolean {
  return useContext(InPopout);
}

/** The screen that a `Popout` is drawn over: the root view of everything the screen draws. */
export function PopoutHost({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const root = useRef<View>(null);
  const [node, show] = useState<ReactNode>(null);
  const [size, setSize] = useState<Host["size"]>(null);
  const host = useMemo(() => ({ root, size, show }), [size]);
  return (
    <HostContext.Provider value={host}>
      {/* Both views stay in the native tree (`collapsable`). Without that, Android would move the message box to
          another parent when the pop-out opens, and the box would lose the focus. */}
      <View
        collapsable={false}
        onLayout={({ nativeEvent: { layout } }) =>
          setSize((current) =>
            current?.width === layout.width && current.height === layout.height
              ? current
              : { width: layout.width, height: layout.height },
          )
        }
        ref={root}
        style={[hostStyles.fill, style]}
      >
        <View collapsable={false} importantForAccessibility={node ? "no-hide-descendants" : "auto"} style={hostStyles.fill}>
          {children}
        </View>
        {node}
      </View>
    </HostContext.Provider>
  );
}

const hostStyles = StyleSheet.create({ fill: { flex: 1 } });

/**
 * A raised panel just above the button that opened it (`popoutPlacement.ts`),
 * open for as long as it is mounted. Its rows scroll between a `head` and a
 * `foot` that stay put. A tap outside closes it and does nothing else, and so
 * does the system back, which goes back a page first where there is one
 * (`onBack`).
 *
 * A page that is deeper than the one before it (`depth`) slides in from the
 * right, and one that is less deep from the left, while the height eases from
 * the one to the other.
 *
 * The keyboard, the words and the cursor are left as they were. A field inside
 * the pop-out does take the focus, and the message box gets it back when the
 * field's page goes (`page`).
 */
export function Popout({
  label,
  anchor,
  align = "left",
  width,
  page = null,
  depth = 0,
  onClose,
  onBack,
  head,
  headHasField = false,
  foot,
  children,
}: {
  /** What a screen reader calls it. It is not drawn. */
  label: string;
  /** The button it stands over. */
  anchor: () => View | null;
  align?: "left" | "right";
  width: number;
  /** Names the page on screen, where it has more than one. */
  page?: string | null;
  /** How many pages in this one is. */
  depth?: number;
  onClose: () => void;
  onBack?: () => void;
  head?: ReactNode;
  /** The head has a field, so it never joins the scroll: the move would take the focus as the keyboard opens. */
  headHasField?: boolean;
  foot?: ReactNode;
  children: ReactNode;
}) {
  const host = useContext(HostContext);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const [placement, setPlacement] = useState<PopoutPlacement | null>(null);
  // Drawn again when the keyboard comes or goes, since the button then moves.
  useKeyboardCover();

  // Measured after every render, against the host: the button moves with the keyboard, and as the box over it grows.
  useLayoutEffect(() => {
    const button = anchor();
    const root = host?.root.current;
    const screen = host?.size;
    if (!button || !root || !screen) return;
    root.measureInWindow((rootX, rootY) => {
      button.measureInWindow((x, y, buttonWidth, height) => {
        const rect: PopoutRect = { x: x - rootX, y: y - rootY, width: buttonWidth, height };
        const next = placePopout({ button: rect, screen, insets, align, width });
        setPlacement((current) => (current && samePlace(current, next) ? current : next));
      });
    });
  });

  const back = onBack ?? onClose;
  const show = host?.show;
  useLayoutEffect(() => {
    show?.(
      placement ? (
        <Panel
          depth={depth}
          foot={foot}
          head={head}
          headHasField={headHasField}
          label={label}
          onBack={back}
          onClose={onClose}
          page={page}
          placement={placement}
        >
          {children}
        </Panel>
      ) : null,
    );
  });
  useLayoutEffect(() => () => show?.(null), [show]);

  // A field in the pop-out hands the focus back to the box that had it. Its own page still stands when this runs.
  const [focusedBefore] = useState(() => TextInput.State.currentlyFocusedInput());
  useLayoutEffect(
    () => () => {
      const focused = TextInput.State.currentlyFocusedInput();
      if (focusedBefore && focused && focused !== focusedBefore) focusedBefore.focus();
    },
    [focusedBefore, page],
  );

  const backNow = useRef(back);
  useEffect(() => {
    backNow.current = back;
  });
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      backNow.current();
      return true;
    });
    return () => subscription.remove();
  }, []);
  // The swipe back on iOS would leave the screen, and its draft, from under the pop-out.
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: false });
    return () => navigation.setOptions({ gestureEnabled: true });
  }, [navigation]);

  return null;
}

function samePlace(a: PopoutPlacement, b: PopoutPlacement): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) < 0.5;
  return near(a.left, b.left) && near(a.bottom, b.bottom) && near(a.width, b.width) && near(a.maxHeight, b.maxHeight);
}

function Panel({
  label,
  placement,
  page,
  depth,
  onClose,
  onBack,
  head,
  headHasField = false,
  foot,
  children,
}: {
  label: string;
  placement: PopoutPlacement;
  page: string | null;
  depth: number;
  onClose: () => void;
  onBack: () => void;
  head?: ReactNode;
  headHasField?: boolean;
  foot?: ReactNode;
  children: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const [entered] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reducedMotion) {
      entered.setValue(1);
      return;
    }
    const opening = Animated.timing(entered, {
      toValue: 1,
      duration: motionDurations.base,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    opening.start();
    return () => opening.stop();
  }, [entered, reducedMotion]);

  // The panel is as tall as its page, and is given a height only while it eases from one page's to the next.
  const [height] = useState(() => new Animated.Value(0));
  const [turn, setTurn] = useState({ page, depth, from: 0, easing: false });
  if (turn.page !== page || turn.depth !== depth) {
    const from = reducedMotion || turn.page === page ? 0 : Math.sign(depth - turn.depth);
    setTurn({ page, depth, from, easing: from !== 0 });
  }
  const measured = (to: number) => {
    if (!turn.easing) return height.setValue(to);
    Animated.timing(height, {
      toValue: to,
      duration: motionDurations.base,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start(({ finished }) => {
      if (finished) setTurn((current) => ({ ...current, easing: false }));
    });
  };

  const parts = popoutParts(placement.maxHeight);
  const headStays = parts.headStays || headHasField;
  const { footStays } = parts;
  const top = head ? <View style={styles.head}>{head}</View> : null;
  const end = foot ? <View style={styles.foot}>{foot}</View> : null;
  const { maxHeight, ...at } = placement;
  return (
    <InPopout.Provider value={true}>
      <View accessibilityViewIsModal onAccessibilityEscape={onBack} style={StyleSheet.absoluteFill}>
        {/* It takes the whole tap, so that nothing under it is pressed. It is not in a scroll view, so the keyboard stays. */}
        <Pressable
          accessibilityLabel={copy.phone.components.bottomSheet.close(label)}
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <Animated.View
          style={[
            styles.panel,
            at,
            { maxHeight },
            {
              opacity: entered,
              transform: [{ translateY: entered.interpolate({ inputRange: [0, 1], outputRange: [RISE, 0] }) }],
            },
          ]}
        >
          <Animated.View style={[styles.clip, turn.easing ? { height } : null]}>
            {/* A new page starts at its top. */}
            <Page from={turn.from} key={page} maxHeight={maxHeight - 2} onHeight={measured}>
              {headStays ? top : null}
              <ScrollView
                alwaysBounceVertical={false}
                contentContainerStyle={styles.rows}
                keyboardShouldPersistTaps="always"
                style={styles.scroll}
              >
                {headStays ? null : top}
                {children}
                {footStays ? null : end}
              </ScrollView>
              {footStays ? end : null}
            </Page>
          </Animated.View>
        </Animated.View>
      </View>
    </InPopout.Provider>
  );
}

/** One page of the pop-out, which slides in once: from the right (1), from the left (-1), or not at all (0). */
function Page({
  from,
  maxHeight,
  onHeight,
  children,
}: {
  from: number;
  maxHeight: number;
  onHeight: (height: number) => void;
  children: ReactNode;
}) {
  const [side] = useState(from);
  const [arrived] = useState(() => new Animated.Value(from === 0 ? 1 : 0));
  useEffect(() => {
    if (side === 0) return;
    const sliding = Animated.timing(arrived, {
      toValue: 1,
      duration: motionDurations.base,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    sliding.start();
    return () => sliding.stop();
  }, [arrived, side]);
  return (
    <Animated.View
      onLayout={({ nativeEvent }) => onHeight(nativeEvent.layout.height)}
      style={{
        maxHeight,
        opacity: arrived,
        transform: [{ translateX: arrived.interpolate({ inputRange: [0, 1], outputRange: [side * SLIDE, 0] }) }],
      }}
    >
      {children}
    </Animated.View>
  );
}

/** The top of a page that has one before it: its name, its mark where it has one, and the way back. */
export function PopoutBack({
  label,
  icon,
  readAs = copy.phone.components.popout.backFrom(label),
  onPress,
}: {
  label: string;
  icon?: ReactNode;
  readAs?: string;
  onPress: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityLabel={readAs}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.back, pressed ? styles.backPressed : null]}
    >
      <ChevronIcon direction="left" size={iconSize.sm} tone="textMuted" />
      {icon}
      <Text numberOfLines={1} style={styles.backText}>
        {label}
      </Text>
    </Pressable>
  );
}

/** The line between two groups of rows. */
export function PopoutDivider() {
  const styles = useThemedStyles(createStyles);
  return <View style={styles.divider} />;
}

/**
 * The switch at the top of a pop-out, between desktops or between providers: a
 * well with the chosen one raised on it. Its segments share the width, and
 * scroll sideways when there are too many for it.
 */
export function PopoutSwitch<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string; icon: ReactNode }[];
  /** Null while none is chosen, as under a search that reaches past them all. */
  value: T | null;
  onChange: (next: T) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  return (
    <View style={styles.well}>
      <ScrollView
        accessibilityLabel={label}
        accessibilityRole="radiogroup"
        alwaysBounceHorizontal={false}
        contentContainerStyle={styles.segments}
        horizontal
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
      >
        {options.map((option) => {
          const on = option.value === value;
          return (
            <Pressable
              accessibilityLabel={option.label}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              key={option.value}
              onPress={() => onChange(option.value)}
              style={({ pressed }) => [
                styles.segment,
                on ? styles.segmentOn : null,
                pressed && !on ? { backgroundColor: colors.bgHover } : null,
              ]}
            >
              {option.icon}
              <Text numberOfLines={1} style={[styles.segmentText, on ? styles.segmentTextOn : null]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const createStyles = ({ colors, depth }: Theme) =>
  StyleSheet.create({
    panel: {
      position: "absolute",
      borderRadius: radius.shell,
      borderWidth: 1,
      borderColor: colors.cardRing,
      backgroundColor: colors.bgSurfaceRaised,
      boxShadow: depth.toast,
    },
    // The rows are cut at the rounded corners here, so that the panel's shadow is not. It is shorter by the two hairlines.
    clip: {
      borderRadius: radius.shell - 1,
      overflow: "hidden",
    },
    head: {
      gap: space.sm,
      padding: space.sm,
      paddingBottom: space["3xs"],
    },
    scroll: {
      flexGrow: 0,
      flexShrink: 1,
    },
    rows: {
      padding: space.xs,
    },
    foot: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderDefault,
      padding: space.xs,
    },
    back: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      minHeight: 44,
      paddingHorizontal: space.sm,
      borderRadius: radius.overlay,
    },
    backPressed: {
      backgroundColor: colors.bgHover,
    },
    backText: {
      ...typography.body,
      fontWeight: fontWeight.medium,
      color: colors.textPrimary,
      flexShrink: 1,
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      marginHorizontal: space.lg,
      marginVertical: space.xs,
      backgroundColor: colors.borderDefault,
    },
    well: {
      padding: space["3xs"],
      borderRadius: radius.overlay,
      backgroundColor: colors.bgWell,
    },
    segments: {
      flexGrow: 1,
    },
    segment: {
      flexGrow: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: space.xs,
      minHeight: 44,
      paddingHorizontal: space.lg,
      borderRadius: radius.overlay - space["3xs"],
    },
    segmentOn: {
      backgroundColor: colors.thumbFill,
      boxShadow: depth.thumb,
    },
    segmentText: {
      ...typography.meta,
      fontWeight: fontWeight.medium,
      color: colors.textMuted,
    },
    segmentTextOn: {
      color: colors.textPrimary,
    },
  });
