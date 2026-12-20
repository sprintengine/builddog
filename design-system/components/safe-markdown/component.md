# Safe Markdown

**Status: shipped** in `src/renderer/src/components/ui/SafeMarkdown.tsx`.

Markdown that a model wrote, drawn the way a conversation draws an agent's
reply, and never able to reach outside its box. The text is untrusted by
definition: a model wrote it, often from content it fetched. So this is not a
second parser. It is the chat's own renderer (`utils/markdown.tsx`, built on
react-markdown with remark-gfm) in one fixed configuration: the conversation
type scale, no raw HTML, web links only, and no images fetched. A module or a
panel that shows agent text uses it rather than writing a renderer of its own.

This entry specifies what the component draws and the policy it draws under.
The app does not load `component.css`: the renderer styles its elements with
utility classes in `utils/markdown.tsx` (`chatScale`) and the
`.markdown-rendered` rules in `assets/index.css`, which it shares with every
other caller of the renderer. The CSS here is the framework-neutral reference
for those rules, and the two are kept to the same tokens.

## Anatomy

A root (`.ds-safe-markdown`, in the app `.markdown-rendered` with
`data-density`) holding the elements that the Markdown asks for. The root
sets the scale and two inks as custom properties, and every element reads
them, so the compact variant and a quote each move with one declaration.

- **Inks.** Body prose takes `text.default`. Headings h1 to h3, `strong`,
  inline code and table headers take the strong ink, `text.primary`. The
  contrast between the two inks, not size, is what makes the important words
  stand out.
- **Headings.** h1 to h6 at `font.weight.emphasis`, with no rule under any of
  them. The ladder is one ramp step from body to the biggest heading, because
  in a reply a heading is a signpost between paragraphs: `title`, `title`,
  `heading`, `heading`, `body`, `body`. h1 and h2 take `tracking.tight`. h4
  and h5 drop to the body ink, and h6 steps down to `text.muted` instead of
  shrinking again. A heading has a top margin (`space.3xl` for h1 down to
  `space.lg` for h5 and h6) and a short bottom one that ties it to what it
  heads; the first heading in a block gives up its top margin.
- **Paragraphs.** `font.size.heading` at `font.line.reply` (1.6), with a
  bottom margin of `space.md` and no top margin, so the gap between two blocks
  is one margin. The last block in any container gives its margin up, so a
  message sits flush in its row.
- **Lists.** Bullets and numbers hang in a `space.2xl` gutter, so a wrapped
  line aligns with the text rather than under its marker. Items sit
  `space.2xs` apart and a nested list tucks under its item. Markers take
  `text.muted`, and a nested bullet is a circle so its level reads without
  counting indents. Numbers take tabular figures, and a list that runs past
  9 (or starts at 120) widens its gutter to hold its widest number.
- **Task lists.** A GFM task item draws the
  [checkbox](../checkbox/component.md) in its read-only marker mode, in place
  of the bullet and `space.sm` before the text. The list drops its gutter, so
  the boxes stand where the bullets would.
- **Inline code.** A neutral pill in the strong ink: `bg.active` fill,
  `radius.chip`, the mono face at `font.inline-pill.size` (0.9 of the text
  around it), inset by `space.inline-pill.block` and
  `space.inline-pill.inline`. The fill alone draws the pill; a transparent
  hairline keeps the box a border would have had. The measure is relative, so
  a pill in a heading and a pill in a table cell are both in proportion. A
  pill that wraps is cloned onto every line, so no fragment is left open on
  one side.
- **Code in a fence.** A plain raised box: `bg.surface-raised`, a
  `border.subtle` hairline, `radius.overlay`, `space.lg` padding, mono at
  `font.size.meta` and `font.line.code`, in `text.default`. It scrolls
  sideways rather than pushing the pane wider. It has no header and no
  actions, because this component passes the renderer no highlighter; the
  [code block](../code-block/component.md) is what a reply in a conversation
  draws instead.
- **Quotes.** A `border.default` rule two pixels wide and `space.lg` of
  inset. A quote is someone else's words, so it moves both inks down a step
  (body to `text.muted`, strong to `text.default`), `strong` inside it
  included.
- **Alerts.** A quote that opens with `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`,
  `[!WARNING]` or `[!CAUTION]` becomes a box (`.ds-safe-markdown__alert`): a
  `border.subtle` hairline over a soft tint, `radius.control`, padded
  `space.sm` by `space.lg`. A title row names the kind beside its glyph at
  `icon.size.xs`, in the tone's ink, and the body keeps the reply's own ink.
  Note is the accent on `accent.soft`. Tip is `status.good` on
  `status.good-soft`. Important has no tone of its own, so it is
  `status.merged` on `status.neutral-soft`. Warning is `status.warn` on
  `status.warn-soft`, and Caution is `status.danger` on `status.danger-soft`.
- **Links.** Accent ink with a standing underline (offset `space.3xs`),
  lifting to `accent.hover` under the pointer. What a link does is the link
  policy's (see Variants); a link drawn as a button keeps the same look
  (`.ds-safe-markdown__link` over the [link button](../link-button/component.md)'s
  inherit variant), so a reader sees one kind of link whatever pressing it
  does.
- **Images.** Never fetched. An image is named in a quiet outlined chip
  (`.ds-safe-markdown__image`): "Image: ‹alt text›", or "Image" when there is
  none, in `text.muted` with a `border.subtle` hairline and `radius.chip`, at
  the same relative measure as inline code.
- **Tables.** The [table](../table/component.md)'s chrome set in prose: the
  header's `border.default` rule is the strongest line, rows are
  `border.subtle` hairlines, there are no verticals and no header fill, and
  every cell takes tabular figures and the GFM column alignment. The header is
  the author's own words, so it is semibold in the strong ink and holds its
  line. The table is sized to its content, a cell wraps only past a reading
  cap (20rem, or two thirds of the scroller's width, which the renderer
  writes as `--ds-safe-markdown-table-width`, if that is less), and a table
  wider than the pane scrolls inside `.ds-safe-markdown__table-scroll`. Its outer columns sit flush with the
  prose. Under it, `.ds-safe-markdown__table-footer` holds the copy glyph and
  a Copy as menu, as `xs` icon buttons.
- **Rules.** A `border.default` hairline with `space.xl` above and below. A
  rule in a reply is a break the writer asked for, and at the subtle step it
  vanished on dark themes.

## Variants

- **Default: the conversation scale.** Body at `font.size.heading` and
  `font.line.reply`, blocks `space.md` apart, tables at `font.size.body` with
  `space.xs` by `space.lg` cells.
- **Compact** (`compact`, `.ds-safe-markdown--compact`): the same ladder one
  step down, for Markdown inside a card whose own title is already the top of
  the hierarchy, such as a plan, a pending question or a panel's Markdown
  block. Body at `font.size.body` and `font.line.reply-compact` (1.55), blocks
  `space.sm` apart, headings `heading`, `heading`, `body`, `body`, `meta`,
  `meta` with `space.xl` and `space.lg` above them, and tables at
  `font.size.meta` with `space.2xs` by `space.sm` cells. Its biggest heading
  is 14px, so no rung is tightened.

The renderer also has a document scale (30px titles, for a file read as a
document) and a compact document scale (the skill reader). Those belong to
the renderer's other callers. This component never draws them, because a
model's text is read as a reply, not as a page.

What a web link does is set by `links`:

- **`open`** (default): an anchor with `target="_blank"` and
  `rel="noreferrer noopener"`. The app's window never navigates itself; its
  privileged-window guard hands the address to the system browser.
- **`copy`**: a link button that copies the address and confirms with the
  shared toast. It has no `href`.
- **`none`**: the label as plain text, with no control at all.

A surface that opens links through its own checks (an extension's surface
panel) passes `openLink` instead. Then an `https:`, `http:` or `mailto:` link
is a link button that calls it, and `links` is not consulted. A surface that
can show a picture safely (the extension's own file) passes `image`, and that
replaces the chip.

## States

- **Link.** At rest in `accent.primary` with its underline. Under the pointer,
  `accent.hover`. Under keyboard focus, the focus ring.
- **Unsafe link.** A link whose address is not allowed renders as its label,
  in the surrounding ink, and is not focusable. Nothing about it looks
  pressable.
- **Short identifier.** Inline code of 32 characters or fewer with no line
  break moves to the next line whole (`.ds-safe-markdown__code--whole`)
  rather than splitting at a hyphen into what reads as two tokens. A longer
  path wraps.
- **Wide table.** While columns are hidden past an edge, the renderer marks
  that edge (`data-overflow-start`, `data-overflow-end`) and it fades over
  `space.3xl`. An edge with nothing past it does not fade, so a table that
  fits never looks cut off. The fade is a mask that follows the scroll
  position; nothing animates.
- **Table copied.** The copy glyph swaps to the check for a moment
  ([button, the copy glyph](../button/component.md#the-copy-glyph)), and a menu
  choice confirms with the toast.
- **Empty text** renders an empty root, with no placeholder.

Light and dark come from the same semantic tokens.

## Policy

What makes it safe, as the shipped file header states it and its tests hold
it (`SafeMarkdown.test.tsx`):

- **Raw HTML is never rendered.** The renderer runs no HTML pass at all. A
  `<script>`, an `<iframe>`, an `<img onerror=…>` or any other tag comes out
  as the escaped text the agent wrote, so the reader still sees it, and no
  element, attribute or event handler reaches the page. Nothing in the
  component uses `dangerouslySetInnerHTML`.
- **A link keeps its address only as absolute `http:` or `https:`.**
  `javascript:`, `data:`, `file:`, a relative path and every other scheme
  render as their label in plain text. So does `mailto:`, because opening a
  mail client is not something agent text needs to do. So does a `#heading`
  link, which a reply in a conversation would follow in place. In-page links
  are off here because `links` speaks only of web links, and `none` has to
  mean no control at all. GFM autolinks go through the same check.
- **An image is never fetched.** Loading one would send a request to a host
  the text chose before anyone had read it. It is named by its alt text
  instead.
- **Ids cannot collide with the app's.** A heading keeps only the
  `user-content-` id that the renderer's own pass wrote, so no document can
  give an element the name of something in the app around it.
- **A caller cannot loosen the policy.** There is no option for raw HTML,
  other schemes or remote images. A surface widens only what its own checks
  cover, through `openLink` and `image`.

## Usage

Use it wherever a model's text is shown outside a conversation's own
transcript: a module's panel, a card, a preview. Do not build a renderer, a
sanitiser or a link policy for one surface; if this one lacks something,
change it here and in the primitive.

Use the default scale for text that stands on its own in a pane, and
`compact` inside a card or a panel row that has its own title. Do not nest it
inside another well or callout; an alert inside it already draws its own box.

Keep `links="open"` unless the surface cannot leave the app. Use `copy` where
an address is worth keeping but opening it would leave a flow the person is
in, and `none` where the text is a preview and nothing in it should be
pressed.

Five tokens were added for this component. `font.line.reply` and
`font.line.reply-compact` set its prose, which is read in short runs in a
narrow column and needs more leading than `font.line.relaxed` gives a
document. `font.inline-pill.size` and the `space.inline-pill.inline` and
`space.inline-pill.block` pair are shares of the surrounding text rather than
steps of the pixel ramp, because a pill set inside a line has to stay in
proportion to whichever rung of the ladder it sits in. The composer's live
preview draws its code spans with the same values.

## Accessibility

- The elements are the real ones: h1 to h6, `p`, `ul`, `ol` and `li`,
  `blockquote`, `pre` and `code`, `hr`, and a `table` whose header cells carry
  `scope="col"`. A screen reader's heading, list and table navigation work as
  they do on any page.
- A task item's checkbox is read-only, marked `aria-readonly` rather than
  disabled, which would announce it as unavailable. The item's text is its
  label.
- An alert is a `role="note"` region whose first line is its kind in words
  ("Warning"), so the tone does not rest on colour or the glyph.
- A link that opens is a real anchor and keeps the focus ring. A link that
  copies is a button named "Copy link: ‹address›", and the result is announced
  through the shared toast. An unsafe or disallowed link is plain text and is
  not a tab stop.
- An image chip names the picture in text, so its alt text is read in place.
- The table footer is two icon buttons with spoken names and tooltips, "Copy
  table" and "Copy table as", the second opening a menu. The footer is marked
  `data-copy-exclude`, so a selection copied across the reply leaves it out.
- Double-clicking inline code selects the whole span, because a browser's
  word selection stops at hyphens, dots and slashes. Code in a fence keeps
  the browser's own word selection.
- Nothing animates, so there is nothing to reduce under
  `prefers-reduced-motion`.
