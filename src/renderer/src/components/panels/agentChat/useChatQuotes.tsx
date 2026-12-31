import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type RefObject } from 'react'
import type { LegendListRef } from '@legendapp/list/react'
import {
  QUOTE_TOKEN_MAX_CHARS,
  collectQuotes,
  extensionQuoteToken,
  mayHoldQuotes,
  nextQuoteNumber,
  quoteHasSource,
  quoteIsFromReply,
  quoteAnchorKey,
  quoteToken,
  withoutQuote,
  type ChatQuote,
  type ChatQuoteToken,
} from '../../../../../shared/chat-quotes'
import { showToast } from '../../../store/toastStore'
import { MAX_DRAFT_CHARS } from './draftStore'
import { QuoteChip, QuoteCommentEditor } from './chatQuotes'
import type { ComposerFieldHandle } from './ComposerField'
import type { ConversationTimelineRow } from './conversationTimeline'
import { quoteSources } from './quoteAnchors'
import { QuoteHighlights, type QuoteHighlightControl, type ShownQuote } from './quoteHighlights'
import type { SelectionAnchor, SelectionCitation } from './quoteSelection'
import { createVisualCommentStore, type VisualComments } from './visualCommentStore'
import { drawnVisual } from './visualComments'
import { scrollLandingIntoView } from './useStickToBottom'
import { copy } from '../../../../../shared/copy'

// A chat's quotes, end to end: a passage cited from the transcript goes into
// the draft as a token at the caret (drawn as a chip) and opens the comment
// editor under the cited words; the chips edit their comments and take the
// reader back to the reply; and every quote of the conversation, sent or in
// the draft, is marked in the reply it came from.
//
// A passage of a web page in the browser pane is cited the same way, with its
// page (composerHandoff.ts brings it here): its editor opens under the words
// or the element on the page, it shares the numbers, and its chip's Go to
// source opens the page in the pane. It marks nothing in the transcript.
//
// A comment on a visual (visualComments.tsx) is cited from the viewer that the
// visual opens larger in. The person stays in the viewer and may comment on
// several places, so each goes at the end of the draft and the keyboard is
// left where it was. The viewer marks them; the transcript does not.

// The editor names its quote by the token as the draft holds it: a number can
// be shared (a token pasted from another chat), a token's text cannot. A quote
// just made also keeps which spaces it went in with, so Escape takes back
// exactly what the cite put in.
type Editing = {
  token: string
  n: number
  initial: string
  /** Where the editor opens: under `bottom`, or over `above` when it is given and there is room. */
  anchor: { left: number; bottom: number; above?: number }
  fresh: boolean
  spaces: { before: boolean; after: boolean }
  /** Made in a visual's viewer, which keeps the keyboard when the editor closes. */
  away: boolean
  /** Closed by a click elsewhere with nothing written, it takes its quote with it. */
  emptyGoes: boolean
}

type Placed = Omit<Editing, 'initial'>

export type ChatQuotesInput = {
  draft: string
  setDraft: (update: (current: string) => string) => void
  composerRef: RefObject<ComposerFieldHandle | null>
  /** Where the caret goes once the rewritten draft has rendered (the chat's own). */
  pendingCaretRef: RefObject<number | null>
  rows: readonly ConversationTimelineRow[]
  /**
   * Texts that hold numbered quotes besides the loaded messages and the
   * draft: queued and scheduled messages. Read when a quote is made.
   */
  pendingTexts: () => readonly string[]
  transcriptRef: RefObject<HTMLElement | null>
  listRef: RefObject<LegendListRef | null>
  /** Scroll the list to a row it holds, drawn or not. */
  scrollToRow: (index: number) => void
  pauseFollowing: () => void
  hasMore: boolean
  loadingEarlier: boolean
  loadEarlier: () => Promise<void>
  /** Send the draft as the composer's Enter would; false when it could not be. */
  submit: () => boolean
  /** Open a web page a quote came from, in the browser pane. */
  openPage?: (url: string) => void
}

type CiteOptions = { above?: boolean; away?: boolean; emptyGoes?: boolean }

export type ChatQuotes = {
  /**
   * Put a cited passage into the draft at the caret and open its comment
   * editor under `anchor`, or over it when `above` (a page quote handed over
   * with no box on screen opens over the composer).
   */
  cite: (citation: SelectionCitation, anchor: SelectionAnchor, options?: CiteOptions) => void
  /**
   * Put a passage into the draft at the caret with the comment that was already
   * written on it, and send the draft when `send`. False when there is no room.
   */
  quote: (citation: SelectionCitation, comment: string, send: boolean) => boolean
  /** Send the draft as it is once it has rendered. */
  sendNext: () => void
  /**
   * Put an extension's text into the draft at the caret as a quote, with the
   * keyboard after it. False when it is too long, or the draft has no room.
   */
  insertFromExtension: (text: string) => boolean
  renderQuoteChip: (quote: ChatQuoteToken) => JSX.Element
  goToSource: (quote: ChatQuote) => void
  /** The marks over the transcript; mounted inside it. */
  highlights: JSX.Element
  /** What a visual's viewer comments through; the same object for the chat's life. */
  visualComments: VisualComments
  /** The picture that a comment in the draft is on, by its key, where this window has it. */
  pictureOf: (key: string) => string | null
  /** The comment editor, while one is open. */
  editor: JSX.Element | null
  /** The number that the next quote takes, from the sent, queued and scheduled messages and the draft. */
  nextNumber: () => number
}

const shownKey = (quotes: readonly ShownQuote[]) =>
  quotes.map((quote) => `${quote.sent ? 's' : 'd'}${quote.n}#${quote.comment}#${quoteAnchorKey(quote)}`).join('\n')

// The quotes as one array for as long as they are the same quotes, so a
// keystroke that leaves them alone reaches the highlight layer as nothing new.
function useStableQuotes(quotes: ShownQuote[]): readonly ShownQuote[] {
  const held = useRef<{ key: string; quotes: readonly ShownQuote[] }>({ key: '', quotes: [] })
  const key = shownKey(quotes)
  if (key !== held.current.key) held.current = { key, quotes }
  return held.current.quotes
}

export function useChatQuotes(input: ChatQuotesInput): ChatQuotes {
  const latest = useRef(input)
  latest.current = input
  const [editing, setEditing] = useState<Editing | null>(null)
  const [visualStore] = useState(createVisualCommentStore)
  const controlRef = useRef<QuoteHighlightControl | null>(null)

  // Every quote of the conversation, the draft's first: a quote a recalled or
  // edited message brought back into the draft is the draft's.
  const { draft, rows } = input
  // The sent messages' quotes, parsed when the rows change rather than on
  // every keystroke in the composer.
  const sentQuotes = useMemo(
    () =>
      rows.flatMap((row) =>
        row.kind === 'user' && mayHoldQuotes(row.entry.text) ? collectQuotes(row.entry.text) : [],
      ),
    [rows],
  )
  // One mark per passage, the draft's first: a quote a recalled or edited
  // message brought back into the draft is the draft's. Two quotes of other
  // passages are both marked, whatever their numbers.
  const shown: ShownQuote[] = []
  const seen = new Set<string>()
  for (const [list, sent] of [
    [collectQuotes(draft), false],
    [sentQuotes, true],
  ] as const)
    for (const quote of list) {
      // A quote of a page, or from an extension, has no reply to mark.
      if (!quoteIsFromReply(quote)) continue
      const key = quoteAnchorKey(quote)
      if (seen.has(key)) continue
      seen.add(key)
      shown.push({ ...stripPosition(quote), sent })
    }
  const quotes = useStableQuotes(shown)

  // ── The draft ────────────────────────────────────────────────────────────

  const focusComposer = (caret: number | null) => {
    const field = latest.current.composerRef.current
    if (!field) return
    field.focus()
    if (caret !== null) field.setSelectionRange(caret, caret)
  }

  const numberFor = (current: string) => {
    const { rows, pendingTexts } = latest.current
    const sent = rows.flatMap((row) => (row.kind === 'user' ? [row.entry.text] : []))
    return nextQuoteNumber([...sent, ...pendingTexts(), current])
  }

  // The quote a cite put in, until the draft holding it has rendered and its
  // editor can open.
  const placedRef = useRef<Placed | null>(null)
  const cite = useCallback((citation: SelectionCitation, anchor: SelectionAnchor, options?: CiteOptions) => {
    const { draft, setDraft, composerRef } = latest.current
    // A token is the passage percent-encoded, which can run to several times
    // its length; one that will not fit, or would crowd the draft past its
    // cap, is refused out loud rather than cut.
    const token = quoteToken({ ...citation, n: numberFor(draft), comment: '' })
    if (!quoteFits(token, token, draft)) return
    const caret = options?.away ? undefined : composerRef.current?.selectionEnd
    // Worked out from the draft the edit is applied to, which may be newer
    // than the one this render saw.
    setDraft((current) => {
      const n = numberFor(current)
      const token = quoteToken({ ...citation, n, comment: '' })
      if (current.length + token.length + 2 > MAX_DRAFT_CHARS) return current
      const { text, lead } = withTokenAt(current, token, caret)
      placedRef.current = {
        token,
        n,
        anchor: options?.above
          ? { left: anchor.left, bottom: anchor.top, above: anchor.top }
          : { left: anchor.left, bottom: anchor.bottom },
        fresh: true,
        spaces: { before: lead, after: true },
        away: options?.away ?? false,
        emptyGoes: options?.emptyGoes ?? false,
      }
      return text
    })
  }, [])

  const sendAfterSaveRef = useRef(false)
  const sendNext = useCallback(() => void (sendAfterSaveRef.current = true), [])
  const quote = useCallback((citation: SelectionCitation, comment: string, send: boolean): boolean => {
    const { draft, setDraft, composerRef, pendingCaretRef } = latest.current
    const tokenFor = (current: string, words: string) =>
      quoteToken({ ...citation, n: numberFor(current), comment: words })
    if (!quoteFits(tokenFor(draft, ''), tokenFor(draft, comment), draft)) return false
    const caret = composerRef.current?.selectionEnd
    sendAfterSaveRef.current = send
    setDraft((current) => {
      const placed = withTokenAt(current, tokenFor(current, comment), caret)
      if (!send) pendingCaretRef.current = placed.end
      return placed.text
    })
    return true
  }, [])

  const insertFromExtension = useCallback((text: string): boolean => {
    const { draft, setDraft, composerRef, pendingCaretRef } = latest.current
    const fits = (current: string): string | null => {
      const token = extensionQuoteToken(text, numberFor(current))
      return token !== null && current.length + token.length + 2 <= MAX_DRAFT_CHARS ? token : null
    }
    if (fits(draft) === null) return false
    const caret = composerRef.current?.selectionEnd
    setDraft((current) => {
      const token = fits(current)
      if (token === null) return current
      const placed = withTokenAt(current, token, caret)
      pendingCaretRef.current = placed.end
      return placed.text
    })
    return true
  }, [])

  // The cite's editor opens once its quote is in the draft. The caret is put
  // after the chip when the editor closes: moved now, the composer would take
  // focus from the editor opening under the words.
  useEffect(() => {
    const placed = placedRef.current
    if (!placed) return
    placedRef.current = null
    if (draft.includes(placed.token)) setEditing({ ...placed, initial: '' })
  }, [draft])

  const edit = useCallback((token: string, from: HTMLElement | DOMRect | null, away = false, fresh = false) => {
    const quote = collectQuotes(latest.current.draft).find((each) => each.token === token)
    if (!quote) return
    // Under the cited words when the reply is drawn and in view, else under
    // whatever it was opened from.
    const rect =
      (away ? null : controlRef.current?.rectOf(quote)) ??
      (from instanceof DOMRect ? from : (from?.getBoundingClientRect() ?? null))
    if (!rect) return
    setEditing({
      token,
      n: quote.n,
      initial: quote.comment,
      anchor: { left: rect.left, bottom: rect.bottom },
      fresh,
      emptyGoes: false,
      spaces: { before: fresh && latest.current.draft[quote.from - 1] === ' ', after: true },
      away,
    })
  }, [])

  const remove = useCallback(
    (token: string, spaces: Editing['spaces'] = { before: false, after: true }, away = false) => {
      const { draft, setDraft } = latest.current
      const quote = collectQuotes(draft).find((each) => each.token === token)
      if (!quote) return
      setDraft((current) => withoutQuote(current, token, spaces))
      if (away) return
      latest.current.pendingCaretRef.current =
        spaces.before && draft[quote.from - 1] === ' ' ? quote.from - 1 : quote.from
    },
    [],
  )

  // The draft's own token for a passage the transcript marks.
  const draftTokenFor = (quote: ShownQuote) => {
    const key = quoteAnchorKey(quote)
    return collectQuotes(latest.current.draft).find((each) => quoteAnchorKey(each) === key)?.token ?? null
  }
  const onEditFromCard = useCallback(
    (quote: ShownQuote, anchor: DOMRect) => {
      const token = draftTokenFor(quote)
      if (token) edit(token, anchor)
    },
    [edit],
  )
  const onRemoveFromCard = useCallback(
    (quote: ShownQuote) => {
      const token = draftTokenFor(quote)
      if (token) remove(token)
    },
    [remove],
  )

  // ⌘/Ctrl+Enter in the editor saves and sends; the send reads the draft the
  // save wrote, so it waits for that draft to render.
  useEffect(() => {
    if (!sendAfterSaveRef.current) return
    sendAfterSaveRef.current = false
    sendRef.current()
  }, [draft])

  // Every send that starts from a comment, so an open viewer can close on it.
  const sendRef = useRef<() => boolean>(() => false)
  const goesLaterRef = useRef(false)
  useEffect(() => {
    if (!goesLaterRef.current || collectQuotes(draft).some((quote) => quote.visual)) return
    goesLaterRef.current = false
    visualStore.noteSent()
  }, [draft, visualStore])
  // Changed by hand meanwhile, so what leaves the draft next may not be a send.
  useEffect(() => {
    if (editing) goesLaterRef.current = false
  }, [editing])
  sendRef.current = () => {
    const sent = latest.current.submit()
    if (sent) visualStore.noteSent()
    // A file is still being added, or dictation is ending: it goes by itself, and its comments with it.
    goesLaterRef.current = !sent
    return sent
  }

  const save = useCallback((editingNow: Editing, comment: string, send: boolean) => {
    setEditing(null)
    const { draft, setDraft } = latest.current
    const found = collectQuotes(draft).find((each) => each.token === editingNow.token)
    if (!found) return
    const saved = quoteToken({ ...found, comment: comment.trim() })
    const next = `${draft.slice(0, found.from)}${saved}${draft.slice(found.to)}`
    const end = found.from + saved.length
    const caret = Math.min(next.length, end + (next[end] === ' ' ? 1 : 0))
    if (next === draft) {
      if (send) sendRef.current()
      else if (!editingNow.away) focusComposer(caret)
      return
    }
    if (send) sendAfterSaveRef.current = true
    else if (!editingNow.away) latest.current.pendingCaretRef.current = caret
    setDraft(() => next)
  }, [])

  const cancel = useCallback(
    (editingNow: Editing) => {
      setEditing(null)
      // Escape on the editor a quote opened with takes the quote back out,
      // with exactly the spaces it went in with.
      if (editingNow.fresh) remove(editingNow.token, editingNow.spaces, editingNow.away)
      else if (!editingNow.away) focusComposer(null)
    },
    [remove],
  )

  // An editor for a quote no longer in the draft (sent, or deleted) closes.
  useEffect(() => {
    if (editing && !draft.includes(editing.token)) setEditing(null)
  }, [draft, editing])

  // ── Comments on visuals ──────────────────────────────────────────────────

  useEffect(() => visualStore.setDraft(draft), [visualStore, draft])
  const visualComments = useMemo<VisualComments>(
    () => ({
      subscribe: visualStore.subscribe,
      read: visualStore.read,
      comment: (citation, anchor, options) => cite(citation, anchor, { away: true, ...options }),
      edit: (token, from, options) => edit(token, from, true, options?.fresh),
      send: () => sendRef.current(),
      notePicture: visualStore.notePicture,
    }),
    [visualStore, cite, edit],
  )

  // One made before a reload is found where the transcript draws it.
  const pictureOf = useCallback(
    (key: string): string | null => {
      const noted = visualStore.pictureOf(key)
      if (noted) return noted
      const root = latest.current.transcriptRef.current
      const drawn = root && drawnVisual(root, key)
      return drawn?.matches('img') ? drawn.getAttribute('src') : null
    },
    [visualStore],
  )

  // ── Back to the reply ────────────────────────────────────────────────────

  const [seeking, setSeeking] = useState<ChatQuote | null>(null)
  const goToSource = useCallback((quote: ChatQuote) => {
    const { rows, transcriptRef, scrollToRow, pauseFollowing, hasMore, openPage } = latest.current
    if (quote.page) {
      openPage?.(quote.page.url)
      return
    }
    const index = rows.findIndex((row) => row.kind === 'assistant' && row.entry.turnId === quote.turnId)
    if (index < 0) {
      if (hasMore) setSeeking(quote)
      else sourceGone()
      return
    }
    pauseFollowing()
    const root = transcriptRef.current
    if (quote.visual) {
      const drawn = root && drawnVisual(root, quote.visual.key)
      if (drawn) scrollLandingIntoView(latest.current.listRef.current, drawn)
      else scrollToRow(index)
      return
    }
    if (!root || !quoteSources(root).has(quote.turnId)) scrollToRow(index)
    controlRef.current?.flash(quote)
  }, [])

  // A reply older than the pages loaded: earlier pages are fetched until it
  // is there, or there are none left.
  const { hasMore, loadingEarlier } = input
  useEffect(() => {
    if (!seeking || loadingEarlier) return
    if (rows.some((row) => row.kind === 'assistant' && row.entry.turnId === seeking.turnId)) {
      setSeeking(null)
      goToSource(seeking)
      return
    }
    if (!hasMore) {
      setSeeking(null)
      sourceGone()
      return
    }
    void latest.current.loadEarlier().catch(() => {
      setSeeking(null)
      sourceGone()
    })
  }, [seeking, rows, hasMore, loadingEarlier, goToSource])

  const onLanding = useCallback((range: Range) => scrollLandingIntoView(latest.current.listRef.current, range), [])

  const highlights = (
    <QuoteHighlights
      transcriptRef={input.transcriptRef}
      quotes={quotes}
      controlRef={controlRef}
      onEdit={onEditFromCard}
      onRemove={onRemoveFromCard}
      onLanding={onLanding}
    />
  )

  const renderQuoteChip = useCallback(
    (quote: ChatQuoteToken) => (
      <QuoteChip
        quote={quote}
        onEdit={(element) => edit(quote.token, element)}
        // A page quote goes back to its page and a visual's to the reply that
        // drew it; an extension's has nowhere to go back to.
        {...(quoteHasSource(quote) ? { onGoToSource: goToSource } : {})}
      />
    ),
    [edit, goToSource],
  )

  const editor = editing ? (
    <QuoteCommentEditor
      key={`${editing.token}:${editing.fresh}`}
      n={editing.n}
      initial={editing.initial}
      anchor={editing.anchor}
      emptyGoes={editing.emptyGoes}
      onSave={(comment, send) => save(editing, comment, send)}
      onCancel={() => cancel(editing)}
    />
  ) : null

  // The number that the next quote takes, from everything the chat holds now:
  // what a page quote is numbered from once the chat is no longer drawn.
  const nextNumber = () => numberFor(latest.current.draft)
  return {
    cite,
    quote,
    sendNext,
    insertFromExtension,
    renderQuoteChip,
    goToSource,
    highlights,
    visualComments,
    pictureOf,
    editor,
    nextNumber,
  }
}

/** The draft with a quote's token at the caret, and where the caret goes after it. */
function withTokenAt(
  draft: string,
  token: string,
  caret: number | undefined,
): { text: string; lead: boolean; end: number } {
  const at = Math.max(0, Math.min(caret ?? draft.length, draft.length))
  // A chip set against a word reads as part of it; it takes a space either side.
  const before = draft.slice(0, at)
  const lead = Boolean(before) && !/\s$/u.test(before)
  const head = `${before}${lead ? ' ' : ''}${token} `
  return { text: `${head}${draft.slice(at)}`, lead, end: head.length }
}

/** Whether a quote goes into the draft whole, said out loud where it does not. `bare` is its token without a comment. */
function quoteFits(bare: string, token: string, draft: string): boolean {
  const tooLong = bare.length > QUOTE_TOKEN_MAX_CHARS
  if (!tooLong && draft.length + token.length + 2 <= MAX_DRAFT_CHARS) return true
  return sayQuoteTooLong(tooLong)
}

/** Says why a quote was refused: it is too long by itself, or for the room that is left. */
export function sayQuoteTooLong(byItself: boolean): false {
  showToast({
    tone: 'neutral',
    title: copy.panels.agentChat.useChatQuotes.selectionTooLongToQuote,
    description: byItself
      ? copy.panels.agentChat.useChatQuotes.selectAShorterPassage
      : copy.panels.agentChat.useChatQuotes.noRoomLeftInThe,
  })
  return false
}

function stripPosition({ from: _from, to: _to, token: _token, ...quote }: ChatQuoteToken): ChatQuote {
  return quote
}

function sourceGone(): void {
  showToast({
    tone: 'neutral',
    title: copy.panels.agentChat.useChatQuotes.replyNotFound,
    description: copy.panels.agentChat.useChatQuotes.theQuotedReplyIsNo,
  })
}
