import { isGlobalShortcutSuppressedTarget } from '../utils/keyboard'
import type { KeybindingPlatform } from './keybindings'

// A code surface owns its keys: Monaco and a terminal bind ⌘⇧S (Save As) and
// may bind ⌘T, and a surface marked `data-suppress-shortcuts` keeps its own
// chords. Duck-typed, like `isTerminalKeyTarget`, so it reads a bare target.
export function isCodeSurfaceTarget(target: EventTarget | null | undefined): boolean {
  const element = target as { closest?: (selector: string) => unknown } | null | undefined
  if (!element || typeof element.closest !== 'function') return false
  return element.closest('.monaco-editor, .xterm, [data-terminal-surface], [data-suppress-shortcuts]') != null
}

// The code editor alone, without the terminal: its bracket keys fold and
// indent, where a terminal's mean nothing that the chat step would take.
function isCodeEditorTarget(target: EventTarget | null | undefined): boolean {
  const element = target as { closest?: (selector: string) => unknown } | null | undefined
  if (!element || typeof element.closest !== 'function') return false
  return element.closest('.monaco-editor') != null
}

// A chat view's shell carries `data-chat-pane` (AgentChatView's ChatShell):
// its transcript, its composer and its find bar are all inside it.
function isChatTarget(target: EventTarget | null | undefined): boolean {
  const element = target as { closest?: (selector: string) => unknown } | null | undefined
  if (!element || typeof element.closest !== 'function') return false
  return element.closest('[data-chat-pane]') != null
}

// A chat's own composer: a composer field inside a chat's shell, never New
// chat's, whose field is a composer too.
function isChatComposerTarget(target: EventTarget | null | undefined): boolean {
  const element = target as { closest?: (selector: string) => unknown } | null | undefined
  if (!element || typeof element.closest !== 'function') return false
  return element.closest('[data-chat-pane] [data-composer-field]') != null
}

/** The modifier state of the press, for the one gate that tells two chords apart. */
type GatedPress = { shiftKey?: boolean }

/**
 * Whether a shell command's chord is the shell's to take from where it was
 * pressed. Most commands are settled by `allowInEditableTarget` alone; these
 * reach into text fields (the composer) but not every editable surface:
 *
 * - `chat.settle` (⌘⇧S) is reached for from the composer as a chat is
 *   finished with, but in an editor or a terminal ⌘⇧S is Save As, and a press
 *   meant for that must not settle the chat.
 * - `pane.add` (⌘T) takes a text field on macOS, where ⌘T means nothing to
 *   one. Off macOS it is Ctrl+T, a text field's and a shell's transpose, so it
 *   is left to them there.
 * - `chat.find` (⌘F) is taken only inside a chat. Everywhere else ⌘F belongs
 *   to the surface — Monaco's find, a terminal's (which outranks it on its own
 *   scope anyway) — or to nothing, and a press there must not open a find in
 *   some chat the person is not looking at.
 * - `workspace.history.back` and `.forward` (⌘[ and ⌘]) reach the composer,
 *   but never a terminal, where Ctrl+[ is Escape, nor the code editor, where
 *   they indent and outdent.
 * - `workspace.switch.next` and `.previous` (⌘⇧], ⌘⇧[ and Ctrl+Tab among
 *   them) reach every text field and the terminal, but not the code editor,
 *   whose Ctrl+Shift+[ and ] fold and unfold on Windows and Linux.
 * * - `chat.effort.raise` and `.lower` act from a chat's composer and from
 *   anywhere that is not a text field, so that typing elsewhere keeps the keys.
 * - `chat.queued.sendNow` takes Ctrl+Enter from a chat's composer only on
 *   macOS. Elsewhere Ctrl+Enter is Primary+Enter, the composer's own key,
 *   which sends the queue itself when nothing is typed; Primary+Shift+Enter is
 *   taken from the composer everywhere. Outside a chat it is taken only from
 *   where no text field has focus, so that New chat's keys stay its own.
 * - `chat.pullRequest.copyNumber` (⌘⇧K) leaves the code editor and the
 *   terminal their own ⌘⇧K.
 *
 * A chord the shell does not take goes on to the surface it was pressed in.
 */
export function shellTakesChordFrom(
  commandId: string,
  target: EventTarget | null | undefined,
  platform: KeybindingPlatform,
  press: GatedPress = {},
): boolean {
  if (commandId === 'chat.settle' || commandId === 'chat.pullRequest.copyNumber') return !isCodeSurfaceTarget(target)
  if (commandId === 'chat.effort.raise' || commandId === 'chat.effort.lower')
    return isChatComposerTarget(target) || !isGlobalShortcutSuppressedTarget(target)
  if (commandId === 'chat.queued.sendNow') {
    if (isChatComposerTarget(target)) return platform === 'darwin' || press.shiftKey === true
    return isChatTarget(target) || !isGlobalShortcutSuppressedTarget(target)
  }
  if (commandId === 'workspace.history.back' || commandId === 'workspace.history.forward')
    return !isCodeSurfaceTarget(target)
  if (commandId === 'workspace.switch.next' || commandId === 'workspace.switch.previous')
    return !isCodeEditorTarget(target)
  if (commandId === 'chat.find') return isChatTarget(target) && !isCodeSurfaceTarget(target)
  if (commandId === 'pane.add') {
    if (isCodeSurfaceTarget(target)) return false
    return platform === 'darwin' || !isGlobalShortcutSuppressedTarget(target)
  }
  return true
}
