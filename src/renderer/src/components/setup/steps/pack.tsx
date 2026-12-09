import type React from 'react'

import { copy } from '../../../../../shared/copy'
import { CardButton } from '../../ui/CardButton'
import { SetupGlyphTile } from '../parts'
import { useSetupNavigation, type SetupStep, type SetupStepId } from '../setupStep'

// Your pack: the hub after the five short steps. Each tile opens an optional
// sub-step, and a sub-step left with Done turns its tile into a tick. Setup
// needs none of them, so Finish is always one press away.

const GLYPHS: Record<string, React.ReactElement> = {
  machines: (
    <svg
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2" y="3" width="14" height="9" rx="1.5" />
      <path d="M6.5 15.5h5M9 12v3.5" />
    </svg>
  ),
  phone: (
    <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round">
      <rect x="5" y="1.8" width="8" height="14.4" rx="2" />
      <path d="M8 13.6h2" />
    </svg>
  ),
  extensions: (
    <svg viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round">
      <path d="M3 6h3.2a1.8 1.8 0 113.6 0H13v3.2a1.8 1.8 0 110 3.6V16H3z" />
    </svg>
  ),
  plugins: (
    <svg
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6.5 2v4M11.5 2v4M4.5 6h9v3a4.5 4.5 0 01-9 0zM9 13.5V16" />
    </svg>
  ),
}

const DONE_GLYPH = (
  <svg
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={2.2}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M3 8.5l3.2 3.2L13 4.8" />
  </svg>
)

/** The sub-steps that the pack's tiles open, in the order that the tiles are drawn. */
const PACK_SUB_STEPS = ['machines', 'phone', 'extensions', 'plugins'] as const satisfies readonly SetupStepId[]

function PackBody() {
  const { openSubStep, subStepDone } = useSetupNavigation()
  return (
    <div className="setup-hub">
      {PACK_SUB_STEPS.map((id) => {
        const words = copy.setup[id]
        const done = subStepDone(id)
        return (
          <CardButton key={id} variant="raised" className="setup-hub-tile" onClick={() => openSubStep(id)}>
            <SetupGlyphTile tone={done ? 'good' : 'ink'}>{done ? DONE_GLYPH : GLYPHS[id]}</SetupGlyphTile>
            <span className="setup-row-text">
              <span className="setup-row-title">{words.name}</span>
              <span className="setup-hub-summary">{done ? copy.setup.frame.setUp : words.summary}</span>
            </span>
          </CardButton>
        )
      })}
    </div>
  )
}

export const step: SetupStep = { words: copy.setup.pack, Body: PackBody }
