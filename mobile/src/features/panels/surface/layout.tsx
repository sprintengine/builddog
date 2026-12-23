import { Children, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, type DimensionValue, type ViewStyle } from "react-native";

import type { ComponentChild, ComponentNode } from "../../../../../packages/extension-sdk/src/components/tree";
import { ChevronIcon } from "../../../components/glyphs";
import { useTheme } from "../../../theme/ThemeProvider";
import { controlSize, fontWeight, iconSize, radius, space, typography } from "../../../theme/tokens";
import { TONE_INK, TONE_SOFT, boxLength, callbackOf, gapStep, toneOf } from "../panelLogic";
import { ColumnContext, editAckOf, useHostValue, usePanelView } from "./context";
import { PanelIcon } from "./icons";

// Layout and structure components of a surface panel on the phone. Every prop
// is a step of the phone's own scales; a Box's lengths, already held to
// points or whole percents, are the one value that reaches a style as given.

type Props = { node: ComponentNode; path: string };

const ALIGN: Record<string, ViewStyle["alignItems"]> = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  stretch: "stretch",
};
const JUSTIFY: Record<string, ViewStyle["justifyContent"]> = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  between: "space-between",
};

/** A gap prop in points, or 0 for none. */
function gapOf(value: unknown, fallback: Parameters<typeof gapStep>[1]): number {
  const step = gapStep(value, fallback);
  return step === null ? 0 : space[step];
}

export function StackView({ node, path }: Props) {
  const view = usePanelView();
  const align = typeof node.props.align === "string" ? node.props.align : undefined;
  return (
    <View style={{ gap: gapOf(node.props.gap, "sm"), alignItems: align ? ALIGN[align] : "stretch", minWidth: 0, flexShrink: 1 }}>
      <ColumnContext.Provider value={align === undefined}>{view.renderChildren(node.children, path)}</ColumnContext.Provider>
    </View>
  );
}

export function RowView({ node, path }: Props) {
  const view = usePanelView();
  return (
    <View
      style={{
        flexDirection: "row",
        gap: gapOf(node.props.gap, "sm"),
        alignItems: ALIGN[String(node.props.align ?? "center")] ?? "center",
        justifyContent: JUSTIFY[String(node.props.justify ?? "start")] ?? "flex-start",
        flexWrap: node.props.wrap === true ? "wrap" : "nowrap",
        minWidth: 0,
      }}
    >
      <ColumnContext.Provider value={false}>{view.renderChildren(node.children, path)}</ColumnContext.Provider>
    </View>
  );
}

const RADIUS: Record<string, number> = { none: 0, sm: radius.control, md: radius.control, lg: radius.overlay, full: radius.chip };

/**
 * Children in equal columns: the phone has no grid, so a row that wraps, each
 * cell sized from the width that the row was given.
 */
function Columns({ count, minWidth, gap, children }: { count?: number; minWidth?: number; gap: number; children: ReactNode }) {
  const [width, setWidth] = useState(0);
  const columns =
    minWidth !== undefined
      ? Math.max(1, Math.floor((width + gap) / (minWidth + gap)))
      : Math.max(1, count ?? 1);
  const cell = width > 0 ? (width - gap * (columns - 1)) / columns : undefined;
  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{ flexDirection: "row", flexWrap: "wrap", gap, minWidth: 0 }}
    >
      {Children.toArray(children).map((child, index) => (
        <View key={index} style={cell === undefined ? { flexBasis: `${100 / columns - 1}%` } : { width: cell }}>
          {child}
        </View>
      ))}
    </View>
  );
}

export function BoxView({ node, path }: Props) {
  const view = usePanelView();
  const { colors } = useTheme();
  const p = node.props;
  const row = p.direction === "row";
  const columns = typeof p.columns === "number" ? p.columns : undefined;
  const style: ViewStyle = { minWidth: 0 };
  for (const name of ["width", "height", "minWidth", "minHeight", "maxWidth", "maxHeight"] as const) {
    const value = boxLength(p[name]);
    if (value !== undefined) style[name] = value as DimensionValue;
  }
  const pad = (value: unknown) => (typeof value === "string" ? gapOf(value, "none") : undefined);
  const padding = pad(p.padding);
  if (padding !== undefined) style.padding = padding;
  const paddingX = pad(p.paddingX);
  if (paddingX !== undefined) style.paddingHorizontal = paddingX;
  const paddingY = pad(p.paddingY);
  if (paddingY !== undefined) style.paddingVertical = paddingY;
  const margin = pad(p.margin);
  if (margin !== undefined) style.margin = margin;
  if (p.grow === true) style.flexGrow = 1;
  // A view in a row shrinks on the web unless told not to, and React Native's does not, so the phone says so.
  style.flexShrink = p.shrink === false ? 0 : 1;
  if (p.border === true || typeof p.border === "string") {
    style.borderWidth = StyleSheet.hairlineWidth;
    const tone = toneOf(p.border);
    style.borderColor = tone && tone !== "neutral" ? colors[TONE_INK[tone]] : colors.borderDefault;
  }
  if (typeof p.radius === "string") style.borderRadius = RADIUS[p.radius] ?? 0;
  if (p.background === "muted") style.backgroundColor = colors.bgHover;
  else if (p.background === "card") style.backgroundColor = colors.bgSurfaceRaised;
  else {
    const tone = toneOf(p.background);
    if (tone) style.backgroundColor = colors[TONE_SOFT[tone]];
  }
  if (style.borderRadius) style.overflow = "hidden";
  const gap = gapOf(p.gap, "none");
  const inner: ViewStyle = {
    flexDirection: row ? "row" : "column",
    gap,
    alignItems: typeof p.align === "string" ? ALIGN[p.align] : row ? "center" : "stretch",
    ...(typeof p.justify === "string" ? { justifyContent: JUSTIFY[p.justify] } : {}),
    ...(p.wrap === true ? { flexWrap: "wrap" } : {}),
  };
  const children = (
    <ColumnContext.Provider value={!row && !columns && p.align === undefined}>
      {view.renderChildren(node.children, path)}
    </ColumnContext.Provider>
  );
  const content = columns ? (
    <Columns count={columns} gap={gap}>
      {children}
    </Columns>
  ) : (
    children
  );
  if (p.scroll === "x" || p.scroll === "y" || p.scroll === "both") {
    return (
      <ScrollView
        horizontal={p.scroll === "x"}
        nestedScrollEnabled
        style={style}
        contentContainerStyle={columns ? undefined : inner}
      >
        {content}
      </ScrollView>
    );
  }
  return <View style={[style, columns ? null : inner]}>{content}</View>;
}

const MIN_ITEM_WIDTH: Record<string, number> = { xs: 96, sm: 144, md: 192, lg: 256 };

export function GridView({ node, path }: Props) {
  const view = usePanelView();
  const min = typeof node.props.minItemWidth === "string" ? MIN_ITEM_WIDTH[node.props.minItemWidth] : undefined;
  return (
    <Columns
      {...(min === undefined ? { count: typeof node.props.columns === "number" ? node.props.columns : 2 } : { minWidth: min })}
      gap={gapOf(node.props.gap, "sm")}
    >
      <ColumnContext.Provider value={true}>{view.renderChildren(node.children, path)}</ColumnContext.Provider>
    </Columns>
  );
}

export function CardView({ node, path }: Props) {
  const view = usePanelView();
  const { colors, depth } = useTheme();
  const title = typeof node.props.title === "string" && node.props.title ? node.props.title : undefined;
  const description = typeof node.props.description === "string" && node.props.description ? node.props.description : undefined;
  return (
    <View
      accessibilityLabel={title}
      style={[styles.card, { borderColor: colors.cardRing, backgroundColor: colors.bgSurfaceRaised, boxShadow: depth.lift }]}
    >
      {title || description ? (
        <View style={styles.cardHead}>
          {title ? (
            <Text accessibilityRole="header" style={[typography.body, { fontWeight: fontWeight.emphasis, color: colors.textPrimary }]}>
              {title}
            </Text>
          ) : null}
          {description ? <Text style={[typography.meta, { color: colors.textMuted }]}>{description}</Text> : null}
        </View>
      ) : null}
      <ColumnContext.Provider value={true}>{view.renderChildren(node.children, path)}</ColumnContext.Provider>
    </View>
  );
}

export function SeparatorView({ node }: Props) {
  const { colors } = useTheme();
  const vertical = node.props.orientation === "vertical";
  return (
    <View
      accessibilityRole="none"
      style={
        vertical
          ? { width: StyleSheet.hairlineWidth, alignSelf: "stretch", backgroundColor: colors.borderSubtle }
          : { height: StyleSheet.hairlineWidth, alignSelf: "stretch", backgroundColor: colors.borderSubtle }
      }
    />
  );
}

/** A toolbar: one row of controls that scrolls sideways when it does not fit. */
export function ToolbarView({ node, path }: Props) {
  const view = usePanelView();
  return (
    <ScrollView
      accessibilityLabel={String(node.props.label ?? "")}
      accessibilityRole="toolbar"
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ flexDirection: "row", alignItems: "center", gap: gapOf(node.props.gap, "xs") }}
    >
      <ColumnContext.Provider value={false}>{view.renderChildren(node.children, path)}</ColumnContext.Provider>
    </ScrollView>
  );
}

type TabNode = ComponentNode & { type: "Tab" };

function tabsOf(children: ComponentChild[]): TabNode[] {
  return children.filter((child): child is TabNode => typeof child !== "string" && child.type === "Tab");
}

/** Tabs: a row of tabs that scrolls sideways, and only the selected tab's children are drawn. */
export function TabsView({ node, path }: Props) {
  const view = usePanelView();
  const { colors } = useTheme();
  const tabs = tabsOf(node.children);
  const firstEnabled = tabs.find((tab) => !tab.props.disabled);
  const state = useHostValue<string>({
    value: typeof node.props.value === "string" ? node.props.value : undefined,
    defaultValue: typeof node.props.defaultValue === "string" ? node.props.defaultValue : String(firstEnabled?.props.value ?? ""),
    fallback: "",
    acked: editAckOf(node),
    callback: callbackOf(node.props.onChange),
    send: (id, value, edit) => view.send(id, [value], edit),
  });
  const selected = tabs.find((tab) => tab.props.value === state.value) ?? firstEnabled;
  // A switch draws the other tab's controls afresh, so what was typed in one
  // tab's field never shows in a field of the same key in the next.
  const selectedId = selected ? (selected.key ?? String(selected.props.value)) : "";
  return (
    <View style={styles.column}>
      <ScrollView
        accessibilityLabel={String(node.props.label ?? "")}
        accessibilityRole="tablist"
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.tabs, { borderBottomColor: colors.borderSubtle }]}
      >
        {tabs.map((tab) => {
          const on = tab === selected;
          const disabled = tab.props.disabled === true;
          const ink = disabled ? colors.textDisabled : on ? colors.textPrimary : colors.textMuted;
          return (
            <Pressable
              key={String(tab.props.value)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on, disabled }}
              disabled={disabled}
              onPress={() => {
                if (view.inert || state.readOnly || on) return;
                state.change(String(tab.props.value));
              }}
              style={[styles.tab, on ? { borderBottomColor: colors.textPrimary } : null]}
            >
              {typeof tab.props.icon === "string" ? <PanelIcon name={tab.props.icon} color={ink} size={iconSize.sm} /> : null}
              <Text style={[typography.meta, { color: ink, fontWeight: on ? fontWeight.emphasis : fontWeight.medium }]}>
                {String(tab.props.label ?? "")}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {selected ? (
        <View key={`${selectedId}\u0000${String(selected.props.value)}`} style={styles.column}>
          <ColumnContext.Provider value={true}>{view.renderChildren(selected.children, `${path}/${selectedId}`)}</ColumnContext.Provider>
        </View>
      ) : null}
    </View>
  );
}

export function CollapsibleView({ node, path }: Props) {
  const view = usePanelView();
  const { colors } = useTheme();
  const state = useHostValue<boolean>({
    value: typeof node.props.open === "boolean" ? node.props.open : undefined,
    defaultValue: typeof node.props.defaultOpen === "boolean" ? node.props.defaultOpen : undefined,
    fallback: false,
    acked: editAckOf(node),
    callback: callbackOf(node.props.onChange),
    send: (id, value, edit) => view.send(id, [value], edit),
  });
  const disabled = node.props.disabled === true;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: state.value, disabled }}
        disabled={disabled}
        onPress={() => {
          if (view.inert || state.readOnly) return;
          state.change(!state.value);
        }}
        style={styles.collapsibleHead}
      >
        <ChevronIcon direction={state.value ? "down" : "right"} size={iconSize.sm} />
        <Text style={[typography.body, styles.grow, { color: disabled ? colors.textDisabled : colors.textPrimary, fontWeight: fontWeight.medium }]}>
          {String(node.props.title ?? "")}
        </Text>
        {typeof node.props.description === "string" ? (
          <Text style={[typography.meta, { color: colors.textMuted }]}>{node.props.description}</Text>
        ) : null}
      </Pressable>
      {state.value ? (
        <View style={[styles.column, styles.collapsibleBody]}>
          <ColumnContext.Provider value={true}>{view.renderChildren(node.children, path)}</ColumnContext.Provider>
        </View>
      ) : null}
    </View>
  );
}

export function FieldView({ node, path }: Props) {
  const view = usePanelView();
  const { colors } = useTheme();
  const label = String(node.props.label ?? "");
  const error = typeof node.props.error === "string" && node.props.error ? node.props.error : undefined;
  const help = typeof node.props.description === "string" && node.props.description ? node.props.description : undefined;
  return (
    <View accessibilityLabel={label} style={styles.field}>
      <Text style={[typography.meta, { color: colors.textDefault, fontWeight: fontWeight.medium }]}>
        {node.props.required === true ? `${label} *` : label}
      </Text>
      <View style={styles.column}>
        <ColumnContext.Provider value={true}>{view.renderChildren(node.children, path)}</ColumnContext.Provider>
      </View>
      {error ? (
        <Text accessibilityLiveRegion="polite" style={[typography.meta, { color: colors.toneError }]}>
          {error}
        </Text>
      ) : help ? (
        <Text style={[typography.meta, { color: colors.textMuted }]}>{help}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  column: { gap: space.sm, minWidth: 0 },
  grow: { flex: 1, minWidth: 0 },
  card: { gap: space.sm, padding: space.lg, borderRadius: radius.overlay, borderWidth: 1, minWidth: 0, flexShrink: 1 },
  cardHead: { gap: space["3xs"] },
  tabs: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth, flexGrow: 1 },
  tab: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    minHeight: controlSize.md,
    paddingHorizontal: space.lg,
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  collapsibleHead: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: controlSize.md },
  collapsibleBody: { paddingTop: space.sm, paddingLeft: space.lg },
  field: { gap: space.xs },
});
