import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  Dimensions,
  Easing,
  Keyboard,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { KeyboardRoom, useFootInset } from "./KeyboardRoom";
import { dragsDown, sheetGoes, sheetOffset } from "./dragAwayLogic";
import { motionDurations, useReducedMotion } from "./motion";
import { useThemedStyles } from "../theme/ThemeProvider";
import { space, typography, withAlpha, type Theme } from "../theme/tokens";
import { copy } from "../../../src/shared/copy";

const InSheet = createContext(false);

/** Whether this is drawn straight on a sheet, whose rows line their words up with its title. */
export const useInSheet = () => useContext(InSheet);

/** How far a sheet's row reaches out past the sheet's own margin, for its fill. */
export const SHEET_ROW_REACH = space.lg;

/** Less than this below the fold is not a row: the last one shows, and needs no fade. */
const MORE_SLACK = space["3xl"];

interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  /** Sheet heading, read to the screen reader as the dialog's name. */
  title: string;
  /** A close affordance the scrim already provides; this labels the dialog. */
  closeLabel?: string;
  /** iOS: the sheet has finished sliding away (see `useSheetHandoff`). */
  onDismiss?: () => void;
  /**
   * A sheet on a page past its first: the system back goes back a page, while
   * a tap outside still closes the sheet. Absent, both close it.
   */
  onBack?: () => void;
  children: ReactNode;
}

/**
 * One bottom sheet for the whole app: a scrim over the canvas and a rounded panel
 * on the bottom edge that takes the home-indicator inset. Extracted from the
 * near-identical Modal the desktop picker shipped, so the filter sheet, project
 * picker, and create forms all read and animate the same.
 *
 * The body scrolls inside the sheet so a tall control set (nine view options) can
 * never push its actions off-screen. The sheet rides up over the keyboard, so a
 * field in it (the model picker's search) is never typed into blind. Opening
 * one puts away the keyboard of whatever it opened over (the composer's), which
 * otherwise stayed up and covered half the sheet; a field inside the sheet
 * brings it back when tapped.
 *
 * The scrim fades where it is while the panel springs up over it, and the two
 * leave the same way. The panel's top edge can be pulled down to put it away.
 * What it held stays drawn while it leaves, whatever the caller has already
 * cleared, so a sheet about one chat never goes blank on its way out.
 */
export function BottomSheet({ visible, onClose, title, closeLabel, onDismiss, onBack, children }: BottomSheetProps) {
  const styles = useThemedStyles(createStyles);
  const reducedMotion = useReducedMotion();
  const footInset = useFootInset();
  // Up until the panel has gone, which is later than `visible`.
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  const [offset] = useState(() => new Animated.Value(Dimensions.get("window").height));
  const height = useRef(0);
  // The scrim's fade is measured against the panel's height, so it is drawn again once that is known.
  const [, redraw] = useState(0);
  const wanted = useRef(visible);
  wanted.current = visible;

  // Whether rows wait below the fold: they fade there, since a list cut between
  // two rows reads as one that has ended.
  const scrolled = useRef({ content: 0, room: 0, at: 0 });
  const [more, setMore] = useState(false);
  const measure = (seen: Partial<typeof scrolled.current>) => {
    const { content, room, at } = Object.assign(scrolled.current, seen);
    setMore(room > 0 && content - room - at > MORE_SLACK);
  };

  const settle = useCallback(() => {
    if (reducedMotion) offset.setValue(0);
    else
      Animated.spring(offset, {
        toValue: 0,
        damping: 30,
        stiffness: 320,
        mass: 0.9,
        overshootClamping: true,
        useNativeDriver: true,
      }).start();
  }, [offset, reducedMotion]);

  useEffect(() => {
    if (visible) {
      Keyboard.dismiss();
      if (height.current > 0) settle();
      return;
    }
    const gone = () => {
      height.current = 0;
      // Opened again, the body is a new one at its top, and says no offset until it scrolls.
      scrolled.current = { content: 0, room: 0, at: 0 };
      setMore(false);
      setMounted(false);
    };
    if (reducedMotion || height.current === 0) {
      gone();
      return;
    }
    const leaving = Animated.timing(offset, {
      toValue: height.current,
      duration: motionDurations.base,
      easing: Easing.in(Easing.quad),
      useNativeDriver: true,
    });
    leaving.start(({ finished }) => {
      if (finished) gone();
    });
    return () => leaving.stop();
  }, [offset, reducedMotion, settle, visible]);

  const close = useRef(onClose);
  close.current = onClose;
  const drag = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, { dx, dy }) => dragsDown(dx, dy),
        onPanResponderMove: (_event, { dy }) => offset.setValue(sheetOffset(dy)),
        onPanResponderRelease: (_event, { dy, vy }) => {
          if (!sheetGoes(dy, vy, height.current)) return settle();
          close.current();
          // A sheet that may not close now (it is saving) comes back up.
          setTimeout(() => {
            if (wanted.current) settle();
          }, 50);
        },
        onPanResponderTerminate: settle,
      }),
    [offset, settle],
  );

  const held = useRef({ title, children });
  if (visible) held.current = { title, children };
  const shown = held.current;
  const scrim = offset.interpolate({
    inputRange: [0, Math.max(height.current, 1)],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });

  return (
    <Modal
      animationType="none"
      onDismiss={onDismiss}
      onRequestClose={onBack ?? onClose}
      statusBarTranslucent
      transparent
      visible={mounted}
    >
      <Animated.View style={[styles.scrim, { opacity: scrim }]}>
        <Pressable
          accessibilityLabel={closeLabel ?? copy.phone.components.bottomSheet.close(shown.title)}
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      <KeyboardRoom ownWindow pointerEvents="box-none" style={styles.keyboard}>
        <Animated.View
          accessibilityViewIsModal
          onLayout={({ nativeEvent }) => {
            const first = height.current === 0;
            height.current = nativeEvent.layout.height;
            if (!first || !wanted.current) return;
            // Off the foot of the screen by its own height, now that it is known.
            offset.setValue(height.current);
            settle();
            redraw((count) => count + 1);
          }}
          pointerEvents={visible ? "auto" : "none"}
          style={[styles.sheet, { paddingBottom: footInset + space.xl, transform: [{ translateY: offset }] }]}
        >
          <View {...drag.panHandlers} style={styles.grip}>
            <View style={styles.handle} />
            <Text accessibilityRole="header" style={styles.title}>
              {shown.title}
            </Text>
          </View>
          <View style={styles.bodyRoom}>
            <ScrollView
              contentContainerStyle={styles.body}
              keyboardShouldPersistTaps="handled"
              onContentSizeChange={(_width, content) => measure({ content })}
              onLayout={({ nativeEvent }) => measure({ room: nativeEvent.layout.height })}
              onScroll={({ nativeEvent }) => measure({ at: nativeEvent.contentOffset.y })}
              scrollEventThrottle={32}
              style={styles.bodyScroll}
            >
              <InSheet.Provider value>{shown.children}</InSheet.Provider>
            </ScrollView>
            {more ? <View pointerEvents="none" style={styles.more} /> : null}
          </View>
        </Animated.View>
      </KeyboardRoom>
    </Modal>
  );
}

const createStyles = ({ colors, depth }: Theme) =>
  StyleSheet.create({
    scrim: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: colors.overlayScrim,
    },
    // The sheet's column: the whole screen, passing touches through to the
    // scrim, with the sheet at its foot.
    keyboard: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: "flex-end",
    },
    sheet: {
      maxHeight: "88%",
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: colors.cardRing,
      backgroundColor: colors.bgSurfaceRaised,
      boxShadow: depth.sheet,
      paddingHorizontal: space["2xl"],
    },
    // The panel's own padding is part of what can be pulled.
    grip: {
      marginHorizontal: -space["2xl"],
      paddingHorizontal: space["2xl"],
      paddingTop: space.sm,
    },
    handle: {
      alignSelf: "center",
      marginBottom: space.sm,
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.bgSelected,
    },
    title: {
      ...typography.title,
      letterSpacing: -0.3,
      color: colors.textPrimary,
      paddingBottom: space.lg,
    },
    bodyRoom: {
      flexShrink: 1,
    },
    more: {
      position: "absolute",
      left: -SHEET_ROW_REACH,
      right: -SHEET_ROW_REACH,
      bottom: 0,
      height: space["4xl"],
      experimental_backgroundImage: `linear-gradient(${withAlpha(colors.bgSurfaceRaised, 0)}, ${colors.bgSurfaceRaised})`,
    },
    bodyScroll: {
      flexGrow: 0,
      marginHorizontal: -SHEET_ROW_REACH,
    },
    body: {
      gap: space.sm,
      paddingHorizontal: SHEET_ROW_REACH,
      paddingBottom: space.sm,
    },
  });
