import React from 'react'

// A round speech bubble: put a comment on a place in what is being looked at.
// Round, where a chat's bubble (`ConversationGlyph`) is square, because on its
// own in a button's square a square bubble reads as a box inside a box (owner
// ruling 2026-12-29). `design-system/glyphs/comment.svg` is the
// framework-neutral sample.

export function CommentGlyph({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M8 2.6c3.3 0 5.8 2.2 5.8 5s-2.5 5-5.8 5c-.8 0-1.6-.1-2.3-.4l-2.9 1.1.8-2.6c-.9-.8-1.4-1.9-1.4-3.1 0-2.8 2.5-5 5.8-5Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
