import { useEffect, useLayoutEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import type { ComponentChild, ComponentNode, UnsupportedNode } from "../../../../../packages/extension-sdk/src/components/tree";
import { COMPONENT_SETTLE_MS } from "../../../../../packages/surface-reader/src/stationary";
import { useScreenBottomInset } from "../../../components/Screen";
import { useShowsSheets } from "../../../components/useScreenFront";
import { space } from "../../../theme/tokens";
import type { CliRuntime } from "../../conversations/launchLogic";
import { isAwayItem, phoneDraws, type PhoneDrawnComponent } from "../panelLogic";
import { BoardView } from "./board";
import {
  AgentIconView,
  BadgeView,
  CalloutView,
  CodeTextView,
  CodeViewView,
  EmptyStateView,
  HeadingView,
  IconView,
  ImageView,
  KeyValueView,
  LinkView,
  MarkdownView,
  ProgressView,
  RelativeTimeView,
  SkeletonView,
  SpinnerView,
  StackedProgressView,
  TextRun,
  TextView,
  UnsupportedView,
} from "./content";
import { ColumnContext, PanelViewContext, type PanelViewValue } from "./context";
import {
  ButtonView,
  CheckboxView,
  IconButtonView,
  InputView,
  ListItemView,
  ListView,
  RadioGroupView,
  SelectView,
  SliderView,
  SwitchView,
  TextareaView,
} from "./controls";
import { TableView, TreeView } from "./data";
import { PhoneGesturesContext, createPhoneGestures } from "./gestures";
import { BoxView, CardView, CollapsibleView, FieldView, GridView, RowView, SeparatorView, StackView, TabsView, ToolbarView } from "./layout";
import { DialogView, DrawerView, MenuView } from "./overlays";
import { AgentPickerView, DateTimeInputView } from "./pickers";
import { SecretFieldView } from "./secretField";
import { TimelineView } from "./timeline";

// A surface panel's tree in the phone's own controls. Each component the
// phone draws has its view here, and the registry's type makes the list in
// panelLogic.ts and this one agree. A component that the phone does not draw
// (a newer catalogue's, or one the reader could not read) is one plain
// sentence that names it.
//
// To draw another component: add its name to PHONE_DRAWN_COMPONENTS, write its
// view, and add it here.

type DrawnView = ComponentType<{ node: ComponentNode; path: string }>;

const VIEWS: Record<PhoneDrawnComponent, DrawnView> = {
  Stack: StackView,
  Row: RowView,
  Text: TextView,
  Heading: HeadingView,
  Button: ButtonView,
  IconButton: IconButtonView,
  Badge: BadgeView,
  Card: CardView,
  List: ListView,
  ListItem: ListItemView,
  Input: InputView,
  Switch: SwitchView,
  Select: SelectView,
  Separator: SeparatorView,
  Progress: ProgressView,
  Spinner: SpinnerView,
  EmptyState: EmptyStateView,
  Link: LinkView,
  Code: CodeTextView,
  Textarea: TextareaView,
  Checkbox: CheckboxView,
  RadioGroup: RadioGroupView,
  Slider: SliderView,
  Field: FieldView,
  Tabs: TabsView,
  Collapsible: CollapsibleView,
  Toolbar: ToolbarView,
  Grid: GridView,
  Table: TableView,
  Tree: TreeView,
  Markdown: MarkdownView,
  CodeView: CodeViewView,
  Image: ImageView,
  KeyValue: KeyValueView,
  Callout: CalloutView,
  Skeleton: SkeletonView,
  RelativeTime: RelativeTimeView,
  Box: BoxView,
  // A Board draws its own Lanes, and a Lane its BoardCards and LaneFoot.
  Board: BoardView,
  Icon: IconView,
  AgentIcon: AgentIconView,
  StackedProgress: StackedProgressView,
  AgentPicker: AgentPickerView,
  // A Menu draws its own MenuItems.
  Menu: MenuView,
  Dialog: DialogView,
  Drawer: DrawerView,
  DateTimeInput: DateTimeInputView,
  SecretField: SecretFieldView,
  Timeline: TimelineView,
};

/**
 * One node, by its type; a Tab outside its Tabs, or a component the phone does
 * not draw, is a sentence. A merged door's item from a server that is out of
 * reach is drawn dimmed, and it takes no touch.
 */
function NodeView({ node, path }: { node: ComponentNode | UnsupportedNode; path: string }) {
  if (node.type === "Unsupported") return <UnsupportedView name={String(node.props.name)} />;
  if (!phoneDraws(node.type)) return <UnsupportedView name={node.type} />;
  const Drawn = VIEWS[node.type];
  if (isAwayItem(node))
    return (
      <View pointerEvents="none" style={styles.away}>
        <Drawn node={node} path={path} />
      </View>
    );
  return <Drawn node={node} path={path} />;
}

function renderChildren(children: ComponentChild[], path: string): ReactNode {
  return children.map((child, index) => {
    if (typeof child === "string") return <TextRun key={`#${index}`} words={child} />;
    const key = child.key ?? `#${index}`;
    return <NodeView key={key} node={child} path={`${path}/${key}`} />;
  });
}

export type SurfaceTreeProps = {
  tree: ComponentNode | UnsupportedNode;
  revision: number;
  pendingEdits: readonly number[];
  run: string;
  inert: boolean;
  locale: string;
  runtimes: readonly CliRuntime[];
  /** A press or an edit, with its edit number when it has one. */
  send(callback: string, args: unknown[], edit?: number): void;
  grantGesture(stood: boolean): void;
  openLink(href: string): void;
  saveSecret?: PanelViewValue["saveSecret"];
  /** Above the tree, in the same scroll: the sentence of an action that the panel refused. */
  header?: ReactNode;
};

/** The panel's tree in its own scroll, which a dragged card or slider holds still. */
export function SurfaceTree({ tree, revision, pendingEdits, run, inert, locale, runtimes, send, grantGesture, openLink, saveSecret, header }: SurfaceTreeProps) {
  const gestures = useMemo(() => createPhoneGestures(), []);
  const [held, setHeld] = useState(false);
  const sheets = useShowsSheets();

  // Every accepted tree is observed when it is drawn: a changed control starts its wait again.
  useLayoutEffect(() => {
    gestures.stability.observe(tree, gestures.clock());
  }, [tree, revision, gestures]);
  // Positions are measured after every commit, and on a timer while waits run,
  // so a sibling that grew above a control is seen even when nothing else drew.
  // Under another screen nothing can be tapped, so nothing is timed there.
  useEffect(() => {
    gestures.geometry.sample(gestures.clock());
  });
  useEffect(() => {
    if (!sheets) return;
    const timer = setInterval(() => gestures.geometry.sample(gestures.clock()), COMPONENT_SETTLE_MS / 5);
    return () => clearInterval(timer);
  }, [gestures, sheets]);

  const value = useMemo<PanelViewValue>(
    () => ({
      send: (callback, args, edit) => {
        if (!inert) send(callback, args, edit);
      },
      grantGesture: (stood) => {
        if (!inert) grantGesture(stood);
      },
      openLink: (href) => {
        if (!inert) openLink(href);
      },
      inert,
      sheets,
      locale,
      run,
      runtimes,
      renderChildren,
      editPending: (edit) => pendingEdits.includes(edit),
      ...(saveSecret ? { saveSecret } : {}),
      holdScroll: setHeld,
    }),
    [send, grantGesture, openLink, saveSecret, inert, sheets, locale, run, runtimes, pendingEdits],
  );

  const footInset = useScreenBottomInset();
  return (
    <PanelViewContext.Provider value={value}>
      <PhoneGesturesContext.Provider value={gestures}>
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: space["4xl"] + footInset }]}
          keyboardShouldPersistTaps="handled"
          onScroll={(event) => gestures.geometry.setScroll(event.nativeEvent.contentOffset.y)}
          scrollEnabled={!held}
          scrollEventThrottle={16}
        >
          {header}
          <View pointerEvents={inert ? "none" : "auto"} style={inert ? styles.inert : null}>
            <ColumnContext.Provider value={true}>
              <NodeView key={tree.key ?? "#root"} node={tree} path={`/${tree.key ?? "#root"}`} />
            </ColumnContext.Provider>
          </View>
        </ScrollView>
      </PhoneGesturesContext.Provider>
    </PanelViewContext.Provider>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.xl, gap: space.lg },
  inert: { opacity: 0.6 },
  away: { opacity: 0.5 },
});
