export type CommandCategory =
  'settings' | 'command_palette' | 'workspace' | 'panel' | 'git' | 'terminal' | 'diagnostics'

// The scopes the module SDK publishes by name (its mirror of `CommandScope`).
type PublishedCommandScope = 'global' | 'workspace' | 'workspace-navigation' | 'editor' | 'terminal' | 'panel'

export type CommandScope =
  | PublishedCommandScope
  // Open scope family: `panel:<moduleId>` scopes are derived from
  // the workspace-type registry — the shell pushes one when the active
  // workspace's mode belongs to that module — so a capability module's
  // commands can gate on "my workspace is active" without growing this union
  // per module.
  // `(string & {})` keeps the named literals in completions while accepting
  // the derived family.
  | (string & {})

/**
 * The scopes the shell's own commands may name, closed so a misspelt scope in
 * the registry fails to compile rather than quietly matching nothing. It adds
 * `new-chat`, the New chat composer's own scope (commandRegistry.ts), which
 * is the shell's alone: naming it in `CommandScope` would make the module
 * SDK's mirror of that union publish it to every module.
 */
export type ShellCommandScope = PublishedCommandScope | 'new-chat'

export type CommandAvailability =
  | 'always'
  | 'activeWorkspace'
  // A record on this computer stands for the chat in front: it is not another
  // machine's chat held by its address. What needs that record (its local
  // folder, its title) is offered only then.
  | 'activeRecord'
  // The chat in front can open a terminal on the machine it runs on: this
  // computer's, or a paired desktop's through its own server (`paneReachOf`).
  | 'chatTerminal'
  | 'activeFile'
  // The Git tab is showing in the active workspace's pane, so its
  // panel-command handlers (refresh/fetch/commit) can receive and act on a
  // dispatch.
  | 'gitPanelActive'
  // The chat in front has a shell on the machine that runs it, to stop.
  | 'terminalActive'
  // A Settle or a Snooze from this window can still be undone (sidebar/chatUndo.ts).
  | 'undoAvailable'
  // Dev build or BUILDDOG_DIAGNOSTICS=1: the performance diagnostics panel is
  // an engineering tool, so its command is offered only when diagnostics are on.
  | 'diagnosticsEnabled'
  // Open at the type level so a compiled module built against a
  // newer SDK enum never breaks on an older shell: an unknown condition is
  // simply absent from the runtime context, so the command stays unavailable
  // (fail closed). Module-specific gating belongs in availability predicates,
  // not new enum members.
  | (string & {})

// The published context view a module availability predicate is evaluated
// against. Deliberately tiny — extend only by demonstrated need; anything a
// module knows about its own state it checks inside the predicate itself.
export type ModuleCommandContext = {
  activeWorkspaceId: string | null
  activeWorkspaceMode: string | null
}

// The shape shared by every command the palette, keybindings pipeline, and
// dispatcher consume. Shell commands may say who answers them on top of this
// (CommandDefinition); module commands attach their handler callback
// directly (RegisteredModuleCommand in modules/renderer-host.ts). Module
// commands group under their module's own label, so `category` is open here
// and narrowed to CommandCategory on CommandDefinition.
export type CommandContribution = {
  id: string
  title: string
  category: CommandCategory | (string & {})
  scopes: readonly CommandScope[]
  defaultKeybindings?: readonly string[]
  availability?: readonly CommandAvailability[]
  // Module commands only: a predicate over the published context view,
  // replacing per-module growth of the CommandAvailability enum. Evaluated by
  // the same availability gate the palette and dispatcher share; absent a
  // context (early boot) the command is unavailable, never a silent no-op.
  availabilityPredicate?: (context: ModuleCommandContext) => boolean
  allowInEditableTarget?: boolean
}

export type CommandDefinition = Omit<CommandContribution, 'scopes'> & {
  category: CommandCategory
  scopes: readonly ShellCommandScope[]
  /**
   * Who answers the command. Absent, the window does, in WorkspaceManager's
   * `runCommand`. `panel`: the window passes it on, by its id, to the panel
   * that listens for it. `composer`: a chat's composer resolves the key itself
   * and the window runs nothing.
   */
  handledBy?: 'panel' | 'composer'
  /**
   * Holding the key runs the command again and again: for one that takes a
   * step, such as the next chat. Every other command runs once for each press.
   */
  allowRepeat?: boolean
}
