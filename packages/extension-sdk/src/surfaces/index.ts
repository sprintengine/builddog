// `@builddog/extension-sdk/surfaces`: a panel that the extension's worker owns
// as an A2UI 1.0 surface, and that every BuildDog client draws with its own
// controls. The worker writes the panel's layout once, with the builders here
// or with JSX for them, keeps its data in a shared model for each workspace
// and a view model for each viewer, and handles the named actions that
// viewers send. No code of the extension runs in a client.
//
//   import { action, bind, definePanel, each, Heading, List, ListItem, Stack } from '@builddog/extension-sdk/surfaces'
//
//   const tasks = definePanel({
//     id: 'tasks',
//     layout: Stack({ gap: 'md', children: [
//       Heading({ text: 'Tasks' }),
//       List({ label: 'Tasks', children: each('/tasks', 'id', ListItem({
//         title: bind('title'),
//         onPress: action('task.open', { context: { id: bind('id') } }),
//       })) }),
//     ] }),
//     load: () => ({ tasks: [] }),
//     actions: { 'task.open': ({ context, view }) => view.write('/view/open', context.id) },
//   })
//
//   export function activate(studio) {
//     studio.registerPanels([tasks])
//   }
//
// See the guide's components topic, and docs/design/extension-surfaces.md in
// the BuildDog repository for the contract.

// The builders and their props, listed by the drift test (test/generated-reference.test.ts).
// generated:surface-builders-exports:start
export {
  AgentIcon,
  type AgentIconProps,
  AgentPicker,
  type AgentPickerProps,
  Badge,
  type BadgeProps,
  Board,
  BoardCard,
  type BoardCardProps,
  type BoardProps,
  Box,
  type BoxProps,
  Button,
  type ButtonProps,
  Callout,
  type CalloutProps,
  Card,
  type CardProps,
  Checkbox,
  type CheckboxProps,
  Code,
  type CodeProps,
  CodeView,
  type CodeViewProps,
  Collapsible,
  type CollapsibleProps,
  DateTimeInput,
  type DateTimeInputProps,
  Dialog,
  type DialogProps,
  Drawer,
  type DrawerProps,
  EmptyState,
  type EmptyStateProps,
  Field,
  type FieldProps,
  Grid,
  type GridProps,
  Heading,
  type HeadingProps,
  Icon,
  IconButton,
  type IconButtonProps,
  type IconProps,
  Image,
  type ImageProps,
  Input,
  type InputProps,
  KeyValue,
  type KeyValueProps,
  Lane,
  LaneFoot,
  type LaneFootProps,
  type LaneProps,
  Link,
  type LinkProps,
  List,
  ListItem,
  type ListItemProps,
  type ListProps,
  Markdown,
  type MarkdownProps,
  Menu,
  MenuItem,
  type MenuItemProps,
  type MenuProps,
  Progress,
  type ProgressProps,
  RadioGroup,
  type RadioGroupProps,
  RelativeTime,
  type RelativeTimeProps,
  Row,
  type RowProps,
  Select,
  type SelectProps,
  Separator,
  type SeparatorProps,
  Skeleton,
  type SkeletonProps,
  Slider,
  type SliderProps,
  Spinner,
  type SpinnerProps,
  Stack,
  StackedProgress,
  type StackedProgressProps,
  type StackProps,
  type SurfaceFunctionArgs,
  Switch,
  type SwitchProps,
  Tab,
  Table,
  type TableProps,
  type TabProps,
  Tabs,
  type TabsProps,
  Text,
  Textarea,
  type TextareaProps,
  type TextProps,
  Toolbar,
  type ToolbarProps,
  Tree,
  type TreeItem,
  type TreeProps,
} from './components.js'
// generated:surface-builders-exports:end
export {
  action,
  bind,
  call,
  clear,
  compileLayout,
  each,
  set,
  SurfaceLayoutError,
  toggle,
  type Dynamic,
  type SurfaceActionInput,
  type SurfaceBuilder,
  type SurfaceCheckableProps,
  type SurfaceCheckInput,
  type SurfaceChildren,
  type SurfaceCommonProps,
  type SurfaceEach,
  type SurfaceLayout,
  type SurfaceMixedContent,
  type SurfaceNode,
  type SurfaceTextContent,
} from './layout.js'
export {
  definePanel,
  SURFACE_PANEL_LIMITS,
  type SurfaceActionEvent,
  type SurfaceActionHandler,
  type SurfaceEdit,
  type SurfaceInvoker,
  type SurfaceModel,
  type SurfaceModelReader,
  type SurfaceOpening,
  type SurfacePanel,
  type SurfacePanelDefinition,
  type SurfacePanelServer,
  type SurfaceViewActionEvent,
  type SurfaceViewActionHandler,
  type SurfaceViewer,
  type SurfaceViewWriter,
} from './panel.js'
export type { JsonObject } from './model.js'
export { SURFACE_MESSAGE_SIZE_LIMITS } from './measure.js'
export type { SurfaceDown, SurfaceMessage, SurfaceUp } from './envelope.js'
export { Fragment, jsx, jsxs, jsxDEV } from './jsx-runtime.js'
export type { JSX } from './jsx-runtime.js'
export type {
  SurfaceAction,
  SurfaceCheck,
  SurfaceComponent,
  SurfaceDataBinding,
  SurfaceFunctionCall,
} from '../components/types.js'
export { COMPONENT_CATALOG_ID } from '../components/surface-catalog.js'
