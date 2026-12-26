import { isEditableTarget, isGlobalShortcutSuppressedTarget, isTerminalKeyTarget } from '../utils/keyboard'
import { getCommandDefinition } from './commandRegistry'
import type { KeybindingPlatform } from './keybindings'

// Duck-typed, like `isTerminalKeyTarget`, so it reads a bare target.
function isInside(target: EventTarget | null | undefined, selector: string): boolean {
  const element = target as { closest?: (selector: string) => unknown } | null | undefined
  return typeof element?.closest === 'function' && element.closest(selector) != null
}

// A code surface owns its keys: Monaco and a terminal bind ⌘⇧S (Save As) and
// may bind ⌘T, and a surface marked `data-suppress-shortcuts` keeps its own
// chords.
export function isCodeSurfaceTarget(target: EventTarget | null | undefined): boolean {
  return isInside(target, '.monaco-editor, .xterm, [data-terminal-surface], [data-suppress-shortcuts]')
}

// The code editor alone, without the terminal: its bracket keys fold and
// indent, where a terminal's mean nothing that the chat step would take.
function isCodeEditorTarget(target: EventTarget | null | undefined): boolean {
  return isInside(target, '.monaco-editor')
}

// A chat view's shell carries `data-chat-pane` (AgentChatView's ChatShell):
// its transcript, its composer and its find bar are all inside it.
function isChatTarget(target: EventTarget | null | undefined): boolean {
  return isInside(target, '[data-chat-pane]')
}

// A chat's own composer: a composer field inside a chat's shell, never New
// chat's, whose field is a composer too.
function isChatComposerTarget(target: EventTarget | null | undefined): boolean {
  return isInside(target, '[data-chat-pane] [data-composer-field]')
}

/** The parts of the press that the gates read to tell two chords apart. */
type GatedPress = {
  shiftKey?: boolean
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  key?: string
  code?: string
}

// A press that types a character on macOS: Option, with no Command or Control.
function typesOnMac(press: GatedPress): boolean {
  return press.altKey === true && press.metaKey !== true && press.ctrlKey !== true
}

// A bracket key, read by its physical key as well, since Shift turns ] into }.
function isBracketPress(press: GatedPress): boolean {
  return (
    press.code === 'BracketLeft' ||
    press.code === 'BracketRight' ||
    (press.key !== undefined && ['[', ']', '{', '}'].includes(press.key))
  )
}

// A left or right arrow, which moves the caret in a text field.
function isSidewaysArrowPress(press: GatedPress): boolean {
  return press.key === 'ArrowLeft' || press.key === 'ArrowRight'
}

// A text field with something in it for the caret to move through. The
// composer's field draws its placeholder inside itself, and only when empty.
function isTextFieldWithText(target: EventTarget | null | undefined): boolean {
  if (!(target instanceof HTMLElement) || !isEditableTarget(target)) return false
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return target.value !== ''
  return target.querySelector('.cm-placeholder') === null && target.textContent !== ''
}

// A dialog over the window, which holds the keys while it is open.
function isDialogTarget(target: EventTarget | null | undefined): boolean {
  return isInside(target, '[role="dialog"][aria-modal="true"]')
}

// Ctrl+J, which is the line feed key in a terminal.
function isLineFeedPress(press: GatedPress): boolean {
  return press.ctrlKey === true && press.metaKey !== true && press.altKey !== true && press.key?.toLowerCase() === 'j'
}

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
 *   they indent and outdent. ⌘← and ⌘→ are left to a text field that has text,
 *   where they move the caret to the ends of the line, and to an open dialog.
 * - `workspace.switch.next` and `.previous` (⌘⇧], ⌘⇧[ and Ctrl+Tab among
 *   them) reach every text field and the terminal. In the code editor off
 *   macOS they leave it the bracket keys, because there Ctrl+Shift+[ and ]
 *   fold and unfold. Ctrl+Tab and the chat step's other keys still act there.
 *   On macOS a press of theirs with Option and no Command or Control (the
 *   chords that a browser tab gives them) is left to a text field, the code
 *   editor or a terminal, where it types a character.
 * - `layout.tab.next` and `.previous` (⌘⌥] and ⌘⌥[) leave the code editor
 *   on macOS its own ⌘⌥[ and ], which fold and unfold. Any other key that
 *   they are bound to still acts there.
 * - `chat.effort.raise` and `.lower` act from a chat's composer and from
 *   anywhere that is not a text field, so that typing elsewhere keeps the keys.
 * - `chat.queued.sendNow` takes Ctrl+Enter from a chat's composer only on
 *   macOS. Elsewhere Ctrl+Enter is Primary+Enter, the composer's own key,
 *   which sends the queue itself when nothing is typed; Primary+Shift+Enter is
 *   taken from the composer everywhere. Outside a chat it is taken only from
 *   where no text field has focus, so that New chat's keys stay its own.
 * - `chat.star` (⌘⇧P) is taken from the composer, as Settle is, but never
 *   from the code editor or a terminal, which may bind it themselves.
 * - `chat.pullRequest.copyNumber` (⌘⇧K) leaves the code editor and the
 *   terminal their own ⌘⇧K.
 * - `layout.tab.close` (⌘W) stays out of text fields and the code editor, but
 *   on macOS a terminal gives up ⌘W, so that it closes the terminal's tab and
 *   not the whole window, which is what the app menu's Close Window does with
 *   a key that nothing took. Off macOS Ctrl+W in a terminal stays the shell's,
 *   where it deletes a word.
 * - `terminal.focus` (⌘J) goes from a terminal back to the composer. Off macOS
 *   it is Ctrl+J, which a shell and the programs in it read as a line feed, so
 *   a terminal keeps it there. Any other key that it is bound to still acts.
 *
 * A chord the shell does not take goes on to the surface it was pressed in.
 */
export function shellTakesChordFrom(
  commandId: string,
  target: EventTarget | null | undefined,
  platform: KeybindingPlatform,
  press: GatedPress = {},
): boolean {
  if (commandId === 'chat.settle' || commandId === 'chat.star' || commandId === 'chat.pullRequest.copyNumber')
    return !isCodeSurfaceTarget(target)
  if (commandId === 'chat.effort.raise' || commandId === 'chat.effort.lower')
    return isChatComposerTarget(target) || !isGlobalShortcutSuppressedTarget(target)
  if (commandId === 'chat.queued.sendNow') {
    if (isChatComposerTarget(target)) return platform === 'darwin' || press.shiftKey === true
    return isChatTarget(target) || !isGlobalShortcutSuppressedTarget(target)
  }
  if (commandId === 'workspace.history.back' || commandId === 'workspace.history.forward')
    return (
      !isCodeSurfaceTarget(target) &&
      !(isSidewaysArrowPress(press) && (isTextFieldWithText(target) || isDialogTarget(target)))
    )
  if (commandId === 'workspace.switch.next' || commandId === 'workspace.switch.previous') {
    // On macOS, Option with no Command or Control types a character (’, ” or
    // the grave accent), so a press like that stays with what it types into.
    if (platform === 'darwin' && typesOnMac(press) && isGlobalShortcutSuppressedTarget(target)) return false
    return platform === 'darwin' || !isCodeEditorTarget(target) || !isBracketPress(press)
  }
  if (commandId === 'layout.tab.next' || commandId === 'layout.tab.previous')
    return (
      platform !== 'darwin' ||
      !isCodeEditorTarget(target) ||
      !(press.metaKey === true && press.altKey === true && isBracketPress(press))
    )
  if (commandId === 'layout.tab.close')
    return (
      !isGlobalShortcutSuppressedTarget(target) ||
      (platform === 'darwin' && press.metaKey === true && isTerminalKeyTarget(target))
    )
  if (commandId === 'terminal.focus')
    return platform === 'darwin' || !isTerminalKeyTarget(target) || !isLineFeedPress(press)
  if (commandId === 'chat.find') return isChatTarget(target) && !isCodeSurfaceTarget(target)
  if (commandId === 'pane.add') {
    if (isCodeSurfaceTarget(target)) return false
    return platform === 'darwin' || !isGlobalShortcutSuppressedTarget(target)
  }
  return true
}

/**
 * Whether the press goes to a shortcut that is being recorded. The recorder
 * has to hear every key, and first of all the ones that a command holds: with
 * ⌘K taken here, recording it opened the palette instead.
 */
export function isShortcutRecorderTarget(target: EventTarget | null | undefined): boolean {
  return target instanceof Element && target.closest('[data-records-keys]') !== null
}

/**
 * What the shell does with a press that matched a command: runs it, leaves the
 * key to the surface it was pressed in, or swallows it.
 *
 * A held key repeats, and a repeat is not another ask: holding ⌘⇧S a moment
 * too long would settle a chat and bring it back, and ⌘W would close the next
 * tab too. A repeat is swallowed, so that nothing else takes it either, unless
 * the command is one that steps. A key that a composer resolves itself goes on
 * to it, repeats and all.
 *
 * While a dialog waits for an answer (`asking`) every match is swallowed: ⌘W
 * under "Delete this chat?" would close the tab behind the question.
 */
export function shellAnswerTo(
  commandId: string,
  event: GatedPress & { target?: EventTarget | null; repeat?: boolean },
  platform: KeybindingPlatform,
  asking: boolean,
): 'run' | 'leave' | 'swallow' {
  if (!shellTakesChordFrom(commandId, event.target, platform, event)) return 'leave'
  if (asking) return 'swallow'
  const command = getCommandDefinition(commandId)
  if (event.repeat && !command?.allowRepeat && command?.handledBy !== 'composer') return 'swallow'
  return 'run'
}
