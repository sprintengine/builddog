import type { ReactElement, ReactNode } from "react";
import { Children, cloneElement, isValidElement, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { CheckIcon, ChevronIcon, CloseIcon, iconSize, LifecycleGlyph } from "../../components/glyphs";
import { MinimiseButton, MINIMISE_BUTTON_SIZE } from "../../components/MinimiseButton";
import { useTheme, useThemedStyles } from "../../theme/ThemeProvider";
import { radius, space, typography, type Theme } from "../../theme/tokens";
import { copy } from "../../../../src/shared/copy";
import { isTrayAlertRow, type ComposerTrayTone } from "./composerTrayLogic";
import { orderTrayNotices, resolveActiveTrayNoticeId, type TrayNoticeTone } from "../../../../src/shared/tray-notices";

// The tray tucked behind the composer's top edge, as the desktop's chat has
// it (composerTray.tsx there): everything the chat has to say about the next
// message in one surface tucked behind the field. Active warnings and errors
// share a single warning area at the top of the tray with a dropdown toggle to
// switch between them instead of stacking separate banners.
//
// The tray is drawn before the composer and runs its bottom edge under the
// composer's top, so the composer paints over the seam and the tray reads as
// something that slid out from under the field. No row, no tray.


/** The most letters that fit on a line or two beside an action. */
const BESIDE_MAX = 40;

/** How far the tray runs under the composer. */
const TUCK = space.lg;

type ComposerTrayRowProps = {
  tone?: ComposerTrayTone;
  /** A mark of the row's own in place of the tone's: a scheduled message's clock. */
  glyph?: ReactNode;
  actions?: ReactNode;
  /** Message rows (such as scheduled messages) stay outside the single warning area. */
  group?: boolean;
  onDismiss?: () => void;
  /** Internal slot populated by `ComposerTray` when multiple alerts share the warning area. */
  switcher?: ReactNode;
  /** Set by `ComposerTray` on its first row, which leaves room for the minimise button over it. */
  underMinimise?: boolean;
  children: ReactNode;
};

type AlertItem = {
  id: string;
  tone: TrayNoticeTone;
  element: ReactElement<ComposerTrayRowProps>;
};

function sameIdSet(a: ReadonlySet<string>, entries: readonly { id: string }[]): boolean {
  if (a.size !== entries.length) return false;
  for (const entry of entries) {
    if (!a.has(entry.id)) return false;
  }
  return true;
}

/** What a row says in words, for the minimised tray's one line; null for a row of controls. */
function rowWords(element: ReactElement<ComposerTrayRowProps>): string | null {
  return typeof element.props.children === "string" ? element.props.children : null;
}

/**
 * The tray tucked behind the composer. With `minimise`, it shrinks to one line
 * (how many rows it holds and the most urgent of them, ended by the round
 * button pointing up) and never opens again by itself (owner, 2026-12-03).
 */
export function ComposerTray({
  children,
  minimise,
}: {
  children: ReactNode;
  minimise?: { minimised: boolean; onChange: (minimised: boolean) => void };
}) {
  const styles = useThemedStyles(createStyles);
  const { alerts, others } = useMemo(() => {
    const collectedAlerts: AlertItem[] = [];
    const collectedOthers: ReactElement[] = [];
    Children.toArray(children).forEach((child, index) => {
      if (!isValidElement(child)) return;
      if (child.type === ComposerTrayRow) {
        const element = child as ReactElement<ComposerTrayRowProps>;
        if (isTrayAlertRow(element.props)) {
          collectedAlerts.push({
            id: element.key !== null ? String(element.key) : `alert-${index}`,
            tone: element.props.tone as TrayNoticeTone,
            element,
          });
          return;
        }
      }
      collectedOthers.push(child);
    });
    return { alerts: orderTrayNotices(collectedAlerts), others: collectedOthers };
  }, [children]);

  const [selection, setSelection] = useState<{
    selectedId: string | null;
    seenIds: ReadonlySet<string>;
  }>(() => ({ selectedId: null, seenIds: new Set() }));
  const [open, setOpen] = useState(false);

  const activeId = resolveActiveTrayNoticeId(alerts, selection.selectedId, selection.seenIds);
  const activeIndex = activeId ? alerts.findIndex((entry) => entry.id === activeId) : -1;
  const active = activeIndex >= 0 ? alerts[activeIndex] : null;
  const hasMultiple = alerts.length > 1;
  const dropdownOpen = open && hasMultiple;

  useLayoutEffect(() => {
    if (selection.selectedId === activeId && sameIdSet(selection.seenIds, alerts)) return;
    setSelection({
      selectedId: activeId,
      seenIds: new Set(alerts.map((entry) => entry.id)),
    });
  }, [activeId, alerts, selection.selectedId, selection.seenIds]);

  useEffect(() => {
    if (open && !hasMultiple) setOpen(false);
  }, [open, hasMultiple]);

  if (!active && others.length === 0) return null;

  if (minimise?.minimised) {
    const count = alerts.length + others.length;
    // The most urgent row, whichever notice was last picked open: errors first.
    const first = alerts[0];
    const urgent = first?.element ?? (others[0] as ReactElement<ComposerTrayRowProps>);
    const said = rowWords(urgent);
    return (
      <View style={styles.tray}>
        <ComposerTrayRow
          tone={first?.tone ?? urgent.props.tone ?? "neutral"}
          glyph={urgent.props.glyph}
          actions={
            <MinimiseButton
              direction="up"
              label={copy.phone.conversations.composerTray.show}
              onPress={() => minimise.onChange(false)}
            />
          }
        >
          <Text numberOfLines={1} style={styles.text}>
            {copy.phone.conversations.composerTray.thingsNeedYou(count, said)}
          </Text>
        </ComposerTrayRow>
      </View>
    );
  }

  const switcher =
    hasMultiple && active ? (
      <Pressable
        accessibilityLabel={copy.phone.conversations.composerTray.switchNotice(activeIndex + 1, alerts.length)}
        accessibilityRole="button"
        accessibilityState={{ expanded: dropdownOpen }}
        hitSlop={space.sm}
        onPress={() => setOpen((current) => !current)}
        style={({ pressed }) => [styles.switcher, pressed ? styles.pressed : null]}
      >
        <Text style={styles.switcherCount}>
          {activeIndex + 1}/{alerts.length}
        </Text>
        <ChevronIcon direction={dropdownOpen ? "up" : "down"} size={iconSize.xs} tone="textSubtle" />
      </Pressable>
    ) : undefined;

  return (
    <View style={styles.tray}>
      {minimise ? (
        <View style={styles.minimiseSlot}>
          <MinimiseButton
            direction="down"
            label={copy.phone.conversations.composerTray.minimise}
            onPress={() => minimise.onChange(true)}
          />
        </View>
      ) : null}
      {active ? (
        <View>
          {cloneElement(active.element, { switcher, underMinimise: !!minimise })}
          {dropdownOpen ? (
            <View accessibilityLabel={copy.phone.conversations.composerTray.activeNotices} style={styles.dropdown}>
              {alerts.map((entry) => {
                const selected = entry.id === active.id;
                return (
                  <Pressable
                    key={entry.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      setSelection((current) => ({ ...current, selectedId: entry.id }));
                      setOpen(false);
                    }}
                    style={({ pressed }) => [
                      styles.option,
                      selected ? styles.optionSelected : pressed ? styles.pressed : null,
                    ]}
                  >
                    <View style={styles.glyph}>
                      {entry.element.props.glyph ? (
                        entry.element.props.glyph
                      ) : (
                        <LifecycleGlyph
                          live={false}
                          size={iconSize.sm}
                          state={entry.tone === "error" ? "failed" : "needs_input"}
                        />
                      )}
                    </View>
                    {typeof entry.element.props.children === "string" ? (
                      <Text style={[styles.text, selected ? styles.optionTextSelected : null]}>
                        {entry.element.props.children}
                      </Text>
                    ) : (
                      <View style={styles.body}>{entry.element.props.children}</View>
                    )}
                    {selected ? <CheckIcon size={iconSize.xs} tone="textSubtle" /> : null}
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>
      ) : null}
      {others.map((row, index) => (
        <View key={row.key ?? index} style={active || index > 0 ? styles.divided : undefined}>
          {minimise && !active && index === 0 && row.type === ComposerTrayRow
            ? cloneElement(row as ReactElement<ComposerTrayRowProps>, { underMinimise: true })
            : row}
        </View>
      ))}
    </View>
  );
}

/**
 * One notice: its glyph, its sentence (wrapping when long; the sentence is the
 * notice, never shortened), and its actions on the right, with an optional ×
 * after them.
 */
export function ComposerTrayRow({
  tone = "neutral",
  glyph,
  actions,
  onDismiss,
  switcher,
  underMinimise = false,
  children,
}: ComposerTrayRowProps) {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  // A sentence too long for one line beside its action takes the row's whole
  // width, with the action under it: beside it, it wrapped into a thin column.
  const long = typeof children === "string" && children.length > BESIDE_MAX && !!actions;
  const under = long ? (
    <>
      {actions}
      {switcher}
    </>
  ) : null;
  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityRole={tone === "error" ? "alert" : undefined}
      style={[
        styles.row,
        underMinimise ? styles.rowUnderMinimise : null,
        tone === "warn" ? styles.warn : tone === "error" ? styles.error : null,
      ]}
    >
      <View style={styles.glyph}>
        {glyph ? (
          glyph
        ) : tone === "neutral" ? (
          <NoteGlyph color={colors.textSubtle} size={iconSize.sm} />
        ) : (
          <LifecycleGlyph live={false} size={iconSize.sm} state={tone === "error" ? "failed" : "needs_input"} />
        )}
      </View>
      {typeof children === "string" ? (
        <View style={styles.body}>
          <Text style={styles.words}>{children}</Text>
          {under ? <View style={styles.under}>{under}</View> : null}
        </View>
      ) : (
        <View style={styles.body}>{children}</View>
      )}
      {(!under && (actions || switcher)) || onDismiss ? (
        <View style={styles.actions}>
          {under ? null : actions}
          {under ? null : switcher}
          {onDismiss ? (
            <Pressable
              accessibilityLabel={copy.phone.conversations.composerTray.dismiss}
              accessibilityRole="button"
              hitSlop={space.sm}
              onPress={onDismiss}
              style={({ pressed }) => [styles.dismiss, pressed ? styles.pressed : null]}
            >
              <CloseIcon size={iconSize.xs} tone="textSubtle" />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** A row's text action ("Compact"): a word in the accent, not a button slab. */
export function ComposerTrayAction({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      hitSlop={space.sm}
      onPress={onPress}
      style={({ pressed }) => [styles.action, pressed ? styles.pressed : null]}
    >
      <Text style={[styles.actionText, disabled ? styles.actionOff : null]}>{label}</Text>
    </Pressable>
  );
}

/** The note mark: an "i" in a ring, for a row that informs rather than warns. */
function NoteGlyph({ color, size }: { color: string; size: number }) {
  return (
    <Svg height={size} viewBox="0 0 16 16" width={size}>
      <Circle cx={8} cy={8} fill="none" r={6.25} stroke={color} strokeWidth={1.4} />
      <Path d="M8 7.25v4" stroke={color} strokeLinecap="round" strokeWidth={1.4} />
      <Circle cx={8} cy={5} fill={color} r={0.9} />
    </Svg>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    tray: {
      marginHorizontal: space.md,
      marginBottom: -TUCK,
      paddingBottom: TUCK,
      overflow: "hidden",
      borderTopLeftRadius: radius.overlay,
      borderTopRightRadius: radius.overlay,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: colors.cardRing,
      backgroundColor: colors.bgSurface,
    },
    minimiseSlot: { position: "absolute", top: space["2xs"], right: space["2xs"], zIndex: 1 },
    divided: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderSubtle,
    },
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: space.sm,
      paddingLeft: space.lg,
      paddingRight: space.md,
      paddingVertical: space.sm,
    },
    // In the row, not the tray, so that the row's tone reaches the tray's edge.
    rowUnderMinimise: { paddingRight: MINIMISE_BUTTON_SIZE + space.sm },
    warn: { backgroundColor: colors.toneWarnSoft },
    error: { backgroundColor: colors.toneErrorSoft },
    glyph: { height: 20, justifyContent: "center" },
    text: { ...typography.meta, color: colors.textDefault, flex: 1, minWidth: 0 },
    words: { ...typography.meta, color: colors.textDefault },
    under: { flexDirection: "row", alignItems: "center", gap: space.md, paddingTop: space.xs, marginLeft: -space["2xs"] },
    body: { flex: 1, minWidth: 0 },
    actions: { flexDirection: "row", alignItems: "center", gap: space.sm, flexShrink: 0, minHeight: 20 },
    action: { paddingHorizontal: space["2xs"], borderRadius: radius.control },
    actionText: { ...typography.meta, color: colors.accentPrimary },
    actionOff: { color: colors.textDisabled },
    switcher: {
      flexDirection: "row",
      alignItems: "center",
      gap: space["2xs"],
      paddingHorizontal: space.xs,
      paddingVertical: space["3xs"],
      borderRadius: radius.control,
    },
    switcherCount: { ...typography.meta, color: colors.textSubtle, fontVariant: ["tabular-nums"] },
    dropdown: {
      backgroundColor: colors.bgSurface,
      paddingVertical: space.xs,
    },
    option: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
    },
    optionSelected: { backgroundColor: colors.bgSelected },
    optionTextSelected: { color: colors.textPrimary },
    dismiss: { padding: space["3xs"], borderRadius: radius.control },
    pressed: { backgroundColor: colors.bgHover },
  });
