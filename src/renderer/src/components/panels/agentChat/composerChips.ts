import { RangeSetBuilder, StateField, type EditorState, type Extension, type Text } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { parseChatLink, STUDIO_LINK_SCHEME } from '../../../../../../packages/studio-protocol/src/chat-link'
import { collectQuotes, QUOTE_SCHEME, type ChatQuoteToken } from '../../../../../shared/chat-quotes'
import { sentReferences } from '../../../../../shared/chat-reference'
import { copy } from '../../../../../shared/copy'
import type { ChatLink } from '../../../../../shared/deep-link'

/**
 * A quote, or a reference to another chat, in the composer's draft drawn as its
 * chip: its text (a markdown link, shared/chat-quotes.ts and
 * shared/chat-reference.ts) is replaced on screen by an element the host fills,
 * and the range is atomic, so the caret steps over it and Backspace or Delete
 * takes it whole. The live preview (markdownLivePreview.ts) would otherwise
 * draw it as a link and show it raw on the caret's line; it leaves these links
 * to this, so a chip stays a chip wherever the caret is.
 *
 * The chip's insides are React's (agentChat/chatQuotes.tsx, ChatLinkText.tsx),
 * drawn by the field through a portal into the element each widget makes, so
 * the chip is one component wherever it appears. A field with no host to fill
 * them shows the link's words.
 */
export type ComposerChip =
  | { kind: 'quote'; from: number; to: number; token: string; quote: ChatQuoteToken }
  /** `label` is empty for a link that stands bare, which is then called by the chat's own title. */
  | { kind: 'chat'; from: number; to: number; token: string; link: ChatLink; label: string }

export type ComposerChipHosts = {
  /** An element to draw `chip` into has been made (or is now another one's). */
  mount(element: HTMLElement, chip: ComposerChip): void
  /** The element has left the editor. */
  unmount(element: HTMLElement): void
}

/** Whether the field that asks has something to draw a chip with. */
export type ComposerChipHostsFor = (chip: ComposerChip) => ComposerChipHosts | null

const CHAT_LINK = `${STUDIO_LINK_SCHEME}://chat/`
const mayHoldChips = (text: string) => text.includes(QUOTE_SCHEME) || text.includes(CHAT_LINK)

/** The chips of a draft, in its order. */
export function collectChips(text: string): ComposerChip[] {
  if (!mayHoldChips(text)) return []
  const quotes = collectQuotes(text).map((quote): ComposerChip => {
    const { from, to, token } = quote
    return { kind: 'quote', from, to, token, quote }
  })
  const chats = sentReferences(text).flatMap(({ from, to, label, href }): ComposerChip[] => {
    const link = parseChatLink(href)
    // An address that is being typed or pasted into a link's `(…)`, or into code, is wanted as it is.
    if (!link || (!label && /[(<`]/u.test(text[from - 1] ?? ''))) return []
    return [{ kind: 'chat', from, to, token: text.slice(from, to), link, label }]
  })
  return [...quotes, ...chats].sort((a, b) => a.from - b.from)
}

class ChipWidget extends WidgetType {
  constructor(
    readonly chip: ComposerChip,
    readonly hosts: ComposerChipHostsFor,
  ) {
    super()
  }

  eq(other: ChipWidget): boolean {
    return other.chip.token === this.chip.token
  }

  toDOM(): HTMLElement {
    const element = document.createElement('span')
    this.fill(element)
    return element
  }

  updateDOM(element: HTMLElement): boolean {
    this.fill(element)
    return true
  }

  private fill(element: HTMLElement): void {
    const { chip } = this
    element.className = `cm-${chip.kind}-chip`
    if (chip.kind === 'quote') element.dataset.quoteNumber = String(chip.quote.n)
    else delete element.dataset.quoteNumber
    const hosts = this.hosts(chip)
    if (hosts) hosts.mount(element, chip)
    else
      element.textContent =
        chip.kind === 'quote' ? copy.panels.agentChat.composerChips.quote(chip.quote.n) : chip.label || chip.token
  }

  destroy(element: HTMLElement): void {
    this.hosts(this.chip)?.unmount(element)
  }

  // The chip's own controls take their clicks; the editor neither moves the
  // caret into it nor starts a selection there.
  ignoreEvent(): boolean {
    return true
  }
}

type Chips = { decorations: DecorationSet; holdsScheme: boolean }

function chips(state: EditorState, hosts: ComposerChipHostsFor): Chips {
  const text = state.doc.toString()
  if (!mayHoldChips(text)) return { decorations: Decoration.none, holdsScheme: false }
  const builder = new RangeSetBuilder<Decoration>()
  for (const chip of collectChips(text))
    builder.add(chip.from, chip.to, Decoration.replace({ widget: new ChipWidget(chip, hosts) }))
  return { decorations: builder.finish(), holdsScheme: true }
}

// A token never spans a line, so whether an edit can have made, changed or
// broken one is a question about the lines it touched alone.
function linesHoldScheme(doc: Text, from: number, to: number): boolean {
  const last = doc.lineAt(to).number
  for (let line = doc.lineAt(from).number; line <= last; line++) if (mayHoldChips(doc.line(line).text)) return true
  return false
}

/** The extension, reading the host that fills each chip through `hosts` when a chip is drawn. */
export function composerChips(hosts: ComposerChipHostsFor): Extension {
  // Built once and then carried through each keystroke: the chips move with
  // the text around them, and the document is read again only when an edit
  // lands on a line that holds (or held) a chip's address.
  const field = StateField.define<Chips>({
    create: (state) => chips(state, hosts),
    update(value, transaction) {
      if (!transaction.docChanged) return value
      let rebuild = false
      transaction.changes.iterChanges((fromA, toA, fromB, toB) => {
        if (rebuild) return
        if (linesHoldScheme(transaction.state.doc, fromB, toB)) rebuild = true
        else if (value.holdsScheme && linesHoldScheme(transaction.startState.doc, fromA, toA)) rebuild = true
      })
      if (rebuild) return chips(transaction.state, hosts)
      return { ...value, decorations: value.decorations.map(transaction.changes) }
    },
    provide: (self) => [
      EditorView.decorations.from(self, (value) => value.decorations),
      EditorView.atomicRanges.of((view) => view.state.field(self).decorations),
    ],
  })
  return field
}
