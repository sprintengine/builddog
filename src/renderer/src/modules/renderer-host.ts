import type { ComponentType, LazyExoticComponent } from 'react'

import type {
  ModuleCallAnswer,
  ModuleMethodAccess,
  ModuleMethodContract,
  ModuleMethodContracts,
  ModuleMethodsClient,
} from '../../../shared/modules/methods'
import type { CapabilityManifest } from '../../../shared/modules/manifest'
import { COMMAND_REGISTRY } from '../commands/commandRegistry'
import { collapseDuplicateKeybindings } from '../commands/keybindings'
import type { CommandAvailability, CommandContribution, CommandScope, ModuleCommandContext } from '../commands/types'
import type { AppNotification, LayoutTemplate, WorkspaceModuleStateBag } from '../../../shared/workspace'
import { AGENT_RUNTIME_MODULE_ID } from './agent-runtime-id'
import type { ModuleFocusTabInput, ModuleTabFocuser } from './workspace-tabs'
import type { WorkspaceRunGlyph, WorkspaceRunGlyphProviderInput } from '../utils/workspaceRunGlyph'
import type { ModuleOpenChatInput, ModuleOpenChatResult } from '../../../shared/modules/conversation-service'
import { getWorkspaceChatOpener } from './chat-opener'
import { copy as appCopy } from '../../../shared/copy'

// Renderer-side host kernel. Mirrors the main-process MainHost: capability
// modules register their contributions (panels for now) into shared registries
// instead of the hardcoded factory switch + lazy-import block in
// WorkspaceLayout.tsx. Enablement is computed reactively from settings so a
// feature can be toggled without a reload.
//
// See docs/extension-authors/drop-in-extensions.md.

export type WorkspacePanelProps = {
  workspaceId: string
}

// A panel may be an eager component or a React.lazy() wrapper; both render the
// same way in JSX, and lazy keeps a disabled feature's bundle off the wire.
export type WorkspacePanelComponent =
  ComponentType<WorkspacePanelProps> | LazyExoticComponent<ComponentType<WorkspacePanelProps>>

export type WorkspaceTypeIconComponent = ComponentType<{ className?: string }>

export type WorkspaceTypeTopBarView = {
  component: string
  name: string
}

export type WorkspaceTypeSupervisorScope = 'global' | 'all-windows'

export type WorkspaceTypeSupervisorComponent = ComponentType | LazyExoticComponent<ComponentType>

export type WorkspaceTypeSupervisor = {
  Component: WorkspaceTypeSupervisorComponent
  scope: WorkspaceTypeSupervisorScope
}

/** Confirm copy for a type-contributed sidebar row action. */
export type WorkspaceTypeRowActionConfirm = {
  title: string
  body: string
  confirmLabel: string
  cancelLabel?: string
}

/**
 * The workspace fields a type's sidebar status hooks may read. The shell
 * passes a richer row (agents, clocks) — this is the published identity plus
 * the module bag.
 */
export type WorkspaceTypeSidebarWorkspace = {
  id: string
  name: string
  mode: WorkspaceRunGlyphProviderInput['mode']
  moduleState?: WorkspaceModuleStateBag
}

/**
 * Extra context-menu item on a sidebar row of this type. Gone with the
 * module; never a disabled core row. `confirm` opens the shell's confirm
 * modal before `run`.
 */
export type WorkspaceTypeRowAction = {
  id: string
  label: string
  variant?: 'danger'
  isVisible?: (workspace: WorkspaceTypeSidebarWorkspace) => boolean
  confirm?: (workspace: { name: string }) => WorkspaceTypeRowActionConfirm
  run: (workspaceId: string) => void | Promise<void>
}

export type WorkspaceTypeDefinition = {
  id: string
  label: string
  description: string
  icon: WorkspaceTypeIconComponent
  accentToken?: string
  searchTerms?: string[]
  createTemplate(): LayoutTemplate
  topBarViews?: {
    label: string
    views: WorkspaceTypeTopBarView[]
  }
  deriveRunGlyph?(workspace: WorkspaceRunGlyphProviderInput): WorkspaceRunGlyph | null
  /** Glyph beside the sidebar row title for workspaces of this type. */
  RowMark?: WorkspaceTypeIconComponent
  /** Extra context-menu items on this type's sidebar rows. */
  rowActions?: WorkspaceTypeRowAction[]
  supervisors?: WorkspaceTypeSupervisor[]
  pickerOrder?: number
  /**
   * Keep the type registered (so its runtime workspaces still resolve, render,
   * and get created programmatically) but withhold it from the new-workspace
   * creation picker. For a runtime-only container the user never creates by
   * hand — one a module's own door creates instead. The picker analog of
   * `isHiddenFromRail`.
   */
  hiddenFromPicker?: boolean
  /**
   * Keep the type registered (so its runtime workspaces still resolve, render,
   * and get created programmatically) but withhold those workspaces from the
   * normal workspace rail — Projects list, keyboard switch targets, and
   * command-palette results. For a type whose own door surface took over
   * finding and steering the workspaces, so listing them again under one
   * project would claim they belong there. Hidden means hidden from
   * DISCOVERY: the workspace stays in the store, in window assignments, and
   * explicitly activatable. The rail analog of `hiddenFromPicker`.
   */
  hiddenFromRail?: boolean
}

export type RegisteredWorkspaceTypeDefinition = WorkspaceTypeDefinition & {
  moduleId: string
}

// Files-tree context-menu actions. The explorer
// renders enabled-module contributions under a heading named for the module,
// gone with it, never a disabled core row.
export type FileActionEntry = {
  name: string
  path: string
  isDir: boolean
  gitDeleted?: boolean
}

export type FileActionContext = {
  workspaceId: string
  workspaceRoot: string
  entries: readonly FileActionEntry[]
}

export type FileActionState = 'enabled' | 'disabled'

export type FileAction = {
  id: string
  label: string
  order?: number
  getLabel?: (context: FileActionContext) => string
  isVisible?: (context: FileActionContext) => boolean
  getState?: (context: FileActionContext) => FileActionState
  run: (context: FileActionContext) => void | Promise<void>
}

export type RegisteredFileAction = FileAction & {
  moduleId: string
}

// A deep-link action a module contributes for its own notifications. The
// provider is keyed by the notification `source`
// it owns, enablement-gated, and returns serializable-data-driven actions. An
// action's run() composes shell capabilities (revealWorkspace) — the
// notification record itself never carries a callback (it persists to
// localStorage). The shell supplies a generic workspace-reveal fallback when no
// provider matches, so Open works for every workspace type; a provider only
// adds deeper focus on top.
export type NotificationActionContext = {
  notification: AppNotification
  /** Shell capability: switch the active workspace in the current window. */
  revealWorkspace(workspaceId: string): void
}

export type NotificationAction = {
  id: string
  label: string
  isVisible?(context: NotificationActionContext): boolean
  run(context: NotificationActionContext): void | Promise<void>
}

export type NotificationActionProvider = {
  /**
   * The notification source this provider owns — the emitter tag its module
   * writes. A module's own `notify` rows are keyed by its module id, so a
   * provider registered with `source: host.moduleId` adds actions to them; a
   * third-party module may register no other source.
   */
  source: string
  resolveActions(context: NotificationActionContext): NotificationAction[]
}

export type RegisteredNotificationActionProvider = NotificationActionProvider & {
  moduleId: string
}

// A command contributed by a module. Unlike shell CommandDefinitions, module
// commands carry their handler callback directly — handlerPath indirection is
// a shell-internal idiom. The registered command id is namespaced
// `<moduleId>.<id>`, so user keybinding overrides persist by full id and
// survive module disable/enable cycles (storage keeps them; consumers filter
// by enablement instead).
export type ModuleCommandDefinition = {
  /** Bare command id; the registered id becomes `<moduleId>.<id>`. */
  id: string
  title: string
  /** Grouping label in the palette and Shortcuts settings, e.g. the module's display name. */
  category: string
  /**
   * `panel:<moduleId>` gates on "a workspace whose mode belongs to my module
   * is active" — the shell derives it from the workspace-type registry.
   */
  scopes: readonly CommandScope[]
  defaultKeybindings?: readonly string[]
  /**
   * Either shell availability preconditions, or a predicate over the
   * published `ModuleCommandContext` view — the module path for "offer this
   * only when…" without growing the shell's availability enum per module.
   */
  availability?: readonly CommandAvailability[] | ((context: ModuleCommandContext) => boolean)
  allowInEditableTarget?: boolean
  /**
   * The handler. It receives the same `ModuleCommandContext` the availability
   * predicate was evaluated against, from the window the command ran in — so
   * "this workspace" is the one the person was looking at. A zero-argument
   * handler is still a valid one.
   */
  run: (context: ModuleCommandContext) => void | Promise<void>
}

export type RegisteredModuleCommand = CommandContribution & {
  moduleId: string
  run: (context: ModuleCommandContext) => void | Promise<void>
}

// A Settings overlay section contributed by a module. The host owns
// persistence: section values live in the module's `module:<id>` namespace
// inside the existing app-settings storage (never a new store or file), so
// they survive module disable/enable cycles and app restarts.
export type SettingsSectionProps = {
  values: Readonly<Record<string, unknown>>
  /** Persist one value in the module's namespace; `undefined` deletes the key. */
  setValue: (key: string, value: unknown) => void
}

export type SettingsSectionComponent =
  ComponentType<SettingsSectionProps> | LazyExoticComponent<ComponentType<SettingsSectionProps>>

// Brand constraint: icons follow the house glyph pattern (24×24 viewBox,
// fill="none", currentColor strokes). The Settings rail sizes and tints the
// glyph via className; a module must not bake in its own colors.
export type SettingsSectionIconComponent = ComponentType<{ className?: string }>

export type SettingsSectionDefinition = {
  id: string
  label: string
  /** One-line rail description; the overlay falls back to naming the owning module. */
  description?: string
  icon: SettingsSectionIconComponent
  /** Eager component or React.lazy() wrapper, mirroring WorkspacePanelComponent. */
  Component: SettingsSectionComponent
  /** Sort hint among contributed sections; built-in tabs always render first. */
  order?: number
}

export type RegisteredSettingsSection = SettingsSectionDefinition & {
  moduleId: string
}

/**
 * A waiting-count a module contributes for one of its doors' rows.
 * The shell's badge hook reads this instead of importing a module's run index;
 * the row is absent with the module, so a count with no row never appears.
 */
export type DoorBadgeContribution = {
  /**
   * The row that wears the count: a fixed id (`design`, `plugins`, `skills`)
   * for a bundled module, or, for an installed module, the id of a global
   * surface it registered. The Extensions page draws the row. A surface with several `views`
   * wears it on its first row.
   */
  rowId: string
  /** Live items on this door waiting on the operator. Not a React hook. */
  getWaitingCount(): number
  subscribe(onChange: () => void): () => void
  /**
   * Notification source whose unnamed rows fall to this door. An emitter that
   * knows the row still sets `extensionsRow` on the notification itself.
   */
  notificationSource?: string
}

export type RegisteredDoorBadge = DoorBadgeContribution & {
  moduleId: string
}

// A control a module contributes to the app's top bar (the title-strip control
// cluster BandActions renders). The item is a self-contained zero-prop component that owns its full behavior — state,
// tooltip, action — exactly like the shell's own top-bar controls; the host
// only owns placement + gating. Consumers filter by the owning module's
// enablement and sort by `order`, so a module toggle adds/removes its control
// live, without a reload, at a deterministic slot.
export type TopBarItemComponent = ComponentType | LazyExoticComponent<ComponentType>

export type TopBarItemDefinition = {
  id: string
  /**
   * Sort key among contributed top-bar items; lower renders first, ties break
   * on id. The shell's own controls are not part of this ordering — contributed
   * items render together in the bar's module slot (after Notifications).
   */
  order: number
  /** The control. Rendered as its own element so it may use hooks and own its behavior. */
  Component: TopBarItemComponent
}

export type RegisteredTopBarItem = TopBarItemDefinition & {
  moduleId: string
}

// The glyph a surface contributes for whatever chrome names it — an app-rail
// square, a row on the Extensions page, a view row. Sized by the shell through
// `className`.
export type SurfaceIconComponent = ComponentType<{ className?: string }>

// One view of a surface that is several things to the person (2026-09-05).
// The agent-runtime module registers ONE `extensions` surface, but Plugins
// and Skills are two separate destinations to the operator, so each is a view.
// The module owns a view's name, its glyph and how the surface lands on it,
// and the shell never learns a module's internal sections: it opens a view,
// and the window's history names it.
//
// A surface with no views is one place, which is every surface but the
// catalogue today.
export type SurfaceViewDefinition = {
  /**
   * Unique within the surface. This is the id the surface publishes while it is
   * showing this view (`publishSurfaceView`), which is how the shell and the
   * window's history know which view the surface is on.
   */
  id: string
  /** The row's label and accessible name. Non-empty; sentence case. */
  label: string
  /** The row's glyph; the shell sizes it via className. */
  Icon: SurfaceIconComponent
  /**
   * Land the surface on this view. Runs BEFORE the shell opens the surface, so
   * a deep-link latch dispatched here is drained by the surface as it mounts —
   * the order every other deep-link opener uses. This replaces `onOpen` for a
   * view row: a view IS a target, so there is no stale latch to discard.
   */
  open: () => void
}

// A door-routed full-page surface a module contributes (global-surfaces epic
// 1704). The companion to a sidebar nav door: the door calls
// `openGlobalSurface(id)` on the local window's store, and WorkspaceManager
// mounts the surface registered under that same id over the workspace card
// region (gated on the owning module's enablement). Splitting the surface
// component out of the shell is what lets the Automations/Reviews door tasks
// register their page without editing WorkspaceManager/WorkspaceSidebar. The
// component is zero-prop and owns its own data/state, exactly like a panel.
export type GlobalSurfaceComponent = ComponentType | LazyExoticComponent<ComponentType>

// Where a door's own rail goes while the door is open (Extensions drawer
// ruling, 2026-09-05).
//
//   sidebar — the context-rail swap: the door's rail REPLACES the
//             app sidebar's column for the length of the visit: for a door
//             whose rail is a list the person walks, and which is the
//             navigation while it is open.
//   inline  — the rail renders inside the card region beside the canvas, and
//             the sidebar column keeps whatever it was showing. This is what
//             the ruling means by "the drawer stays put": a door that IS a row
//             of the Extensions drawer must not take the drawer away, or the
//             one column of navigation would vanish the moment it was used.
export type SurfaceRailPlacement = 'sidebar' | 'inline'

export type GlobalSurfaceDefinition = {
  /** Matches the id the door opens via `openGlobalSurface`. Non-empty; unique. */
  id: string
  /**
   * User-facing name for the surface — its row's label on the Extensions page, the door
   * bar's fallback title, and the absent-door explainer's heading. Decoupled
   * from the id ("Plugins" over id `extensions`). Optional: the shell falls back
   * to the capitalised id. Non-empty when given.
   */
  label?: string
  /**
   * The glyph for chrome that names this surface — its row on the Extensions
   * page, an app-rail square. Optional for the same reason `label` is.
   */
  Icon?: SurfaceIconComponent
  /**
   * Called just before the shell opens this surface from a PLAIN opener (a rail
   * glyph, a row on the Extensions page) — one landing on the surface's default view. Discard
   * stale deep-link latches here: the Plugins surface drains a pending view
   * target on mount, so a latch left by a dispatch that never mounted would
   * otherwise reroute a plain open. Deep-link openers dispatch their own state
   * and bypass this.
   */
  onOpen?: () => void
  /**
   * The views this one surface offers, when it is more than one
   * destination to the person. Absent (the common case) means one row, named by
   * `label` and drawn with `Icon`.
   */
  views?: readonly SurfaceViewDefinition[]
  /** Where the door's rail goes. Defaults to `sidebar`, which takes the sidebar column. */
  railPlacement?: SurfaceRailPlacement
  /**
   * A glyph on the app rail, below the app's own glyphs, that opens this
   * surface: an extension's door that names a `railIcon`. `group` and
   * `position` put it in rail order: by group (the extension's name), then by
   * the module, then by position (the door's place in its extension.json).
   */
  appRail?: { Icon: SurfaceIconComponent; group: string; position: number }
  /** The full-page surface. Eager or React.lazy(), mirroring WorkspacePanelComponent. */
  Component: GlobalSurfaceComponent
}

export type RegisteredGlobalSurface = GlobalSurfaceDefinition & {
  moduleId: string
}

// A modal surface a module contributes (doors→modals, 2026-09-01). The modal
// counterpart to a door's nav-entry + global-surface pair: the surface mounts
// inside the shell's modal shell over whatever the window is showing, floating
// over the card region rather than routing it. The body is zero-prop and exits
// through SurfaceExitContext, exactly as it would through a door's back
// chevron.
//
// The registry STAYS, and it is deliberately no longer the main road (Extensions
// drawer ruling, 2026-09-05). Automations, Design and Plugins/Skills went back
// to being doors, so nothing the shell's own chrome offers is a modal
// any more; what is left here is Reviews, opened from the workspace pane strip
// because a walkthrough is Monaco beside a transcript and the pane column is too
// narrow to read it in. That is the shape a modal surface is FOR — a
// pick-and-close task floated over work that stays put — and a third-party
// module has the same need, so the extension point outlives the four surfaces
// that were pushed through it. Settings and the Diff popout are core and never
// register here; their ids are reserved below so a module cannot claim them.
//
// `views` is deliberately NOT offered here. A view is a row of the Extensions
// drawer, and the drawer is made of doors: a modal floats over the card region
// without routing it, so a drawer row that opened one would leave the drawer
// pointing at a surface the region does not hold.
// What a modal body is handed (2026-09-10). A modal floats over work that
// stays put, so "which work?" is the one piece of context the shell knows and
// the body cannot derive: `openModalSurface(id, { workspaceId })` records the
// workspace the opener acted from — the pane strip passes its own — and the
// mount forwards it here. Optional, because an opener that is not a
// workspace's (a command, a notification) records none; a zero-prop component
// still satisfies this type, so a body that does not care ignores it.
export type ModalSurfaceComponentProps = {
  workspaceId?: string
}

export type ModalSurfaceComponent =
  ComponentType<ModalSurfaceComponentProps> | LazyExoticComponent<ComponentType<ModalSurfaceComponentProps>>

// The pane-strip row a modal surface contributes (D7, 2026-09-10). A modal is
// opened from inside the content it floats over, and for a workspace-scoped
// task that content is the workspace pane: its "+" menu and its empty-state
// launcher list the kinds this workspace can open. Reviews was a hard-coded
// row there; this is the seam that replaces it, so an installed module puts
// its own row in the same list without editing the shell.
export type ModalSurfaceLauncher = {
  /** The row's name, e.g. "Reviews". Non-empty; sentence case. */
  label: string
  /**
   * The key that opens the row while the menu or the launcher has focus.
   * Exactly one character; uppercased by the host. A letter a static row (or
   * an earlier contributed one) already owns is dropped — the row keeps its
   * label and glyph and simply has no shortcut, because the shell's own kinds
   * must not lose their keys to an installed module.
   */
  letter: string
  /** The row's mark, in both the menu and the launcher card. */
  Glyph: SurfaceIconComponent
}

export type ModalSurfaceDefinition = {
  /** Matches the id opened via `openModalSurface`. Non-empty; unique. */
  id: string
  /**
   * Sort key among modal surfaces; lower first, ties break on id.
   *
   * Optional, because nothing renders a LIST of modal surfaces any more. It
   * ordered the trigger glyphs in the sidebar footer's settings cluster
   * (doors→modals, 2026-09-01); the Extensions drawer ruling (2026-09-05) sent
   * every destination the shell's chrome offers back to being a door and
   * retired the cluster, so a modal surface is now opened from inside the
   * content it floats over and orders nothing. Kept rather than deleted so a
   * module that declares it still compiles, and so the field is there if a
   * future surface lists these again.
   */
  order?: number
  /**
   * The surface's user-facing name — the dialog's accessible name and its bar
   * title, decoupled from the id. Non-empty; sentence case.
   */
  label: string
  /** A glyph for chrome that names this surface. Optional for the same reason `order` is: the pane launcher below carries its own. */
  Icon?: SurfaceIconComponent
  /**
   * Contribute this surface's row to the workspace pane's kind list (the "+"
   * menu and the empty-state launcher). Absent means the module opens the
   * modal from somewhere of its own instead.
   */
  launcher?: ModalSurfaceLauncher
  /**
   * Called just before the shell opens this modal from a plain opener. Discard
   * stale deep-link latches here, exactly as a door's `onOpen` does.
   */
  onOpen?: () => void
  /** The modal body. Eager or React.lazy(), mirroring GlobalSurfaceComponent. */
  Component: ModalSurfaceComponent
}

export type RegisteredModalSurface = ModalSurfaceDefinition & {
  moduleId: string
}

// One contributed pane row, resolved: the launcher plus the surface it opens
// and the module that owns it, so the pane can gate the row on enablement and
// route the pick back to `openModalSurface`.
export type RegisteredModalSurfaceLauncher = ModalSurfaceLauncher & {
  surfaceId: string
  moduleId: string
}

/** One call of a module's own method, as the window's Studio client carries it. */
export type ModuleMethodCall = {
  moduleId: string
  method: string
  access: ModuleMethodAccess
  params: unknown
  /** An operate's command id: given by the caller, or made for the call. */
  commandId?: string
}

// Caller of a module's declared methods: modules/index.ts wires it over the
// window's Studio client (`extension.read` / `extension.operate`). It never throws:
// every refusal, the host's or the module's, is an answer.
export type ModuleMethodCaller = (call: ModuleMethodCall) => Promise<ModuleCallAnswer<ModuleMethodContract>>

// ── Shell feedback, links and context for module code ──────────────────────

/** A toast's tone: the toast region's own vocabulary (components/ui/tokens `Tone`). */
export type ModuleToastTone = 'neutral' | 'accent' | 'good' | 'warn' | 'error'

/**
 * Transient feedback — the answer to "did it work?" after a command or a click
 * in a door. Rides the app's one toast region, under the module's name, and
 * leaves on its own (polite tones after 5 s, warn and error after 10 s,
 * held while hovered). Anything the person must be able to find again belongs
 * in the log (`MainHost.notify`), not here.
 */
export type ModuleToastInput = {
  tone: ModuleToastTone
  /** One line, sentence case. Non-empty; clipped at 200 characters. */
  message: string
  /** An optional second line; clipped at 500 characters. */
  detail?: string
  /** At most one button. Pressing it runs `run` and dismisses the toast. */
  action?: { label: string; run: () => void | Promise<void> }
}

/** What the shell's toast region takes from a module toast; the module's name is stamped by the host. */
export type ModuleToastSink = (input: ModuleToastInput & { moduleId: string; moduleName: string }) => () => void

export type ModuleOpenExternalResult =
  { ok: true } | { ok: false; code: 'invalid_url' | 'unavailable' | 'failed'; message: string }

/** The shell's own external-link path (`window.api.openExternal`): the system browser, never this window. */
export type ModuleExternalLinkOpener = (url: string) => Promise<{ ok: true } | { ok: false; message: string }>

// The window's host: what the app's own modules register through, and the
// source of the `studio` an extension's surfaces are handed (a narrower view,
// the SDK's RendererHost, picked in extension-surfaces.ts). The register calls
// are the shell's own; an extension declares its contributions in
// extension.json and the loader registers them on its behalf.
export type RendererHost = {
  /**
   * This module's id: the one its manifest declares, which every scoped call
   * is stamped with — the module its `methods` calls reach, the `source`
   * its notification rows are filed under.
   */
  readonly moduleId: string
  registerPanel(componentId: string, component: WorkspacePanelComponent): void
  registerWorkspaceType(definition: WorkspaceTypeDefinition): void
  /**
   * Contribute a Files-tree context-menu action. The explorer renders
   * enabled-module contributions under a heading named for this module.
   * Duplicate ids throw. The row is absent when this module is off.
   */
  registerFileAction(action: FileAction): void
  registerNotificationActionProvider(provider: NotificationActionProvider): void
  registerCommand(definition: ModuleCommandDefinition): void
  registerSettingsSection(definition: SettingsSectionDefinition): void
  /**
   * Contribute the waiting-count a door's row wears on the Extensions page:
   * `rowId` is the id of one of this module's global surfaces (or a fixed row
   * id, for a bundled module). The shell merges it with the row's unread log news — this
   * module's `notify` rows that name the door as their `target` — and the
   * app rail's Extensions square sums the rows. The contribution is gone with
   * the module, so a count with no row never appears. Duplicate `rowId` is a
   * registration error.
   */
  registerDoorBadge(contribution: DoorBadgeContribution): void
  /**
   * Contribute a control to the app's top bar (the title-strip control
   * cluster). Registered unconditionally at boot; the bar filters by this
   * module's enablement and orders by `order`, so a module toggle shows/hides
   * the control without a reload. Duplicate ids throw.
   */
  registerTopBarItem(definition: TopBarItemDefinition): void
  /**
   * Contribute a door-routed full-page surface (global-surfaces epic 1704),
   * mounted by WorkspaceManager over the workspace card region when a door
   * opens it via `openGlobalSurface(id)`. A `label` + `Icon` make it offerable
   * by the shell's own chrome (a row on the Extensions page, an app-rail
   * square); `views` splits it into several views; `railPlacement` says whether its
   * rail takes the sidebar column or renders beside its canvas. Registered
   * unconditionally at boot; the mount gates on this module's live enablement.
   * Duplicate ids throw, as does the reserved `extensions-home`.
   */
  registerGlobalSurface(definition: GlobalSurfaceDefinition): void
  /**
   * Contribute a modal surface: a body the shell mounts in its modal shell when
   * `openModalSurface(id)` opens it, floating over whatever owns the card
   * region. For a pick-and-close task over work that stays put — the shape
   * Reviews has; the product's own destinations are pages. Registered unconditionally at boot; the mount gates on
   * this module's enablement. Duplicate and reserved ids throw.
   *
   * `launcher` contributes the surface's row to the workspace pane's kind
   * list (the "+" menu and the empty-state launcher) — the trigger Reviews
   * had hard-coded there. A malformed launcher (empty label, a `letter` that
   * is not exactly one character, a missing Glyph) throws at registration.
   */
  registerModalSurface(definition: ModalSurfaceDefinition): void
  /**
   * Open one of THIS module's global surfaces, as if its door had been picked.
   * False for an id this module did not register, while the module is
   * disabled, or before the shell has wired its surface opener.
   */
  openGlobalSurface(id: string): boolean
  /**
   * Call the methods this module's own `entry.main` declared with
   * `MainHost.registerMethods`, typed by the module's contract: `read` offers
   * the methods declared `read`, `operate` the ones declared `operate`. They
   * travel over the window's Studio connection (`extension.read` /
   * `extension.operate`) to the server the module runs on, and never throw: a
   * refusal, the module's own or the host's (`extension_unavailable`,
   * `extension_method_unknown`, `invalid_params`, …), is an answer.
   */
  methods<Cs extends ModuleMethodContracts = ModuleMethodContracts>(): ModuleMethodsClient<Cs>
  /**
   * Focus a tab in a chat that this window holds, on any machine: a chat by
   * its agent id (its tab added if missing) or a file tab by workspace-relative
   * path. The chat comes to the front only once the agent or the file's tab is
   * known to be there. False, with nothing moved, when this window holds no
   * such chat or the file has no tab. Throws with a named cause when agent
   * runtime is unavailable.
   */
  focusTab(input: ModuleFocusTabInput): boolean
  /**
   * Open a chat in a workspace and focus it; the prompt lands as a draft
   * unless `send: true`. `name` titles it, and `dedupeKey` focuses the chat
   * this module opened under that key instead of opening another. Answers
   * `unavailable` until the shell registers its opener (see chat-opener.ts).
   * A draft requires `chat:draft` or `conversation:operate`; `send: true`
   * requires `conversation:operate`.
   */
  openChat(input: ModuleOpenChatInput): Promise<ModuleOpenChatResult>
  /**
   * Show a toast: transient feedback in the app's toast region, under this
   * module's name. Returns its dismisser. An empty message or an unknown tone
   * throws; while this module is disabled, or before the window has wired its
   * toast region, nothing shows and the dismisser is a
   * no-op.
   */
  toast(input: ModuleToastInput): () => void
  /**
   * The workspace this window is showing, or null — none is open, or a door
   * holds the card region with no workspace behind it. Null before the shell
   * wires workspace state.
   */
  getActiveWorkspaceId(): string | null
  /**
   * Open an http(s) URL in the system browser, through the app's own
   * external-link path — never in this window. Anything else is refused as
   * `invalid_url` before it leaves the renderer; `unavailable` while this
   * module is disabled or before the window has wired its link opener.
   */
  openExternal(url: string): Promise<ModuleOpenExternalResult>
}

// The kernel owns the registries and is consumed by the factory/rail. Modules
// register through a scoped `hostFor(moduleId)` (mirroring the main-process
// MainKernel) so each panel records its owning module — that's what lets the
// factory gate a host panel by its module's enablement without a per-feature
// switch arm.
export type RendererKernel = {
  /**
   * `manifest` carries the permissions `openChat` checks; a host made without
   * one has declared nothing.
   */
  hostFor(moduleId: string, manifest?: CapabilityManifest): RendererHost
  getPanel(componentId: string): WorkspacePanelComponent | undefined
  /** The capability module that registered the panel, for enablement gating. */
  getPanelModule(componentId: string): string | undefined
  getWorkspaceType(id: string): RegisteredWorkspaceTypeDefinition | undefined
  getWorkspaceTypes(moduleEnabled?: (moduleId: string) => boolean): RegisteredWorkspaceTypeDefinition[]
  getWorkspaceTypeModule(id: string): string | undefined
  getFileActions(): RegisteredFileAction[]
  getNotificationActionProviders(moduleEnabled?: (moduleId: string) => boolean): RegisteredNotificationActionProvider[]
  getModuleCommand(commandId: string): RegisteredModuleCommand | undefined
  getModuleCommands(moduleEnabled?: (moduleId: string) => boolean): RegisteredModuleCommand[]
  /**
   * The one merge point for the command pipeline: the static shell registry
   * followed by enabled module commands. The palette, the keyboard dispatcher,
   * and the Shortcuts settings tab all consume this so a module toggle removes
   * (and re-enabling restores) a command everywhere at once, without a reload.
   * Shell commands come first, so on a duplicate binding at equal scope
   * specificity the dispatcher keeps firing the built-in.
   */
  getCommandContributions(moduleEnabled?: (moduleId: string) => boolean): CommandContribution[]
  /**
   * Contributed Settings sections for enabled modules, in stable order
   * (order hint, then id) regardless of registration order, so the rail reads
   * the same across reloads. The overlay renders these after built-in tabs.
   */
  getSettingsSections(moduleEnabled?: (moduleId: string) => boolean): RegisteredSettingsSection[]
  /**
   * Door / nav-entry waiting-count contributions for enabled modules, in
   * registration order. The badge hook reads these instead of a module's run
   * index.
   */
  getDoorBadges(moduleEnabled?: (moduleId: string) => boolean): RegisteredDoorBadge[]
  /**
   * Contributed top-bar controls for enabled modules, sorted by `order` then
   * id so the bar reads the same across reloads. BandActions renders
   * these in the bar's module slot, so a module toggle adds/removes a control
   * without a reload.
   */
  getTopBarItems(moduleEnabled?: (moduleId: string) => boolean): RegisteredTopBarItem[]
  /**
   * The full-page surface registered under `id`, with its owning module — so
   * WorkspaceManager can gate the mount on that module's enablement. Undefined
   * when no surface (or a disabled/absent module's surface) claims the id.
   */
  getGlobalSurface(id: string): RegisteredGlobalSurface | undefined
  /**
   * All contributed full-page surfaces for enabled modules, in stable order
   * (id) regardless of registration order. The mount resolves a single surface
   * by id; this listing exists for parity with the other registries.
   */
  getGlobalSurfaces(moduleEnabled?: (moduleId: string) => boolean): RegisteredGlobalSurface[]
  /**
   * The modal surface registered under `id`, with its owning module — so the
   * modal mount can gate on that module's enablement. Undefined when no
   * surface claims the id.
   */
  getModalSurface(id: string): RegisteredModalSurface | undefined
  /**
   * Contributed modal surfaces for enabled modules, sorted by `order` then id
   * so the settings-cluster trigger glyphs read the same across reloads.
   */
  getModalSurfaces(moduleEnabled?: (moduleId: string) => boolean): RegisteredModalSurface[]
  /**
   * The pane rows contributed by modal surfaces that declare a `launcher`, in
   * the same stable order as `getModalSurfaces`. The workspace pane composes
   * these after its own static kinds (composePaneKinds), so a module's row
   * lands in the "+" menu and the empty-state launcher without the shell
   * knowing what it is.
   */
  getModalSurfaceLaunchers(moduleEnabled?: (moduleId: string) => boolean): RegisteredModalSurfaceLauncher[]
  /**
   * Enablement source for host methods that must gate on a module's live
   * enablement without a caller-supplied predicate (`focusTab`, `toast` and the openers).
   * Wired once at boot by modules/index.ts from the workspace store; absent
   * (early boot, tests) every module is treated as enabled.
   */
  setModuleEnablementResolver(resolver: (moduleId: string) => boolean): void
  /**
   * Take out everything one module registered (panels, commands, actions,
   * sections, doors, top bar items, surfaces, its subscriptions), so an
   * extension whose extension.json or files changed while the window is open
   * can register again as it is now.
   */
  forgetModule(moduleId: string): void
  /**
   * Read that same resolver, for the few shell helpers that need "is this
   * module on?" but must not import the workspace store — importing it from a
   * module the store's own slices reach would close a cycle. Absent a resolver
   * (early boot, tests) every module reads as enabled, matching the
   * `!moduleEnabled ||` rule every registry lookup already applies.
   */
  isModuleEnabled(moduleId: string): boolean
  /**
   * Surface backend for `RendererHost.openGlobalSurface`. Wired once at boot by
   * modules/index.ts over the workspace store's own opener; absent (early
   * boot, tests) it answers false.
   */
  setSurfaceOpener(opener: (surfaceId: string) => void): void
  /**
   * Caller for `RendererHost.methods`. Wired once at boot by modules/index.ts
   * over the window's Studio client; absent (tests, windowless bundles) a call
   * is answered `unavailable`.
   */
  setModuleMethodCaller(caller: ModuleMethodCaller): void
  /**
   * Tab-focus backend for `RendererHost.focusTab`. Wired once at boot by
   * modules/index.ts over the workspace store and the layout tab helpers.
   */
  setTabFocuser(focuser: ModuleTabFocuser): void
  /**
   * The toast region behind `RendererHost.toast`, set by the window's toast
   * host while it is mounted and cleared (null) when it unmounts. Absent,
   * a toast shows nothing.
   */
  setToastSink(sink: ModuleToastSink | null): void
  /** The link path behind `RendererHost.openExternal`. Absent, it answers `unavailable`. */
  setExternalLinkOpener(opener: ModuleExternalLinkOpener): void
  /** Source for `RendererHost.getActiveWorkspaceId`. Absent, it reads null. */
  setActiveWorkspaceSource(source: () => string | null): void
  /**
   * A module notification row's Open: the opener for `target` when it names
   * one of `moduleId`'s own global surfaces (and, given, one of its views) and
   * the module is enabled; null otherwise — a row can never open another
   * module's door. Runs the view's `open` (or the surface's `onOpen`) first,
   * the order every deep-link opener uses.
   */
  moduleSurfaceTargetOpener(moduleId: string, target: { surfaceId: string; viewId?: string }): (() => void) | null
}

// Door ids that belong to the app's own pages: the Extensions home, Settings,
// Usage and Agents. No module may register a door by one of them.
const APP_PAGE_SURFACE_IDS: ReadonlySet<string> = new Set(['extensions-home', 'settings', 'usage', 'residents'])

const MAX_TOAST_MESSAGE_LENGTH = 200
const MAX_TOAST_DETAIL_LENGTH = 500
const TOAST_TONES: ReadonlySet<string> = new Set<ModuleToastTone>(['neutral', 'accent', 'good', 'warn', 'error'])

// What `openExternal` takes: an absolute http(s) URL and nothing else, checked
// before it leaves the renderer (main's own check stays the last word).
function externalHttpUrl(url: unknown): string | null {
  if (typeof url !== 'string' || url.trim().length === 0) return null
  try {
    const parsed = new URL(url.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (parsed.username || parsed.password) return null
    return parsed.toString()
  } catch {
    return null
  }
}

const SHELL_COMMAND_IDS: ReadonlySet<string> = new Set(COMMAND_REGISTRY.map((command) => command.id))

// Validate a surface's drawer rows, and return them with their ids NORMALISED.
// A view id is what the surface publishes to say which of its rows is showing,
// so the registry and the drawer must agree on it character for character: a
// duplicate or blank id would light two rows at once (or none), and an id that
// validated trimmed but was STORED untrimmed (`" plugins "`) passed here and
// then never matched the drawer's lookup — a row that could not be selected,
// with nothing to explain why. Failing loudly at registration is the whole
// point of this pass, so the stored id is the one that was checked.
function normalizeSurfaceViews(
  kind: string,
  surfaceId: string,
  views: readonly SurfaceViewDefinition[] | undefined,
): readonly SurfaceViewDefinition[] | undefined {
  if (!views) return undefined
  const seen = new Set<string>()
  return views.map((view) => {
    const id = view.id.trim()
    if (id.length === 0) {
      throw new Error(appCopy.modules.rendererHost.hasAViewWithAn(kind, surfaceId))
    }
    if (view.label.trim().length === 0) {
      throw new Error(appCopy.modules.rendererHost.viewMustHaveANon(kind, surfaceId, id))
    }
    if (seen.has(id)) {
      throw new Error(appCopy.modules.rendererHost.registersViewTwice(kind, surfaceId, id))
    }
    seen.add(id)
    return { ...view, id }
  })
}

export function createRendererHost(): RendererKernel {
  const panels = new Map<string, WorkspacePanelComponent>()
  const panelModules = new Map<string, string>()
  const workspaceTypes = new Map<string, RegisteredWorkspaceTypeDefinition>()
  const fileActions = new Map<string, RegisteredFileAction>()
  const notificationActionProviders = new Map<string, RegisteredNotificationActionProvider>()
  const moduleCommands = new Map<string, RegisteredModuleCommand>()
  const settingsSections = new Map<string, RegisteredSettingsSection>()
  const doorBadges = new Map<string, RegisteredDoorBadge>()
  const topBarItems = new Map<string, RegisteredTopBarItem>()
  const globalSurfaces = new Map<string, RegisteredGlobalSurface>()
  const modalSurfaces = new Map<string, RegisteredModalSurface>()
  let moduleEnabledResolver: ((moduleId: string) => boolean) | null = null
  let surfaceOpener: ((surfaceId: string) => void) | null = null
  let moduleMethodCaller: ModuleMethodCaller | null = null
  let tabFocuser: ModuleTabFocuser | null = null
  let toastSink: ModuleToastSink | null = null
  let externalLinkOpener: ModuleExternalLinkOpener | null = null
  let activeWorkspaceSource: (() => string | null) | null = null
  const moduleIsDisabled = (moduleId: string): boolean =>
    moduleEnabledResolver !== null && !moduleEnabledResolver(moduleId)
  const enabledModuleCommands = (moduleEnabled?: (moduleId: string) => boolean): RegisteredModuleCommand[] =>
    [...moduleCommands.values()]
      .filter((command) => !moduleEnabled || moduleEnabled(command.moduleId))
      .sort((a, b) => a.id.localeCompare(b.id))
  const enabledModalSurfaces = (moduleEnabled?: (moduleId: string) => boolean): RegisteredModalSurface[] =>
    [...modalSurfaces.values()]
      .filter((surface) => !moduleEnabled || moduleEnabled(surface.moduleId))
      .sort((a, b) => {
        // `order` is optional now that nothing lists these (see the type); an
        // omitted one sorts as 0, so a declared order still leads.
        const order = (a.order ?? 0) - (b.order ?? 0)
        return order === 0 ? a.id.localeCompare(b.id) : order
      })
  return {
    hostFor(moduleId, manifest) {
      const moduleName = manifest?.displayName?.trim() || moduleId
      const host: RendererHost = {
        moduleId,
        registerPanel(componentId, component) {
          if (panels.has(componentId)) {
            throw new Error(appCopy.modules.rendererHost.rendererPanelIsAlreadyRegistered(componentId))
          }
          panels.set(componentId, component)
          panelModules.set(componentId, moduleId)
        },
        registerWorkspaceType(definition) {
          if (definition.id.trim().length === 0) {
            throw new Error(appCopy.modules.rendererHost.workspaceTypeIdMustBe)
          }
          if (definition.id === 'standard') {
            throw new Error(appCopy.modules.rendererHost.workspaceTypeStandardIsShell)
          }
          if (workspaceTypes.has(definition.id)) {
            throw new Error(appCopy.modules.rendererHost.workspaceTypeIsAlreadyRegistered(definition.id))
          }
          workspaceTypes.set(definition.id, { ...definition, moduleId })
        },
        registerFileAction(action) {
          if (action.id.trim().length === 0) {
            throw new Error(appCopy.modules.rendererHost.fileActionIdMustBe)
          }
          if (fileActions.has(action.id)) {
            throw new Error(appCopy.modules.rendererHost.fileActionIsAlreadyRegistered(action.id))
          }
          fileActions.set(action.id, { ...action, moduleId })
        },
        registerNotificationActionProvider(provider) {
          // An installed module's rows are filed under its own id, and that is
          // the only source it may claim: a provider on a core source would
          // put its actions on rows the app wrote.
          if (manifest?.source === 'third-party' && provider.source !== moduleId) {
            throw new Error(appCopy.modules.rendererHost.extensionMayOnlyRegisterA(moduleId, provider.source))
          }
          if (notificationActionProviders.has(provider.source)) {
            const owner = notificationActionProviders.get(provider.source)
            throw new Error(
              appCopy.modules.rendererHost.notificationActionProviderForSource(provider.source, owner?.moduleId),
            )
          }
          notificationActionProviders.set(provider.source, { ...provider, moduleId })
        },
        registerCommand(definition) {
          if (definition.id.trim().length === 0) {
            throw new Error(appCopy.modules.rendererHost.moduleCommandIdMustBe)
          }
          const commandId = `${moduleId}.${definition.id}`
          if (SHELL_COMMAND_IDS.has(commandId)) {
            throw new Error(appCopy.modules.rendererHost.commandIsAlreadyRegisteredBy(commandId))
          }
          if (moduleCommands.has(commandId)) {
            throw new Error(appCopy.modules.rendererHost.moduleCommandIsAlreadyRegistered(commandId))
          }
          if (definition.title.trim().length === 0) {
            throw new Error(appCopy.modules.rendererHost.moduleCommandMustHaveA(commandId))
          }
          if (definition.scopes.length === 0) {
            throw new Error(appCopy.modules.rendererHost.moduleCommandMustDeclareAt(commandId))
          }
          // The shell only ever activates `panel:<moduleId>` for a module's
          // workspaces — a typo'd panel scope would register cleanly and then
          // be permanently dead, so it fails loudly here instead.
          for (const scope of definition.scopes) {
            if (!scope.startsWith('panel:')) continue
            if (scope !== `panel:${moduleId}`) {
              throw new Error(appCopy.modules.rendererHost.moduleCommandDeclaresScopeBut(commandId, scope, moduleId))
            }
          }
          // A function-form availability lands on the shared contribution
          // shape as `availabilityPredicate`, so the palette and dispatcher
          // evaluate it through the same gate as enum preconditions.
          const { availability, ...rest } = definition
          moduleCommands.set(commandId, {
            ...rest,
            ...(typeof availability === 'function' ? { availabilityPredicate: availability } : { availability }),
            id: commandId,
            moduleId,
            defaultKeybindings: definition.defaultKeybindings
              ? collapseDuplicateKeybindings(definition.defaultKeybindings)
              : undefined,
          })
        },
        registerSettingsSection(definition) {
          if (definition.id.trim().length === 0) {
            throw new Error(appCopy.modules.rendererHost.settingsSectionIdMustBe)
          }
          const existing = settingsSections.get(definition.id)
          if (existing) {
            throw new Error(
              appCopy.modules.rendererHost.settingsSectionIsAlreadyRegistered(definition.id, existing.moduleId),
            )
          }
          settingsSections.set(definition.id, { ...definition, moduleId })
        },
        registerDoorBadge(contribution) {
          const rowId = contribution.rowId.trim()
          if (rowId.length === 0) {
            throw new Error(appCopy.modules.rendererHost.doorBadgeRowIdMust)
          }
          const existing = doorBadges.get(rowId)
          if (existing) {
            throw new Error(appCopy.modules.rendererHost.doorBadgeForRowIs(rowId, existing.moduleId))
          }
          doorBadges.set(rowId, { ...contribution, rowId, moduleId })
        },
        registerTopBarItem(definition) {
          if (definition.id.trim().length === 0) {
            throw new Error(appCopy.modules.rendererHost.topBarItemIdMust)
          }
          const existing = topBarItems.get(definition.id)
          if (existing) {
            throw new Error(appCopy.modules.rendererHost.topBarItemIsAlready(definition.id, existing.moduleId))
          }
          topBarItems.set(definition.id, { ...definition, moduleId })
        },
        registerGlobalSurface(definition) {
          // Normalised, not merely validated. A padded id passed the old check
          // and was then stored untrimmed, so every lookup that keyed on the
          // clean string missed — a surface that mounts nowhere, with nothing
          // to explain why. That was fixed for a surface's VIEW ids in Stage 2;
          // the surface's own id had the same hole.
          const id = definition.id.trim()
          if (id.length === 0) {
            throw new Error(appCopy.modules.rendererHost.globalSurfaceIdMustBe)
          }
          // The Extensions home is core (the app rail's Extensions glyph,
          // Extensions drawer ruling 2026-09-05): it is where the product's own
          // parts are offered, so no module may gate it — the same reservation
          // `settings` and `diff` carry on the modal side, and the one the
          // retired `marketplace` modal carried before this.
          // Settings and Usage are the app's own pages too (owner, 2026-12-03):
          // a module that claimed either id would put its page where the app's
          // own opens.
          if (APP_PAGE_SURFACE_IDS.has(id)) {
            throw new Error(appCopy.modules.rendererHost.globalSurfaceIdIsReserved(id))
          }
          if (definition.label !== undefined && definition.label.trim().length === 0) {
            throw new Error(appCopy.modules.rendererHost.globalSurfaceHasAnEmpty(id))
          }
          // `railPlacement` decides whether the door TAKES the sidebar column.
          // A typo fell through to the `sidebar` default, which is the more
          // destructive of the two: a drawer row that meant `inline` would have
          // deleted the very drawer that opened it, and nothing would have said
          // so. TypeScript catches this for a module compiled against the SDK;
          // a third-party bundle loaded at runtime is not.
          if (
            definition.railPlacement !== undefined &&
            definition.railPlacement !== 'sidebar' &&
            definition.railPlacement !== 'inline'
          ) {
            throw new Error(
              appCopy.modules.rendererHost.globalSurfaceDeclaresAnUnknown(id, String(definition.railPlacement)),
            )
          }
          const views = normalizeSurfaceViews(appCopy.modules.rendererHost.globalSurface, id, definition.views)
          const existing = globalSurfaces.get(id)
          if (existing) {
            throw new Error(appCopy.modules.rendererHost.globalSurfaceIsAlreadyRegistered(id, existing.moduleId))
          }
          globalSurfaces.set(id, { ...definition, id, ...(views ? { views } : {}), moduleId })
        },
        registerModalSurface(definition) {
          if (definition.id.trim().length === 0) {
            throw new Error(appCopy.modules.rendererHost.modalSurfaceIdMustBe)
          }
          // Settings and Usage are the app's pages now, and the store sends a
          // modal request for either id to the page. A module modal by either
          // id would never be shown, so the ids stay reserved here too.
          if (definition.id === 'settings') {
            throw new Error(appCopy.modules.rendererHost.modalSurfaceIdSettingsIs)
          }
          if (definition.id === 'usage') {
            throw new Error(appCopy.modules.rendererHost.modalSurfaceIdUsageIs)
          }
          if (definition.label.trim().length === 0) {
            throw new Error(appCopy.modules.rendererHost.modalSurfaceMustHaveA(definition.id))
          }
          const existing = modalSurfaces.get(definition.id)
          if (existing) {
            throw new Error(
              appCopy.modules.rendererHost.modalSurfaceIsAlreadyRegistered(definition.id, existing.moduleId),
            )
          }
          // The pane row, normalised at the door rather than at the pane: the
          // letter is a keyboard accelerator the "+" menu compares against an
          // uppercased key, so a lowercase or multi-character one is a row
          // whose shortcut silently never fires. Say so here instead.
          const launcher = definition.launcher
          if (launcher) {
            if (launcher.label.trim().length === 0) {
              throw new Error(appCopy.modules.rendererHost.modalSurfaceHasALauncher(definition.id))
            }
            if ([...launcher.letter].length !== 1) {
              throw new Error(appCopy.modules.rendererHost.modalSurfaceHasALauncher2(definition.id, launcher.letter))
            }
            if (typeof launcher.Glyph !== 'function') {
              throw new Error(appCopy.modules.rendererHost.modalSurfaceHasALauncher3(definition.id))
            }
          }
          modalSurfaces.set(definition.id, {
            ...definition,
            ...(launcher
              ? { launcher: { ...launcher, label: launcher.label.trim(), letter: launcher.letter.toUpperCase() } }
              : {}),
            moduleId,
          })
        },
        openGlobalSurface(id) {
          const surface = typeof id === 'string' ? globalSurfaces.get(id.trim()) : undefined
          if (surface?.moduleId !== moduleId || !surfaceOpener) return false
          if (moduleIsDisabled(moduleId)) return false
          surfaceOpener(surface.id)
          return true
        },
        focusTab(input) {
          // The error names the actual cause, so "the window has not wired this
          // yet" (early boot, tests) reads apart from "the person turned the
          // Agent Runtime module off".
          const surface = appCopy.modules.rendererHost.tabFocus
          if (moduleIsDisabled(AGENT_RUNTIME_MODULE_ID)) {
            throw new Error(appCopy.modules.rendererHost.isNotAvailableTheAgent(surface))
          }
          if (!tabFocuser) throw new Error(appCopy.modules.rendererHost.isNotAvailableTheShell(surface))
          return tabFocuser(input)
        },
        async openChat(input) {
          // A draft the person reads and sends needs only `chat:draft`; a
          // prompt sent for them is driving the chat, which is
          // `conversation:own`'s, as it is everywhere else.
          const permissions = manifest?.permissions ?? []
          const operate = permissions.includes('conversation:own')
          if (input?.send === true ? !operate : !operate && !permissions.includes('chat:draft')) {
            return {
              ok: false,
              code: 'not_permitted',
              message:
                input?.send === true
                  ? appCopy.modules.rendererHost.moduleDoesNotDeclareThe(moduleId)
                  : appCopy.modules.rendererHost.moduleDeclaresNeitherChatDraft(moduleId),
            }
          }
          const opener = getWorkspaceChatOpener()
          if (!opener) {
            return { ok: false, code: 'unavailable', message: appCopy.modules.rendererHost.thisWindowCannotOpenA }
          }
          return opener({ ...input, moduleId })
        },
        toast(input) {
          if (!input || typeof input !== 'object')
            throw new Error(appCopy.modules.rendererHost.toastRequiresAPayloadObject)
          if (typeof input.tone !== 'string' || !TOAST_TONES.has(input.tone)) {
            throw new Error(appCopy.modules.rendererHost.toastToneMustBeNeutral)
          }
          const message = typeof input.message === 'string' ? input.message.trim() : ''
          if (message.length === 0) throw new Error(appCopy.modules.rendererHost.toastRequiresANonEmpty)
          if (input.detail !== undefined && typeof input.detail !== 'string') {
            throw new Error(appCopy.modules.rendererHost.toastDetailMustBeA)
          }
          const action = input.action
          if (
            action !== undefined &&
            (!action ||
              typeof action.label !== 'string' ||
              action.label.trim().length === 0 ||
              typeof action.run !== 'function')
          ) {
            throw new Error(appCopy.modules.rendererHost.toastActionMustBeLabel)
          }
          if (!toastSink || moduleIsDisabled(moduleId)) return () => {}
          const detail = input.detail?.trim()
          return toastSink({
            tone: input.tone,
            message: message.slice(0, MAX_TOAST_MESSAGE_LENGTH),
            ...(detail ? { detail: detail.slice(0, MAX_TOAST_DETAIL_LENGTH) } : {}),
            ...(action
              ? {
                  action: {
                    label: action.label.trim(),
                    run: () => {
                      // The module's handler, contained: a throw is the
                      // module's bug, not the toast region's.
                      try {
                        void Promise.resolve(action.run()).catch((error: unknown) =>
                          console.error(`[modules] toast action from module "${moduleId}" failed:`, error),
                        )
                      } catch (error) {
                        console.error(`[modules] toast action from module "${moduleId}" threw:`, error)
                      }
                    },
                  },
                }
              : {}),
            moduleId,
            moduleName,
          })
        },
        getActiveWorkspaceId() {
          return activeWorkspaceSource?.() ?? null
        },
        async openExternal(url) {
          const safe = externalHttpUrl(url)
          if (!safe) {
            return { ok: false, code: 'invalid_url', message: appCopy.modules.rendererHost.onlyAnAbsoluteHttpS }
          }
          if (!externalLinkOpener || moduleIsDisabled(moduleId)) {
            return { ok: false, code: 'unavailable', message: appCopy.modules.rendererHost.thisWindowCannotOpenLinks }
          }
          try {
            const result = await externalLinkOpener(safe)
            return result.ok ? { ok: true } : { ok: false, code: 'failed', message: result.message }
          } catch (error) {
            return {
              ok: false,
              code: 'failed',
              message: error instanceof Error ? error.message : appCopy.modules.rendererHost.couldNotOpenTheLink,
            }
          }
        },
        methods<Cs extends ModuleMethodContracts = ModuleMethodContracts>(): ModuleMethodsClient<Cs> {
          // Always this module's own methods: the module id is not the caller's to name.
          const call = (access: ModuleMethodAccess, method: string, params: unknown, commandId?: string) => {
            if (!moduleMethodCaller)
              return Promise.resolve({
                ok: false as const,
                code: 'unavailable' as const,
                message: appCopy.modules.rendererHost.thisWindowHasNoStudio,
              })
            return moduleMethodCaller({
              moduleId,
              method,
              access,
              params,
              ...(commandId === undefined ? {} : { commandId }),
            })
          }
          return {
            read: (method, params) => call('read', method, params) as never,
            operate: (method, params, options) => call('operate', method, params, options?.commandId) as never,
          }
        },
      }
      return host
    },
    getPanel(componentId) {
      return panels.get(componentId)
    },
    getPanelModule(componentId) {
      return panelModules.get(componentId)
    },
    getWorkspaceType(id) {
      return workspaceTypes.get(id)
    },
    getWorkspaceTypes(moduleEnabled) {
      // The module list registers eagerly at boot and these definitions are
      // stored by reference, so lookups are stable. Components that derive
      // arrays from this registry should still memoize those arrays before
      // returning them from Zustand selectors.
      return [...workspaceTypes.values()]
        .filter((definition) => !moduleEnabled || moduleEnabled(definition.moduleId))
        .sort((a, b) => {
          const order = (a.pickerOrder ?? 100) - (b.pickerOrder ?? 100)
          return order === 0 ? a.id.localeCompare(b.id) : order
        })
    },
    getWorkspaceTypeModule(id) {
      return workspaceTypes.get(id)?.moduleId
    },
    getFileActions() {
      return [...fileActions.values()].sort((a, b) => {
        const order = (a.order ?? 100) - (b.order ?? 100)
        return order === 0 ? a.label.localeCompare(b.label) : order
      })
    },
    getNotificationActionProviders(moduleEnabled) {
      return [...notificationActionProviders.values()]
        .filter((provider) => !moduleEnabled || moduleEnabled(provider.moduleId))
        .sort((a, b) => a.source.localeCompare(b.source))
    },
    getModuleCommand(commandId) {
      return moduleCommands.get(commandId)
    },
    getModuleCommands(moduleEnabled) {
      return enabledModuleCommands(moduleEnabled)
    },
    getCommandContributions(moduleEnabled) {
      return [...COMMAND_REGISTRY, ...enabledModuleCommands(moduleEnabled)]
    },
    getSettingsSections(moduleEnabled) {
      return [...settingsSections.values()]
        .filter((section) => !moduleEnabled || moduleEnabled(section.moduleId))
        .sort((a, b) => {
          const order = (a.order ?? 100) - (b.order ?? 100)
          return order === 0 ? a.id.localeCompare(b.id) : order
        })
    },
    getDoorBadges(moduleEnabled) {
      return [...doorBadges.values()].filter((badge) => !moduleEnabled || moduleEnabled(badge.moduleId))
    },
    getTopBarItems(moduleEnabled) {
      return [...topBarItems.values()]
        .filter((item) => !moduleEnabled || moduleEnabled(item.moduleId))
        .sort((a, b) => {
          // `order` is optional now that nothing lists these (see the type); an
          // omitted one sorts as 0, so a declared order still leads.
          const order = (a.order ?? 0) - (b.order ?? 0)
          return order === 0 ? a.id.localeCompare(b.id) : order
        })
    },
    getGlobalSurface(id) {
      return globalSurfaces.get(id)
    },
    getGlobalSurfaces(moduleEnabled) {
      return [...globalSurfaces.values()]
        .filter((surface) => !moduleEnabled || moduleEnabled(surface.moduleId))
        .sort((a, b) => a.id.localeCompare(b.id))
    },
    getModalSurface(id) {
      return modalSurfaces.get(id)
    },
    getModalSurfaces(moduleEnabled) {
      return enabledModalSurfaces(moduleEnabled)
    },
    getModalSurfaceLaunchers(moduleEnabled) {
      const launchers: RegisteredModalSurfaceLauncher[] = []
      for (const surface of enabledModalSurfaces(moduleEnabled)) {
        if (!surface.launcher) continue
        launchers.push({ ...surface.launcher, surfaceId: surface.id, moduleId: surface.moduleId })
      }
      return launchers
    },
    forgetModule(moduleId) {
      for (const [id, owner] of [...panelModules]) {
        if (owner !== moduleId) continue
        panelModules.delete(id)
        panels.delete(id)
      }
      const owned = <T extends { moduleId: string }>(map: Map<string, T>) => {
        for (const [id, entry] of [...map]) if (entry.moduleId === moduleId) map.delete(id)
      }
      owned(workspaceTypes)
      owned(fileActions)
      owned(notificationActionProviders)
      owned(moduleCommands)
      owned(settingsSections)
      owned(doorBadges)
      owned(topBarItems)
      owned(globalSurfaces)
      owned(modalSurfaces)
    },
    setModuleEnablementResolver(resolver) {
      moduleEnabledResolver = resolver
    },
    isModuleEnabled(moduleId) {
      return moduleEnabledResolver ? moduleEnabledResolver(moduleId) : true
    },
    setModuleMethodCaller(caller) {
      moduleMethodCaller = caller
    },
    setSurfaceOpener(opener) {
      surfaceOpener = opener
    },
    setTabFocuser(focuser) {
      tabFocuser = focuser
    },
    setToastSink(sink) {
      toastSink = sink
    },
    setExternalLinkOpener(opener) {
      externalLinkOpener = opener
    },
    setActiveWorkspaceSource(source) {
      activeWorkspaceSource = source
    },
    moduleSurfaceTargetOpener(moduleId, target) {
      const surfaceId = typeof target?.surfaceId === 'string' ? target.surfaceId.trim() : ''
      const surface = globalSurfaces.get(surfaceId)
      if (!surface || surface.moduleId !== moduleId || !surfaceOpener) return null
      if (moduleIsDisabled(moduleId)) return null
      const viewId = typeof target.viewId === 'string' ? target.viewId.trim() : ''
      const view = viewId ? surface.views?.find((candidate) => candidate.id === viewId) : undefined
      // A view the surface no longer declares opens the surface plainly
      // rather than not at all: the row still names this module's door.
      const opener = surfaceOpener
      return () => {
        try {
          if (view) view.open()
          else surface.onOpen?.()
        } catch (error) {
          console.error(`[modules] surface "${surface.id}" of module "${moduleId}" failed to land its view:`, error)
        }
        opener(surface.id)
      }
    },
  }
}

export type RendererModule = {
  manifest: CapabilityManifest
  registerRenderer?: (host: RendererHost) => void
}
