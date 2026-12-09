import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, View, type ViewStyle } from "react-native";

import type { RelativeTimeFormat, TreeItemData } from "../../../../../packages/extension-sdk/src/components/catalog";
import type { ComponentNode } from "../../../../../packages/extension-sdk/src/components/tree";
import { copy } from "../../../../../src/shared/copy";
import { CheckIcon, ChevronIcon } from "../../../components/glyphs";
import { useTheme } from "../../../theme/ThemeProvider";
import { controlSize, fontWeight, iconSize, radius, space, typography } from "../../../theme/tokens";
import { MAX_HEIGHT_POINTS, callbackOf, nextSort, toggledSelection, treeItemOpens, visibleColumns, visibleTreeRows } from "../panelLogic";
import { RelativeTimeText } from "./content";
import { editAckOf, useHostValue, usePanelView } from "./context";
import { PanelIcon } from "./icons";

// A surface panel's Table and Tree on the phone. A tap selects, and a long
// press acts, as a double-click does in the window. Sorting, selection, row
// actions and paging go to the panel as plain data.

type Column = {
  key: string;
  label: string;
  align?: "start" | "center" | "end";
  width?: "auto" | "xs" | "sm" | "md" | "lg";
  minWidth?: "auto" | "xs" | "sm" | "md";
  hideBelow?: "sm" | "md";
  sortable?: boolean;
};
type Cell = string | number | boolean | null | { type: "relative"; at: number; format?: RelativeTimeFormat };
type Row = { key: string; cells: Record<string, Cell>; disabled?: boolean };
type Sort = { column: string; direction: "asc" | "desc" };

const TABLE_ROW_HEIGHT = controlSize.md;
const WIDTH: Record<string, number | undefined> = { auto: undefined, xs: 64, sm: 96, md: 144, lg: 224 };
const MIN_WIDTH: Record<string, number> = { auto: 0, xs: 64, sm: 96, md: 144 };
const HEAD_JUSTIFY = { start: "flex-start", center: "center", end: "flex-end" } as const;
const t = copy.extensions.components.componentsTable;
/** What the long press does, for a screen reader: the window's own word for opening. */
const ACT = copy.extensions.extensionOpener.open;

function columnStyle(column: Column): ViewStyle {
  const width = WIDTH[column.width ?? "auto"];
  return width === undefined
    ? { flex: 1, flexBasis: 0, minWidth: MIN_WIDTH[column.minWidth ?? "auto"] }
    : { width, minWidth: MIN_WIDTH[column.minWidth ?? "auto"] };
}

/**
 * The width that a table's columns need: a fixed column's own, and at least
 * the narrowest step for one that shares the rest. A table that needs more
 * than the phone's width scrolls sideways rather than losing its columns.
 */
function neededWidth(columns: readonly Column[]): number {
  return columns.reduce((sum, column) => {
    const min = MIN_WIDTH[column.minWidth ?? "auto"];
    return sum + (WIDTH[column.width ?? "auto"] ?? Math.max(min, WIDTH.xs ?? 0));
  }, 0);
}

function CellContent({ cell, locale, color }: { cell: Cell | undefined; locale: string; color: string }) {
  if (cell === undefined || cell === null) return null;
  if (typeof cell === "boolean") return cell ? <CheckIcon size={iconSize.xs} label={t.yes} /> : null;
  if (typeof cell === "object") {
    return <RelativeTimeText at={cell.at} format={cell.format ?? "short"} locale={locale} style={{ ...typography.meta, color }} />;
  }
  return (
    <Text numberOfLines={1} style={[typography.meta, { color }]}>
      {String(cell)}
    </Text>
  );
}

/** A row's words for a screen reader: each shown column's name and value. */
function rowWords(row: Row, columns: readonly Column[]): string {
  return columns
    .map((column) => {
      const cell = row.cells[column.key];
      if (cell === undefined || cell === null) return null;
      const value = typeof cell === "boolean" ? (cell ? t.yes : t.no) : typeof cell === "object" ? "" : String(cell);
      return value ? `${column.label} ${value}` : null;
    })
    .filter((part): part is string => part !== null)
    .join(", ");
}

export function TableView({ node }: { node: ComponentNode; path: string }) {
  const view = usePanelView();
  const { colors } = useTheme();
  const columns = (node.props.columns ?? []) as Column[];
  const rows = (node.props.rows ?? []) as Row[];
  const sort = node.props.sort as Sort | undefined;
  const mode = (node.props.selectionMode as "none" | "single" | "multiple" | undefined) ?? "none";
  const max = MAX_HEIGHT_POINTS[String(node.props.maxHeight ?? "md")];
  const selection = useHostValue<string[]>({
    value: Array.isArray(node.props.selected) ? (node.props.selected as string[]) : undefined,
    defaultValue: Array.isArray(node.props.defaultSelected) ? (node.props.defaultSelected as string[]) : undefined,
    fallback: [],
    acked: editAckOf(node),
    callback: callbackOf(node.props.onSelectionChange),
    send: (callback, keys, edit) => view.send(callback, [{ keys }], edit),
  });
  const selected = new Set(selection.value);
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY);
  const shown = visibleColumns(columns, width);
  const inner = Number.isFinite(width) ? Math.max(width, neededWidth(shown)) : undefined;

  // Paging: ask once per list (its length and its first and last rows), when
  // the end comes into reach and no page is loading. A page that finished
  // loading without changing the list failed; the next scroll asks again.
  const loadMore = callbackOf(node.props.onLoadMore);
  const loading = node.props.loading === true;
  const identity = `${rows.length}\u0000${rows[0]?.key ?? ""}\u0000${rows.at(-1)?.key ?? ""}`;
  const askedFor = useRef<string | null>(null);
  const failed = useRef(false);
  const wasLoading = useRef(false);
  const [endInReach, setEndInReach] = useState(max === undefined);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (wasLoading.current && !loading && askedFor.current === identity) failed.current = true;
    wasLoading.current = loading;
  }, [loading, identity]);
  useEffect(() => {
    if (!loadMore || node.props.hasMore !== true || loading || view.inert || !endInReach) return;
    if (askedFor.current === identity) return;
    askedFor.current = identity;
    failed.current = false;
    view.send(loadMore, []);
  }, [loadMore, node.props.hasMore, loading, endInReach, identity, retry, view]);

  const choose = (row: Row) => {
    if (view.inert || selection.readOnly || mode === "none" || row.disabled) return;
    selection.change(toggledSelection(selection.value, row.key, mode));
  };
  const act = (row: Row) => {
    const action = callbackOf(node.props.onRowAction);
    if (row.disabled || !action || view.inert) return;
    view.send(action, [{ key: row.key }]);
  };
  const sortBy = (column: Column) => {
    const callback = callbackOf(node.props.onSortChange);
    if (!callback || view.inert) return;
    view.send(callback, [nextSort(sort, column.key)]);
  };
  const acts = callbackOf(node.props.onRowAction) !== undefined;

  const header = (
    <View style={[styles.tableRow, styles.tableHead, { borderBottomColor: colors.borderSubtle }]}>
      {shown.map((column) => {
        const sorted = sort?.column === column.key ? sort.direction : undefined;
        const words = (
          <View style={[styles.headWords, { justifyContent: HEAD_JUSTIFY[column.align ?? "start"] }]}>
            <Text numberOfLines={1} style={[typography.meta, styles.shrink, { color: colors.textMuted, fontWeight: fontWeight.medium }]}>
              {column.label}
            </Text>
            {sorted ? <ChevronIcon direction={sorted === "asc" ? "up" : "down"} size={iconSize.xs} /> : null}
          </View>
        );
        return column.sortable ? (
          <Pressable
            key={column.key}
            accessibilityRole="button"
            accessibilityLabel={column.label}
            accessibilityState={{ selected: sorted !== undefined }}
            {...(sorted ? { accessibilityValue: { text: sorted === "asc" ? copy.phone.panels.ascending : copy.phone.panels.descending } } : {})}
            onPress={() => sortBy(column)}
            style={[styles.cell, columnStyle(column)]}
          >
            {words}
          </Pressable>
        ) : (
          <View key={column.key} style={[styles.cell, columnStyle(column)]}>
            {words}
          </View>
        );
      })}
    </View>
  );
  const drawRow = (row: Row) => {
    const isSelected = selected.has(row.key);
    return (
      <Pressable
        key={row.key}
        accessibilityLabel={rowWords(row, shown)}
        accessibilityState={{ selected: mode === "none" ? undefined : isSelected, disabled: row.disabled === true }}
        accessibilityActions={acts ? [{ name: "longpress", label: ACT }] : []}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "longpress") act(row);
        }}
        disabled={row.disabled === true || (mode === "none" && !acts)}
        onPress={() => choose(row)}
        onLongPress={acts ? () => act(row) : undefined}
        style={({ pressed }) => [
          styles.tableRow,
          { borderBottomColor: colors.borderSubtle },
          isSelected ? { backgroundColor: colors.bgSelected } : pressed ? { backgroundColor: colors.bgHover } : null,
          row.disabled ? styles.off : null,
        ]}
      >
        {shown.map((column) => (
          <View
            key={column.key}
            style={[
              styles.cell,
              columnStyle(column),
              { alignItems: column.align === "end" ? "flex-end" : column.align === "center" ? "center" : "flex-start" },
            ]}
          >
            <CellContent cell={row.cells[column.key]} locale={view.locale} color={colors.textDefault} />
          </View>
        ))}
      </Pressable>
    );
  };
  const foot =
    loading && rows.length > 0 ? (
      <View style={styles.loadingRow}>
        <ActivityIndicator size="small" color={colors.textMuted} />
        <Text style={[typography.meta, { color: colors.textMuted }]}>{t.loadingMore}</Text>
      </View>
    ) : null;
  const empty =
    rows.length === 0 ? (
      loading ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={colors.textMuted} />
          <Text style={[typography.meta, { color: colors.textMuted }]}>{t.loading}</Text>
        </View>
      ) : typeof node.props.emptyText === "string" && node.props.emptyText ? (
        <Text style={[typography.meta, styles.emptyText, { color: colors.textMuted }]}>{node.props.emptyText}</Text>
      ) : null
    ) : null;
  return (
    <View
      accessibilityLabel={String(node.props.label ?? "")}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width || Number.POSITIVE_INFINITY)}
      style={[styles.table, { borderColor: colors.borderSubtle }]}
    >
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        scrollEnabled={inner !== undefined && inner > width}
      >
        <View style={inner === undefined ? styles.grow : { width: inner }}>
          {header}
          {max === undefined ? (
            <>
              {rows.map(drawRow)}
              {foot}
              {empty}
            </>
          ) : (
            <FlatList
              data={rows}
              keyExtractor={(row) => row.key}
              renderItem={({ item }) => drawRow(item)}
              nestedScrollEnabled
              style={{ maxHeight: max }}
              onEndReachedThreshold={0.5}
              onEndReached={() => setEndInReach(true)}
              onScroll={(event) => {
                const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
                const reach = contentOffset.y + layoutMeasurement.height >= contentSize.height - TABLE_ROW_HEIGHT * 10;
                if (reach !== endInReach) setEndInReach(reach);
                if (!failed.current) return;
                failed.current = false;
                askedFor.current = null;
                setRetry((count) => count + 1);
              }}
              scrollEventThrottle={100}
              ListFooterComponent={foot}
              ListEmptyComponent={empty}
              extraData={`${selection.value.join("\u0000")}\u0000${shown.length}`}
            />
          )}
        </View>
      </ScrollView>
    </View>
  );
}

export function TreeView({ node }: { node: ComponentNode; path: string }) {
  const view = usePanelView();
  const { colors } = useTheme();
  const items = (node.props.items ?? []) as TreeItemData[];
  const controlled = Array.isArray(node.props.expanded) ? (node.props.expanded as string[]) : undefined;
  const [ownOpen, setOwnOpen] = useState<string[]>(() =>
    Array.isArray(node.props.defaultExpanded) ? (node.props.defaultExpanded as string[]) : [],
  );
  const open = useMemo(() => new Set(controlled ?? ownOpen), [controlled, ownOpen]);
  const selection = useHostValue<string>({
    value: typeof node.props.selected === "string" ? node.props.selected : undefined,
    defaultValue: typeof node.props.defaultSelected === "string" ? node.props.defaultSelected : undefined,
    fallback: "",
    acked: editAckOf(node),
    callback: callbackOf(node.props.onSelect),
    send: (callback, key, edit) => view.send(callback, [{ key }], edit),
  });
  const rows = visibleTreeRows(items, open, copy.extensions.components.componentsTree.loading);
  const max = MAX_HEIGHT_POINTS[String(node.props.maxHeight ?? "md")];
  const acts = callbackOf(node.props.onAction) !== undefined;

  const toggle = (item: TreeItemData, expanded: boolean) => {
    if (view.inert || !treeItemOpens(item) || open.has(item.key) === expanded) return;
    if (!controlled) setOwnOpen((now) => (expanded ? [...now, item.key] : now.filter((key) => key !== item.key)));
    const callback = callbackOf(node.props.onToggle);
    if (callback) view.send(callback, [{ key: item.key, expanded }]);
  };
  const select = (item: TreeItemData) => {
    if (view.inert || item.disabled || selection.readOnly) return;
    selection.change(item.key);
  };
  const act = (item: TreeItemData) => {
    const callback = callbackOf(node.props.onAction);
    if (view.inert || item.disabled || !callback) return;
    view.send(callback, [{ key: item.key }]);
  };
  const drawRow = (row: (typeof rows)[number]) => {
    const { item } = row;
    const indent = { paddingLeft: row.depth * space.lg + space["2xs"] };
    if (row.loading) {
      return (
        <View key={item.key} style={[styles.treeRow, indent]}>
          <ActivityIndicator size="small" color={colors.textMuted} />
          <Text style={[typography.meta, { color: colors.textMuted }]}>{item.label}</Text>
        </View>
      );
    }
    const isOpen = open.has(item.key);
    const isSelected = selection.value === item.key;
    const opens = treeItemOpens(item);
    return (
      <View key={item.key} style={[styles.treeRow, isSelected ? { backgroundColor: colors.bgSelected } : null, item.disabled ? styles.off : null]}>
        <View style={indent} />
        {opens ? (
          <Pressable
            accessibilityLabel={item.label}
            accessibilityRole="button"
            accessibilityState={{ expanded: isOpen }}
            onPress={() => toggle(item, !isOpen)}
            style={styles.treeChevron}
          >
            <ChevronIcon direction={isOpen ? "down" : "right"} size={iconSize.xs} />
          </Pressable>
        ) : (
          <View style={styles.treeChevron} />
        )}
        <Pressable
          accessibilityLabel={item.description ? `${item.label}, ${item.description}` : item.label}
          accessibilityState={{ selected: isSelected, disabled: item.disabled === true, ...(opens ? { expanded: isOpen } : {}) }}
          accessibilityActions={acts ? [{ name: "longpress", label: ACT }] : []}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === "longpress") act(item);
          }}
          disabled={item.disabled === true}
          onPress={() => select(item)}
          onLongPress={acts ? () => act(item) : undefined}
          style={styles.treeLabel}
        >
          {item.icon ? <PanelIcon name={item.icon} color={colors.textMuted} size={iconSize.sm} /> : null}
          <Text numberOfLines={1} style={[typography.body, styles.shrink, { color: isSelected ? colors.textPrimary : colors.textDefault }]}>
            {item.label}
          </Text>
          {item.description ? (
            <Text numberOfLines={1} style={[typography.meta, styles.shrink, { color: colors.textMuted }]}>
              {item.description}
            </Text>
          ) : null}
        </Pressable>
      </View>
    );
  };
  const label = String(node.props.label ?? "");
  if (max === undefined) {
    return <View accessibilityLabel={label}>{rows.map(drawRow)}</View>;
  }
  return (
    <FlatList
      accessibilityLabel={label}
      data={rows}
      keyExtractor={(row) => row.item.key}
      renderItem={({ item }) => drawRow(item)}
      nestedScrollEnabled
      style={{ maxHeight: max }}
      extraData={`${selection.value}\u0000${[...open].join("\u0000")}`}
    />
  );
}

const styles = StyleSheet.create({
  off: { opacity: 0.45 },
  shrink: { flexShrink: 1, minWidth: 0 },
  grow: { flexGrow: 1 },
  table: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.control, overflow: "hidden" },
  tableHead: { minHeight: controlSize.sm },
  tableRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: TABLE_ROW_HEIGHT,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headWords: { flexDirection: "row", alignItems: "center", gap: space["3xs"] },
  cell: { paddingHorizontal: space.sm, justifyContent: "center", alignSelf: "stretch" },
  loadingRow: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.sm },
  emptyText: { padding: space.lg, textAlign: "center" },
  treeRow: { flexDirection: "row", alignItems: "center", minHeight: controlSize.md, borderRadius: radius.control, gap: space["2xs"] },
  treeChevron: { width: controlSize.xs, height: controlSize.xs, alignItems: "center", justifyContent: "center" },
  treeLabel: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: controlSize.md },
});
