import { chatLinkFor, parseChatLink, STUDIO_LINK_SCHEME } from '../../packages/studio-protocol/src/chat-link'
import type { ChatAddress } from '../../packages/studio-protocol/src/environment'
import { detectComposerTrigger, type ComposerTrigger } from './conversation/composerTrigger'
import { copy } from './copy'

// A chat dragged from the sidebar into a composer lands as a reference to it:
// a Markdown link whose text is the chat's title and whose address is the
// chat's link (`chatLinkFor`), by its address. The composer's live preview
// draws it as a link, the person's message shows it as one, and the agent
// reading the message finds the chat's id in the link's last segment, which
// `conversation.read` takes as its `workspaceId`. It is words in the message, so it needs nothing of the
// protocol, and a client that has never heard of it shows a link.

/** The MIME type a sidebar chat's drag carries its reference under, beside `text/plain`. */
export const CHAT_REFERENCE_MIME = 'application/x-builddog-chat-reference'

const MAX_TITLE = 80

/** The Markdown reference to a chat, or to a sub-agent in it, by its address; null when an id cannot be linked. */
export function chatReferenceMarkdown(
  title: string,
  address: ChatAddress,
  subagent?: { agentId: string; under: readonly string[] },
): string | null {
  const link = subagent ? chatLinkFor(address, subagent.agentId, subagent.under) : chatLinkFor(address)
  if (!link) return null
  const words = title.replace(/\s+/gu, ' ').trim() || copy.shared.chatReference.untitledChat
  const cut = words.length > MAX_TITLE ? `${words.slice(0, MAX_TITLE - 1)}…` : words
  // Brackets and backslashes in a title would end the link's text early.
  return `[${cut.replace(/[\\[\]]/gu, '\\$&')}](${link})`
}

/**
 * Puts a chat's reference on a drag, so a composer the drag is dropped on
 * types it where it lands. A chat with no address yet (`address` null: this
 * machine's id not read) carries none.
 */
export function setChatReferenceDragData(
  transfer: Pick<DataTransfer, 'setData'>,
  chat: { id: string; name: string; address: ChatAddress | null },
): boolean {
  if (!chat.address) return false
  const reference = chatReferenceMarkdown(chat.name, chat.address)
  if (!reference) return false
  transfer.setData(CHAT_REFERENCE_MIME, chat.id)
  transfer.setData('text/plain', reference)
  return true
}

// ── What the composer's `@` and `#` find beside files ──────────────────────
// A chat, a pull request or a model picked there is words in the message too:
// a link with its name, which any client shows and stores as it stands. The
// agent is told what each link asks of it (`referencesForAgent`).

/** One row the composer offers, and the Markdown that picking it types. */
export type ReferenceRow = {
  key: string
  /** `cli` is the agent whose mark a model wears, or a chat whose agent is known; `state` a pull request's. */
  mark:
    | { kind: 'chat'; cli?: string }
    | { kind: 'model'; cli: string }
    | { kind: 'pull-request'; state: 'open' | 'merged' | 'closed' }
  label: string
  /** What tells two of one name apart: a chat's project or machine. */
  detail?: string
  markdown: string
}

const MODEL_LINK = `${STUDIO_LINK_SCHEME}://model/`
// A CLI's plugin id: nothing that could end a link or a line the agent reads.
const CLI_ID = /^[\w.-]{1,128}$/u
const MODEL_ID = /^[^\s"'`<>\\]{1,200}$/u

const linkText = (words: string): string =>
  words
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/[\\[\]]/gu, '\\$&')

/** The model a link names, or null for any other link. */
export function parseModelLink(href: string): { cli: string; model: string } | null {
  if (!href.startsWith(MODEL_LINK)) return null
  const [cli = '', model = '', ...rest] = href.slice(MODEL_LINK.length).split('/')
  if (rest.length) return null
  try {
    const id = decodeURIComponent(model)
    return CLI_ID.test(cli) && MODEL_ID.test(id) ? { cli, model: id } : null
  } catch {
    return null
  }
}

/** The models a Studio lists (`cliRuntimes.list`), one row for each model a chat can run there. */
export function modelReferenceRows(clis: readonly { id: string; catalog?: unknown }[]): ReferenceRow[] {
  return clis.flatMap(({ id: cli, catalog }) => {
    const { conversational, models } = (catalog ?? {}) as { conversational?: unknown; models?: unknown }
    if (conversational !== true || !Array.isArray(models) || !CLI_ID.test(cli)) return []
    return models.flatMap(
      (entry: { id?: unknown; label?: unknown; familyDefault?: unknown } | null): ReferenceRow[] => {
        if (typeof entry?.id !== 'string' || entry.familyDefault !== true || !MODEL_ID.test(entry.id)) return []
        const label = typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : entry.id
        // Parentheses too, which would end the link.
        const id = encodeURIComponent(entry.id).replace(/[()]/gu, (char) => (char === '(' ? '%28' : '%29'))
        return [
          {
            key: `model:${cli}:${entry.id}`,
            mark: { kind: 'model', cli },
            label,
            markdown: `[@${linkText(label)}](${MODEL_LINK}${cli}/${id})`,
          },
        ]
      },
    )
  })
}

type ListedPullRequest = { url: string; number: number; title?: string; state: 'open' | 'merged' | 'closed' }

/** The pull requests `#` lists: the chat's own first, then its project's others, each once. */
export function pullRequestReferenceRows(
  own: readonly ListedPullRequest[],
  project: readonly ListedPullRequest[],
): ReferenceRow[] {
  const rows = new Map<string, ReferenceRow>()
  const newestFirst = [...project].sort((a, b) => b.number - a.number)
  for (const { url, number, title, state } of [...own, ...newestFirst]) {
    if (rows.has(url) || !/^https?:\/\/[^\s()<>]+$/u.test(url)) continue
    const name = title?.trim() ? `#${number} ${title.trim()}` : `#${number}`
    rows.set(url, {
      key: url,
      mark: { kind: 'pull-request', state },
      label: name,
      markdown: `[${linkText(name)}](${url})`,
    })
  }
  return [...rows.values()]
}

/** The rows a query finds, those whose name starts with it first, else in the order they came. */
export function matchReferences(rows: readonly ReferenceRow[], query: string, limit: number): ReferenceRow[] {
  const wanted = query.trim().toLowerCase()
  if (!wanted) return rows.slice(0, limit)
  const starts: ReferenceRow[] = []
  const holds: ReferenceRow[] = []
  for (const row of rows) {
    const label = row.label.toLowerCase().replace(/^#/u, '')
    if (label.startsWith(wanted)) starts.push(row)
    // `gpt-6` finds "GPT 6", as a person types a name without its space.
    else if (label.includes(wanted) || label.replace(/[\s-]+/gu, '-').includes(wanted)) holds.push(row)
  }
  return [...starts, ...holds].slice(0, limit)
}

/** A link in a message that names a chat, a model or a pull request, and where it stands. */
export type MessageReference = { from: number; to: number; label: string; href: string }

const REFERENCE = /\[((?:\\.|[^\\[\]\n])+)\]\(((?:builddog:\/\/(?:chat|model)\/|https?:\/\/)[^\s()<>]+)\)/gu

/** The references a message carries, in its order. */
export function messageReferences(text: string): MessageReference[] {
  if (!text.includes('](')) return []
  const found: MessageReference[] = []
  for (const match of text.matchAll(REFERENCE)) {
    const href = match[2]
    const label = match[1].replace(/\\(.)/gu, '$1')
    // A link to a page that the person wrote stays theirs, as typed.
    if (!parseChatLink(href) && !parseModelLink(href) && !(label.startsWith('#') && /\/\d+$/u.test(href))) continue
    found.push({ from: match.index, to: match.index + match[0].length, label, href })
  }
  return found
}

// A chat's link as "Copy link to chat" writes it, standing in a message by itself.
const BARE_CHAT_LINK = /builddog:\/\/chat\/[\w-]+(?:\/[\w-]+)?(?:\?agent=[\w-]+(?:&under=[\w-]+(?:,[\w-]+)*)?)?/giu

/**
 * The references a sent message carries, in its order: `messageReferences`,
 * and each chat link that stands bare. A bare one has no name of its own, so
 * its `label` is empty and whoever draws it says the chat's title.
 */
export function sentReferences(text: string): MessageReference[] {
  const named = messageReferences(text)
  const bare = [...text.matchAll(BARE_CHAT_LINK)].flatMap((match): MessageReference[] => {
    const from = match.index
    const to = from + match[0].length
    if (!parseChatLink(match[0]) || named.some((reference) => from < reference.to && to > reference.from)) return []
    return [{ from, to, label: '', href: match[0] }]
  })
  return bare.length ? [...named, ...bare].sort((a, b) => a.from - b.from) : named
}

/**
 * What the agent is told of the references in a person's message, or null when
 * it carries none that need saying: how to read a chat, and that a model is
 * the one to hand the work to. A pull request's link says what it is by itself.
 */
export function referencesForAgent(text: string): string | null {
  const hrefs = sentReferences(text).map((reference) => reference.href)
  const models = new Map(
    hrefs.flatMap((href) => (parseModelLink(href) ? [[href, parseModelLink(href)!] as const] : [])),
  )
  const lines: string[] = []
  // not-copy: the agent reads these lines, and the transcript never shows them.
  if (hrefs.some((href) => parseChatLink(href)))
    lines.push(
      `A ${STUDIO_LINK_SCHEME}://chat/ link in this message names another chat. Read it with BuildDog's conversation_read tool, passing the link as \`chat\`.`,
    )
  // not-copy: the agent reads this line too.
  for (const { cli, model } of models.values())
    lines.push(
      `The link ${MODEL_LINK}${cli}/${encodeURIComponent(model)} asks you to delegate to a sub-agent on that model: start it with BuildDog's subagent_start tool, with \`cli\` "${cli}" and \`cliModel\` "${model}".`,
    )
  return lines.length ? lines.join('\n') : null
}

// A field with no way to draw a link (the phone's) holds each reference as its
// name alone, and the draft behind it keeps the link.

/** A draft as such a field shows it. */
export function draftWithReferenceNames(text: string): string {
  return replaceReferences(text, messageReferences(text)).shown
}

function replaceReferences(text: string, references: readonly MessageReference[]) {
  let shown = ''
  let at = 0
  const spans = references.map(({ from, to, label }) => {
    shown += text.slice(at, from)
    const start = shown.length
    shown += label
    at = to
    return { start, end: shown.length, markdown: text.slice(from, to) }
  })
  return { shown: shown + text.slice(at), spans }
}

/**
 * The draft after the field's words changed: every reference whose name the
 * edit left alone keeps its link, and one it reached into is words from then on.
 */
export function draftAfterEdit(text: string, edited: string): string {
  const { shown, spans } = replaceReferences(text, messageReferences(text))
  if (!spans.length) return edited
  const most = Math.min(shown.length, edited.length)
  let head = 0
  while (head < most && shown[head] === edited[head]) head++
  let tail = 0
  while (tail < most - head && shown[shown.length - 1 - tail] === edited[edited.length - 1 - tail]) tail++
  const moved = edited.length - shown.length
  let draft = ''
  let at = 0
  for (const { start, end, markdown } of spans) {
    const by = end <= head ? 0 : start >= shown.length - tail ? moved : null
    if (by === null) continue
    draft += edited.slice(at, start + by) + markdown
    at = end + by
  }
  return draft + edited.slice(at)
}

/**
 * What is being typed after an `@` or a `#` in such a field, by the place in
 * what it shows. Null for a caret in a name that is a reference already.
 */
export function referenceTrigger(text: string, caret: number): ComposerTrigger | null {
  const { shown, spans } = replaceReferences(text, messageReferences(text))
  const trigger = detectComposerTrigger(shown, caret)
  if (trigger?.kind !== 'mention' && trigger?.kind !== 'pull-request') return null
  return spans.some(({ start, end }) => trigger.range.start < end && trigger.range.end > start) ? null : trigger
}

/** The draft with a row's link in place of what was typed for it (`referenceTrigger`), and a space after it. */
export function draftWithReference(text: string, { range }: ComposerTrigger, markdown: string): string {
  const shown = draftWithReferenceNames(text)
  const after = shown.slice(range.end)
  // Holds the link's place while the edit is read; no keyboard types it.
  const mark = '\u0000'
  const edited = `${shown.slice(0, range.start)}${mark}${/^\s/u.test(after) ? '' : ' '}${after}`
  return draftAfterEdit(text, edited).replace(mark, () => markdown)
}
