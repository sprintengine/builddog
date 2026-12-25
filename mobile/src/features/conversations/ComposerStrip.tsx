import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { MoreIcon, iconSize } from "../../components/glyphs";
import { Popout, PopoutDivider } from "../../components/Popout";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { hitTargetMin, radius, raisedControl, space, touchSlop, typography, type Theme } from "../../theme/tokens";
import { layoutComposerStrip, type StripEntrySpec } from "./composerStripLogic";
import { copy } from "../../../../src/shared/copy";

/** The strip's small controls, drawn under the touch floor and padded out to it. */
export const STRIP_ITEM_HEIGHT = 32;
const OVERFLOW_WIDTH = STRIP_ITEM_HEIGHT;
const GAP = space.xs;
/** The measuring line opens nothing. */
const STILL = { open: false, onOpen: () => undefined };

/** One thing the strip can say. */
export type ComposerStripEntry = {
  id: string;
  /** Lower leaves the line first (STRIP_DROP_ORDER). */
  drop: number;
  /**
   * The item as drawn. A branch entry is handed its label, front-truncated to
   * fit; every other entry is drawn whole or not at all. An entry with a
   * `popout` is handed what opens it, and whether it is open.
   */
  render: (label: string, popout: { open: boolean; onOpen: () => void }) => ReactNode;
  /** What tapping the item opens, over the item, or over the "⋮" once the item has left the line. */
  popout?: (place: StripPopoutPlace) => ReactNode;
  /** The branch's full name: marks this entry as the one that may shrink. */
  branch?: string;
  /** What a screen reader hears of it in the "⋮"'s name once it has left the line. */
  overflowLabel: string;
  /** Its rows in the "⋮". `open` shows its own `popout` in their place, and `close` closes the "⋮". */
  overflow: (actions: { open: () => void; close: () => void }) => ReactNode;
};

type StripPopoutPlace = { anchor: () => View | null; onClose: () => void };

/** The "⋮", among the ids that can be open. */
const MORE = "⋮";
const MORE_WIDTH = 240;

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
  /** The entry whose pop-out is open, or the "⋮". */
  const [open, setOpen] = useState<string | null>(null);
  const items = useRef(new Map<string, View | null>());
  const more = useRef<View>(null);
  const popoutOf = (id: string) => ({ open: open === id, onOpen: () => setOpen(id) });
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
  const opened = entries.find((entry) => entry.id === open);
  // What was open has gone from the line: a switch turned in the "⋮" made room for everything.
  if (layout && open !== null && (open === MORE ? !layout.overflow : !opened)) setOpen(null);
  // Only the one that asks is closed, however late it asks.
  const close = (id: string) => () => setOpen((current) => (current === id ? null : current));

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
                {entry.render(entry.branch, STILL)}
              </View>
              <View onLayout={(event) => measure(`${entry.id}:chrome`, event.nativeEvent.layout.width)} style={styles.fixed}>
                {entry.render("", STILL)}
              </View>
            </View>
          ) : (
            <View key={entry.id} onLayout={(event) => measure(entry.id, event.nativeEvent.layout.width)} style={styles.fixed}>
              {entry.render(entry.overflowLabel, STILL)}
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
                <View
                  collapsable={false}
                  key={entry.id}
                  ref={(view) => void items.current.set(entry.id, view)}
                  style={entry.branch !== undefined ? styles.shrink : styles.fixed}
                >
                  {entry.render(
                    entry.branch !== undefined ? (layout.branchLabel ?? entry.branch) : entry.overflowLabel,
                    popoutOf(entry.id),
                  )}
                </View>
              ))}
            {layout.overflow ? (
              <Pressable
                accessibilityLabel={copy.phone.conversations.composerStrip.more(hidden.map((entry) => entry.overflowLabel).join(", "))}
                accessibilityRole="button"
                accessibilityState={{ expanded: open === MORE }}
                hitSlop={touchSlop(STRIP_ITEM_HEIGHT, OVERFLOW_WIDTH)}
                onPress={() => setOpen(MORE)}
                ref={more}
                style={({ pressed }) => [styles.more, pressed || open === MORE ? styles.pressed : null]}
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

      {opened?.popout?.({
        anchor: () => items.current.get(opened.id) ?? more.current,
        onClose: close(opened.id),
      })}
      {open === MORE && layout?.overflow ? (
        <Popout
          anchor={() => more.current}
          label={copy.phone.conversations.composerStrip.more2}
          onClose={close(MORE)}
          width={MORE_WIDTH}
        >
          {hidden.map((entry, index) => (
            <Fragment key={entry.id}>
              {index > 0 ? <PopoutDivider /> : null}
              {entry.overflow({ open: () => setOpen(entry.id), close: close(MORE) })}
            </Fragment>
          ))}
        </Popout>
      ) : null}
    </View>
  );
}

/** A line of the "⋮" that says something and does nothing. */
export function StripNote({ icon, label }: { icon: ReactNode; label: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessible accessibilityLabel={label} style={styles.note}>
      {icon}
      <Text style={styles.noteText}>{label}</Text>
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
    note: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.lg,
      minHeight: hitTargetMin,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
    },
    noteText: {
      ...typography.body,
      color: colors.textMuted,
      flexShrink: 1,
    },
    upright: { transform: [{ rotate: "90deg" }] },
    pressed: { backgroundColor: colors.controlFillPressed },
  });
};
