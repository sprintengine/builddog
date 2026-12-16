import React from 'react'

// The composer's own marks (owner ruling 2026-10-04): the "+" that opens the
// composer's options, the three "Start as" choices, the options' rows and the
// round send's arrow. 16-grid, stroke 1.4, line work in currentColor, sized
// and inked by the caller. The plain terminal's frame is `TerminalPromptGlyph`
// (ui/CodeBlockGlyphs), which is the same drawing, so it has no twin here.
//
// Spec: design-system/components/glyphs/component.md → "Composer".

type GlyphProps = { className?: string }

function Stroke({ d, className }: { d: string; className?: string }): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <path d={d} stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** The "+" that opens the composer's options. `glyphs/plus.svg`. */
export function ComposerPlusGlyph({ className }: GlyphProps): React.JSX.Element {
  return <Stroke className={className} d="M8 3.2v9.6M3.2 8h9.6" />
}

/** A chat: a speech bubble. "Start as Conversation". `glyphs/conversation.svg`. */
export function ConversationGlyph({ className }: GlyphProps): React.JSX.Element {
  return (
    <Stroke
      className={className}
      d="M2.6 4.1c0-.8.7-1.5 1.5-1.5h7.8c.8 0 1.5.7 1.5 1.5v5.4c0 .8-.7 1.5-1.5 1.5H7.2l-3 2.4V11h-.1c-.8 0-1.5-.7-1.5-1.5Z"
    />
  )
}

/**
 * A terminal frame with a prompt and a small plus of activity in its corner:
 * a CLI agent running in a terminal. "Start as Terminal agent".
 * `glyphs/terminal-agent.svg`.
 */
export function TerminalAgentGlyph({ className }: GlyphProps): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <rect x="2" y="3" width="12" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M4.8 6.4 6.6 8l-1.8 1.6M11.2 5.4v2.6M9.9 6.7h2.6"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** A paper clip: attach files. `glyphs/attach.svg`. */
export function AttachGlyph({ className }: GlyphProps): React.JSX.Element {
  return (
    <Stroke
      className={className}
      d="M10.6 5.6 6.4 9.8a1.3 1.3 0 0 0 1.8 1.8l4.6-4.6a2.6 2.6 0 0 0-3.7-3.7L4.4 8a3.9 3.9 0 0 0 5.5 5.5l3.4-3.4"
    />
  )
}

/** A puzzle piece: skills, plugins and MCP servers. `glyphs/plugins.svg`. */
export function PluginsGlyph({ className }: GlyphProps): React.JSX.Element {
  return <Stroke className={className} d="M3 5.4h2.4a1.4 1.4 0 1 1 2.8 0h2.4v2.4a1.4 1.4 0 1 1 0 2.8V13H3Z" />
}

/** A microphone on its stand: dictate into the message box. `glyphs/microphone.svg`. */
export function MicrophoneGlyph({ className }: GlyphProps): React.JSX.Element {
  return (
    <Stroke className={className} d="M6 4.2a2 2 0 0 1 4 0v3.4a2 2 0 0 1-4 0ZM3.6 7.4a4.4 4.4 0 0 0 8.8 0M8 11.8v2" />
  )
}

/** An arrow up: the round send. `glyphs/send.svg`. */
export function SendGlyph({ className }: GlyphProps): React.JSX.Element {
  return <Stroke className={className} d="M8 12.8V3.6M4.3 7.3 8 3.6l3.7 3.7" />
}

/**
 * A list with a plus: the round send while the agent works, when the message
 * waits for the turn's end. `glyphs/queue.svg`.
 */
export function QueueGlyph({ className }: GlyphProps): React.JSX.Element {
  return <Stroke className={className} d="M2.8 4.2h7.4M2.8 8h7.4M2.8 11.8h4.4M11.8 9.6v4.4M9.6 11.8H14" />
}

/**
 * An arrow turning up and on: the round send while the agent works, when the
 * message goes into the running turn. `glyphs/steer.svg`.
 */
export function SteerGlyph({ className }: GlyphProps): React.JSX.Element {
  return <Stroke className={className} d="M3.6 12.8V9.4a3 3 0 0 1 3-3h6.2M9.6 3.2l3.2 3.2-3.2 3.2" />
}

/**
 * A folder holding a commit node: a checkout in its own directory. The Git
 * panel's Worktrees view, and the composer strip's Worktree switch.
 * `glyphs/worktree.svg`.
 */
export function WorktreeGlyph({ className }: GlyphProps): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={className} fill="none">
      <path
        d="M1.75 4.75c0-.83.67-1.5 1.5-1.5h3.1l1.5 1.5h5.4c.83 0 1.5.67 1.5 1.5v6c0 .83-.67 1.5-1.5 1.5H3.25c-.83 0-1.5-.67-1.5-1.5z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="9.6" r="1.25" stroke="currentColor" strokeWidth="1.2" />
      <path d="M4.25 9.6h2.5M9.25 9.6h2.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

/**
 * A cube drawn in isometric outline, its top and right faces shaded: a
 * container. New chat's cube, which picks where a chat runs (owner ruling 2026-11-15). Still:
 * it never spins or pulses, whatever the container is doing.
 * `glyphs/container.svg`.
 */
export function ContainerGlyph({ className }: GlyphProps): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <path d="M8 1.6 13.6 4.8 8 8 2.4 4.8Z" fill="currentColor" fillOpacity=".45" />
      <path d="M13.6 4.8V11.2L8 14.4V8Z" fill="currentColor" fillOpacity=".18" />
      <path
        d="M8 1.6 13.6 4.8V11.2L8 14.4 2.4 11.2V4.8ZM2.4 4.8 8 8 13.6 4.8M8 8V14.4"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

// The "+" menu's "This chat" rows and the Actions card (app-shell redesign,
// owner 2026-12-03): what can be done to the chat as a whole.

/** Two arrows closing on a line: compact the conversation. `glyphs/compact.svg`, the turn's own compaction mark. */
export function CompactChatGlyph({ className }: GlyphProps): React.JSX.Element {
  return <Stroke className={className} d="M2.5 8h11M8 2.5V6M6 4l2 2 2-2M8 13.5V10M6 12l2-2 2 2" />
}

/** A chat's page with an arrow leaving it: hand off to a new chat. `glyphs/hand-off.svg`. */
export function HandOffGlyph({ className }: GlyphProps): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <rect x="2" y="3.2" width="6.2" height="9.6" rx="1.3" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M10.4 8h3.8M12.4 6.1 14.2 8l-1.8 1.9"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * A line with a second line leaving it: fork the chat. Its own drawing, not
 * the git branch's, so a fork of a chat never reads as a git branch.
 * `glyphs/fork-chat.svg`.
 */
export function ForkChatGlyph({ className }: GlyphProps): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <path
        d="M4.2 5.2v5.6M11.8 6.8c0 2.8-4.4 2.4-7.1 4.3"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="4.2" cy="3.7" r="1.5" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="4.2" cy="12.3" r="1.5" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="11.8" cy="5.3" r="1.5" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  )
}

/**
 * A circle turning back on itself: rewind the conversation. No clock hands,
 * so it is not `glyphs/history.svg` (the past, the Git log).
 * `glyphs/rewind-chat.svg`.
 */
export function RewindChatGlyph({ className }: GlyphProps): React.JSX.Element {
  return <Stroke className={className} d="M2.8 8a5.2 5.2 0 1 0 1.6-3.8M2.8 2.6v2.9h2.9" />
}

/** A bolt: every action for this chat, the Actions card. `glyphs/actions.svg`. */
export function ActionsGlyph({ className }: GlyphProps): React.JSX.Element {
  return <Stroke className={className} d="M8.9 2 3.4 9h4.1l-.6 5 5.7-7.1H8.4z" />
}

/**
 * A node joined to four around it: a knowledge base. The "+" menu's Knowledge
 * base row and New chat's knowledge chip, in the knowledge pill's purple
 * where it stands for one that is set. `glyphs/knowledge.svg`.
 */
export function KnowledgeGlyph({ className }: GlyphProps): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <circle cx="8" cy="8" r="1.9" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="3.2" cy="3.9" r="1.3" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="12.8" cy="3.9" r="1.3" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="3.2" cy="12.1" r="1.3" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="12.8" cy="12.1" r="1.3" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M6.6 6.8 4.2 4.7M9.4 6.8l2.4-2.1M6.6 9.2l-2.4 2.1M9.4 9.2l2.4 2.1"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  )
}

/**
 * Two steps joined into a third: a workflow, a script that runs agents in
 * phases. The Workflow pill, the conversation's Workflow row and the board's
 * header, in the workflow's sand. `glyphs/workflow.svg`.
 */
export function WorkflowGlyph({ className }: GlyphProps): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <rect x="2" y="2.6" width="4" height="3.4" rx="0.9" stroke="currentColor" strokeWidth="1.3" />
      <rect x="10" y="2.6" width="4" height="3.4" rx="0.9" stroke="currentColor" strokeWidth="1.3" />
      <rect x="6" y="10" width="4" height="3.4" rx="0.9" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M6 4.3h4M12 6v1.6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6M8 8.6V10"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * A bound book with a bookmark: a repository. A knowledge base kept as a
 * GitHub repository. `glyphs/repository.svg`.
 */
export function RepositoryGlyph({ className }: GlyphProps): React.JSX.Element {
  return (
    <Stroke
      className={className}
      d="M4.6 12.4h8V2.6H4.6c-.9 0-1.6.7-1.6 1.6v8.6c0 .9.7 1.6 1.6 1.6h1.8M3 12.4c0-.9.7-1.6 1.6-1.6h8M8 13.2v1.4l1-.7 1 .7v-1.4"
    />
  )
}
