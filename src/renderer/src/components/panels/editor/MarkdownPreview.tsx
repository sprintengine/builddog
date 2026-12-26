import { Fragment, memo, useEffect, useMemo, useState } from 'react'
import { createMarkdownSplitter } from '../../../../../shared/conversation/markdownSegments'
import type { GitLineChange } from '../../../utils/gitDiff'
import { markdownRootProps, renderMarkdown } from '../../../utils/markdown'
import { maskMarkdownFrontmatter } from '../../../utils/markdownFrontmatter'

// A Markdown file read as a document: the editor pane, the editor window and
// the pane's Document tab. A file is parsed and laid out in parts that each
// read as they do in the whole, the first screens at once and the rest while
// the window is idle, so opening a long one never holds the window.

/** Past this a file is shown as its source. */
const MAX_CHARS = 2 * 1024 * 1024
/** The least a part holds: enough to fill a screen or two, and parsed within a frame or two. */
const PART_CHARS = 8_000
/** The most one part may hold: text that has to be parsed in one go holds the window while it is. */
const MAX_PART_CHARS = 100_000

export type MarkdownPreviewPart = {
  source: string
  firstLine: number
  /** The link definitions, from anywhere in the file, that the part's links name. */
  definitions?: string
}

const linesIn = (text: string): number => text.split('\n').length - 1

/** `[name]: address "title"` on a line of its own, at the margin. Not a footnote, which adds text of its own. */
const LINK_DEFINITION =
  /^\[(?!\^)([^[\]\\]*\S[^[\]\\]*)\]:[ \t]+(?:<[^<>]*>|[^\s<]\S*)(?:[ \t]+(?:"[^"]*"|'[^']*'))?[ \t]*$/u
/** A title may stand on the line after its definition. */
const MAY_BE_TITLE = /^[ \t]*["'(]/u
const FENCE = /^([ \t]*)(`{3,}|~{3,})(.*)$/u
/** Elements whose text is shown as it was written. */
const VERBATIM_HTML = /<(?:pre|script|style|textarea)\b/iu

/** One name for a link however it is spaced and capitalised, as Markdown reads it. */
const linkName = (label: string): string => label.trim().replace(/\s+/gu, ' ').toLowerCase()

/**
 * Take the link definitions out of a file, each leaving an empty line so that
 * every other line keeps its number. A definition is read into every line of
 * its file, so a file that holds one cannot be split; without them, each part
 * is given those that it uses. Null where that may not read the same.
 */
function withoutLinkDefinitions(text: string): { text: string; definitions: Map<string, string> } | null {
  if (VERBATIM_HTML.test(text)) return null
  const definitions = new Map<string, string>()
  const lines = text.split('\n')
  let fence: { mark: string; indent: number } | null = null
  // Whether a definition may start here: it cannot interrupt a paragraph.
  let mayStart = true
  lines.forEach((line, index) => {
    const mark = FENCE.exec(line)
    if (fence) {
      const closes = mark?.[2]!.startsWith(fence.mark) && mark[3]!.trim() === '' && mark[1]!.length <= fence.indent + 3
      if (closes) fence = null
      mayStart = fence === null
      return
    }
    if (mark) {
      fence = { mark: mark[2]!, indent: mark[1]!.length }
      return
    }
    const definition = mayStart && !MAY_BE_TITLE.test(lines[index + 1] ?? '') ? LINK_DEFINITION.exec(line) : null
    if (definition) {
      const name = linkName(definition[1]!)
      // The first of a name is the one that counts.
      if (!definitions.has(name)) definitions.set(name, line)
      lines[index] = ''
    } else mayStart = line.trim() === '' || /^#{1,6}[ \t]/u.test(line)
  })
  return fence || definitions.size === 0 ? null : { text: lines.join('\n'), definitions }
}

/** The definitions that the links of a part name, for the part's end; undefined for none. */
function definitionsFor(source: string, definitions: ReadonlyMap<string, string>): string | undefined {
  const named = new Set([...source.matchAll(/\[([^[\]]+)\]/gu)].map((match) => linkName(match[1]!)))
  const used = [...named].flatMap((name) => definitions.get(name) ?? [])
  return used.length > 0 ? used.join('\n') : undefined
}

/**
 * The parts to draw a file's preview from, or null for one that is shown as
 * its source: too long, or long and not to be split (a footnote is read into
 * the whole file).
 */
export function markdownPreviewParts(content: string): MarkdownPreviewPart[] | null {
  if (content.length > MAX_CHARS) return null
  // One kind of line break, and no byte order mark: neither draws anything,
  // and with either the text cannot be split.
  const text = maskMarkdownFrontmatter(content)
    .replace(/^\uFEFF/u, '')
    .replace(/\r\n?/gu, '\n')
  const whole = split(text)
  if (whole) return whole
  const taken = withoutLinkDefinitions(text)
  const parts = taken && split(taken.text)
  return parts
    ? parts.map((part) => {
        const definitions = definitionsFor(part.source, taken.definitions)
        return definitions ? { ...part, definitions } : part
      })
    : null
}

/** The text in parts that each read as they do in the whole, or null when one would be too long. */
function split(text: string): MarkdownPreviewPart[] | null {
  const { frozen, tail } = createMarkdownSplitter()(text)
  const parts: MarkdownPreviewPart[] = []
  let source = ''
  let firstLine = 0
  for (const segment of tail ? [...frozen, tail] : frozen) {
    if (segment.length > MAX_PART_CHARS) return null
    if (source && source.length + segment.length > PART_CHARS) {
      parts.push({ source, firstLine })
      firstLine += linesIn(source)
      source = ''
    }
    source += segment
  }
  if (source) parts.push({ source, firstLine })
  return parts
}

/** The changes that touch the part, by the part's own line numbers; undefined for none. */
function changesIn(part: MarkdownPreviewPart, changes: GitLineChange[]): GitLineChange[] | undefined {
  const last = part.firstLine + linesIn(part.source) + 1
  const own = changes.filter((change) => change.startLine <= last && change.endLine > part.firstLine)
  if (own.length === 0) return undefined
  return own.map((change) => ({
    ...change,
    startLine: Math.max(1, change.startLine - part.firstLine),
    endLine: change.endLine - part.firstLine,
  }))
}

const Part = memo(function Part({
  source,
  definitions,
  lineChanges,
}: {
  source: string
  definitions?: string
  lineChanges?: GitLineChange[]
}) {
  return <>{renderMarkdown(definitions ? `${source}\n\n${definitions}` : source, { bare: true, lineChanges })}</>
})

const whenIdle: (run: () => void) => () => void =
  typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function'
    ? (run) => {
        // Bounded, so a window that is never idle still finishes the document.
        const id = window.requestIdleCallback(run, { timeout: 200 })
        return () => window.cancelIdleCallback(id)
      }
    : (run) => {
        const id = setTimeout(run, 16)
        return () => clearTimeout(id)
      }

/** Key it by the file, so another file starts from its own first screens. */
export function MarkdownPreview({
  parts,
  lineChanges,
}: {
  parts: MarkdownPreviewPart[]
  lineChanges?: GitLineChange[]
}) {
  const [drawn, setDrawn] = useState(2)
  const more = drawn < parts.length
  useEffect(() => (more ? whenIdle(() => setDrawn((count) => count + 1)) : undefined), [drawn, more])
  const changes = useMemo(
    () => parts.map((part) => (lineChanges ? changesIn(part, lineChanges) : undefined)),
    [parts, lineChanges],
  )
  return (
    <div {...markdownRootProps()} aria-busy={more || undefined}>
      {parts.slice(0, drawn).map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? '\n' : null}
          <Part source={part.source} definitions={part.definitions} lineChanges={changes[index]} />
        </Fragment>
      ))}
    </div>
  )
}
