import { collapseDuplicateKeybindings } from './keybindings'
import type { CommandDefinition } from './types'
import { copy as appCopy } from '../../../shared/copy'

function command(definition: CommandDefinition): CommandDefinition {
  return {
    ...definition,
    defaultKeybindings: definition.defaultKeybindings
      ? collapseDuplicateKeybindings(definition.defaultKeybindings)
      : undefined,
  }
}

export const COMMAND_REGISTRY = [
  command({
    id: 'app.settings.open',
    title: appCopy.commands.commandRegistry.openSettings,
    category: 'settings',
    scopes: ['global'],
    defaultKeybindings: ['Primary+,'],
    handlerPath: { kind: 'workspace-manager', handler: 'openSettings(false)' },
  }),
  // The theme picker, in Settings at its appearance page. A for "appearance".
  command({
    id: 'app.theme.open',
    title: appCopy.commands.commandRegistry.chooseTheme,
    category: 'settings',
    scopes: ['global'],
    defaultKeybindings: ['Primary+Alt+A'],
    handlerPath: { kind: 'workspace-manager', handler: "openSettings(false, 'appearance')" },
  }),
  // Step the theme from light to dark to following the system, and round:
  // the light and dark themes are the ones picked for System's two sides.
  command({
    id: 'app.theme.cycle',
    title: appCopy.commands.commandRegistry.switchLightDarkOrSystem,
    category: 'settings',
    scopes: ['global'],
    defaultKeybindings: ['Primary+Alt+Shift+A'],
    handlerPath: { kind: 'workspace-manager', handler: 'setAppearanceTheme(nextThemeInCycle(appearance))' },
  }),
  command({
    id: 'app.updates.check',
    title: appCopy.commands.commandRegistry.checkForUpdates,
    category: 'settings',
    scopes: ['global'],
    handlerPath: { kind: 'app-menu', command: 'app.updates.check' },
  }),
  command({
    id: 'commandPalette.open',
    title: appCopy.commands.commandRegistry.openCommandPalette,
    category: 'command_palette',
    scopes: ['global'],
    defaultKeybindings: ['Primary+K'],
    handlerPath: { kind: 'workspace-manager', handler: 'setCommandPaletteOpen(true)' },
  }),
  // Search Everywhere. `Shift Shift` is here for the reason a person reaches
  // for it: their hands are in a terminal and they
  // want the palette NOW. The dispatcher fires a lone-modifier double tap
  // regardless of target suppression, so it works inside xterm and Monaco where
  // ⌘K deliberately does not.
  //
  // It raises the SAME overlay `commandPalette.open` does, with the same
  // groups. The two are separate commands only so they are separately
  // rebindable and separately disableable: disable and rebind are per command,
  // so while the gesture rode the palette's id, turning off Double Shift meant
  // turning off ⌘K with it (double-shift review, 2026-09-10).
  command({
    id: 'search.everywhere',
    title: appCopy.commands.commandRegistry.searchEverywhere,
    category: 'command_palette',
    scopes: ['global'],
    // not-copy: a keybinding is a chord that the dispatcher parses, and the settings show it through its own formatter.
    defaultKeybindings: ['Shift Shift'],
    handlerPath: { kind: 'workspace-manager', handler: 'setCommandPaletteOpen(true)' },
  }),
  // Go to file. The same overlay `commandPalette.open` raises, opened on its
  // Files tab, so the rows are file names in the project and a query is never
  // ranked against chats or commands. ⌘P because that is the chord a person's
  // hands already know for it from other editors; nothing else in the app or
  // its modules binds it. Global and not allowed in an editable target, like
  // ⌘⇧F: in the browser pane ⌘P stays the page's print (browser-manager's
  // forwarded-chord table leaves it out on purpose), and off macOS Ctrl+P in
  // a terminal is the shell's previous-command key.
  command({
    id: 'search.goToFile',
    title: appCopy.commands.commandRegistry.goToFile,
    category: 'command_palette',
    scopes: ['global'],
    defaultKeybindings: ['Primary+P'],
    handlerPath: { kind: 'workspace-manager', handler: 'setCommandPaletteOpen(true, "files")' },
  }),
  // Open file…: any one file on this computer, picked in its open dialog, in a
  // workspace or not, opened where the person opens files (renderer
  // utils/openAnyFile.ts). Unbound here, because ⌘O opens the workspace folder
  // in the person's editor and ⌘⇧O starts a new chat; the editor window, where
  // no chat or workspace chord competes, binds it to ⌘O itself.
  command({
    id: 'file.open',
    title: appCopy.commands.commandRegistry.openFile,
    category: 'command_palette',
    scopes: ['global'],
    handlerPath: { kind: 'workspace-manager', handler: 'openAnyFile(windowActiveWorkspaceId)' },
  }),
  // Find in Path. The same overlay `commandPalette.open` raises, opened filtered
  // to the file-backed groups — a snippet of code should not be ranked against
  // command and workspace rows. Global scope, like the palette itself: with no
  // workspace open the overlay says so rather than refusing to appear, which is
  // the behaviour a user pressing a search shortcut expects.
  command({
    id: 'search.files.open',
    title: appCopy.commands.commandRegistry.searchInFiles,
    category: 'command_palette',
    scopes: ['global'],
    defaultKeybindings: ['Primary+Shift+F'],
    handlerPath: { kind: 'workspace-manager', handler: 'setCommandPaletteOpen(true, "text")' },
  }),
  // Opens the pre-creation New Chat panel — the one way to start (owner,
  // 2026-09-04; the New workspace command and its hub are gone). Global-scope:
  // openNewChatPanel() resolves to the active workspace's folder when one exists
  // and to null otherwise, so it works with no active workspace. ⌘⇧O is a
  // second key for it, the one many people already press for a new chat.
  command({
    id: 'chat.new',
    title: appCopy.commands.commandRegistry.newChat,
    category: 'workspace',
    scopes: ['global'],
    defaultKeybindings: ['Primary+N', 'Primary+Shift+O'],
    handlerPath: { kind: 'workspace-manager', handler: 'openNewChatPanel()' },
  }),
  // New chat, scoped to "No project": the chat runs in a folder of its own
  // that the app makes for it (shared/projectless-chats.ts), for a question or
  // a one-off task that belongs to no codebase. ⌘N with Option held, because
  // it is New chat with one thing changed; bound nowhere else in the app or
  // its modules.
  command({
    id: 'chat.newWithoutProject',
    title: appCopy.commands.commandRegistry.newChatWithoutAProject,
    category: 'workspace',
    scopes: ['global'],
    defaultKeybindings: ['Primary+Alt+N'],
    handlerPath: { kind: 'workspace-manager', handler: 'openNewChatWithoutProject()' },
  }),
  // New chat in the project in front, with its worktree chip off, for a quick
  // change that belongs on the checkout as it is. ⌘⇧N because it is New chat
  // with one thing changed, as ⌘⌥N is; bound nowhere else in the app.
  command({
    id: 'chat.newWithoutWorktree',
    title: appCopy.commands.commandRegistry.newChatWithoutAWorktree,
    category: 'workspace',
    scopes: ['global'],
    defaultKeybindings: ['Primary+Shift+N'],
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: { kind: 'workspace-manager', handler: 'openNewChatPanel() with the worktree chip off' },
  }),
  // Start the chat typed in New chat and stay there, on a fresh empty box with
  // the same project and engine, to fire off the next task at once. ⌘⏎
  // because it is ⏎ held a little harder: the same send, kept in place. ⌘⌥⏎
  // does the same here, because in a chat's composer it sends and then goes to
  // New chat, and here the person is already in New chat. Plain ⏎ still opens
  // the chat it starts. Its `new-chat` scope is never pushed onto
  // the window's active scopes: NewAgentPanel resolves the binding in the
  // prompt's keydown, after its slash and mention menus and an input method
  // have had the key, so the window dispatcher never matches it. It has a scope
  // at all so the Shortcuts tab shows it, rebinds it, and checks it for
  // conflicts like any other command.
  command({
    id: 'chat.new.launchInBackground',
    title: appCopy.commands.commandRegistry.startChatAndStayOn,
    category: 'workspace',
    scopes: ['new-chat'],
    defaultKeybindings: ['Primary+Enter', 'Primary+Alt+Enter'],
    allowInEditableTarget: true,
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: {
      kind: 'context-bound',
      owner: 'NewAgentPanel',
      action: 'onPromptKeyDown -> launch(prompt, { stay: true })',
    },
  }),
  // The New chat composer's pickers from the keyboard: ⌘⇧H opens the machine
  // the chat runs on (H for "host") and ⌘⇧X turns the worktree chip on or
  // off. Each does nothing while its control is not shown. They are resolved
  // in the prompt's own keydown, as ⌘⏎ is, so the scope only puts them in the
  // Shortcuts tab.
  command({
    id: 'chat.new.machinePicker.open',
    title: appCopy.commands.commandRegistry.pickTheMachineInNew,
    category: 'workspace',
    scopes: ['new-chat'],
    defaultKeybindings: ['Primary+Shift+H'],
    allowInEditableTarget: true,
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: { kind: 'context-bound', owner: 'NewAgentPanel', action: 'onPromptKeyDown -> machine chip click()' },
  }),
  command({
    id: 'chat.new.worktree.toggle',
    title: appCopy.commands.commandRegistry.turnTheWorktreeOnOr,
    category: 'workspace',
    scopes: ['new-chat'],
    defaultKeybindings: ['Primary+Shift+X'],
    allowInEditableTarget: true,
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: { kind: 'context-bound', owner: 'NewAgentPanel', action: 'onPromptKeyDown -> changeWorktree()' },
  }),
  // Send what is in a chat's composer and go straight to New chat, to fire off
  // the next task while this one runs. ⌘⌥⏎: the chat's ⌘⏎ is the other of
  // queue and steer, and Option is the key that says "and then somewhere else". Resolved in the
  // composer's own keydown, after its pickers and an input method have had the
  // key, so the window dispatcher's match runs nothing (context-bound); the
  // scope is what puts it in the Shortcuts tab, rebindable and checked for
  // conflicts.
  command({
    id: 'chat.sendAndNew',
    title: appCopy.commands.commandRegistry.sendAndStartANew,
    category: 'workspace',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Alt+Enter'],
    allowInEditableTarget: true,
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: {
      kind: 'context-bound',
      owner: 'AgentChatView',
      action: 'composer onKeyDown -> submitComposer(), then chat.new',
    },
  }),
  // Set the draft aside and clear the box, or, on an empty box, open the
  // stash to bring one back (agentChat/promptStashPicker.tsx). ⌘S because a
  // stash is the composer's save: the words are kept, just not here. Resolved
  // in each composer's own keydown, after its pickers and an input method, so
  // the window dispatcher's match runs nothing (context-bound), and ⌘S in the
  // code editor stays the editor's save. The scopes put it in the Shortcuts
  // tab, rebindable and checked for conflicts, for both composers.
  command({
    id: 'chat.stash',
    title: appCopy.commands.commandRegistry.stashPromptOrOpenStashed,
    category: 'workspace',
    scopes: ['workspace', 'new-chat'],
    defaultKeybindings: ['Primary+S'],
    allowInEditableTarget: true,
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: {
      kind: 'context-bound',
      owner: 'AgentChatView, NewAgentPanel',
      action: 'composer onKeyDown -> usePromptStash().handleKeyDown',
    },
  }),
  // The chats waiting on the person, one press each: blocked on a question or
  // an approval first, then a failed turn, longest-waiting first within each —
  // the same chats the Home badge counts. J for "jump", with Option because ⌘J
  // is the terminal's key and ⌘⇧J the browser's. A person reaches for it from
  // a composer, so it works there too.
  command({
    id: 'chat.nextWaiting',
    title: appCopy.commands.commandRegistry.goToNextChatThat,
    category: 'workspace',
    scopes: ['global'],
    defaultKeybindings: ['Primary+Alt+J'],
    allowInEditableTarget: true,
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceManager',
      action: 'nextWaitingChatId(...) -> sidebarSelectWorkspace(nextWorkspaceId) | toast',
    },
  }),
  // Settle the chat on screen, or bring it back if it is settled: the row's
  // Settle, from the keyboard. S for "settle"; ⌘⇧S is bound nowhere in the app
  // or its modules, and a person reaches for it from a composer as they finish
  // with a chat — but not from an editor or a terminal, where ⌘⇧S is Save As
  // (`shellTakesChordFrom`). A chat whose agents are working is refused, as
  // its row refuses it.
  command({
    id: 'chat.settle',
    title: appCopy.commands.commandRegistry.settleChatOrBringIt,
    category: 'workspace',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Shift+S'],
    allowInEditableTarget: true,
    availability: ['activeWorkspace'],
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceSidebar',
      action: 'chatSettleStep(activeWorkspace) -> settleWorkspaceById | setWorkspaceSettled(id, false) | toast',
    },
  }),
  // Star the chat on screen, or unstar it: the row menu's Star, from the
  // keyboard and the palette. A star keeps the chat at the top of the list
  // and out of Auto-settle's reach. The palette kept ⌘K and gave this chord
  // up. It reaches from a composer, as Settle does, but not from the code
  // editor or a terminal, which keep their own.
  command({
    id: 'chat.star',
    title: appCopy.commands.commandRegistry.starOrUnstarChat,
    category: 'workspace',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Shift+P'],
    allowInEditableTarget: true,
    availability: ['activeWorkspace'],
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceSidebar',
      action:
        'isStarred(activeWorkspace) -> setWorkspaceHighlight(id, { starred }) | changeRemoteChatMarks(toggle-star)',
    },
  }),
  // Name the chat on screen again from its conversation: the row menu's
  // Regenerate title, for someone who renames chats often enough to want a
  // key for it. No chord by default; one can be set in Keyboard shortcuts.
  // ⌘Z undoes the newest Settle or Snooze group while its toast shows
  // (sidebar/chatUndo.ts). Never from a text field, the code editor or a
  // terminal, whose ⌘Z is their own undo.
  command({
    id: 'chat.undo',
    title: appCopy.commands.commandRegistry.undoSettleOrSnooze,
    category: 'workspace',
    scopes: ['global'],
    defaultKeybindings: ['Primary+Z'],
    availability: ['undoAvailable'],
    handlerPath: { kind: 'workspace-manager', handler: 'undoNewest()' },
  }),
  command({
    id: 'chat.regenerateTitle',
    title: appCopy.commands.commandRegistry.regenerateChatTitle,
    category: 'workspace',
    scopes: ['workspace'],
    defaultKeybindings: [],
    allowInEditableTarget: true,
    availability: ['activeWorkspace', 'activeRecord'],
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceSidebar',
      action: 'canRegenerateTitleOf(activeWorkspace) -> regenerateStoreWorkspaceTitle(id) | toast',
    },
  }),
  command({
    id: 'chat.newConversation',
    title: appCopy.commands.commandRegistry.newConversation,
    category: 'workspace',
    scopes: ['global'],
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: { kind: 'workspace-manager', handler: 'openNewChatPanel(undefined, null, { kind: "conversation" })' },
  }),
  command({
    id: 'chat.newTerminalAgent',
    title: appCopy.commands.commandRegistry.newTerminalAgent,
    category: 'workspace',
    scopes: ['global'],
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: { kind: 'workspace-manager', handler: 'openNewChatPanel(undefined, null, { kind: "general" })' },
  }),
  // The chat composer's model picker. Works from inside the
  // composer's textarea — that is where a person is when they want to change
  // model — so it is allowed in editable targets. The chat view listens for
  // the panel event of the same id, which both the shell's runCommand (the
  // palette row) and the view's own binding resolution dispatch.
  command({
    id: 'chat.modelPicker.toggle',
    title: appCopy.commands.commandRegistry.toggleModelPicker,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Shift+M'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'panel-event', eventId: 'chat.modelPicker.toggle' },
  }),
  // ⌘⇧E steps through the chat's effort levels and back to the CLI's own
  // default. E for "effort"; it works from the composer, where the person is
  // when they decide the next turn needs more or less thought.
  command({
    id: 'chat.effort.cycle',
    title: appCopy.commands.commandRegistry.cycleReasoningEffort,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Shift+E'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'panel-event', eventId: 'chat.effort.cycle' },
  }),
  // One step up or down the chat's effort levels, stopping at either end.
  // The keys are the ones people know for "more" and "less" thought, with the
  // physical Control key on every platform. They act from the chat's composer
  // or from anywhere that is not a text field (`shellTakesChordFrom`).
  command({
    id: 'chat.effort.raise',
    title: appCopy.commands.commandRegistry.raiseReasoningEffort,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Ctrl+Shift+.'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'panel-event', eventId: 'chat.effort.raise' },
  }),
  command({
    id: 'chat.effort.lower',
    title: appCopy.commands.commandRegistry.lowerReasoningEffort,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Ctrl+Shift+,'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'panel-event', eventId: 'chat.effort.lower' },
  }),
  // The permission mode menu, which sits on the model picker's trailing row:
  // ⌘⇧A opens the picker when it is closed and then the menu. A for "access".
  // In a chat's composer and in New chat, wherever the control is shown.
  command({
    id: 'chat.permissionMode.open',
    title: appCopy.commands.commandRegistry.openPermissionModeMenu,
    category: 'panel',
    scopes: ['workspace', 'new-chat'],
    defaultKeybindings: ['Primary+Shift+A'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'panel-event', eventId: 'chat.permissionMode.open' },
  }),
  // The queued message's Send now, from the keyboard: steered into the turn,
  // or sent once the turn is stopped where the provider takes no steer.
  // Ctrl+Enter is the physical Control key on every platform. Off macOS that
  // is also Primary+Enter, the composer's own key, so there it is the
  // composer's while the composer holds focus (`shellTakesChordFrom`), and the
  // composer sends the queue itself when nothing is typed.
  command({
    id: 'chat.queued.sendNow',
    title: appCopy.commands.commandRegistry.sendQueuedMessageNow,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Ctrl+Enter', 'Primary+Shift+Enter'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'panel-event', eventId: 'chat.queued.sendNow' },
  }),
  // The queued message's Edit, from the composer: the last queued message
  // comes back into the composer. ⌥↑ because the message is just above the
  // field. Resolved in the composer's own keydown, so that with nothing queued
  // the key keeps its meaning in the field.
  command({
    id: 'chat.queued.editLast',
    title: appCopy.commands.commandRegistry.editLastQueuedMessage,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Alt+ArrowUp'],
    allowInEditableTarget: true,
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: { kind: 'context-bound', owner: 'AgentChatView', action: 'composer onKeyDown -> editLastQueued()' },
  }),
  // Copy the chat's pull request number as "#123", to paste into a message
  // or a commit. K, as in the palette's ⌘K, is free with Shift held. It does
  // nothing when the chat has no pull request, and leaves the code editor its
  // own ⌘⇧K (`shellTakesChordFrom`).
  command({
    id: 'chat.pullRequest.copyNumber',
    title: appCopy.commands.commandRegistry.copyPullRequestNumber,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Shift+K'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'panel-event', eventId: 'chat.pullRequest.copyNumber' },
  }),
  // Resume in terminal: the focused chat's conversation carried on by a
  // terminal agent running the CLI's own resume.
  command({
    id: 'chat.resumeInTerminal',
    title: appCopy.commands.commandRegistry.continueChatInTerminal,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: [],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'panel-event', eventId: 'chat.resumeInTerminal' },
  }),
  // End the focused chat's agent process the way Settle and the idle sweep do,
  // keeping the conversation: the next message starts it again, resumed, and
  // the CLI reads its skills and plugins afresh as it starts. For after
  // installing one, which a running CLI does not see. No chord: it is reached
  // for rarely, from the palette.
  command({
    id: 'chat.restartSession',
    title: appCopy.commands.commandRegistry.restartAgentSession,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: [],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'panel-event', eventId: 'chat.restartSession' },
  }),
  // Step through a conversation one prompt at a time — the chat's reading of
  // what `terminal.promptPrevious` / `terminal.promptNext` do in a shell, so it
  // takes the same chords. The terminal's pair sits on the more specific
  // `terminal` scope and wins inside a terminal; here, in an editable target
  // (the composer), ⌘⇧↑/↓ stays the text field's select-to-start/end.
  command({
    id: 'chat.turn.previous',
    title: appCopy.commands.commandRegistry.jumpToPreviousTurn,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Shift+ArrowUp'],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'panel-event', eventId: 'chat.turn.previous' },
  }),
  command({
    id: 'chat.turn.next',
    title: appCopy.commands.commandRegistry.jumpToNextTurn,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Shift+ArrowDown'],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'panel-event', eventId: 'chat.turn.next' },
  }),
  // Play the focused chat back from its first message, a reply at a time, for
  // reading a finished conversation to a room. No chord: it is started rarely,
  // from the palette or the chat tab's menu, and once started the replay owns
  // the bare keys (Space, the arrows, Esc) while it has focus.
  command({
    id: 'chat.replay.start',
    title: appCopy.commands.commandRegistry.replayConversation,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: [],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'panel-event', eventId: 'chat.replay.start' },
  }),
  // Export the focused chat, whole, to send to someone: onto the clipboard to
  // paste into an email, or as a file. No chords, for the reason Replay has
  // none: they are reached for rarely, from here or the chat tab's menu.
  command({
    id: 'chat.export.copy',
    title: appCopy.commands.commandRegistry.copyChat,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: [],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'panel-event', eventId: 'chat.export.copy' },
  }),
  command({
    id: 'chat.export.copyMarkdown',
    title: appCopy.commands.commandRegistry.copyChatAsMarkdown,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: [],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'panel-event', eventId: 'chat.export.copyMarkdown' },
  }),
  command({
    id: 'chat.export.pdf',
    title: appCopy.commands.commandRegistry.exportChatAsPDF,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: [],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'panel-event', eventId: 'chat.export.pdf' },
  }),
  command({
    id: 'chat.export.docx',
    title: appCopy.commands.commandRegistry.exportChatAsWordDocument,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: [],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'panel-event', eventId: 'chat.export.docx' },
  }),
  command({
    id: 'chat.export.markdown',
    title: appCopy.commands.commandRegistry.exportChatAsMarkdown,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: [],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'panel-event', eventId: 'chat.export.markdown' },
  }),
  // Find in the conversation you are reading: its messages, replies and plans,
  // a match at a time. ⌘F because that is where a person's hand goes to find
  // anything, and it is free here: `terminal.find` holds the chord on the more
  // specific `terminal` scope and wins inside a terminal, and
  // `shellTakesChordFrom` hands it back to Monaco and to everything that is
  // not a chat. `allowInEditableTarget` so it works from the composer, where
  // the person is when they think to look something up.
  command({
    id: 'chat.find',
    title: appCopy.commands.commandRegistry.findInChat,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+F'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'panel-event', eventId: 'chat.find' },
  }),
  // Quote what is selected in a conversation's transcript into its composer,
  // as the selection toolbar's Quote does. `>` is markdown's quote marker and
  // what the chord inserts, and on a US layout ⌘⇧. is ⌘> — the physical key is
  // what the dispatcher matches, so the chord is written unshifted. Outside
  // editable targets only: the selection it acts on is in the transcript, and
  // focus is there with it. On a Mac only: on Windows and Linux Ctrl+Shift+. is
  // the key that raises reasoning effort (`chat.effort.raise`), so the quote
  // has no default there.
  command({
    id: 'chat.quoteSelection',
    title: appCopy.commands.commandRegistry.quoteSelectionInReply,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Meta+Shift+.'],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'panel-event', eventId: 'chat.quoteSelection' },
  }),
  // Ask the focused chat a side question that stays out of it. B for "by the
  // way", Claude Code's own /btw. Not ⌘⇧/: macOS takes that chord for the
  // Help menu's search before the window sees it. From the composer too,
  // where the person is when the question comes to them.
  command({
    id: 'chat.sideQuestion',
    title: appCopy.commands.commandRegistry.askASideQuestion,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Shift+B'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'panel-event', eventId: 'chat.sideQuestion' },
  }),
  // Dictate into the composer of the chat in front: a press starts and a
  // second press stops, and a press held down records until it is let go
  // (agentChat/dictation/dictationPress.ts). D for "dictate"; ⌘⇧D is spoken
  // for nowhere in the app, its menus or its modules, and the person reaches
  // for it from the composer, so it works there too.
  command({
    id: 'chat.dictate',
    title: appCopy.commands.commandRegistry.startOrStopDictation,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Shift+D'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'panel-event', eventId: 'chat.dictate' },
  }),
  // Step through the chats in the order the sidebar draws them. ⌘⇧] and
  // Ctrl+Tab are the keys people expect for stepping through what is open,
  // so they lead; ⌘` and ⌘⌥→ stay as they were. Ctrl+Tab uses the physical
  // Control key on every platform, because ⌘Tab belongs to the system's app
  // switcher. From a text field too, where the person usually is: only the
  // code editor keeps the brackets, for its fold keys (`shellTakesChordFrom`).
  // Inside a terminal on a Mac, ⌘⇧] and ⌘⇧[ step through the pane's tabs
  // instead (`terminal.tab.next`), which outranks this on the terminal scope.
  command({
    id: 'workspace.switch.next',
    title: appCopy.commands.commandRegistry.switchWorkspaceForward,
    category: 'workspace',
    scopes: ['workspace-navigation'],
    defaultKeybindings: ['Primary+Shift+]', 'Ctrl+Tab', 'Primary+`', 'Meta+Alt+ArrowRight'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceManager',
      action:
        'getNextWorkspaceId(numberedChatIds(drawn, ...), 1) -> setActiveWorkspaceForWindow(workspaceWindowId, nextWorkspaceId)',
    },
  }),
  command({
    id: 'workspace.switch.previous',
    title: appCopy.commands.commandRegistry.switchWorkspaceBack,
    category: 'workspace',
    scopes: ['workspace-navigation'],
    defaultKeybindings: ['Primary+Shift+[', 'Ctrl+Shift+Tab', 'Primary+Shift+`', 'Meta+Alt+ArrowLeft'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceManager',
      action:
        'getNextWorkspaceId(numberedChatIds(drawn, ...), -1) -> setActiveWorkspaceForWindow(workspaceWindowId, previousWorkspaceId)',
    },
  }),
  // Back and forward through the places this window has shown. ⌘[ and ⌘] are
  // the back and forward keys people already know. They reach into a text
  // field, but never into a terminal, where Ctrl+[ is Escape, nor into the
  // code editor, where they indent and outdent (`shellTakesChordFrom`). ⌘← and
  // ⌘→ do the same on a Mac, except in a text field that has text in it, where
  // they move the caret to the ends of the line.
  command({
    id: 'workspace.history.back',
    title: appCopy.commands.commandRegistry.goBackRecentWorkspace,
    category: 'workspace',
    scopes: ['workspace-navigation'],
    defaultKeybindings: ['Primary+[', 'Meta+ArrowLeft'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceManager',
      action: 'stepNavigation(-1) -> showNavLocation: the page and its sidebar (windowNavigationHistory.ts)',
    },
  }),
  command({
    id: 'workspace.history.forward',
    title: appCopy.commands.commandRegistry.goForwardRecentWorkspace,
    category: 'workspace',
    scopes: ['workspace-navigation'],
    defaultKeybindings: ['Primary+]', 'Meta+ArrowRight'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceManager',
      action: 'stepNavigation(1) -> showNavLocation: the page and its sidebar (windowNavigationHistory.ts)',
    },
  }),
  ...Array.from({ length: 9 }, (_, index) => {
    const workspaceNumber = index + 1
    return command({
      id: `workspace.switch.${workspaceNumber}`,
      title: appCopy.commands.commandRegistry.switchToWorkspace(workspaceNumber),
      category: 'workspace',
      scopes: ['workspace-navigation'],
      defaultKeybindings: [`Primary+${workspaceNumber}`],
      availability: ['activeWorkspace'],
      // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
      handlerPath: {
        kind: 'context-bound',
        owner: 'WorkspaceManager',
        action: `setActiveWorkspaceForWindow(workspaceWindowId, numberedChatIds(drawnSidebarChatIds(document), ...)[${index}])`,
      },
    })
  }),
  // F6 moves the keyboard to the next area of the window (the sidebar, the
  // chat, the pane, and round again), skipping one that is not shown, and
  // Shift+F6 to the previous one. It reaches every text field and the
  // terminal, because that is where the keyboard usually is when a person
  // wants out. ⌘F6 and ⌘⇧F6 are the same, for a browser that keeps the plain
  // keys.
  command({
    id: 'focus.area.next',
    title: appCopy.commands.commandRegistry.focusNextArea,
    category: 'workspace',
    scopes: ['global'],
    defaultKeybindings: ['F6', 'Primary+F6'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'workspace-manager', handler: 'moveFocusToAdjacentArea(1)' },
  }),
  command({
    id: 'focus.area.previous',
    title: appCopy.commands.commandRegistry.focusPreviousArea,
    category: 'workspace',
    scopes: ['global'],
    defaultKeybindings: ['Shift+F6', 'Primary+Shift+F6'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'workspace-manager', handler: 'moveFocusToAdjacentArea(-1)' },
  }),
  command({
    id: 'workspace.sidebar.toggle',
    title: appCopy.commands.commandRegistry.toggleSidebar,
    category: 'workspace',
    scopes: ['global'],
    defaultKeybindings: ['Primary+B'],
    handlerPath: { kind: 'workspace-manager', handler: 'setSidebarCollapsed(!sidebarCollapsed)' },
  }),
  command({
    id: 'layout.tab.next',
    title: appCopy.commands.commandRegistry.nextTab,
    category: 'workspace',
    scopes: ['global'],
    // ⌘⌥] and ⌘⌥[ step through the tabs, one Option away from the ⌘⇧] and
    // ⌘⇧[ that step through chats. It must also work while the terminal,
    // editor, or another editable surface owns focus. Inside a terminal on a
    // Mac, ⌘⇧] and ⌘⇧[ do the same (`terminal.tab.next`).
    defaultKeybindings: ['Primary+Alt+]'],
    allowInEditableTarget: true,
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceManager',
      action: 'cycleActiveLayoutTab(windowActiveWorkspaceId, 1)',
    },
  }),
  command({
    id: 'layout.tab.previous',
    title: appCopy.commands.commandRegistry.previousTab,
    category: 'workspace',
    scopes: ['global'],
    defaultKeybindings: ['Primary+Alt+['],
    allowInEditableTarget: true,
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceManager',
      action: 'cycleActiveLayoutTab(windowActiveWorkspaceId, -1)',
    },
  }),
  // ⌘W closes the tab in front. It reaches a terminal on macOS, where a ⌘W
  // that nothing took would close the whole window, and nowhere else that
  // types: off macOS Ctrl+W is a terminal's delete-a-word (`shellTakesChordFrom`).
  command({
    id: 'layout.tab.close',
    title: appCopy.commands.commandRegistry.closeLayoutTab,
    category: 'workspace',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+W'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceManager',
      action: 'closeActiveLayoutTab(windowActiveWorkspaceId, terminalSessions)',
    },
  }),
  // Reopen the tab closed last in this workspace, as the reopen chord does in
  // every tabbed app people already use. What comes back is a fresh tab of the
  // same kind (utils/recentlyClosedTabs.ts): a page at its URL, a new shell, the
  // file again; never an agent, whose close ended a conversation.
  command({
    id: 'layout.tab.reopen',
    title: appCopy.commands.commandRegistry.reopenClosedTab,
    category: 'workspace',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Shift+T'],
    availability: ['activeWorkspace'],
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceManager',
      action: 'reopenLastClosedTab(windowActiveWorkspaceId)',
    },
  }),
  // Reveal-in-file-manager for the active checkout. The reveal target is the
  // checkout the title bar's branch chip describes (the followed agent's
  // worktree, else the workspace's mounted one), so this and the chip name the
  // same folder; the identity cluster owns that resolution and this command
  // routes to it as a panel event.
  //
  // Consequence of routing to the cluster: it acts only while the workspace bar
  // is on screen. A door surface replaces the identity cluster with its own bar
  // (WorkspaceBand), so this is inert there — the same shape as the git.*
  // panel commands, which gate on `gitPanelActive` for the same reason.
  //
  // No default key: ⌘O opens the same folder in the person's editor
  // (`workspace.folder.openInEditor`), which is what people reach for it to do.
  command({
    id: 'workspace.folder.reveal',
    title: appCopy.commands.commandRegistry.revealWorkspaceFolder,
    category: 'workspace',
    scopes: ['workspace'],
    defaultKeybindings: [],
    availability: ['activeWorkspace', 'activeRecord'],
    handlerPath: { kind: 'panel-event', eventId: 'workspace.folder.reveal' },
  }),
  // Open the followed checkout in the person's editor: the one they last
  // picked, else the first one this computer has. ⌘O, the open key. It routes
  // to the same host as the reveal, so that both name the same folder.
  command({
    id: 'workspace.folder.openInEditor',
    title: appCopy.commands.commandRegistry.openWorkspaceFolderInEditor,
    category: 'workspace',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+O'],
    availability: ['activeWorkspace', 'activeRecord'],
    handlerPath: { kind: 'panel-event', eventId: 'workspace.folder.openInEditor' },
  }),
  // Files, Git and (later) the browser live in the workspace pane — the
  // full-height column on the right (browser-pane epic). The pane toggle takes
  // ⌘⌥B — the whole column, one chord away from the ⌘B a person already reads
  // as "show or hide the side panel"; Files and Git keep theirs and now toggle
  // their pane tab.
  command({
    id: 'pane.toggle',
    title: appCopy.commands.commandRegistry.togglePanel,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Alt+B'],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'workspace-manager', handler: 'toggleChatCard(windowActiveWorkspaceId)' },
  }),
  // Give the strip of the tool in front the whole layout, or put it back. ⌘⌥E,
  // one Option away like the pane's other keys.
  command({
    id: 'pane.maximise',
    title: appCopy.commands.commandRegistry.maximiseOrRestorePanel,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Alt+E'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'workspace-manager', handler: 'maximisePaneTabStrip(windowActiveWorkspaceId)' },
  }),
  // Keep the chat's layout as a template that New chat offers, under a name
  // the person is asked for (pane/layoutTemplateActions.ts). View ▸ Layout
  // offers the same. No chord: it is done once in a while, not in a flow.
  command({
    id: 'layout.template.save',
    title: appCopy.commands.commandRegistry.saveLayoutAsTemplate,
    category: 'panel',
    scopes: ['workspace'],
    availability: ['activeWorkspace'],
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: { kind: 'workspace-manager', handler: 'saveLayoutAsTemplate(windowActiveWorkspaceId, dialog)' },
  }),
  // The pane's browser. When it is on screen, ⌘⇧J leaves it there. When it is
  // behind another tab, it comes forward. When there is none, a new one opens.
  command({
    id: 'pane.browser.toggle',
    title: appCopy.commands.commandRegistry.showOrHideTheBrowser,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Shift+J'],
    availability: ['activeWorkspace'],
    allowInEditableTarget: true,
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceManager',
      action: 'browser showing ? setPaneOpen(false) : showPaneTab(browser) | openPaneTab({ kind: "browser" })',
    },
  }),
  // The "+" of the chat's strip from the keyboard: the menu of what can be
  // opened beside the chat. T for "tab", as a new tab is what it makes; ⌘T is
  // bound nowhere else in the app. From the composer on
  // macOS, but never from an editor or a terminal, nor from a text field off
  // macOS, where Ctrl+T is the transpose (`shellTakesChordFrom`).
  command({
    id: 'pane.add',
    title: appCopy.commands.commandRegistry.openInThePane,
    category: 'panel',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+T'],
    allowInEditableTarget: true,
    availability: ['activeWorkspace'],
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: {
      kind: 'context-bound',
      owner: 'PaneStripAddMenu',
      action: "the chat strip's '+' -> setOpen(true)",
    },
  }),
  command({
    id: 'panel.files.toggle',
    title: appCopy.commands.commandRegistry.toggleFileExplorer,
    category: 'panel',
    scopes: ['workspace'],
    // F for "files", with Option like the pane's other keys. ⌘⇧E is the
    // reasoning effort's (`chat.effort.cycle`). The app menu carries the same
    // key (src/main/app-menu.ts).
    defaultKeybindings: ['Primary+Alt+F'],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'app-menu', command: 'panel.files.toggle' },
  }),
  command({
    id: 'panel.editor.toggle',
    title: appCopy.commands.commandRegistry.toggleCodeEditor,
    category: 'panel',
    scopes: ['workspace'],
    // O for "open the editor", with Option. ⌘⇧O is New chat's second key. The
    // app menu carries the same key (src/main/app-menu.ts).
    defaultKeybindings: ['Primary+Alt+O'],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'app-menu', command: 'panel.editor.toggle' },
  }),
  command({
    id: 'panel.git.toggle',
    title: appCopy.commands.commandRegistry.toggleGitPanel,
    category: 'git',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Shift+G'],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'app-menu', command: 'panel.git.toggle' },
  }),
  // A chat's subagents are listed on the agent's card, so this opens it there,
  // and leaves it open if it is. Unbound.
  command({
    id: 'panel.subagents.show',
    title: appCopy.commands.commandRegistry.showSubagents,
    category: 'panel',
    scopes: ['workspace'],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'workspace-manager', handler: "showChatCard(windowActiveWorkspaceId, 'subagents')" },
  }),
  command({
    id: 'git.worktrees.open',
    title: appCopy.commands.commandRegistry.gitManageWorktrees,
    category: 'git',
    scopes: ['workspace'],
    availability: ['activeWorkspace'],
    handlerPath: { kind: 'workspace-manager', handler: "openPaneTab(windowActiveWorkspaceId, { kind: 'git' })" },
  }),
  // Git refresh/fetch/commit run the Git panel's real handlers via the
  // panel-command bridge, so they are only available while the Git tab is
  // showing in the active workspace's pane. No default keybindings: refresh is safe but
  // unbound by default, and commit/fetch are stateful — users can bind them in
  // the Shortcuts settings (commit is destructive-adjacent, so it ships unbound
  // per the plan's no-risky-default rule).
  command({
    id: 'git.refresh',
    title: appCopy.commands.commandRegistry.gitRefreshStatus,
    category: 'git',
    scopes: ['workspace'],
    availability: ['activeWorkspace', 'gitPanelActive'],
    handlerPath: { kind: 'panel-event', eventId: 'git.refresh' },
  }),
  command({
    id: 'git.fetch',
    title: appCopy.commands.commandRegistry.gitFetchRemotes,
    category: 'git',
    scopes: ['workspace'],
    availability: ['activeWorkspace', 'gitPanelActive'],
    handlerPath: { kind: 'panel-event', eventId: 'git.fetch' },
  }),
  command({
    id: 'git.commit',
    title: appCopy.commands.commandRegistry.gitCommitStagedChanges,
    category: 'git',
    scopes: ['workspace'],
    availability: ['activeWorkspace', 'gitPanelActive'],
    handlerPath: { kind: 'panel-event', eventId: 'git.commit' },
  }),
  // The Commit window's row actions, reachable from the keyboard with the menu
  // closed. They act on the changes list's SELECTION, so
  // they are gated on the Git panel exactly as the three above are, and the
  // panel itself refuses them while one of its dialogs is open.
  //
  // ⌘D and ⌥⌘Z ship bound because they are the two the mockup's menu carries a
  // hint for and neither chord is spoken for. `git.changes.moveToChangelist`
  // ships UNBOUND on purpose: ⇧⌘M already belongs to the model picker
  // at workspace scope here, the dispatcher takes the first match, and a default
  // that quietly loses to another command is worse than none — so the menu
  // carries no hint for it either, per the kit's menu rule.
  command({
    id: 'git.changes.showDiff',
    title: appCopy.commands.commandRegistry.gitShowDiffForThe,
    category: 'git',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+D'],
    availability: ['activeWorkspace', 'gitPanelActive'],
    handlerPath: { kind: 'panel-event', eventId: 'git.changes.showDiff' },
  }),
  command({
    id: 'git.changes.discard',
    title: appCopy.commands.commandRegistry.gitDiscardChangesInThe,
    category: 'git',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+Alt+Z'],
    availability: ['activeWorkspace', 'gitPanelActive'],
    handlerPath: { kind: 'panel-event', eventId: 'git.changes.discard' },
  }),
  command({
    id: 'git.changes.moveToChangelist',
    title: appCopy.commands.commandRegistry.gitMoveTheSelectedFiles,
    category: 'git',
    scopes: ['workspace'],
    availability: ['activeWorkspace', 'gitPanelActive'],
    handlerPath: { kind: 'panel-event', eventId: 'git.changes.moveToChangelist' },
  }),
  // No Fleet command: the Fleet panel was retired on 2026-09-05.
  // Paired machines' sessions are rows in
  // the sidebar's Remote band; machine management is Settings → Remote and
  // the account menu's Remote page (AccountSurfaces, RemotePopover).
  command({
    id: 'terminal.new',
    title: appCopy.commands.commandRegistry.openPlainTerminal,
    category: 'terminal',
    scopes: ['workspace'],
    defaultKeybindings: ["Primary+Shift+'"],
    availability: ['activeWorkspace', 'chatTerminal'],
    handlerPath: { kind: 'workspace-manager', handler: 'addNewTerminal()' },
  }),
  // A new terminal from inside a terminal, the way a terminal app opens one.
  // ⌘N on a Mac only, on the `terminal` scope, which outranks New chat's ⌘N
  // there. Off macOS Ctrl+N stays the shell's own key (the next command in its
  // history), and ⌘⇧' opens a terminal everywhere.
  command({
    id: 'terminal.newFromTerminal',
    title: appCopy.commands.commandRegistry.newTerminalFromATerminal,
    category: 'terminal',
    scopes: ['terminal'],
    defaultKeybindings: ['Meta+N'],
    availability: ['activeWorkspace', 'chatTerminal'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'workspace-manager', handler: 'addNewTerminal()' },
  }),
  // ⌘J goes between the chat and its terminal: from the terminal it puts the
  // keyboard back in the chat's composer, and from anywhere else it focuses
  // the chat's terminal, opening one when there is none. It is a toggle, so
  // it has to reach into a terminal and a text field alike.
  command({
    id: 'terminal.focus',
    title: appCopy.commands.commandRegistry.focusTerminal,
    category: 'terminal',
    scopes: ['workspace'],
    defaultKeybindings: ['Primary+J'],
    availability: ['activeWorkspace', 'chatTerminal'],
    allowInEditableTarget: true,
    // not-copy: a handler path names the code that runs the command, for developers, and nothing shows it.
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceManager',
      action:
        'focus in a terminal ? focusChatComposer(windowActiveWorkspaceId) : focusOrAddTerminalTab | addNewTerminal()',
    },
  }),
  // Find in the pane you are looking at — the scrollback of one terminal.
  //
  // The sibling of `search.files.open` (⌘⇧F, the workspace's files through
  // ripgrep), not a rival to it: same registry, same Shortcuts tab (where it
  // sits with the other Terminal commands and can be rebound), one key
  // narrower for one pane. It is the only command on the
  // `terminal` scope, which WorkspaceManager activates for exactly the
  // keystrokes that came from inside a terminal surface — so ⌘F anywhere else
  // (Monaco's own find, a text field) is untouched. `allowInEditableTarget`
  // because the keystroke arrives at xterm's hidden textarea, which
  // `isGlobalShortcutSuppressedTarget` treats as editable.
  command({
    id: 'terminal.find',
    title: appCopy.commands.commandRegistry.findInTerminal,
    category: 'terminal',
    scopes: ['terminal'],
    defaultKeybindings: ['Primary+F'],
    availability: ['activeWorkspace', 'activeRecord'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'panel-event', eventId: 'terminal.find' },
  }),
  // Jump between the prompts OSC 133 marks. Same registry, same Shortcuts tab
  // and the same `terminal` scope as Find in Terminal — the scope
  // WorkspaceManager activates for exactly the keystrokes that came from inside
  // a terminal surface, so these keys are free everywhere else.
  //
  // Only a plain terminal answers. Agent panes are never sent the shell
  // integration that emits the marks, and this is shell ergonomics, not a
  // status feed: agent phase comes from `agent-state.ts` over the state socket.
  // `allowInEditableTarget` because the keystroke arrives at xterm's hidden
  // textarea, which `isGlobalShortcutSuppressedTarget` treats as editable.
  command({
    id: 'terminal.promptPrevious',
    title: appCopy.commands.commandRegistry.jumpToPreviousPrompt,
    category: 'terminal',
    scopes: ['terminal'],
    defaultKeybindings: ['Primary+Shift+ArrowUp'],
    availability: ['activeWorkspace', 'activeRecord'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'panel-event', eventId: 'terminal.promptPrevious' },
  }),
  command({
    id: 'terminal.promptNext',
    title: appCopy.commands.commandRegistry.jumpToNextPrompt,
    category: 'terminal',
    scopes: ['terminal'],
    defaultKeybindings: ['Primary+Shift+ArrowDown'],
    availability: ['activeWorkspace', 'activeRecord'],
    allowInEditableTarget: true,
    handlerPath: { kind: 'panel-event', eventId: 'terminal.promptNext' },
  }),
  // Step through the pane's tabs from inside a terminal, which is how a person
  // steps through their terminals. On a Mac that is ⌘⇧] and ⌘⇧[, the keys a
  // terminal app uses for its tabs; they sit on the `terminal` scope, which
  // outranks the chat step (`workspace.switch.next`) that holds ⌘⇧] and ⌘⇧[
  // everywhere else. Written with Meta so that they are a Mac's alone: on
  // Windows and Linux Ctrl+Shift+] stays the chat step, and the tab step from
  // a terminal is Ctrl+Alt+], which is `layout.tab.next`'s own key there.
  command({
    id: 'terminal.tab.next',
    title: appCopy.commands.commandRegistry.nextTabFromATerminal,
    category: 'terminal',
    scopes: ['terminal'],
    defaultKeybindings: ['Meta+Shift+]'],
    allowInEditableTarget: true,
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceManager',
      action: 'cycleActiveLayoutTab(windowActiveWorkspaceId, 1)',
    },
  }),
  command({
    id: 'terminal.tab.previous',
    title: appCopy.commands.commandRegistry.previousTabFromATerminal,
    category: 'terminal',
    scopes: ['terminal'],
    defaultKeybindings: ['Meta+Shift+['],
    allowInEditableTarget: true,
    handlerPath: {
      kind: 'context-bound',
      owner: 'WorkspaceManager',
      action: 'cycleActiveLayoutTab(windowActiveWorkspaceId, -1)',
    },
  }),
  // Stop acts on the active workspace's live terminal, so it needs one to
  // exist. It kills a session, so it ships without a default key.
  command({
    id: 'terminal.stop',
    title: appCopy.commands.commandRegistry.stopActiveTerminal,
    category: 'terminal',
    scopes: ['workspace'],
    availability: ['activeWorkspace', 'terminalActive'],
    handlerPath: { kind: 'workspace-manager', handler: 'stopActiveTerminal()' },
  }),
  // The Usage page (cost and tokens per agent, and the plan limits), the same
  // page the account menu's Usage row opens. U for "usage".
  command({
    id: 'usage.show',
    title: appCopy.commands.commandRegistry.showUsage,
    category: 'settings',
    scopes: ['global'],
    defaultKeybindings: ['Primary+U'],
    handlerPath: { kind: 'workspace-manager', handler: 'openGlobalSurface(USAGE_SURFACE_ID)' },
  }),
  // The performance diagnostics panel is a dev/diagnostics-only engineering
  // tool (process metrics, terminal/replay footprint, retention warnings).
  // The subscription usage limits as a dialog, for a person with no Claude or
  // Codex chat open to open them from. Unbound.
  command({
    id: 'usage.limits.show',
    title: appCopy.commands.commandRegistry.showUsageLimits,
    category: 'settings',
    scopes: ['global'],
    handlerPath: { kind: 'workspace-manager', handler: 'setUsageLimitsOpen(true)' },
  }),
  // Gated on diagnosticsEnabled so it never surfaces in a normal build; ships
  // unbound (users can bind it in Shortcuts settings).
  command({
    id: 'diagnostics.open',
    title: appCopy.commands.commandRegistry.diagnosticsPerformancePanel,
    category: 'diagnostics',
    scopes: ['global'],
    availability: ['diagnosticsEnabled'],
    handlerPath: { kind: 'workspace-manager', handler: 'setDiagnosticsOpen(true)' },
  }),
] as const satisfies readonly CommandDefinition[]

export type CommandId = (typeof COMMAND_REGISTRY)[number]['id']

export function getCommandDefinition(commandId: string): CommandDefinition | undefined {
  return COMMAND_REGISTRY.find((commandDefinition) => commandDefinition.id === commandId)
}
