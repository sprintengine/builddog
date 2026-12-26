import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CloseIcon, iconSize, StatusShape, type StatusShapeTone } from "./glyphs";
import { useKeyboardCover } from "./KeyboardRoom";
import { dragsAcross, toastGoes } from "./dragAwayLogic";
import { motionDurations, useReducedMotion } from "./motion";
import { toastArrives, toastLeaves } from "./toastQueue";
import { useThemedStyles } from "../theme/ThemeProvider";
import { radius, space, touchSlop, typography, type Theme, fontWeight } from "../theme/tokens";
import { copy } from "../../../src/shared/copy";

export type ToastTone = "neutral" | "success" | "warn" | "error";

export interface ToastInput {
  title: string;
  /** The one muted line under the title. Optional — many toasts are a title. */
  message?: string;
  tone?: ToastTone;
  /** Tapping the toast goes somewhere: the thread that finished. */
  onPress?: () => void;
  /**
   * One thing to do about what the toast says, as a button beside its text:
   * Undo, after a settle or a snooze. Pressing it dismisses the toast.
   */
  action?: { label: string; onPress: () => void };
  /**
   * How long it stays, in ms, when the tone's default is wrong for it. `false`
   * keeps it until it is dismissed — for the rare toast that asks a question
   * and cannot be answered anywhere else.
   */
  autoDismissMs?: number | false;
}

interface ToastMessage extends ToastInput {
  id: number;
}

export interface ToastApi {
  /** `show("Committed.", "success")` for a bare line, or an object for the card. */
  show: (input: string | ToastInput, tone?: ToastTone) => void;
  dismiss: () => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/**
 * How long each tone stays before it clears itself, in ms (desktop, 2026-09-28).
 *
 * Every tone leaves now; warn and error used to stay until dismissed. They
 * stay twice as long as an acknowledgement, because they are the ones worth
 * reading, and a press holds any toast for as long as it is being read.
 */
const TOAST_AUTO_DISMISS_MS: Record<ToastTone, number> = {
  neutral: 5_000,
  success: 5_000,
  warn: 10_000,
  error: 10_000,
};

/** How far a toast rises as it arrives. */
const RISE = 24;

/**
 * One transient-feedback surface for the whole app: the studio's `Toast` — a
 * glass card with a tone shape, a bold title, a muted line and a dismiss —
 * pinned above the tab bar and read out as it arrives. Pressing and holding
 * the card holds its clock; letting go starts the full time again, so a toast
 * being read is never pulled out from under a thumb. A swipe to either side
 * puts it away.
 *
 * One with something to press keeps its place, and the next one waits for it
 * (`toastQueue.ts`).
 *
 * It is the near half of notices. The far half is the bell, which
 * holds the same events after the toast has gone. Neither is a store: both are
 * derived from the thread state the phone already holds.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  // Above the keyboard while it is up, or the toast would be drawn behind it.
  const keyboardCover = useKeyboardCover();
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const idRef = useRef(0);
  const message = toasts[0];

  const show = useCallback((input: string | ToastInput, tone: ToastTone = "neutral") => {
    idRef.current += 1;
    const next: ToastMessage =
      typeof input === "string"
        ? { id: idRef.current, title: input, tone }
        : { ...input, tone: input.tone ?? tone, id: idRef.current };
    setToasts((current) => toastArrives(current, next));
  }, []);
  const leave = useCallback((id: number) => setToasts((current) => toastLeaves(current, id)), []);
  const dismiss = useCallback(() => setToasts((current) => current.slice(1)), []);

  const api = useMemo<ToastApi>(() => ({ show, dismiss }), [dismiss, show]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {message ? (
        <View pointerEvents="box-none" style={[styles.host, { bottom: (keyboardCover || insets.bottom) + space["4xl"] }]}>
          <ToastCard key={message.id} message={message} onGone={leave} />
        </View>
      ) : null}
    </ToastContext.Provider>
  );
}

function ToastCard({ message, onGone }: { message: ToastMessage; onGone: (id: number) => void }) {
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  // 0 away, 1 in place; and how far a thumb has pushed it sideways.
  const [here] = useState(() => new Animated.Value(0));
  const [across] = useState(() => new Animated.Value(0));
  const width = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopClock = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const go = useCallback(
    (side: -1 | 0 | 1 = 0, speed = 0) => {
      stopClock();
      const gone = () => onGone(message.id);
      if (reducedMotion) return gone();
      const duration = Math.abs(speed) > 1 ? motionDurations.fast : motionDurations.base;
      const easing = Easing.in(Easing.quad);
      const leaving = side
        ? Animated.timing(across, { toValue: side * (width.current + space["4xl"]), duration, easing, useNativeDriver: true })
        : Animated.timing(here, { toValue: 0, duration, easing, useNativeDriver: true });
      // Held again before it had gone, it stays (`finished` is false).
      leaving.start(({ finished }) => {
        if (finished) gone();
      });
    },
    [across, here, message.id, onGone, reducedMotion, stopClock],
  );
  // The whole time again, from now: as it arrives, and each time a held toast is let go.
  const startClock = useCallback(() => {
    stopClock();
    const stays = message.autoDismissMs ?? TOAST_AUTO_DISMISS_MS[message.tone ?? "neutral"];
    if (stays !== false) timer.current = setTimeout(() => go(), stays);
  }, [go, message, stopClock]);
  // A thumb on the card stops the clock, and stops a leave already under way.
  const hold = useCallback(() => {
    stopClock();
    here.stopAnimation();
    here.setValue(1);
  }, [here, stopClock]);

  const spoken = [message.title, message.message].filter(Boolean).join(". ");
  useEffect(() => {
    // A live region is Android's alone. An error is said over whatever is being read; the rest waits its turn.
    AccessibilityInfo.announceForAccessibilityWithOptions(spoken, { queue: message.tone !== "error" });
  }, [message.tone, spoken]);
  useEffect(() => {
    if (reducedMotion) here.setValue(1);
    else
      Animated.timing(here, {
        toValue: 1,
        duration: motionDurations.base,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    startClock();
    return stopClock;
  }, [here, reducedMotion, startClock, stopClock]);

  const swipe = useMemo(
    () =>
      PanResponder.create({
        // In the capture phase, since the card's own press already holds the touch.
        onMoveShouldSetPanResponderCapture: (_event, { dx, dy }) => dragsAcross(dx, dy),
        onPanResponderGrant: hold,
        onPanResponderMove: (_event, { dx }) => across.setValue(dx),
        onPanResponderRelease: (_event, { dx, vx }) => {
          const side = toastGoes(dx, vx, width.current);
          if (side) return go(side, vx);
          Animated.spring(across, { toValue: 0, overshootClamping: true, useNativeDriver: true }).start();
          startClock();
        },
        onPanResponderTerminate: () => {
          across.setValue(0);
          startClock();
        },
      }),
    [across, go, hold, startClock],
  );

  return (
    <Animated.View
      {...swipe.panHandlers}
      onLayout={({ nativeEvent }) => {
        width.current = nativeEvent.layout.width;
      }}
      style={{
        opacity: here,
        transform: [
          { translateY: here.interpolate({ inputRange: [0, 1], outputRange: [RISE, 0] }) },
          { translateX: across },
        ],
      }}
    >
      <Pressable
        accessibilityLabel={spoken}
        accessibilityRole={message.onPress ? "button" : "alert"}
        // Never disabled, even with nowhere to go: a toast that only says
        // something still has to hold its clock while it is pressed.
        onPress={
          message.onPress
            ? () => {
                message.onPress?.();
                go();
              }
            : undefined
        }
        onPressIn={hold}
        onPressOut={startClock}
        style={styles.toast}
      >
        <View style={styles.shape}>
          <StatusShape size={iconSize.sm} tone={SHAPE_TONE[message.tone ?? "neutral"]} />
        </View>
        <View style={styles.text}>
          <Text style={styles.title}>{message.title}</Text>
          {message.message ? <Text style={styles.line}>{message.message}</Text> : null}
        </View>
        {message.action ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={space.sm}
            onPress={() => {
              message.action?.onPress();
              go();
            }}
            style={({ pressed }) => [styles.action, pressed ? styles.actionPressed : null]}
          >
            <Text style={styles.actionText}>{message.action.label}</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityLabel={copy.phone.components.toast.dismiss}
          accessibilityRole="button"
          hitSlop={touchSlop(CLOSE_BOX, CLOSE_BOX)}
          onPress={() => go()}
          style={styles.close}
        >
          <CloseIcon size={iconSize.sm} tone="textSubtle" />
        </Pressable>
      </Pressable>
    </Animated.View>
  );
}

/** The dismiss mark's drawn box; its touch area pads out to the floor. */
const CLOSE_BOX = 32;

const SHAPE_TONE: Record<ToastTone, StatusShapeTone> = {
  neutral: "neutral",
  success: "good",
  warn: "warn",
  error: "danger",
};

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) {
    // A no-op keeps a caller outside the provider (e.g. a test renderer) safe.
    return { show: () => undefined, dismiss: () => undefined };
  }
  return api;
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    host: {
      position: "absolute",
      left: space.xl,
      right: space.xl,
    },
    // The studio's glass card. It floats over content, so like the popover it
    // keeps a shadow in both themes — the ring alone cannot lift it off a list.
    // The top edge is lit, the desktop's inset highlight: a card held up to
    // the light rather than a box drawn on the page. It is an inset shadow, so
    // it sits inside the ring and the card keeps its outline on a light list.
    toast: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: space.md,
      borderRadius: radius.overlay,
      borderWidth: 1,
      borderColor: colors.cardRing,
      backgroundColor: colors.bgSurfaceRaised,
      paddingHorizontal: space.lg,
      paddingVertical: space.lg,
      boxShadow: theme.depth.toast,
    },
    // Centres the 16pt shape on the title's 21pt first line.
    shape: {
      paddingTop: space["3xs"],
    },
    text: {
      flex: 1,
      minWidth: 0,
      gap: space["3xs"],
    },
    title: {
      ...typography.body,
      fontWeight: fontWeight.emphasis,
      color: colors.textPrimary,
    },
    line: {
      ...typography.meta,
      color: colors.textMuted,
    },
    action: {
      minHeight: 32,
      paddingHorizontal: space.sm,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.control,
    },
    actionPressed: {
      opacity: 0.6,
    },
    // The one thing to do about it, in the title's ink: green is the brand's,
    // not an action's.
    actionText: {
      ...typography.body,
      fontWeight: fontWeight.emphasis,
      color: colors.textPrimary,
      textDecorationLine: "underline",
    },
    close: {
      width: CLOSE_BOX,
      height: CLOSE_BOX,
      alignItems: "center",
      justifyContent: "center",
    },
  });
};
