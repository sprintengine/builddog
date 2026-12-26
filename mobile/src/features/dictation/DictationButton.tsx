import { useEffect, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";

import { haptics } from "../../components/haptics";
import { WorkingMark } from "../../components/WorkingMark";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { radius, raisedControl, space, typography, type Theme } from "../../theme/tokens";
import { elapsedClock, METER_BARS } from "./machineDictationLogic";
import type { DictationMeter } from "./useMachineDictation";
import type { DictationState } from "./useDictation";
import { copy } from "../../../../src/shared/copy";

/** A microphone on the 16 grid, in the app's line weight. */
function MicGlyph({ color, size }: { color: string; size: number }) {
  return (
    <Svg height={size} viewBox="0 0 16 16" width={size}>
      <Rect fill="none" height={8} rx={2.5} stroke={color} strokeWidth={1.4} width={5} x={5.5} y={1.75} />
      <Path
        d="M3.25 7.5a4.75 4.75 0 0 0 9.5 0M8 12.25v2"
        fill="none"
        stroke={color}
        strokeLinecap="round"
        strokeWidth={1.4}
      />
    </Svg>
  );
}

/** A turning arrow on the 16 grid: the recording that was not written out goes again. */
function RetryGlyph({ color, size }: { color: string; size: number }) {
  return (
    <Svg height={size} viewBox="0 0 16 16" width={size}>
      <Path
        d="M12.75 8a4.75 4.75 0 1 1-1.4-3.36M12.25 2.25v2.6h-2.6"
        fill="none"
        stroke={color}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.4}
      />
    </Svg>
  );
}

/** The height of a bar at rest, as a share of the tallest, so the meter never vanishes in a pause. */
const REST = 0.18;
const BAR_HEIGHT = 14;
const BAR_WIDTH = 2;

/**
 * The voice's level and how long it has recorded, inside the microphone while
 * it records for a desktop: a bar for each of the latest levels, newest on the
 * right, and the clock. It reads the recorder itself, so the screen around it
 * is not drawn again as the voice moves.
 */
function RecordingMeter({ meter, color }: { meter: DictationMeter; color: string }) {
  const styles = useThemedStyles(createStyles);
  const levels = useSyncExternalStore(meter.subscribe, meter.levels);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const bars = Array.from({ length: METER_BARS }, (_, index) => levels[levels.length - METER_BARS + index] ?? 0);
  return (
    <View style={styles.meter}>
      <View style={styles.bars}>
        {bars.map((level, index) => (
          <View key={index} style={[styles.bar, { backgroundColor: color, height: Math.max(REST, level) * BAR_HEIGHT }]} />
        ))}
      </View>
      <Text style={[styles.clock, { color }]}>{elapsedClock(now - meter.startedAt)}</Text>
    </View>
  );
}

/**
 * The composer's microphone: raised at rest, like the + beside it, and
 * filled in the accent while it listens, so the one live microphone on the
 * screen reads at a glance. Recording for a desktop, it widens to hold the
 * voice's level and the clock. While the desktop writes the recording out, it
 * holds the working mark. A recording that the desktop did not write out
 * turns it into a turning arrow, which a tap sends again.
 */
export function DictationButton({
  state,
  onPress,
  disabled,
  meter,
  retry,
}: {
  state: DictationState;
  onPress: () => void;
  disabled?: boolean;
  meter?: DictationMeter | null;
  retry?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const working = state === "transcribing";
  const live = state === "starting" || state === "listening";
  const recording = live && !!meter;
  const words = copy.phone.dictation.dictationButton;
  const label = working
    ? words.writingOut
    : recording
      ? words.recordingFor(elapsedClock(Date.now() - meter!.startedAt))
      : live
        ? words.stopDictating
        : retry
          ? words.tryAgain
          : words.dictate;
  const hint = working
    ? undefined
    : live
      ? words.stopsListeningAndKeepsWhat
      : retry
        ? words.sendsTheRecordingAgain
        : words.dictateInsteadOfTyping;
  return (
    <Pressable
      accessibilityHint={hint}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled || working, busy: state === "starting" || working }}
      disabled={disabled || working}
      hitSlop={space.xs}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.button,
        live ? styles.live : null,
        recording ? styles.wide : null,
        pressed ? styles.pressed : null,
        disabled ? styles.disabled : null,
      ]}
    >
      {working ? (
        <WorkingMark label={words.writingOut} size={14} />
      ) : recording ? (
        <RecordingMeter color={colors.textOnAccent} meter={meter!} />
      ) : retry && !live ? (
        <RetryGlyph color={colors.toneError} size={16} />
      ) : (
        <MicGlyph color={live ? colors.textOnAccent : colors.textDefault} size={16} />
      )}
    </Pressable>
  );
}

const createStyles = (theme: Theme) => {
  const { colors, depth } = theme;
  return StyleSheet.create({
    button: {
      minWidth: 32,
      height: 32,
      ...raisedControl(theme),
      borderRadius: radius.chip,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    live: {
      backgroundColor: colors.accentFill,
      borderColor: colors.accentFill,
      boxShadow: depth.primary,
    },
    wide: {
      paddingHorizontal: space.sm,
    },
    pressed: {
      opacity: 0.8,
    },
    disabled: {
      opacity: 0.4,
    },
    meter: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
    },
    bars: {
      flexDirection: "row",
      alignItems: "center",
      gap: space["3xs"],
      height: BAR_HEIGHT,
    },
    bar: {
      width: BAR_WIDTH,
      borderRadius: radius.chip,
    },
    clock: {
      ...typography.micro,
      fontVariant: ["tabular-nums"],
    },
  });
};
