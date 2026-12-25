import { useEffect, useRef } from "react";
import { Animated, Easing } from "react-native";
import { Circle, G, Path } from "react-native-svg";

import { useTheme } from "../../theme/ThemeProvider";
import { GlyphFrame, iconSize, useReducedMotion, type GlyphProps } from "./Glyph";
import { LIFECYCLE_TONE, type LifecycleState } from "./lifecycleTone";

// Port of src/renderer/src/components/ui/LifecycleGlyph.tsx,
// shape for shape. Shapes and rendering only — the state set, labels, and the
// token each state inks from live in ./lifecycleTone, where a `node --test`
// contrast check can reach them without loading react-native-svg.

const SPIN_DURATION_MS = 900;

interface LifecycleGlyphProps extends GlyphProps {
  state: LifecycleState;
  /** Animate the in-progress gauge. Set false to freeze it (not a live run). */
  live?: boolean;
  /** The ink to draw in, in place of the state's own tone. */
  color?: string;
}

export function LifecycleGlyph({ state, live = true, size = iconSize.sm, label, color }: LifecycleGlyphProps) {
  const { colors } = useTheme();
  const spinning = state === "in_progress" && live;

  const glyph = (
    <GlyphFrame viewBox="0 0 16 16" color={color ?? colors[LIFECYCLE_TONE[state]]} size={size} label={label}>
      <LifecycleShapes state={state} knockout={colors.bgApp} />
    </GlyphFrame>
  );

  return spinning ? <SpinningGlyph size={size}>{glyph}</SpinningGlyph> : glyph;
}

// The gauge is the only animated state, and only when genuinely live — the
// app's whole "alive right now" motion budget, spent once.
function SpinningGlyph({ size, children }: { size: number; children: React.ReactNode }) {
  const reducedMotion = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reducedMotion) return;

    progress.setValue(0);
    const spin = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: SPIN_DURATION_MS,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    spin.start();
    return () => spin.stop();
  }, [progress, reducedMotion]);

  const rotate = progress.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });

  return (
    <Animated.View style={{ width: size, height: size, transform: [{ rotate }] }}>{children}</Animated.View>
  );
}

/**
 * `knockout` is the theme's `bgApp`: the `done` disc is filled with the state's
 * tone and the check is cut *out* of it, so the tick reads in every theme
 * (near-black on bright green in Dark, near-white on deep green in Light).
 */
function LifecycleShapes({ state, knockout }: { state: LifecycleState; knockout: string }) {
  if (state === "done") {
    return (
      <G>
        <Circle cx="8" cy="8" r="5.25" fill="currentColor" />
        <Path
          d="M5.5 8.2l1.7 1.7 3.4-3.9"
          stroke={knockout}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </G>
    );
  }

  if (state === "in_progress") {
    return (
      <G>
        <Circle cx="8" cy="8" r="5" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.22" />
        <Path d="M8 3a5 5 0 0 1 5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </G>
    );
  }

  return (
    <G>
      <Circle
        cx="8"
        cy="8"
        r="5"
        stroke="currentColor"
        strokeWidth={state === "ready" ? 1.5 : 1.4}
        strokeDasharray={state === "idea" ? [2.2, 2.2] : undefined}
      />
      {state === "needs_input" ? (
        <>
          <Path d="M8 5.3v3.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <Circle cx="8" cy="10.7" r="0.9" fill="currentColor" />
        </>
      ) : null}
      {state === "paused" ? (
        <>
          <Path d="M6.5 5.9v4.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <Path d="M9.5 5.9v4.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </>
      ) : null}
      {state === "archived" || state === "canceled" ? (
        <Path d="M4.7 11.3l6.6-6.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      ) : null}
      {state === "failed" ? (
        <Path d="M6 6l4 4M10 6l-4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      ) : null}
    </G>
  );
}
