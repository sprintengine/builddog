import { createContext, useContext, useState, type ReactNode } from "react";

import { COMPONENT_EDIT_PROP } from "../../../../../packages/extension-sdk/src/components/catalog";
import type { ComponentChild, ComponentNode } from "../../../../../packages/extension-sdk/src/components/tree";
import type { SurfacePanelSession } from "../../../../../packages/surface-reader/src/session";
import { componentGestureId } from "../../../../../packages/surface-reader/src/stationary";
import type { CliRuntime } from "../../conversations/launchLogic";
import { copy } from "../../../../../src/shared/copy";
import { callbackOf } from "../panelLogic";
import { PhoneGesturesContext, isControlSettled } from "./gestures";

// What every drawn component of a surface panel on the phone reaches: where
// its presses and edits go, the stationary rule, and how to draw its
// children. One context, so a family's file needs no props beyond its node.

export type PanelViewValue = {
  /** Send a handler call; nothing while the view is inert. */
  send(callback: string, args: unknown[], edit?: number): void;
  /** A tap: `stood` when its control had stood still (a grant), else any open grant is taken back. */
  grantGesture(stood: boolean): void;
  /** A Link's or a Markdown link's own address, opened after the person is asked. */
  openLink(href: string): void;
  inert: boolean;
  /**
   * Whether a native sheet or dialog may show: not while another screen covers this one. One that
   * is hidden for that is still open, so the panel hears nothing and it is back with the screen.
   */
  sheets: boolean;
  locale: string;
  /** The run that drew the tree: the edit protocol's count starts over with a new one. */
  run: string;
  /** The runtimes that an AgentPicker offers: the desktop's own list, never the panel's. */
  runtimes: readonly CliRuntime[];
  /** Draw one node's children. */
  renderChildren(children: ComponentChild[], path: string): ReactNode;
  /** Whether an edit that the view sent is still drawn ahead of the worker. */
  editPending(edit: number): boolean;
  /** Saves a SecretField's value; absent where the panel's BuildDog takes none, and the field then says so. */
  saveSecret?: SurfacePanelSession["saveSecret"];
  /** Hold the panel's own scroll still while a card is dragged. */
  holdScroll(held: boolean): void;
};

export const PanelViewContext = createContext<PanelViewValue | null>(null);

export function usePanelView(): PanelViewValue {
  const value = useContext(PanelViewContext);
  if (!value) throw new Error(copy.phone.panels.outsideView);
  return value;
}

/** How a column lays out what it holds: a field fills the width, a button keeps its own. */
export const ColumnContext = createContext(false);

/** Inside a card's footer: text takes the footer's quiet ink, and marks draw small. */
export const FooterContext = createContext(false);

/** A string prop with something in it. */
export const textProp = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);
/** A string prop as given, an empty one included. */
export const stringProp = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
export const booleanProp = (value: unknown): boolean | undefined => (typeof value === "boolean" ? value : undefined);
export const numberProp = (value: unknown): number | undefined => (typeof value === "number" ? value : undefined);

/** A value control's `$edit`: the newest edit the panel had handled when it rendered. */
function editAckOf(node: ComponentNode): number | undefined {
  const acked = node.props[COMPONENT_EDIT_PROP];
  return typeof acked === "number" ? acked : undefined;
}

/** The words of a node's text children, for a button's or a link's name. */
export function textOf(children: ComponentChild[]): string {
  return children
    .map((child) => (typeof child === "string" ? child : textOf(child.type === "Unsupported" ? [] : child.children)))
    .join("");
}

/**
 * A tap on a Button, IconButton, ListItem or MenuItem: grants a gesture when
 * the control has stood still, then runs its handler. Undefined for a
 * control with no handler.
 */
export function usePress(node: ComponentNode, prop: "onPress" | "onSelect" = "onPress"): (() => void) | undefined {
  const view = usePanelView();
  const gestures = useContext(PhoneGesturesContext);
  const callback = callbackOf(node.props[prop]);
  if (!callback) return undefined;
  return () => {
    if (view.inert) return;
    view.grantGesture(gestures ? isControlSettled(gestures, componentGestureId.callback(callback)) : false);
    view.send(callback, []);
  };
}

type HostValueState<T> = {
  local: T;
  /** The panel's value and the edit it had handled, as last rendered. */
  remote: T | undefined;
  acked: number;
  /** The newest edit sent for this control. */
  sent: number;
  /** The run these counts belong to. */
  run: string;
};

/**
 * The edit protocol for a value control, as the window keeps it
 * (componentValue.ts there): the phone owns what the person types, so a
 * render never drops characters. Each edit goes out numbered, and each render
 * tags the control with the newest edit that the panel had handled. A render
 * that has seen every edit is the panel's word; one that lags the person's
 * typing is an echo, and leaves what is shown alone. The count belongs to one
 * run: a fresh snapshot has handled none of the phone's edits.
 */
function useHostValue<T>(options: {
  value: T | undefined;
  defaultValue: T | undefined;
  fallback: T;
  acked: number | undefined;
  /** The control's change callback; absent with a `value`, the control is read-only. */
  callback: string | undefined;
  send: (callback: string, value: T, edit: number) => void;
}): { value: T; change: (next: T) => void; readOnly: boolean } {
  const { value, callback, send } = options;
  const acked = options.acked ?? 0;
  const run = useContext(PanelViewContext)?.run ?? "";
  const [state, setState] = useState<HostValueState<T>>(() => ({
    local: value ?? options.defaultValue ?? options.fallback,
    remote: value,
    acked,
    sent: 0,
    run,
  }));
  let current = state;
  if (state.run !== run) {
    current = { local: value !== undefined ? value : state.local, remote: value, acked, sent: 0, run };
    setState(current);
  } else if (!Object.is(state.remote, value) || state.acked !== acked) {
    const caughtUp = acked >= state.sent;
    current = { ...state, remote: value, acked, local: value !== undefined && caughtUp ? value : state.local };
    setState(current);
  }
  return {
    value: current.local,
    readOnly: value !== undefined && callback === undefined,
    change: (next: T) => {
      const edit = current.sent + 1;
      current = { ...current, local: next, sent: Math.max(current.sent, edit) };
      setState((previous) => ({ ...previous, local: next, sent: Math.max(previous.sent, edit) }));
      if (callback) send(callback, next, edit);
    },
  };
}

/**
 * A value control's state, read from its node: `prop` holds the panel's value
 * and `default…` where it starts without one, `change` names its callback, and
 * `args` is what the callback is given for a value (the value itself, unless said).
 */
export function useNodeValue<T>(
  node: ComponentNode,
  options: {
    read: (value: unknown) => T | undefined;
    fallback: T;
    prop?: string;
    change?: string;
    args?: (value: T) => unknown[];
  },
) {
  const view = usePanelView();
  const { read, fallback, prop = "value", change = "onChange", args = (value: T) => [value] } = options;
  return useHostValue<T>({
    value: read(node.props[prop]),
    defaultValue: read(node.props[`default${prop.charAt(0).toUpperCase()}${prop.slice(1)}`]),
    fallback,
    acked: editAckOf(node),
    callback: callbackOf(node.props[change]),
    send: (callback, value, edit) => view.send(callback, args(value), edit),
  });
}
