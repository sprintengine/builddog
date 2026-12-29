// The window's drawing of a surface panel: the tree that the surface reader
// made, checked against the catalogue (packages/extension-sdk/src/
// components/tree.ts), drawn with Studio's own controls. React's keyed
// reconciliation is the diff: each node keeps its key (the panel's, else its
// slot), so a reordered keyed list keeps each control, and what the person
// typed in it, where it is.
//
// A press or an edit goes back to the reader as a callback; the host
// (SurfacePanelView) names the revision it was made on. A press on a
// control that stood still grants the panel one gesture (componentGestures.ts).
// While `inert` (the panel cannot be reached now) nothing answers.

import { useLayoutEffect, useMemo, useRef, type JSX, type ReactNode } from 'react'

import type { ComponentChild, ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import { chartRangesOf } from './chartRanges'
import {
  COMPONENT_SETTLE_MS,
  createComponentGestureGeometry,
  createComponentGestureStability,
  type ComponentGestures,
} from './componentGestures'
import {
  BadgeView,
  CalloutView,
  CodeView_,
  CodeViewView,
  EmptyStateView,
  HeadingView,
  ImageView,
  KeyValueView,
  LinkView,
  MarkdownView,
  ProgressView,
  RelativeTimeView,
  SkeletonView,
  SpinnerView,
  TextView,
  UnsupportedView,
} from './componentsContent'
import { ColumnContext, ComponentsContext, GesturesProvider, type ComponentsContextValue } from './componentsContext'
import { MERGED_AWAY_PROP } from '../../../../../../packages/surface-reader/src/merge'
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
} from './componentsControls'
import {
  BoxView,
  CardView,
  CollapsibleView,
  FieldView,
  GridView,
  RowView,
  SeparatorView,
  StackView,
  TabsView,
  ToolbarView,
} from './componentsLayout'
import { AgentIconView, BoardView, IconView, StackedProgressView } from './componentsBoard'
import { AgentPickerView } from './componentsAgentPicker'
import { MenuView } from './componentsMenu'
import { DateTimeInputView } from './componentsDateTime'
import { DialogView, DrawerView } from './componentsOverlays'
import { ChartView, SparklineView, StatView, StepsView } from './componentsCharts'
import { SecretFieldView } from './componentsSecret'
import { TableView } from './componentsTable'
import { TimelineView } from './componentsTimeline'
import { TreeView } from './componentsTree'
import type { ComponentsViewProps } from './componentsViewTypes'
import type { CliRuntimeOption } from '../../ui/cliRuntimeCatalog'

type NodeView = (props: { node: ComponentNode; path: string }) => JSX.Element

const VIEWS: Record<string, NodeView> = {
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
  Code: CodeView_,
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
  Menu: MenuView,
  Dialog: DialogView,
  Drawer: DrawerView,
  DateTimeInput: DateTimeInputView,
  Chart: ChartView,
  Stat: StatView,
  Sparkline: SparklineView,
  Steps: StepsView,
  SecretField: SecretFieldView,
  Timeline: TimelineView,
}

/** One node, by its type; a Tab outside its Tabs, or a component this Studio does not draw, is a placeholder. */
function NodeView({
  node,
  path,
}: {
  node: ComponentNode | Extract<ComponentChild, { type: 'Unsupported' }>
  path: string
}) {
  if (node.type === 'Unsupported') return <UnsupportedView name={String(node.props.name)} />
  const View = VIEWS[node.type]
  if (!View) return <UnsupportedView name={node.type} />
  // An item of a machine that is away, in a door merged from several machines, is what was last seen there.
  if (node.props[MERGED_AWAY_PROP] === true)
    return (
      <div className="contents [&>*]:opacity-50" inert data-surface-away="">
        <View node={node} path={path} />
      </div>
    )
  return <View node={node} path={path} />
}

/**
 * How soon after a press in the panel an overlay that opens counts as opened by
 * the person: long enough for the panel's handler to run and render again.
 */
const PRESS_OPENS_OVERLAY_MS = 2000

// A view drawn without a host's list (a test, a shot) offers no runtime.
const NO_RUNTIMES: ReadonlyArray<CliRuntimeOption> = []

function renderChildren(children: ComponentChild[], path: string): ReactNode {
  return children.map((child, index) => {
    if (typeof child === 'string') return child
    const key = child.key ?? `#${index}`
    return <NodeView key={key} node={child} path={`${path}/${key}`} />
  })
}

export function ComponentsView({
  tree,
  revision,
  dispatch,
  grantGesture,
  openLink,
  readImage,
  saveSecret,
  inert,
  locale,
  run = '',
  agentRuntimes = NO_RUNTIMES,
  overlayRoot = null,
  besideRoot = null,
  pendingEdits,
}: ComponentsViewProps): JSX.Element {
  const container = useRef<HTMLDivElement | null>(null)
  // When the person last pressed or typed in the panel, its overlays included
  // (React's capture follows them through their portals).
  const lastPress = useRef(Number.NEGATIVE_INFINITY)
  const gestures = useMemo<ComponentGestures>(() => {
    const clock = () => performance.now()
    return { clock, stability: createComponentGestureStability(), geometry: createComponentGestureGeometry(clock) }
  }, [])

  // Every accepted tree is observed when it is drawn: a changed control starts its wait again.
  useLayoutEffect(() => {
    gestures.stability.observe(tree, gestures.clock())
  }, [tree, revision, gestures])
  // Positions are measured after every commit, and on a timer while waits run, so
  // a sibling that grew above a control is seen even when nothing else drew.
  useLayoutEffect(() => {
    gestures.geometry.setContainer(container.current)
    gestures.geometry.sample()
  })
  useLayoutEffect(() => {
    const timer = setInterval(() => gestures.geometry.sample(), COMPONENT_SETTLE_MS / 5)
    return () => clearInterval(timer)
  }, [gestures])

  const chartRanges = useMemo(() => chartRangesOf(tree), [tree])

  const value = useMemo<ComponentsContextValue>(
    () => ({
      send: (callback, args, edit) => {
        if (inert) return
        dispatch(callback, args, edit === undefined ? undefined : { edit })
      },
      grantGesture: (stood) => {
        if (!inert) grantGesture(stood)
      },
      openLink: (href) => {
        if (!inert) openLink(href)
      },
      readImage,
      ...(saveSecret ? { saveSecret } : {}),
      inert,
      locale,
      run,
      gestures,
      agentRuntimes,
      overlayRoot,
      besideRoot,
      pressedRecently: () => performance.now() - lastPress.current < PRESS_OPENS_OVERLAY_MS,
      chartRanges,
      renderChildren,
      ...(pendingEdits ? { editPending: (edit: number) => pendingEdits.includes(edit) } : {}),
    }),
    [
      dispatch,
      grantGesture,
      openLink,
      readImage,
      saveSecret,
      inert,
      locale,
      run,
      gestures,
      agentRuntimes,
      overlayRoot,
      besideRoot,
      chartRanges,
      pendingEdits,
    ],
  )

  return (
    <ComponentsContext.Provider value={value}>
      <GesturesProvider gestures={gestures}>
        <div
          ref={container}
          data-components-view=""
          data-inert={inert ? 'true' : undefined}
          inert={inert || undefined}
          onPointerDownCapture={() => {
            lastPress.current = performance.now()
          }}
          onKeyDownCapture={() => {
            lastPress.current = performance.now()
          }}
          className="flex min-h-0 min-w-0 flex-col gap-2 text-body text-[color:var(--text-default)]"
        >
          <ColumnContext.Provider value={true}>
            {tree ? <NodeView key={tree.key ?? '#root'} node={tree} path={`/${tree.key ?? '#root'}`} /> : null}
          </ColumnContext.Provider>
        </div>
      </GesturesProvider>
    </ComponentsContext.Provider>
  )
}
