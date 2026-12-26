import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { SHEET_ROW_REACH } from "../../components/BottomSheet";
import { CheckIcon, ChevronIcon, CliLogo, iconSize } from "../../components/glyphs";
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
/** The tile a row's CLI mark sits on, as a `SheetOption`'s; the window choice lines up past it. */
const TILE_SIZE = 32;

// What the model picker is made of (rules in modelPickerLogic.ts), drawn by
// `ModelPickerSheet` for New, an open chat and an extension's panel. The host owns what is picked and what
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
    /** Has a provider's page under the search, for when it is cleared. */
    turnTo: setFilter,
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

/** The provider rail as a row of chips, each a CLI's mark and name, after the host's own chip where it has one. */
export function ProviderChips({
  providers,
  value,
  onChange,
  lead,
}: {
  providers: readonly PickerProvider[];
  value: string | null;
  onChange: (cli: string) => void;
  /** A page of the host's own, before the providers': New's recent setups. */
  lead?: { label: string; icon: ReactNode; on: boolean; onPress: () => void } | null;
}) {
  const styles = useThemedStyles(createStyles);
  const chip = (key: string, label: string, icon: ReactNode, on: boolean, onPress: () => void) => (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      hitSlop={touchSlop(CHIP_HEIGHT, CHIP_HEIGHT)}
      key={key}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, on ? styles.chipOn : null, pressed && !on ? styles.pressed : null]}
    >
      {icon}
      <Text numberOfLines={1} style={[styles.chipText, on ? styles.chipTextOn : null]}>
        {label}
      </Text>
    </Pressable>
  );
  return (
    <ScrollView
      accessibilityLabel={words.provider}
      accessibilityRole="radiogroup"
      contentContainerStyle={styles.rail}
      horizontal
      // Off the sheet's edges as it scrolls, not cut at its margin.
      style={styles.railScroll}
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
    >
      {lead ? chip("lead", lead.label, lead.icon, lead.on, lead.onPress) : null}
      {providers.map((provider) =>
        chip(provider.cli, provider.label, <CliLogo cli={provider.cli} size={iconSize.xs} />, value === provider.cli, () =>
          onChange(provider.cli),
        ),
      )}
    </ScrollView>
  );
}

/**
 * The line over the list: who runs the provider on screen ("Z.AI · via Claude
 * Code"), or what the host has to say about it. Nothing where it would only
 * say the chip's own name again.
 */
export function ProviderLine({ provider, note }: { provider: PickerProvider; note?: string | null }) {
  const styles = useThemedStyles(createStyles);
  if (!note && provider.providerLabel === provider.label) return null;
  return (
    <Text style={styles.providerLine}>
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
                  style={styles.windows}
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
                          {on ? <CheckIcon size={iconSize.xs} tone="textPrimary" /> : null}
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

/** The model's faster speed, and what it costs. */
export function FastRow({ on, onChange }: PickerFast) {
  const styles = useThemedStyles(createStyles);
  const { fast, fastCosts } = copy.ui.cliModelPicker;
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
  return (
    <Pressable
      accessibilityLabel={words.access(label)}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.kv, pressed ? styles.kvPressed : null]}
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
  const detail = pickerRowDetail(row, { spansProviders: searching });
  return (
    <Pressable
      accessibilityLabel={[row.name, row.isNew ? "new" : null, detail || (row.model === null && !locked ? words.ownModel : null), row.note ?? null].filter(Boolean).join(", ")}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled: locked }}
      disabled={locked}
      onPress={onPress}
      style={({ pressed }) => [styles.row, selected ? styles.rowOn : null, pressed && !selected && !locked ? styles.pressed : null]}
    >
      {/* On a tile of its own: a CLI's mark in its own colour clears its
          contrast floor on a surface, never on the chosen row's slab. */}
      <View style={styles.tile}>
        <CliLogo cli={row.cli} size={iconSize.sm} />
      </View>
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
        ) : row.model === null && !locked ? (
          // Named as its chip is, so it says what choosing it does.
          <Text numberOfLines={1} style={styles.ownModel}>
            {words.ownModel}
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
    <View style={styles.effort}>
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
      <View style={styles.trackEnds}>
        <Text style={styles.trackEnd}>{stops[0]?.label}</Text>
        <Text style={styles.trackEnd}>{stops[stops.length - 1]?.label}</Text>
      </View>
    </View>
  );
}

const createStyles = (theme: Theme) => {
  const { colors, depth } = theme;
  return StyleSheet.create({
    railScroll: {
      flexGrow: 0,
      marginHorizontal: -SHEET_ROW_REACH,
    },
    rail: {
      gap: space.xs,
      paddingHorizontal: SHEET_ROW_REACH,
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
      paddingVertical: space.lg,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.md,
      minHeight: 48,
      borderRadius: radius.overlay,
      // Its words under the sheet's title, its fill out past them, as a `SheetOption`'s.
      marginHorizontal: -SHEET_ROW_REACH,
      paddingHorizontal: SHEET_ROW_REACH,
      paddingVertical: space.sm,
    },
    rowOn: {
      backgroundColor: colors.bgSelected,
    },
    tile: {
      width: TILE_SIZE,
      height: TILE_SIZE,
      ...raisedControl(theme),
      borderRadius: radius.control,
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
    ownModel: {
      ...typography.meta,
      color: colors.textSubtle,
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
      paddingLeft: TILE_SIZE + space.md,
      paddingTop: space.xs,
      paddingBottom: space.sm,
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
      paddingTop: space.lg,
      gap: space["2xs"],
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
      paddingVertical: space.lg,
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
    kvValue: {
      ...typography.body,
      color: colors.textMuted,
    },
  });
};
