import { createContext, useCallback, useContext, useRef, useState, type JSX, type KeyboardEvent, type Ref } from 'react'
import {
  parseQuoteHref,
  quoteHasSource,
  quoteAsReadableMarkdown,
  quoteLabel,
  type ChatQuote,
} from '../../../../../shared/chat-quotes'
import { renderMarkdown } from '../../../utils/markdown'
import { IconButton, PrimaryButton, Textarea, Tooltip } from '../../ui'
import { EditChangelistGlyph } from '../../ui/GitActionGlyphs'
import { LinkButton, QuoteLinkButton } from '../../ui/LinkButton'
import { PointerPopover } from '../../ui/PointerPopover'
import { QuoteGlyph } from '../../ui/QuoteGlyph'
import { copy as appCopy } from '../../../../../shared/copy'
import { isImeKey } from '../../../utils/imeKey'

// The pieces a quote is drawn with (shared/chat-quotes.ts is what it is):
//
// - the chip, in the composer and in the sent message alike — its number, the
//   quote mark and a label (the comment, or the start of the passage), in the
//   quote's gold, reading as words in the sentence rather than as a control
//   set into it. A click shows the quote; in the composer a pencil after it
//   edits the comment;
// - the popover a click on the chip opens: the passage, muted, the comment,
//   and "Go to source", which takes the transcript to the reply (or, for a
//   quote of a web page, names the page and opens it in the browser pane);
// - the comment editor, opened under the cited words as a quote is made and
//   again from the pencil: one borderless field and a check.

/** Gap between what an overlay is opened from and the overlay. */
const OVERLAY_GAP = 6

/**
 * A quote's number as a small filled gold pill, on its chip and after its
 * passage in the reply alike, so the two read as one mark. The number after a
 * passage a sent message quoted takes the thinner fill.
 */
export const QUOTE_NUMBER_CLASS =
  'inline-block rounded-full px-1 text-micro font-semibold leading-none tabular-nums text-[color:var(--sem-color-quote-on-badge)]'
export const QUOTE_NUMBER_FILL = {
  draft: 'bg-[color:var(--sem-color-quote-badge)]',
  sent: 'bg-[color:var(--sem-color-quote-badge-sent)]',
}

// What a chip's popover keeps clear of: the bubble or the composer the chip
// sits in, whose words and controls it would otherwise cover.
const CHIP_HOLDER = '[data-chat-composer], [data-quote-chip-holder]'

/**
 * Where a chip's popover opens: above what holds the chip, starting where the
 * chip starts, and below it only when there is no room above.
 */
export function chipPopoverPlace(chip: HTMLElement): { x: number; y: number; above: number } {
  const own = chip.getBoundingClientRect()
  const holder = chip.closest(CHIP_HOLDER)?.getBoundingClientRect() ?? own
  return { x: own.left, y: holder.bottom + OVERLAY_GAP, above: holder.top - OVERLAY_GAP }
}

/** What a sent message's chips may ask of the chat they are drawn in. */
type ChatQuoteActions = {
  /** Take the transcript to the reply a quote came from, and light the passage. */
  goToSource: (quote: ChatQuote) => void
}

const ChatQuoteActionsContext = createContext<ChatQuoteActions | null>(null)
export const ChatQuoteActionsProvider = ChatQuoteActionsContext.Provider

/**
 * A quote as a chip. `onEdit` adds the pencil, which only the composer's chips
 * carry: what was sent is not edited.
 */
export function QuoteChip({
  quote,
  onEdit,
  onGoToSource,
}: {
  quote: ChatQuote
  onEdit?: (anchor: HTMLElement) => void
  onGoToSource?: (quote: ChatQuote) => void
}): JSX.Element {
  const [open, setOpen] = useState<{ x: number; y: number; above: number } | null>(null)
  const label = quoteLabel(quote)
  return (
    <span
      data-quote-chip={quote.n}
      // Copied out of a sent message, the chip is the quote as words.
      data-copy-markdown={quoteAsReadableMarkdown(quote)}
      className="whitespace-nowrap text-[color:var(--sem-color-quote-ink)]"
    >
      <QuoteLinkButton
        size="inherit"
        aria-label={appCopy.panels.agentChat.chatQuotes.quote(quote.n, label)}
        aria-haspopup="dialog"
        aria-expanded={open !== null}
        onClick={(event) => setOpen(chipPopoverPlace(event.currentTarget))}
      >
        <span aria-hidden="true" className={`mr-1 align-middle ${QUOTE_NUMBER_CLASS} ${QUOTE_NUMBER_FILL.draft}`}>
          {quote.n}
        </span>
        {/* Centred on the line as the words are, not sat on their baseline. */}
        <QuoteGlyph className="icon-xs mr-0.5 inline-block align-middle" />
        <span className="inline-block max-w-[22em] truncate align-bottom">{label}</span>
      </QuoteLinkButton>
      {onEdit ? (
        <Tooltip content={appCopy.panels.agentChat.chatQuotes.editComment}>
          <IconButton
            size="inline"
            aria-label={appCopy.panels.agentChat.chatQuotes.editCommentOnQuote(quote.n)}
            className="ml-0.5 align-middle"
            onClick={(event) => onEdit(event.currentTarget)}
          >
            <EditChangelistGlyph className="icon-xs" />
          </IconButton>
        </Tooltip>
      ) : null}
      {open ? (
        <QuotePopover
          quote={quote}
          x={open.x}
          y={open.y}
          above={open.above}
          onClose={() => setOpen(null)}
          {...(onGoToSource
            ? {
                onGoToSource: () => {
                  setOpen(null)
                  onGoToSource(quote)
                },
              }
            : {})}
        />
      ) : null}
    </span>
  )
}

/**
 * A chip as a sent message draws one, from the address of the link the
 * message's markdown holds. Null for an address that is not a readable quote,
 * which the message then shows as the link's words.
 */
export function SentQuoteChip({ href }: { href: string }): JSX.Element | null {
  const actions = useContext(ChatQuoteActionsContext)
  const quote = parseQuoteHref(href)
  if (!quote) return null
  return <QuoteChip quote={quote} {...(actions && quoteHasSource(quote) ? { onGoToSource: actions.goToSource } : {})} />
}

/** What a click on a chip shows: the passage, the comment, and the way back to the reply. */
export function QuotePopover({
  quote,
  x,
  y,
  above,
  onClose,
  onGoToSource,
}: {
  quote: ChatQuote
  x: number
  y: number
  /** Where the popover's bottom edge goes when there is room above; else it opens at `y`. */
  above?: number
  onClose: () => void
  onGoToSource?: () => void
}): JSX.Element {
  const comment = quote.comment.trim()
  return (
    <PointerPopover
      x={x}
      y={y}
      {...(above !== undefined ? { above } : {})}
      ariaLabel={appCopy.panels.agentChat.chatQuotes.quote2(quote.n)}
      popupRole="dialog"
      onClose={onClose}
    >
      <div data-quote-popover={quote.n} className="flex w-[24rem] max-w-[calc(100vw-2rem)] flex-col gap-2 p-3">
        <blockquote className="max-h-48 overflow-y-auto border-l-2 border-[color:var(--border-default)] pl-2.5">
          {quote.page || quote.visual ? (
            // A page's or a visual's words as it showed them: `*`, `_`, `#` and a
            // backslash are its characters, not markdown.
            <p
              data-quote-page-words=""
              className="whitespace-pre-wrap break-words text-body text-[color:var(--text-muted)]"
            >
              {quote.quote}
            </p>
          ) : (
            renderMarkdown(quote.quote, { density: 'chat-compact', tone: 'muted', userText: true })
          )}
        </blockquote>
        {quote.page ? (
          // The page it came from, by its title, as a tab names it.
          <p data-quote-page="" className="truncate text-meta text-[color:var(--text-subtle)]">
            {quote.page.title || quote.page.url}
          </p>
        ) : quote.visual && quote.visual.name !== quote.quote ? (
          <p data-quote-visual="" className="truncate text-meta text-[color:var(--text-subtle)]">
            {quote.visual.name}
          </p>
        ) : null}
        {comment ? (
          <p className="whitespace-pre-wrap break-words text-body text-[color:var(--text-default)]">{comment}</p>
        ) : null}
        {onGoToSource ? (
          <div className="flex justify-end">
            <LinkButton onClick={onGoToSource}>{appCopy.panels.agentChat.chatQuotes.goToSource}</LinkButton>
          </div>
        ) : null}
      </div>
    </PointerPopover>
  )
}

/**
 * The comment on a quote, being written: under the cited words, or under its
 * chip when the reply is not drawn. Enter saves, ⌘/Ctrl+Enter saves and sends
 * the message, Shift+Enter is a new line. Escape closes the editor: with
 * nothing typed, a quote just made goes with it, since Escape on the editor
 * that opened with it is changing one's mind about the quote. Once something
 * was typed Escape keeps it, as a click anywhere else does, because there is
 * no way to get lost words back. With `emptyGoes`, a click elsewhere takes an
 * empty one back too.
 */
export function QuoteCommentEditor({
  n,
  initial,
  anchor,
  emptyGoes = false,
  onSave,
  onCancel,
}: {
  n: number
  initial: string
  /** Opens under `bottom`, or over `above` when it is given and there is room there. */
  anchor: { left: number; bottom: number; above?: number }
  emptyGoes?: boolean
  onSave: (comment: string, send: boolean) => void
  onCancel: () => void
}): JSX.Element {
  const [value, setValue] = useState(initial)
  const valueRef = useRef(initial)
  valueRef.current = value
  // One answer per editor: a save that unmounts it must not be followed by
  // the outside press its own button counted as.
  const doneRef = useRef(false)
  const finish = (action: () => void) => {
    if (doneRef.current) return
    doneRef.current = true
    action()
  }
  // Reopened on a comment already written, the caret goes after it, where more
  // is typed, not before its first word; a long one scrolls to show it. Stable,
  // so it runs once when the field mounts and never moves a caret mid-edit.
  const placeCaretAtEnd = useCallback((node: HTMLTextAreaElement | null) => {
    if (!node) return
    node.setSelectionRange(node.value.length, node.value.length)
    node.scrollTop = node.scrollHeight
  }, [])
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeKey(event)) return
    if (event.key === 'Escape') {
      event.preventDefault()
      finish(() => (valueRef.current === initial ? onCancel() : onSave(valueRef.current, false)))
      return
    }
    if (event.key !== 'Enter' || event.shiftKey || event.altKey) return
    event.preventDefault()
    const send = event.metaKey || event.ctrlKey
    finish(() => onSave(valueRef.current, send))
  }
  return (
    <PointerPopover
      x={anchor.left}
      y={anchor.bottom + OVERLAY_GAP}
      {...(anchor.above !== undefined ? { above: anchor.above - OVERLAY_GAP } : {})}
      ariaLabel={appCopy.panels.agentChat.chatQuotes.commentOnQuote(n)}
      popupRole="dialog"
      onClose={() =>
        finish(() => (emptyGoes && !valueRef.current.trim() ? onCancel() : onSave(valueRef.current, false)))
      }
    >
      <div data-quote-editor={n}>
        <QuoteCommentField
          fieldRef={placeCaretAtEnd}
          autoFocus
          label={appCopy.panels.agentChat.chatQuotes.commentOnQuote(n)}
          value={value}
          onChange={setValue}
          onKeyDown={onKeyDown}
          onSave={() => finish(() => onSave(valueRef.current, false))}
        />
      </div>
    </PointerPopover>
  )
}

/** The field that a comment on a quote is written in, and its Save button. */
export function QuoteCommentField({
  fieldRef,
  autoFocus = false,
  label,
  value,
  onChange,
  onFocus,
  onKeyDown,
  onSave,
}: {
  fieldRef: Ref<HTMLTextAreaElement>
  autoFocus?: boolean
  label: string
  value: string
  onChange: (value: string) => void
  onFocus?: () => void
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
  onSave: () => void
}): JSX.Element {
  return (
    <div className="flex w-[20rem] max-w-[calc(100vw-2rem)] flex-col gap-1 p-2">
      <Textarea
        ref={fieldRef}
        variant="composer"
        resize="none"
        rows={1}
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={appCopy.panels.agentChat.chatQuotes.addAnOptionalComment}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        className="max-h-40 overflow-y-auto px-1 text-body"
      />
      <div className="flex justify-end">
        <PrimaryButton size="xs" onClick={onSave}>
          {appCopy.panels.agentChat.chatQuotes.save}
        </PrimaryButton>
      </div>
    </div>
  )
}
