import { openChatView } from './mountedChatViews'
import { shouldRedirectToComposer, typedCharacter } from './typeToComposer'

// Enter on New chat takes away the box that the person was typing in, and the
// chat's own box is drawn a moment later. This carries the keyboard across:
// what is typed in between is kept, and the chat's box takes it and the focus.
// Focus that is anywhere but on the page itself is the person's, and stays.

const LOOK_EVERY_MS = 30
/** How long the chat's box has to take the keyboard once the chat is open. */
const GIVE_UP_MS = 15_000

/** The keyboard is nowhere: no field, button, menu or selection has it. */
const keyboardIsFree = () =>
  (!document.activeElement || document.activeElement === document.body) && shouldRedirectToComposer(document.body)

export type StartedChatKeyboard = {
  /** The chat is open in this window, as this workspace. */
  openedAs: (workspaceId: string) => void
  /** No chat opened in front. Does nothing once one has. */
  drop: () => void
}

export function carryKeyboardToStartedChat(): StartedChatKeyboard {
  let words = ''
  let opened = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const onKeyDown = (event: KeyboardEvent) => {
    // A command goes somewhere else, and what is typed after it is not for this chat.
    if (event.metaKey || event.ctrlKey) return stopKeeping()
    if (!keyboardIsFree()) return
    const typed = event.key === ' ' ? ' ' : typedCharacter(event)
    if (typed) words += typed
    else if (event.key === 'Backspace' && words) words = [...words].slice(0, -1).join('')
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  const stopKeeping = () => {
    window.removeEventListener('keydown', onKeyDown, true)
    window.removeEventListener('pointerdown', stopKeeping, true)
  }
  const stop = () => {
    stopKeeping()
    clearTimeout(timer)
  }
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('pointerdown', stopKeeping, true)

  return {
    openedAs: (workspaceId) => {
      opened = true
      const until = Date.now() + GIVE_UP_MS
      const look = () => {
        const view = openChatView(workspaceId)
        if (view && words) {
          // The box takes the focus once it shows the words, so keys pressed until then are kept for the next look.
          if (view.takeWords?.(words, keyboardIsFree())) words = ''
        } else if (view?.isFocused()) return stop()
        else if (view && keyboardIsFree()) view.focusComposer?.()
        // New chat's own box, on its way out, is not a place that the person went to.
        else if (view && !document.activeElement?.closest('[data-new-chat-door]')) return stop()
        if (Date.now() > until) return stop()
        timer = setTimeout(look, LOOK_EVERY_MS)
      }
      look()
    },
    drop: () => {
      if (!opened) stop()
    },
  }
}
