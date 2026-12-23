import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { CheckIcon, ChevronIcon, CliLogo, iconSize } from "../../components/glyphs";
import { useInPopout } from "../../components/Popout";
import { SearchField } from "../../components/SearchField";
import { Toggle } from "../../components/Toggle";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { monoFontFamily } from "../../theme/fonts";
import { fontWeight, radius, raisedControl, space, touchSlop, typography, type Theme } from "../../theme/tokens";
import {
  choosePickerRow,
  costliestEffort,
  effortLabel,
  effortStops,
  initialPickerFilter,
  pickerRowDetail,
  pickerRowSelected,
  visiblePickerRows,
  windowChoices,
  type EffortLevel,
  type PickerProvider,
  type PickerRow,
  type PickerSelection,
} from "./modelPickerLogic";
import { copy } from "../../../../src/shared/copy";

// The rail's chips and the window's segments, drawn under the touch floor and
// padded out to it with `touchSlop`.
const CHIP_HEIGHT = 32;
const SEGMENT_HEIGHT = 32;
const STOP_HEIGHT = 32;
/** The tile a row's CLI mark sits on; the window choice lines up past it. */
const TILE_SIZE = 28;

// What the model picker is made of (rules in modelPickerLogic.ts), drawn by New's
// pop-out (`ModelPickerPopout`) and by the sheet of an open chat and of an
// extension's panel (`ModelPickerSheet`). The host owns what is picked and what
// a pick does: New holds it until Start, and a chat sends it to the desktop.

const words = copy.phone.conversations.modelPickerSheet;

/** The effort ramp, for the picked CLI's levels; with none, it is not drawn. */
export type PickerEffort = {
  levels: readonly EffortLevel[];
  value: string | null;
  defaultLevel: string | null;
  onChange: (next: string | null) => void;
};

/** The model's faster speed; the host passes it only for a model that has one. */
export type PickerFast = { on: boolean; onChange: (on: boolean) => void };

/** What is listed: the provider switched to, or every provider's models that match the words typed. */
export function usePickerView(providers: readonly PickerProvider[], selection: PickerSelection) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<string | null>(() => initialPickerFilter(providers, selection));
  const { rows, searching } = visiblePickerRows(providers, { filter, query });
  return {
    query,
    setQuery,
    rows,
    searching,
    railed: providers.find((provider) => provider.cli === filter) ?? providers[0] ?? null,
    /** Goes to a provider, and leaves a search. */
    show: (cli: string | null) => {
      setFilter(cli);
      setQuery("");
    },
  };
}

/** The search, which reaches across every provider. */
export function PickerSearch({ title, value, onChange }: { title: string; value: string; onChange: (next: string) => void }) {
  return <SearchField accessibilityLabel={words.search(title)} onChangeText={onChange} placeholder={words.searchModels} value={value} />;
}

/** The provider rail as a row of chips, each a CLI's mark and name. */
export function ProviderChips({
  providers,
  value,
  onChange,
}: {
  providers: readonly PickerProvider[];
  value: string | null;
  onChange: (cli: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <ScrollView
      accessibilityLabel={words.provider}
      accessibilityRole="radiogroup"
      contentContainerStyle={styles.rail}
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
    >
      {providers.map((provider) => {
        const on = value === provider.cli;
        return (
          <Pressable
            accessibilityLabel={provider.label}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            hitSlop={touchSlop(CHIP_HEIGHT, CHIP_HEIGHT)}
            key={provider.cli}
            onPress={() => onChange(provider.cli)}
            style={({ pressed }) => [styles.chip, on ? styles.chipOn : null, pressed && !on ? styles.pressed : null]}
          >
            <CliLogo cli={provider.cli} size={iconSize.xs} />
            <Text numberOfLines={1} style={[styles.chipText, on ? styles.chipTextOn : null]}>
              {provider.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/**
 * The line over the list: who runs the provider on screen ("Z.AI · via Claude
 * Code"), or what the host has to say about it.
 */
export function ProviderLine({ provider, note }: { provider: PickerProvider; note?: string | null }) {
  const styles = useThemedStyles(createStyles);
  const inPopout = useInPopout();
  return (
    <Text style={[styles.providerLine, inPopout ? styles.providerLineInPopout : null]}>
      {note ? (
        <>
          {provider.label}
          <Text style={styles.providerNote}> · {note}</Text>
        </>
      ) : (
        provider.providerLabel
      )}
    </Text>
  );
}

/**
 * One row per model. A family that the catalog ships at more than one context
 * window offers the window under its row once it is picked ("Standard | 1M"),
 * as the desktop offers it beside the model.
 */
export function PickerRows({
  rows,
  searching,
  selection,
  locked = false,
  onSelect,
}: {
  rows: readonly PickerRow[];
  searching: boolean;
  selection: PickerSelection;
  /** The list is the record of what the chat runs, not a choice. */
  locked?: boolean;
  onSelect: (next: PickerSelection) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const marked = useMarkedRows();
  return (
    <View style={styles.list}>
      {rows.length === 0 ? (
        <Text style={styles.empty}>{searching ? words.noModelsMatch : words.noModelsHereYet}</Text>
      ) : (
        rows.map((row) => {
          const selected = pickerRowSelected(row, selection);
          const windows = selected ? windowChoices(row) : [];
          return (
            <View key={row.key}>
              <ModelRow
                locked={locked}
                onPress={() => onSelect(choosePickerRow(row, selection))}
                row={row}
                searching={searching}
                selected={selected}
              />
              {windows.length ? (
                <View
                  accessibilityLabel={words.contextWindow}
                  accessibilityRole="radiogroup"
                  style={[styles.windows, marked ? null : styles.windowsUnmarked]}
                >
                  <Text style={styles.windowsLabel}>{words.contextWindow}</Text>
                  <View style={styles.segments}>
                    {windows.map((variant) => {
                      const on = variant.id === selection.model;
                      return (
                        <Pressable
                          accessibilityLabel={words.contextWindow2(variant.label)}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: on, disabled: locked }}
                          disabled={locked}
                          hitSlop={touchSlop(SEGMENT_HEIGHT, SEGMENT_HEIGHT)}
                          key={variant.id}
                          onPress={() => onSelect({ cli: row.cli, model: variant.id })}
                          style={({ pressed }) => [styles.segment, on ? styles.segmentOn : null, pressed && !on ? styles.pressed : null]}
                        >
                          {on && marked ? <CheckIcon size={iconSize.xs} tone="textPrimary" /> : null}
                          <Text style={[styles.segmentText, on ? styles.segmentTextOn : null]}>{variant.label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}
            </View>
          );
        })
      )}
    </View>
  );
}

/** Whether each row wears its CLI's mark. In a pop-out the page is one CLI's, and its top has the mark. */
function useMarkedRows(): boolean {
  return !useInPopout();
}

/** The model's faster speed, and what it costs. A pop-out is short of room, so there the cost is drawn only while it is on. */
export function FastRow({ on, onChange }: PickerFast) {
  const styles = useThemedStyles(createStyles);
  const inPopout = useInPopout();
  const { fast, fastCosts } = copy.ui.cliModelPicker;
  if (inPopout)
    return (
      <View>
        <View style={[styles.kv, styles.kvInPopout, styles.fastInPopout]}>
          <Text style={styles.kvKey}>{fast}</Text>
          <Toggle hint={fastCosts} label={fast} onValueChange={onChange} value={on} />
        </View>
        {on ? <Text style={[styles.fastCosts, styles.fastCostsInPopout]}>{fastCosts}</Text> : null}
      </View>
    );
  return (
    <View style={styles.kv}>
      <View style={styles.rowText}>
        <Text style={styles.kvKey}>{fast}</Text>
        <Text style={styles.fastCosts}>{fastCosts}</Text>
      </View>
      <Toggle label={fast} onValueChange={onChange} value={on} />
    </View>
  );
}

/** The Access row: the preset, a tap away. */
export function AccessRow({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useThemedStyles(createStyles);
  const inPopout = useInPopout();
  return (
    <Pressable
      accessibilityLabel={words.access(label)}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.kv, inPopout ? styles.kvInPopout : null, pressed && inPopout ? styles.kvPressed : null]}
    >
      <Text style={styles.kvKey}>{words.access2}</Text>
      <Text style={styles.kvValue}>{label}</Text>
      <ChevronIcon direction="right" size={iconSize.sm} tone="textSubtle" />
    </Pressable>
  );
}

/**
 * One model. The chosen one has the soft fill and a tick, as every choice
 * has (`SheetOption`). The second line qualifies the name and
 * never restates it: the provider only while a search spans more than one,
 * and the raw id only where the name does not already spell it.
 */
function ModelRow({
  row,
  selected,
  searching,
  locked,
  onPress,
}: {
  row: PickerRow;
  selected: boolean;
  searching: boolean;
  locked: boolean;
  onPress: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const marked = useMarkedRows();
  const detail = pickerRowDetail(row, { spansProviders: searching && marked });
  return (
    <Pressable
      accessibilityLabel={[row.name, row.isNew ? "new" : null, detail || null, row.note ?? null].filter(Boolean).join(", ")}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled: locked }}
      disabled={locked}
      onPress={onPress}
      style={({ pressed }) => [styles.row, selected ? styles.rowOn : null, pressed && !selected && !locked ? styles.pressed : null]}
    >
      {/* On a tile of its own: a CLI's mark in its own colour clears its
          contrast floor on a surface, never on the chosen row's slab. */}
      {marked ? (
        <View style={styles.tile}>
          <CliLogo cli={row.cli} size={iconSize.sm} />
        </View>
      ) : null}
      <View style={styles.rowText}>
        <View style={styles.nameLine}>
          <Text
            numberOfLines={1}
            style={[styles.name, row.mono ? styles.mono : null, locked && !selected ? styles.off : null]}
          >
            {row.name}
          </Text>
          {/* A chip, not a hoist: the row stays where the catalog put it. */}
          {row.isNew ? (
            <View style={styles.newChip}>
              <Text style={styles.newChipText}>{words.new}</Text>
            </View>
          ) : null}
        </View>
        {detail ? (
          <Text numberOfLines={1} style={[styles.detail, styles.mono]}>
            {detail}
          </Text>
        ) : null}
      </View>
      {row.note ? <Text style={[styles.note]}>{row.note}</Text> : null}
      {selected ? <CheckIcon size={iconSize.sm} tone="textPrimary" /> : null}
    </Pressable>
  );
}

/**
 * How hard the model thinks, as the desktop draws it: a ramp, not a menu,
 * because each level costs more than the last and the position is the cost.
 * Auto leads it and fills nothing: no level is passed, and the CLI's own
 * default effort wins. The value is named over the track; the costliest level
 * wears the warn tone, and the CLI's own default a quiet "Default".
 */
export function EffortRamp({ levels, value, defaultLevel, onChange }: PickerEffort) {
  const inPopout = useInPopout();
  const styles = useThemedStyles(createStyles);
  const stops = effortStops(levels);
  const index = Math.max(
    0,
    stops.findIndex((stop) => stop.id === value),
  );
  const label = effortLabel(levels, value);
  const costly = value !== null && value === costliestEffort(levels);
  const step = (by: number) => {
    const next = stops[Math.min(stops.length - 1, Math.max(0, index + by))];
    if (next) onChange(next.id);
  };
  return (
    <View style={[styles.effort, inPopout ? styles.effortInPopout : null]}>
      <View style={styles.effortHead}>
        <Text style={styles.effortKey}>{words.reasoning}</Text>
        {value !== null && value === defaultLevel ? (
          <View style={styles.defaultChip}>
            <Text style={styles.defaultChipText}>{words.default}</Text>
          </View>
        ) : null}
        <Text style={[styles.effortValue, costly ? styles.warnInk : null]}>{label}</Text>
      </View>
      {/* One element to a screen reader, stepped with its adjust gestures;
          each stop is its own target to a finger. */}
      <View
        accessible
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        accessibilityLabel={words.reasoningEffort}
        accessibilityRole="adjustable"
        accessibilityValue={{ text: label }}
        onAccessibilityAction={(event) => step(event.nativeEvent.actionName === "increment" ? 1 : -1)}
        style={styles.track}
      >
        {stops.map((stop, at) => (
          <Pressable
            key={stop.id ?? "auto"}
            onPress={() => onChange(stop.id)}
            style={styles.stop}
          >
            <View
              style={[
                styles.bar,
                at > 0 && at <= index ? (costly ? styles.barWarn : styles.barOn) : null,
                at === index ? styles.barAt : null,
              ]}
            />
          </Pressable>
        ))}
      </View>
      {/* The pop-out is short of room, and the value is named over the track. */}
      {inPopout ? null : (
        <View style={styles.trackEnds}>
          <Text style={styles.trackEnd}>{stops[0]?.label}</Text>
          <Text style={styles.trackEnd}>{stops[stops.length - 1]?.label}</Text>
        </View>
      )}
    </View>
  );
}

const createStyles = (theme: Theme) => {
  const { colors, depth } = theme;
  return StyleSheet.create({
    rail: {
      gap: space.xs,
      paddingBottom: space["2xs"],
    },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      height: CHIP_HEIGHT,
      paddingHorizontal: space.md,
      ...raisedControl(theme),
      borderRadius: radius.chip,
    },
    chipOn: {
      backgroundColor: colors.bgSelected,
      borderColor: colors.borderStrong,
    },
    chipText: {
      ...typography.meta,
      color: colors.textMuted,
    },
    chipTextOn: {
      color: colors.textPrimary,
      fontWeight: fontWeight.medium,
    },
    pressed: {
      backgroundColor: colors.controlFillPressed,
    },
    providerLine: {
      ...typography.micro,
      color: colors.textMuted,
      paddingHorizontal: space.xs,
    },
    // In line with the names of the rows.
    providerLineInPopout: {
      paddingHorizontal: space.lg,
      paddingVertical: space["2xs"],
    },
    providerNote: {
      color: colors.textSubtle,
    },
    list: {
      gap: space["3xs"],
    },
    empty: {
      ...typography.meta,
      color: colors.textSubtle,
      paddingHorizontal: space.xs,
      paddingVertical: space.lg,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      minHeight: 48,
      borderRadius: radius.overlay,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
    },
    rowOn: {
      backgroundColor: colors.bgSelected,
    },
    tile: {
      width: TILE_SIZE,
      height: TILE_SIZE,
      ...raisedControl(theme),
      borderRadius: radius.chip,
      alignItems: "center",
      justifyContent: "center",
    },
    rowText: {
      flex: 1,
      minWidth: 0,
      gap: space["3xs"],
    },
    nameLine: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      minWidth: 0,
    },
    name: {
      ...typography.body,
      fontSize: 16,
      color: colors.textPrimary,
      flexShrink: 1,
    },
    mono: {
      fontFamily: monoFontFamily,
    },
    off: {
      color: colors.textMuted,
    },
    detail: {
      ...typography.micro,
      color: colors.textSubtle,
    },
    note: {
      ...typography.micro,
      color: colors.textMuted,
    },
    // The system pointing at something: accent ink on its soft ground, and
    // no hairline, which would make it read as a state.
    newChip: {
      paddingHorizontal: space.xs,
      paddingVertical: space["3xs"],
      borderRadius: radius.chip,
      backgroundColor: colors.accentPrimarySoft,
    },
    newChipText: {
      ...typography.micro,
      color: colors.accentPrimary,
    },
    windows: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      paddingLeft: space.lg + TILE_SIZE + space.md,
      paddingRight: space.lg,
      paddingTop: space.xs,
      paddingBottom: space.sm,
    },
    windowsUnmarked: {
      paddingLeft: space.lg,
    },
    windowsLabel: {
      ...typography.meta,
      color: colors.textSubtle,
    },
    segments: {
      flexDirection: "row",
      borderRadius: radius.chip,
      padding: space["3xs"],
      backgroundColor: colors.bgWell,
    },
    segment: {
      flexDirection: "row",
      alignItems: "center",
      gap: space["2xs"],
      height: SEGMENT_HEIGHT,
      paddingHorizontal: space.lg,
      borderRadius: radius.chip,
    },
    segmentOn: {
      backgroundColor: colors.thumbFill,
      boxShadow: depth.thumb,
    },
    segmentText: {
      ...typography.meta,
      color: colors.textMuted,
    },
    segmentTextOn: {
      color: colors.textPrimary,
      fontWeight: fontWeight.medium,
    },
    effort: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderSubtle,
      paddingHorizontal: space.xs,
      paddingTop: space.lg,
      gap: space["2xs"],
    },
    // The pop-out's foot has the line over it, and its own margins.
    effortInPopout: {
      borderTopWidth: 0,
      paddingHorizontal: space.sm,
      paddingTop: space.xs,
    },
    effortHead: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
    },
    effortKey: {
      ...typography.body,
      fontSize: 16,
      color: colors.textPrimary,
      flex: 1,
    },
    effortValue: {
      ...typography.body,
      fontWeight: fontWeight.medium,
      color: colors.textPrimary,
    },
    warnInk: {
      color: colors.toneWarn,
    },
    // A fact about the level, not a status: a hairline and subtle ink.
    defaultChip: {
      paddingHorizontal: space.xs,
      borderRadius: radius.chip,
      borderWidth: 1,
      borderColor: colors.borderDefault,
    },
    defaultChipText: {
      ...typography.micro,
      color: colors.textSubtle,
    },
    track: {
      flexDirection: "row",
      gap: space["2xs"],
    },
    stop: {
      flex: 1,
      height: STOP_HEIGHT,
      justifyContent: "center",
    },
    bar: {
      height: 6,
      borderRadius: radius.chip,
      backgroundColor: colors.bgActive,
    },
    barOn: {
      backgroundColor: colors.buttonBg,
    },
    barWarn: {
      backgroundColor: colors.toneWarn,
    },
    // The stop the ramp is set to stands a little taller than the rest.
    barAt: {
      height: 10,
    },
    trackEnds: {
      flexDirection: "row",
      justifyContent: "space-between",
    },
    trackEnd: {
      ...typography.micro,
      color: colors.textSubtle,
    },
    kv: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      minHeight: 48,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.borderSubtle,
      paddingHorizontal: space.xs,
      paddingVertical: space.lg,
    },
    kvInPopout: {
      minHeight: 46,
      borderTopWidth: 0,
      borderRadius: radius.overlay,
      paddingHorizontal: space.sm,
      paddingVertical: space.sm,
    },
    kvPressed: {
      backgroundColor: colors.bgHover,
    },
    kvKey: {
      ...typography.body,
      fontSize: 16,
      color: colors.textPrimary,
      flex: 1,
    },
    fastCosts: {
      ...typography.meta,
      color: colors.textMuted,
    },
    // The switch is as tall as the row already.
    fastInPopout: {
      paddingVertical: 0,
    },
    fastCostsInPopout: {
      paddingHorizontal: space.sm,
      paddingBottom: space.sm,
    },
    kvValue: {
      ...typography.body,
      color: colors.textMuted,
    },
  });
};
