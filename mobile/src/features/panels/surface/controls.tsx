import { useContext, useRef, useState, type ReactNode } from "react";
import { PanResponder, Pressable, StyleSheet, Text, TextInput, View, type TextStyle, type ViewStyle } from "react-native";

import type { ComponentNode } from "../../../../../packages/extension-sdk/src/components/tree";
import { componentGestureId } from "../../../../../packages/surface-reader/src/stationary";
import { BottomSheet } from "../../../components/BottomSheet";
import { SheetOption } from "../../../components/SheetOption";
import { Toggle } from "../../../components/Toggle";
import { CheckIcon, ChevronIcon } from "../../../components/glyphs";
import { useTheme } from "../../../theme/ThemeProvider";
import { controlSize, fontWeight, iconSize, radius, raisedControl, space, touchSlop, typography, type Theme } from "../../../theme/tokens";
import { callbackOf, sliderIndex, sliderStops, sliderValue } from "../panelLogic";
import { ColumnContext, editAckOf, textOf, useHostValue, usePanelView, usePress } from "./context";
import { useGestureRef } from "./gestures";
import { PanelIcon } from "./icons";
import { useNestedSheet } from "./nestedSheet";
import { MenuTriggerContext, useContextMenu, withoutContextMenu } from "./overlays";

// A surface panel's controls on the phone: buttons, lists, and the value
// controls, which keep what the person types by the edit protocol
// (useHostValue), so a render never takes characters back.

type Props = { node: ComponentNode; path: string };

const gestureIdOf = (node: ComponentNode): string | null => {
  const callback = callbackOf(node.props.onPress);
  return callback ? componentGestureId.callback(callback) : null;
};

const BUTTON_HEIGHT: Record<string, number> = { xs: controlSize.xs, sm: controlSize.sm, md: controlSize.md };

/**
 * A button's look for a variant and tone, in the phone's own inks. No variant
 * is the raised control; `solid` is the neutral fill, the primary with
 * `tone="accent"`, and the danger wash with `tone="danger"`; `ghost` is bare.
 */
function buttonLook(variant: unknown, tone: unknown, theme: Theme): { box: ViewStyle; ink: string } {
  const { colors, depth } = theme;
  const danger = tone === "danger";
  if (variant === "ghost") {
    return { box: {}, ink: danger ? colors.toneError : tone === "accent" ? colors.toneAccent : colors.textPrimary };
  }
  if (variant === "solid") {
    if (danger) return { box: { backgroundColor: colors.toneErrorSoft }, ink: colors.toneError };
    if (tone === "accent") return { box: { backgroundColor: colors.buttonBg, boxShadow: depth.primary }, ink: colors.buttonInk };
    return { box: { backgroundColor: colors.bgSelected }, ink: colors.textPrimary };
  }
  return {
    box: { ...raisedControl(theme), ...(danger ? { borderColor: colors.toneError } : {}) },
    ink: danger ? colors.toneError : colors.textPrimary,
  };
}

/** The press of a Button or IconButton: its own, or its Menu's when it opens one. */
function usePressOrTrigger(node: ComponentNode): { onPress: (() => void) | undefined; disabled: boolean; expanded?: boolean } {
  const onPress = usePress(node);
  const trigger = useContext(MenuTriggerContext);
  if (trigger) return { onPress: trigger.onPress, disabled: trigger.disabled || node.props.disabled === true, expanded: trigger.expanded };
  return { onPress, disabled: node.props.disabled === true || !onPress };
}

export function ButtonView({ node }: Props) {
  const theme = useTheme();
  const inColumn = useContext(ColumnContext);
  const ref = useGestureRef(gestureIdOf(node));
  const { onPress, disabled, expanded } = usePressOrTrigger(node);
  const { variant, tone, size, icon, tooltip } = node.props;
  const look = buttonLook(variant, tone, theme);
  const height = BUTTON_HEIGHT[String(size)] ?? controlSize.sm;
  const label = textOf(node.children);
  return (
    <View ref={ref as never} collapsable={false} style={inColumn ? styles.selfStart : null}>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ disabled, ...(expanded !== undefined ? { expanded } : {}) }}
        {...(typeof tooltip === "string" && tooltip ? { accessibilityHint: tooltip } : {})}
        disabled={disabled}
        hitSlop={touchSlop(height, 0)}
        onPress={onPress}
        style={({ pressed }) => [
          styles.button,
          { minHeight: height },
          look.box,
          pressed ? styles.pressed : null,
          disabled ? styles.disabled : null,
        ]}
      >
        {typeof icon === "string" ? <PanelIcon name={icon} color={look.ink} size={iconSize.sm} /> : null}
        {label ? <Text style={[typography.meta, { color: look.ink, fontWeight: fontWeight.emphasis }]}>{label}</Text> : null}
      </Pressable>
    </View>
  );
}

export function IconButtonView({ node }: Props) {
  const theme = useTheme();
  const { colors } = theme;
  const ref = useGestureRef(gestureIdOf(node));
  const { onPress, disabled, expanded } = usePressOrTrigger(node);
  const { variant, tone } = node.props;
  const label = String(node.props.label ?? "");
  const bare = variant !== "outline" && variant !== "solid";
  const look = bare
    ? { box: {}, ink: tone === "danger" ? colors.toneError : tone === "accent" ? colors.toneAccent : colors.textMuted }
    : buttonLook(variant, tone, theme);
  const box = BUTTON_HEIGHT[String(node.props.size)] ?? controlSize.sm;
  return (
    <View ref={ref as never} collapsable={false}>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ disabled, ...(expanded !== undefined ? { expanded } : {}) }}
        {...(typeof node.props.tooltip === "string" && node.props.tooltip ? { accessibilityHint: node.props.tooltip } : {})}
        disabled={disabled}
        hitSlop={touchSlop(box, box)}
        onPress={onPress}
        style={({ pressed }) => [
          styles.iconButton,
          { width: box, height: box },
          look.box,
          pressed ? styles.pressed : null,
          disabled ? styles.disabled : null,
        ]}
      >
        <PanelIcon name={String(node.props.icon ?? "")} color={look.ink} size={iconSize.md} />
      </Pressable>
    </View>
  );
}

export function ListView({ node, path }: Props) {
  const view = usePanelView();
  return (
    <View accessibilityLabel={typeof node.props.label === "string" ? node.props.label : undefined} accessibilityRole="list" style={styles.list}>
      {view.renderChildren(node.children, path)}
    </View>
  );
}

export function ListItemView({ node, path }: Props) {
  const view = usePanelView();
  const { colors } = useTheme();
  const onPress = usePress(node);
  const ref = useGestureRef(gestureIdOf(node));
  const { title, description, icon, current, disabled } = node.props;
  // A context menu is reached through the row, which stays one target: a long
  // press opens it, and a screen reader offers it as one of the row's actions.
  const context = useContextMenu(node, disabled === true);
  const shown = withoutContextMenu(node);
  const body = (
    <>
      {typeof icon === "string" ? <PanelIcon name={icon} color={colors.textMuted} size={iconSize.md} /> : null}
      <View style={styles.grow}>
        {typeof title === "string" ? (
          <Text numberOfLines={1} style={[typography.body, { color: colors.textPrimary }]}>
            {title}
          </Text>
        ) : null}
        {typeof description === "string" ? (
          <Text numberOfLines={1} style={[typography.meta, { color: colors.textMuted }]}>
            {description}
          </Text>
        ) : null}
        {shown.length > 0 ? <View style={styles.listItemChildren}>{view.renderChildren(shown, path)}</View> : null}
      </View>
    </>
  );
  const menuActions = context.offered ? [{ name: "longpress", label: context.label }] : [];
  return (
    <View ref={ref as never} collapsable={false}>
      <Pressable
        accessibilityRole={onPress ? "button" : undefined}
        accessibilityState={{ disabled: disabled === true, selected: current === true }}
        accessibilityActions={onPress ? [{ name: "activate" }, ...menuActions] : menuActions}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "longpress") context.open();
          else if (event.nativeEvent.actionName === "activate") onPress?.();
        }}
        disabled={disabled === true || (!onPress && !context.offered)}
        onPress={onPress}
        onLongPress={context.offered ? context.open : undefined}
        style={({ pressed }) => [
          styles.listItem,
          current === true ? { backgroundColor: colors.bgSelected } : null,
          pressed && onPress ? { backgroundColor: colors.bgHover } : null,
          disabled === true ? styles.disabled : null,
        ]}
      >
        {body}
      </Pressable>
      {context.sheet}
    </View>
  );
}

/** A field's label above it, or kept as its name alone (`labelHidden`). */
export function Labelled({ label, hidden, aside, children }: { label: string; hidden: boolean; aside?: ReactNode; children: ReactNode }) {
  const { colors } = useTheme();
  // In a row, a field takes the room that is left and gives it back, so the buttons after it stay on screen.
  const inColumn = useContext(ColumnContext);
  return (
    <View style={[styles.labelled, inColumn ? null : styles.flexible]}>
      {hidden ? null : (
        <View style={styles.labelRow}>
          <Text style={[typography.meta, styles.grow, { color: colors.textDefault, fontWeight: fontWeight.medium }]}>{label}</Text>
          {aside}
        </View>
      )}
      {children}
    </View>
  );
}

/** How an edit of a value control reaches the panel: its value, then the edit's number. */
function useValueSend(node: ComponentNode, change = "onChange") {
  const view = usePanelView();
  const callback = callbackOf(node.props[change]);
  const send = (id: string, value: unknown, edit: number) => view.send(id, [value], edit);
  return { view, callback, send };
}

export function useInputLook(invalid: boolean, disabled: boolean): TextStyle {
  const theme = useTheme();
  const { colors } = theme;
  return {
    ...typography.body,
    color: disabled ? colors.textDisabled : colors.textPrimary,
    ...raisedControl(theme),
    ...(invalid ? { borderColor: colors.toneError } : {}),
  };
}

function TextFieldView({ node, multiline }: Props & { multiline: boolean }) {
  const { colors } = useTheme();
  const { view, callback, send } = useValueSend(node);
  const state = useHostValue<string>({
    value: typeof node.props.value === "string" ? node.props.value : undefined,
    defaultValue: typeof node.props.defaultValue === "string" ? node.props.defaultValue : undefined,
    fallback: "",
    acked: editAckOf(node),
    callback,
    send,
  });
  const submit = callbackOf(node.props.onSubmit);
  const label = String(node.props.label ?? "");
  const disabled = node.props.disabled === true;
  const look = useInputLook(node.props.invalid === true, disabled);
  const rows = typeof node.props.rows === "number" ? node.props.rows : 3;
  return (
    <Labelled label={label} hidden={node.props.labelHidden === true}>
      <TextInput
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        autoCapitalize={node.props.type === "password" ? "none" : "sentences"}
        editable={!disabled && !state.readOnly && !view.inert}
        maxLength={typeof node.props.maxLength === "number" ? node.props.maxLength : undefined}
        multiline={multiline}
        onChangeText={(next) => {
          if (!view.inert) state.change(next);
        }}
        {...(!multiline && submit
          ? {
              returnKeyType: node.props.type === "search" ? ("search" as const) : ("done" as const),
              // Exactly what is on screen.
              onSubmitEditing: () => {
                if (!view.inert) view.send(submit, [state.value]);
              },
            }
          : {})}
        placeholder={typeof node.props.placeholder === "string" ? node.props.placeholder : undefined}
        placeholderTextColor={colors.textSubtle}
        secureTextEntry={node.props.type === "password"}
        style={[
          styles.input,
          look,
          multiline ? { minHeight: rows * (typography.body.lineHeight ?? 21) + space.lg * 2, textAlignVertical: "top" } : null,
        ]}
        value={state.value}
      />
    </Labelled>
  );
}

export function InputView(props: Props) {
  return <TextFieldView {...props} multiline={false} />;
}

/** A Textarea: the phone's return key starts a new line, so its `onSubmit` is not reached from the phone. */
export function TextareaView(props: Props) {
  return <TextFieldView {...props} multiline />;
}

export function SwitchView({ node }: Props) {
  const { colors } = useTheme();
  const { view, callback, send } = useValueSend(node);
  const state = useHostValue<boolean>({
    value: typeof node.props.checked === "boolean" ? node.props.checked : undefined,
    defaultValue: typeof node.props.defaultChecked === "boolean" ? node.props.defaultChecked : undefined,
    fallback: false,
    acked: editAckOf(node),
    callback,
    send,
  });
  const label = String(node.props.label ?? "");
  const disabled = node.props.disabled === true;
  return (
    <View style={styles.switchRow}>
      <Text style={[typography.body, styles.grow, { color: disabled ? colors.textDisabled : colors.textPrimary }]}>{label}</Text>
      <Toggle
        label={label}
        value={state.value}
        disabled={disabled || state.readOnly || view.inert}
        onValueChange={(next) => {
          if (!view.inert) state.change(next);
        }}
      />
    </View>
  );
}

export function CheckboxView({ node }: Props) {
  const { colors } = useTheme();
  const { view, callback, send } = useValueSend(node);
  const state = useHostValue<boolean>({
    value: typeof node.props.checked === "boolean" ? node.props.checked : undefined,
    defaultValue: typeof node.props.defaultChecked === "boolean" ? node.props.defaultChecked : undefined,
    fallback: false,
    acked: editAckOf(node),
    callback,
    send,
  });
  const label = String(node.props.label ?? "");
  const disabled = node.props.disabled === true || state.readOnly || view.inert;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: state.value, disabled }}
      disabled={disabled}
      onPress={() => state.change(!state.value)}
      style={styles.choiceRow}
    >
      <View
        style={[
          styles.box,
          { borderColor: state.value ? colors.textPrimary : colors.borderStrong },
          state.value ? { backgroundColor: colors.buttonBg } : null,
          node.props.disabled === true ? styles.disabled : null,
        ]}
      >
        {state.value ? <CheckIcon size={iconSize.xs} tone="buttonInk" /> : null}
      </View>
      <View style={styles.grow}>
        <Text style={[typography.body, { color: node.props.disabled === true ? colors.textDisabled : colors.textPrimary }]}>{label}</Text>
        {typeof node.props.description === "string" && node.props.description ? (
          <Text style={[typography.meta, { color: colors.textMuted }]}>{node.props.description}</Text>
        ) : null}
      </View>
    </Pressable>
  );
}

type OptionData = { value: string; label: string; description?: string; disabled?: boolean };

/** A Select: a field that shows the choice, and a sheet of the options. */
export function SelectView({ node }: Props) {
  const { colors } = useTheme();
  const { view, callback, send } = useValueSend(node);
  const options = (node.props.options ?? []) as OptionData[];
  const state = useHostValue<string>({
    value: typeof node.props.value === "string" ? node.props.value : undefined,
    defaultValue: typeof node.props.defaultValue === "string" ? node.props.defaultValue : undefined,
    fallback: "",
    acked: editAckOf(node),
    callback,
    send,
  });
  const [open, setOpen] = useState(false);
  const label = String(node.props.label ?? "");
  const disabled = node.props.disabled === true || state.readOnly || view.inert;
  if (open && disabled) setOpen(false);
  const sheet = useNestedSheet(open);
  const chosen = options.find((option) => option.value === state.value);
  const placeholder = typeof node.props.placeholder === "string" ? node.props.placeholder : "";
  const look = useInputLook(false, node.props.disabled === true);
  return (
    <Labelled label={label} hidden={node.props.labelHidden === true}>
      <Pressable
        accessibilityLabel={chosen ? `${label}, ${chosen.label}` : label}
        accessibilityRole="button"
        accessibilityState={{ disabled, expanded: open }}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={[styles.input, styles.select, { backgroundColor: look.backgroundColor, borderColor: look.borderColor, boxShadow: look.boxShadow }]}
      >
        <Text numberOfLines={1} style={[typography.body, styles.grow, { color: chosen ? look.color : colors.textSubtle }]}>
          {chosen ? chosen.label : placeholder}
        </Text>
        <ChevronIcon direction="down" size={iconSize.sm} />
      </Pressable>
      <BottomSheet visible={sheet.visible} onClose={() => setOpen(false)} onDismiss={sheet.onDismiss} title={label}>
        {options.map((option) => (
          <SheetOption
            key={option.value}
            label={option.label}
            selected={option.value === state.value}
            disabled={option.disabled === true}
            onPress={() => {
              setOpen(false);
              if (option.value !== state.value) state.change(option.value);
            }}
          />
        ))}
      </BottomSheet>
    </Labelled>
  );
}

export function RadioGroupView({ node }: Props) {
  const { colors } = useTheme();
  const { view, callback, send } = useValueSend(node);
  const options = (node.props.options ?? []) as OptionData[];
  const state = useHostValue<string>({
    value: typeof node.props.value === "string" ? node.props.value : undefined,
    defaultValue: typeof node.props.defaultValue === "string" ? node.props.defaultValue : undefined,
    fallback: "",
    acked: editAckOf(node),
    callback,
    send,
  });
  const label = String(node.props.label ?? "");
  const groupOff = node.props.disabled === true || state.readOnly || view.inert;
  const horizontal = node.props.orientation === "horizontal";
  return (
    <Labelled label={label} hidden={node.props.labelHidden === true}>
      <View accessibilityLabel={label} accessibilityRole="radiogroup" style={horizontal ? styles.radiosAcross : styles.radios}>
        {options.map((option) => {
          const on = option.value === state.value;
          const off = groupOff || option.disabled === true;
          return (
            <Pressable
              key={option.value}
              accessibilityLabel={option.label}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled: off }}
              disabled={off}
              onPress={() => {
                if (!on) state.change(option.value);
              }}
              style={styles.choiceRow}
            >
              <View style={[styles.radio, { borderColor: on ? colors.textPrimary : colors.borderStrong }, off ? styles.disabled : null]}>
                {on ? <View style={[styles.radioDot, { backgroundColor: colors.textPrimary }]} /> : null}
              </View>
              <View style={horizontal ? null : styles.grow}>
                <Text style={[typography.body, { color: off ? colors.textDisabled : colors.textPrimary }]}>{option.label}</Text>
                {option.description ? <Text style={[typography.meta, { color: colors.textMuted }]}>{option.description}</Text> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    </Labelled>
  );
}

const THUMB = 24;

/** A Slider: a track that a finger drags along its stops, and that a screen reader steps. */
export function SliderView({ node }: Props) {
  const { colors } = useTheme();
  const { view, callback, send } = useValueSend(node);
  const stops = sliderStops(node.props.min, node.props.max, node.props.step);
  const state = useHostValue<number>({
    value: typeof node.props.value === "number" ? node.props.value : undefined,
    defaultValue: typeof node.props.defaultValue === "number" ? node.props.defaultValue : undefined,
    fallback: stops.min,
    acked: editAckOf(node),
    callback,
    send,
  });
  const label = String(node.props.label ?? "");
  const disabled = node.props.disabled === true || state.readOnly || view.inert;
  const index = sliderIndex(stops, state.value);
  const shown = sliderValue(stops, index);
  const width = useRef(0);
  // The latest of what the responder reads, kept where its handlers find it.
  const latest = useRef({ disabled, index, stops, change: state.change, hold: view.holdScroll });
  latest.current = { disabled, index, stops, change: state.change, hold: view.holdScroll };
  const moveTo = (x: number) => {
    const { stops: now, index: at, change, disabled: off } = latest.current;
    if (off || width.current <= 0 || now.count <= 1) return;
    const next = Math.round((Math.max(0, Math.min(width.current, x)) / width.current) * (now.count - 1));
    if (next !== at) {
      latest.current.index = next;
      change(sliderValue(now, next));
    }
  };
  const responder = useRef(
    PanResponder.create({
      // A finger that lands on the slider while it scrolls the page is the page's.
      // The slider takes the touch only once it moves more sideways than up or down.
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_event, gesture) =>
        !latest.current.disabled && Math.abs(gesture.dx) > Math.abs(gesture.dy),
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        latest.current.hold(true);
        moveTo(event.nativeEvent.locationX);
      },
      onPanResponderMove: (event) => moveTo(event.nativeEvent.locationX),
      onPanResponderRelease: () => latest.current.hold(false),
      onPanResponderTerminate: () => latest.current.hold(false),
    }),
  ).current;
  const fraction = stops.count > 1 ? index / (stops.count - 1) : 0;
  const valueWords = String(shown);
  return (
    <Labelled
      label={label}
      hidden={node.props.labelHidden === true}
      aside={node.props.showValue === true ? <Text style={[typography.meta, { color: colors.textMuted }]}>{valueWords}</Text> : null}
    >
      <View
        accessibilityLabel={label}
        accessibilityRole="adjustable"
        accessibilityState={{ disabled }}
        accessibilityValue={{ min: stops.min, max: stops.max, now: shown, text: valueWords }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) => {
          if (disabled) return;
          const step = event.nativeEvent.actionName === "increment" ? 1 : -1;
          const next = Math.max(0, Math.min(stops.count - 1, index + step));
          if (next !== index) state.change(sliderValue(stops, next));
        }}
        onLayout={(event) => {
          width.current = event.nativeEvent.layout.width;
        }}
        style={[styles.slider, disabled ? styles.disabled : null]}
        {...responder.panHandlers}
      >
        <View pointerEvents="none" style={[styles.sliderTrack, { backgroundColor: colors.borderDefault }]}>
          <View style={{ width: `${fraction * 100}%`, height: "100%", backgroundColor: colors.textPrimary }} />
        </View>
        <View
          pointerEvents="none"
          style={[
            styles.thumb,
            { left: `${fraction * 100}%`, backgroundColor: colors.bgSurfaceRaised, borderColor: colors.textPrimary },
          ]}
        />
      </View>
    </Labelled>
  );
}

const styles = StyleSheet.create({
  selfStart: { alignSelf: "flex-start" },
  grow: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.45 },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    paddingHorizontal: space.lg,
    borderRadius: radius.control,
  },
  iconButton: { alignItems: "center", justifyContent: "center", borderRadius: radius.control },
  list: { gap: space["3xs"] },
  listItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: controlSize.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.control,
  },
  listItemChildren: { minWidth: 0 },
  labelled: { gap: space["2xs"], minWidth: 0 },
  flexible: { flexGrow: 1, flexShrink: 1 },
  labelRow: { flexDirection: "row", alignItems: "baseline", gap: space.sm },
  input: {
    minHeight: controlSize.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  select: { flexDirection: "row", alignItems: "center", gap: space.sm },
  switchRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  choiceRow: { flexDirection: "row", alignItems: "flex-start", gap: space.md, minHeight: controlSize.md, paddingVertical: space.sm },
  box: { width: 22, height: 22, borderRadius: radius.control, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  radios: { gap: 0 },
  radiosAcross: { flexDirection: "row", flexWrap: "wrap", columnGap: space.xl },
  radio: { width: 22, height: 22, borderRadius: radius.chip, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  radioDot: { width: 10, height: 10, borderRadius: radius.chip },
  slider: { height: controlSize.md, justifyContent: "center", marginHorizontal: THUMB / 2 },
  sliderTrack: { height: 4, borderRadius: radius.chip, overflow: "hidden" },
  thumb: {
    position: "absolute",
    width: THUMB,
    height: THUMB,
    marginLeft: -THUMB / 2,
    borderRadius: radius.chip,
    borderWidth: 2,
  },
});

/** The look of a box that is typed in, for a control with a file of its own. */
export const controlStyles = { input: styles.input };
