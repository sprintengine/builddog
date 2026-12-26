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

export type MarkdownPreviewPart = { source: string; firstLine: number }

const linesIn = (text: string): number => text.split('\n').length - 1

/**
 * The parts to draw a file's preview from, or null for one that is shown as
 * its source: too long, or long and not to be split (a link defined at its
 * foot is read into every line above it).
 */
export function markdownPreviewParts(content: string): MarkdownPreviewPart[] | null {
  if (content.length > MAX_CHARS) return null
  // One kind of line break, and no byte order mark: neither draws anything,
  // and with either the text cannot be split.
  const text = maskMarkdownFrontmatter(content)
    .replace(/^\uFEFF/u, '')
    .replace(/\r\n?/gu, '\n')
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

const Part = memo(function Part({ source, lineChanges }: { source: string; lineChanges?: GitLineChange[] }) {
  return <>{renderMarkdown(source, { bare: true, lineChanges })}</>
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
          <Part source={part.source} lineChanges={changes[index]} />
        </Fragment>
      ))}
    </div>
  )
}
