import { createContext } from 'react'
import { collectQuotes, type ChatQuoteToken, type QuoteVisual } from '../../../../../shared/chat-quotes'
import type { SelectionAnchor, SelectionCitation } from './quoteSelection'

// What a visual's viewer (`visualComments.tsx`) and the chat's composer say to
// each other. The comments themselves are quotes in the draft, so nothing here
// is kept: the store hands the viewer the draft's own comments on visuals, and
// counts the sends so that an open viewer closes when its comments go.
//
// A store rather than a value in context, because the draft changes with every
// keystroke and every row of the transcript would render again with it.

/** A comment on a visual in the draft. */
export type VisualComment = ChatQuoteToken & { visual: QuoteVisual }

export type VisualCommentState = { comments: readonly VisualComment[]; sends: number }

export type VisualComments = {
  subscribe: (listener: () => void) => () => void
  read: () => VisualCommentState
  /** Put a comment in the draft and open its editor at `anchor`. With `emptyGoes`, a click elsewhere takes an empty one out again. */
  comment: (citation: SelectionCitation, anchor: SelectionAnchor, options?: { emptyGoes: boolean }) => void
  /** Open the editor of a comment in the draft again, under `from`. Escape takes a `fresh` one back out. */
  edit: (token: string, from: HTMLElement, options?: { fresh?: boolean }) => void
  /** Send the draft, comments and all; false when it could not go. */
  send: () => boolean
  /** Told of a picture that is about to be commented on, for the copy of it that goes with the message. */
  notePicture: (key: string, src: string) => void
}

/** The most pictures kept that comments were made on: they are whole pictures, and the draft holds few comments. */
const MAX_PICTURES = 16

const VisualCommentsContext = createContext<VisualComments | null>(null)
export const VisualCommentsProvider = VisualCommentsContext.Provider
export { VisualCommentsContext }

export function createVisualCommentStore() {
  let state: VisualCommentState = { comments: [], sends: 0 }
  let key = ''
  const pictures = new Map<string, string>()
  const listeners = new Set<() => void>()
  const set = (next: VisualCommentState) => {
    state = next
    for (const listener of listeners) listener()
  }
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    read: () => state,
    setDraft: (draft: string) => {
      const comments = collectQuotes(draft).filter((quote): quote is VisualComment => quote.visual !== undefined)
      // The words around the comments change far more often than they do.
      const next = comments.map((comment) => comment.token).join('\n')
      if (next === key) return
      key = next
      set({ ...state, comments })
    },
    notePicture: (key: string, src: string) => {
      pictures.delete(key)
      pictures.set(key, src)
      if (pictures.size > MAX_PICTURES) pictures.delete(pictures.keys().next().value!)
    },
    /** Where the picture of a comment made in this window is. */
    pictureOf: (key: string): string | null => pictures.get(key) ?? null,
    noteSent: () => set({ ...state, sends: state.sends + 1 }),
  }
}
