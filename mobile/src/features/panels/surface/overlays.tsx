import { createContext, useContext, useState, type ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { COMPONENT_MENU_TRIGGERS } from "../../../../../packages/extension-sdk/src/components/catalog";
import type { ComponentChild, ComponentNode } from "../../../../../packages/extension-sdk/src/components/tree";
import { componentGestureId } from "../../../../../packages/surface-reader/src/stationary";
import { BottomSheet } from "../../../components/BottomSheet";
import { IconButton } from "../../../components/IconButton";
import { KeyboardRoom } from "../../../components/KeyboardRoom";
import { PrimaryButton } from "../../../components/PrimaryButton";
import { CloseIcon } from "../../../components/glyphs";
import { useReducedMotion } from "../../../components/motion";
import { useSheetHandoff } from "../../../components/useSheetHandoff";
import { useTheme } from "../../../theme/ThemeProvider";
import { iconSize, radius, space, typography } from "../../../theme/tokens";
import { copy } from "../../../../../src/shared/copy";
import { callbackOf } from "../panelLogic";
import { ColumnContext, editAckOf, useHostValue, usePanelView } from "./context";
import { PhoneGesturesContext, isControlSettled, useGestureRef } from "./gestures";
import { PanelIcon } from "./icons";
import { SheetAroundContext, useNestedSheet } from "./nestedSheet";

// A surface panel's menus and overlays on the phone, drawn with the phone's
// own sheet and modal. A Menu opens from its one Button or IconButton as a
// sheet of its items. A Menu with no button is the context menu of the
// BoardCard or ListItem that holds it, which a long press opens. A Dialog is
// a modal card over the panel, and a Drawer is a sheet from the bottom edge.
//
// `open` is a value the phone owns while the person closes it, by the edit
// protocol: the close shows at once and goes out numbered, and a render that
// has not handled the close leaves it closed.

type Props = { node: ComponentNode; path: string };

const isNode = (child: ComponentChild, type?: string): child is ComponentNode =>
  typeof child === "object" && child.type !== "Unsupported" && (type === undefined || child.type === type);

const triggerOf = (menu: ComponentNode): ComponentNode | undefined =>
  menu.children.find((child): child is ComponentNode => isNode(child) && COMPONENT_MENU_TRIGGERS.has(child.type));

const itemsOf = (menu: ComponentNode): ComponentNode[] =>
  menu.children.filter((child): child is ComponentNode => isNode(child, "MenuItem"));

// not-copy: a component type name that code compares, not words.
const MENU = "Menu";

/** A BoardCard's or ListItem's context menu: a Menu it holds directly with no button to open it. */
export function contextMenuOf(node: ComponentNode): ComponentNode | null {
  return node.children.find((child): child is ComponentNode => isNode(child, MENU) && !triggerOf(child)) ?? null;
}

/** A node's children without its context menu. */
export function withoutContextMenu(node: ComponentNode): ComponentChild[] {
  const menu = contextMenuOf(node);
  return menu ? node.children.filter((child) => child !== menu) : node.children;
}

/** What a menu's trigger button takes from the Menu around it: its press opens the menu. */
export type MenuTrigger = { onPress: () => void; disabled: boolean; expanded: boolean };

export const MenuTriggerContext = createContext<MenuTrigger | null>(null);

/** One row of a sheet of actions: the panel's MenuItem, or one that the phone adds. */
function MenuRow({
  label,
  icon,
  danger,
  disabled,
  onPress,
}: {
  label: string;
  icon?: string;
  danger?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const ink = disabled ? colors.textDisabled : danger ? colors.toneError : colors.textPrimary;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="menuitem"
      accessibilityState={{ disabled: disabled === true }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && !disabled ? { backgroundColor: colors.bgHover } : null]}
    >
      {icon ? <PanelIcon name={icon} color={ink} size={iconSize.md} /> : null}
      <Text style={[typography.body, styles.grow, { color: ink }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * How a menu's sheet closes for a chosen item: `close` shuts it, and `after`
 * runs the item's action once it has gone, because iOS shows no Dialog or
 * Drawer that the action opens while the sheet is still sliding away.
 */
type MenuClose = { close: () => void; after: (action: () => void) => void };

function MenuItemView({ node, onChosen }: { node: ComponentNode; onChosen: MenuClose }) {
  const view = usePanelView();
  const gestures = useContext(PhoneGesturesContext);
  const callback = callbackOf(node.props.onSelect);
  const id = callback ? componentGestureId.callback(callback) : null;
  const ref = useGestureRef(id);
  return (
    <View ref={ref as never} collapsable={false}>
      <MenuRow
        label={String(node.props.label ?? "")}
        {...(typeof node.props.icon === "string" ? { icon: node.props.icon } : {})}
        danger={node.props.tone === "danger"}
        disabled={node.props.disabled === true || !callback || view.inert}
        onPress={() => {
          if (!callback || view.inert || id === null) return;
          // Judged before the sheet closes, while the row is still on screen,
          // and granted just before the item's own press: closing a menu that
          // the panel holds sends its change first, which must not spend the grant.
          const stood = gestures ? isControlSettled(gestures, id) : false;
          onChosen.close();
          onChosen.after(() => {
            view.grantGesture(stood);
            view.send(callback, []);
          });
        }}
      />
    </View>
  );
}

function MenuItems({ menu, onChosen }: { menu: ComponentNode; onChosen: MenuClose }) {
  return (
    <>
      {itemsOf(menu).map((item, index) => (
        <MenuItemView key={item.key ?? `#${index}`} node={item} onChosen={onChosen} />
      ))}
    </>
  );
}

/**
 * Whether a Menu with a button is open. The phone keeps it, unless the panel
 * holds it (`open`, or `onOpenChange`): then each change shows at once and is
 * reported numbered, as a value control's edit is.
 */
function useMenuOpen(node: ComponentNode): { open: boolean; setOpen: (next: boolean) => void; held: boolean } {
  const view = usePanelView();
  const onOpenChange = callbackOf(node.props.onOpenChange);
  const held = node.props.open !== undefined || onOpenChange !== undefined;
  const [own, setOwn] = useState(false);
  const host = useHostValue<boolean>({
    value: typeof node.props.open === "boolean" ? node.props.open : undefined,
    defaultValue: undefined,
    fallback: false,
    acked: editAckOf(node),
    callback: onOpenChange,
    send: (callback, next, edit) => view.send(callback, [next], edit),
  });
  if (!held) return { open: own, setOpen: setOwn, held };
  return {
    open: host.value,
    setOpen: (next) => {
      if (next !== host.value && !view.inert) host.change(next);
    },
    held,
  };
}

/** A Menu with its button: the button opens a sheet of the menu's items. */
export function MenuView({ node, path }: Props) {
  const view = usePanelView();
  const handoff = useSheetHandoff();
  const { open, setOpen, held } = useMenuOpen(node);
  const trigger = triggerOf(node);
  const empty = itemsOf(node).length === 0;
  // A menu that the phone keeps, and that is open when the view turns inert
  // or its items run out, is closed, not hidden, so it does not open again by
  // itself later. One that the panel holds is only hidden.
  if (!held && open && (view.inert || empty || !trigger)) setOpen(false);
  const sheet = useNestedSheet(open && !empty && trigger !== undefined);
  // With no button, the card or row that holds it draws it.
  if (!trigger) return null;
  const label = String(node.props.label ?? "");
  return (
    <>
      <MenuTriggerContext.Provider
        value={{
          onPress: () => {
            if (!view.inert) setOpen(!open);
          },
          disabled: empty || view.inert,
          expanded: open,
        }}
      >
        {view.renderChildren([trigger], path)}
      </MenuTriggerContext.Provider>
      <BottomSheet
        visible={sheet.visible}
        onClose={() => setOpen(false)}
        onDismiss={() => {
          sheet.onDismiss();
          handoff.onDismiss();
        }}
        title={label}
      >
        <MenuItems menu={node} onChosen={{ close: () => setOpen(false), after: handoff.after }} />
      </BottomSheet>
    </>
  );
}

/** An item that the phone adds after the panel's own, such as a board card's moves. */
export type ContextMenuExtra = { key: string; label: string; choose: () => void };

/** What a card does to offer its context menu, and the sheet while it is open. */
export type ContextMenuHandlers = {
  /** Whether the card offers a context menu at all. */
  offered: boolean;
  /** Open the sheet: a long press, or the screen reader's action. */
  open: () => void;
  /** The menu's name, for the screen reader's action. */
  label: string;
  sheet: ReactNode;
};

/**
 * A BoardCard's or ListItem's context menu, opened by a long press. It holds
 * the panel's own items, then the phone's extra ones.
 */
export function useContextMenu(
  node: ComponentNode,
  disabled = false,
  extra: readonly ContextMenuExtra[] = [],
): ContextMenuHandlers {
  const view = usePanelView();
  const { colors } = useTheme();
  const handoff = useSheetHandoff();
  const menu = contextMenuOf(node);
  const [open, setOpen] = useState(false);
  const own = menu !== null && itemsOf(menu).length > 0;
  const offered = !disabled && (own || extra.length > 0);
  // A menu that is open when the view turns inert, the card is disabled or the
  // items run out is closed, not hidden, so it does not open again by itself later.
  if (open && (view.inert || !offered)) setOpen(false);
  const sheet = useNestedSheet(open && offered);
  const label = String(menu?.props.label ?? node.props.title ?? "");
  if (!offered) return { offered: false, open: () => undefined, label, sheet: null };
  const close = () => setOpen(false);
  return {
    offered: true,
    label,
    open: () => {
      if (!view.inert) setOpen(true);
    },
    sheet: (
      <BottomSheet
        visible={sheet.visible}
        onClose={close}
        onDismiss={() => {
          sheet.onDismiss();
          handoff.onDismiss();
        }}
        title={label}
      >
        {own && menu ? <MenuItems menu={menu} onChosen={{ close, after: handoff.after }} /> : null}
        {own && extra.length > 0 ? <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} /> : null}
        {extra.map((item) => (
          <MenuRow
            key={item.key}
            label={item.label}
            onPress={() => {
              close();
              item.choose();
            }}
          />
        ))}
      </BottomSheet>
    ),
  };
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

/** Whether an overlay is shown, by the edit protocol, and how the person closes it. */
function useOverlayOpen(node: ComponentNode): { open: boolean; close: () => void } {
  const view = usePanelView();
  const onClose = callbackOf(node.props.onClose);
  const host = useHostValue<boolean>({
    value: node.props.open === true,
    defaultValue: undefined,
    fallback: false,
    acked: editAckOf(node),
    callback: onClose,
    send: (callback, _open, edit) => view.send(callback, [], edit),
  });
  return {
    open: host.value,
    close: () => {
      if (!view.inert && onClose) host.change(false);
    },
  };
}

export function DialogView({ node, path }: Props) {
  const view = usePanelView();
  const { colors, depth } = useTheme();
  const reducedMotion = useReducedMotion();
  const { open, close } = useOverlayOpen(node);
  const sheet = useNestedSheet(open);
  const onConfirm = callbackOf(node.props.onConfirm);
  const confirmLabel = text(node.props.confirmLabel);
  const cancelLabel = text(node.props.cancelLabel);
  const title = String(node.props.title ?? "");
  return (
    <Modal
      animationType={reducedMotion ? "none" : "fade"}
      onDismiss={sheet.onDismiss}
      onRequestClose={close}
      transparent
      visible={sheet.visible}
    >
      <Pressable
        accessibilityLabel={copy.phone.components.bottomSheet.close(title)}
        accessibilityRole="button"
        onPress={close}
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlayScrim }]}
      />
      <KeyboardRoom ownWindow pointerEvents="box-none" style={styles.dialogRoom}>
        <View pointerEvents="box-none" style={styles.dialogFrame}>
          <View accessibilityViewIsModal style={[styles.dialog, { backgroundColor: colors.bgSurfaceRaised, borderColor: colors.cardRing, boxShadow: depth.toast }]}>
            <View style={styles.dialogHead}>
              <Text accessibilityRole="header" style={[typography.heading, styles.grow, { color: colors.textPrimary }]}>
                {title}
              </Text>
              <IconButton label={copy.phone.panels.close} icon={<CloseIcon size={iconSize.sm} />} onPress={close} />
            </View>
            {node.children.length > 0 ? (
              <ScrollView style={styles.dialogBody} contentContainerStyle={styles.column} keyboardShouldPersistTaps="handled">
                <SheetAroundContext.Provider value={sheet.inside}>
                  <ColumnContext.Provider value={true}>{view.renderChildren(node.children, path)}</ColumnContext.Provider>
                </SheetAroundContext.Provider>
              </ScrollView>
            ) : null}
            {(onConfirm && confirmLabel) || cancelLabel ? (
              <View style={styles.dialogFoot}>
                {cancelLabel ? <PrimaryButton label={cancelLabel} variant="secondary" onPress={close} /> : null}
                {onConfirm && confirmLabel ? (
                  <PrimaryButton
                    label={confirmLabel}
                    variant={node.props.confirmTone === "danger" ? "danger" : "primary"}
                    disabled={view.inert}
                    onPress={() => {
                      // The phone draws the dialog's buttons, but the panel words them and
                      // can change them while the person reads, so a confirm grants no gesture.
                      view.grantGesture(false);
                      view.send(onConfirm, []);
                    }}
                  />
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
      </KeyboardRoom>
    </Modal>
  );
}

export function DrawerView({ node, path }: Props) {
  const view = usePanelView();
  const { open, close } = useOverlayOpen(node);
  const sheet = useNestedSheet(open);
  return (
    <BottomSheet visible={sheet.visible} onClose={close} onDismiss={sheet.onDismiss} title={String(node.props.title ?? "")}>
      <SheetAroundContext.Provider value={sheet.inside}>
        <ColumnContext.Provider value={true}>{view.renderChildren(node.children, path)}</ColumnContext.Provider>
      </SheetAroundContext.Provider>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  column: { gap: space.sm },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: 48,
    borderRadius: radius.overlay,
    paddingHorizontal: space.lg,
  },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: space.xs },
  dialogRoom: { ...StyleSheet.absoluteFillObject },
  dialogFrame: { flex: 1, justifyContent: "center", padding: space["2xl"] },
  dialog: {
    maxHeight: "80%",
    borderRadius: radius.overlay,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.xl,
    paddingVertical: space.lg,
    gap: space.lg,
  },
  dialogHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
  dialogBody: { flexGrow: 0 },
  dialogFoot: { flexDirection: "row", justifyContent: "flex-end", gap: space.sm },
});
