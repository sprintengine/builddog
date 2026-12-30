import React from 'react'

/**
 * The children of a control, with its words in boxes that can shrink. Text put
 * straight into a flex box cannot, so a long name ran over the control's own
 * edge. Neighbouring pieces of text are one run (`v{version}`, `{count} left`),
 * and what is not text, such as a glyph, is left as it is and keeps its size.
 */
export function wordRuns(
  children: React.ReactNode,
  onPointerEnter?: React.PointerEventHandler<HTMLElement>,
): React.ReactNode[] {
  const parts: React.ReactNode[] = []
  let words = ''
  const endRun = (): void => {
    if (words)
      parts.push(
        <span key={`words-${parts.length}`} className="min-w-0 truncate" onPointerEnter={onPointerEnter}>
          {words}
        </span>,
      )
    words = ''
  }
  for (const child of React.Children.toArray(children)) {
    if (typeof child === 'string' || typeof child === 'number') words += child
    else {
      endRun()
      parts.push(child)
    }
  }
  endRun()
  return parts
}
