import { useMemo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { BottomSheet } from "../../components/BottomSheet";
import { MoreIcon, iconSize } from "../../components/glyphs";
import { SheetOption } from "../../components/SheetOption";
import { useSheetHandoff } from "../../components/useSheetHandoff";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { radius, raisedControl, space, touchSlop, type Theme } from "../../theme/tokens";
import { layoutComposerStrip, type StripEntrySpec } from "./composerStripLogic";
import { copy } from "../../../../src/shared/copy";

/** The strip's small controls, drawn under the touch floor and padded out to it. */
export const STRIP_ITEM_HEIGHT = 32;
const OVERFLOW_WIDTH = STRIP_ITEM_HEIGHT;
const GAP = space.xs;

/** One thing the strip can say. */
export type ComposerStripEntry = {
  id: string;
  /** Lower leaves the line first (STRIP_DROP_ORDER). */
  drop: number;
  /**
   * The item as drawn. A branch entry is handed its label, front-truncated to
   * fit; every other entry is drawn whole or not at all.
   */
  render: (label: string) => ReactNode;
  /** The branch's full name: marks this entry as the one that may shrink. */
  branch?: string;
  /** What the "⋮" sheet calls it once it has left the line. */
  overflowLabel: string;
  overflowIcon?: ReactNode;
  /** What tapping it in the "⋮" sheet does; absent, the row is read-only. */
  onOverflowPress?: () => void;
};

/**
 * New chat's row of pills over the composer's box, which say where the chat
 * will run. Each is raised on its own, so it reads on the painting behind it,
 * and they stand where an open chat has its own pills.
 *
 * Always one line. Every item is measured at its natural width off screen;
 * `layoutComposerStrip` decides what stays, how far the branch shrinks from
 * the front, and what goes to the "⋮".
 */
export function ComposerStrip({ entries }: { entries: readonly ComposerStripEntry[] }) {
  const styles = useThemedStyles(createStyles);
  const [width, setWidth] = useState(0);
  const [measured, setMeasured] = useState<Record<string, number>>({});
  const [moreOpen, setMoreOpen] = useState(false);
  // What a row opens (a sheet, a popover) waits for this sheet to go.
  const handoff = useSheetHandoff();
  const measure = (key: string, value: number) =>
    setMeasured((current) => (Math.abs((current[key] ?? -1) - value) < 0.5 ? current : { ...current, [key]: value }));

  const specs = useMemo(() => {
    const out: StripEntrySpec[] = [];
    for (const entry of entries) {
      if (entry.branch !== undefined) {
        const whole = measured[`${entry.id}:whole`];
        const chrome = measured[`${entry.id}:chrome`];
        if (whole === undefined || chrome === undefined) return null;
        const chars = Math.max(1, entry.branch.length);
        out.push({
          kind: "branch",
          id: entry.id,
          text: entry.branch,
          charWidth: Math.max(0, whole - chrome) / chars,
          chromeWidth: chrome,
          drop: entry.drop,
        });
      } else {
        const itemWidth = measured[entry.id];
        if (itemWidth === undefined) return null;
        out.push({ kind: "item", id: entry.id, width: itemWidth, drop: entry.drop });
      }
    }
    return out;
  }, [entries, measured]);

  const layout =
    specs && width > 0
      ? layoutComposerStrip({
          width,
          gap: GAP,
          entries: specs,
          overflowWidth: OVERFLOW_WIDTH,
        })
      : null;
  const hidden = entries.filter((entry) => layout?.hidden.includes(entry.id));

  return (
    <View>
      {/* The measuring line: every item at its natural width, off the layout
          and out of sight, so the real line can be decided before it is drawn. */}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={styles.measure}
      >
        {entries.map((entry) =>
          entry.branch !== undefined ? (
            <View key={entry.id} style={styles.measureRow}>
              <View onLayout={(event) => measure(`${entry.id}:whole`, event.nativeEvent.layout.width)} style={styles.fixed}>
                {entry.render(entry.branch)}
              </View>
              <View onLayout={(event) => measure(`${entry.id}:chrome`, event.nativeEvent.layout.width)} style={styles.fixed}>
                {entry.render("")}
              </View>
            </View>
          ) : (
            <View key={entry.id} onLayout={(event) => measure(entry.id, event.nativeEvent.layout.width)} style={styles.fixed}>
              {entry.render(entry.overflowLabel)}
            </View>
          ),
        )}
      </View>

      <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={styles.line}>
        {layout ? (
          <>
            {entries
              .filter((entry) => layout.visible.includes(entry.id))
              .map((entry) => (
                <View key={entry.id} style={entry.branch !== undefined ? styles.shrink : styles.fixed}>
                  {entry.render(entry.branch !== undefined ? (layout.branchLabel ?? entry.branch) : entry.overflowLabel)}
                </View>
              ))}
            {layout.overflow ? (
              <Pressable
                accessibilityLabel={copy.phone.conversations.composerStrip.more(hidden.map((entry) => entry.overflowLabel).join(", "))}
                accessibilityRole="button"
                hitSlop={touchSlop(STRIP_ITEM_HEIGHT, OVERFLOW_WIDTH)}
                onPress={() => setMoreOpen(true)}
                style={({ pressed }) => [styles.more, pressed ? styles.pressed : null]}
              >
                {/* The house "more" mark stood on end: ⋮. */}
                <View style={styles.upright}>
                  <MoreIcon size={iconSize.xs} tone="textMuted" />
                </View>
              </Pressable>
            ) : null}
          </>
        ) : null}
      </View>

      <BottomSheet onClose={() => setMoreOpen(false)} onDismiss={handoff.onDismiss} title={copy.phone.conversations.composerStrip.more2} visible={moreOpen}>
        {hidden.map((entry) => (
          <SheetOption
            icon={entry.overflowIcon}
            key={entry.id}
            label={entry.overflowLabel}
            onPress={() => {
              setMoreOpen(false);
              const open = entry.onOverflowPress;
              if (open) handoff.after(open);
            }}
          />
        ))}
      </BottomSheet>
    </View>
  );
}

const createStyles = (theme: Theme) => {
  const { colors } = theme;
  return StyleSheet.create({
    // Wide enough that nothing in it wraps or truncates: it reports natural widths.
    measure: {
      position: "absolute",
      top: 0,
      left: 0,
      width: 10_000,
      flexDirection: "row",
      alignItems: "center",
      opacity: 0,
    },
    measureRow: { flexDirection: "row" },
    line: {
      flexDirection: "row",
      flexWrap: "nowrap",
      alignItems: "center",
      gap: GAP,
      minHeight: STRIP_ITEM_HEIGHT,
    },
    fixed: { flexShrink: 0 },
    // The branch alone may shrink; its label is already cut to fit.
    shrink: { flexShrink: 1, minWidth: 0 },
    more: {
      width: OVERFLOW_WIDTH,
      height: STRIP_ITEM_HEIGHT,
      ...raisedControl(theme),
      borderRadius: radius.chip,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    upright: { transform: [{ rotate: "90deg" }] },
    pressed: { backgroundColor: colors.controlFillPressed },
  });
};
