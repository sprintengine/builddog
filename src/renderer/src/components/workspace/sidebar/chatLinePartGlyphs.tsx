import type { ReactNode } from 'react'

import type { ChatLinePart } from '../../../../../shared/chat-line-parts'
import { MachineKindGlyph } from '../../ui'

// The glyph of each part that a one-line row can show before its title, drawn
// the same in the chat list's menu and in Settings ▸ Appearance: a picture for
// the project's icon, letters for its name, a computer for the connection.

const STROKE = { stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

export const CHAT_LINE_PART_GLYPH: Record<ChatLinePart, ReactNode> = {
  icon: (
    <svg viewBox="0 0 16 16" fill="none" className="icon-sm" aria-hidden="true">
      <rect x="2.5" y="2.5" width="11" height="11" rx="3" {...STROKE} />
      <circle cx="6" cy="6.2" r="1.1" {...STROKE} />
      <path d="M3 11.5L6.4 8.9L8.6 10.5L10.6 8.4L13.2 10.8" {...STROKE} />
    </svg>
  ),
  name: (
    <svg viewBox="0 0 16 16" fill="none" className="icon-sm" aria-hidden="true">
      <path d="M3.5 4.75V3.5H12.5V4.75M8 3.5V12.5M6.25 12.5H9.75" {...STROKE} />
    </svg>
  ),
  connection: <MachineKindGlyph kind="desktop" className="icon-sm" />,
}
