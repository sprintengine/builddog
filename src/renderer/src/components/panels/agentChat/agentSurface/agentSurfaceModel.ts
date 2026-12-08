import {
  isStudioAgentSurfaceId,
  type StudioAgentSurfacePress,
  type StudioAgentSurfaceState,
} from '../../../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../../../shared/copy'
import type { TranscriptToolEntry } from '../conversationProjection'

// What a chat's card for a surface that its agent drew reads off the call and
// the surface's state: which surface the call drew, and the one line under it
// that says what came of a press.

const t = copy.panels.agentChat.agentSurface

/**
 * The id that the agent gave the surface: from the call's input, so the card
 * finds the surface while the call still runs, or from its answer when the
 * input was too large to keep. Null when neither names one.
 */
export function agentSurfaceIdOf(tool: Pick<TranscriptToolEntry, 'input' | 'output'>): string | null {
  const given = (tool.input as Record<string, unknown> | undefined)?.surfaceId
  if (isStudioAgentSurfaceId(given)) return given
  if (!tool.output) return null
  try {
    const answered = (JSON.parse(tool.output) as Record<string, unknown> | null)?.surfaceId
    return isStudioAgentSurfaceId(answered) ? answered : null
  } catch {
    return null
  }
}

const chose = (press: StudioAgentSurfacePress) => (press.by ? t.choseOn(press.by, press.label) : t.chose(press.label))

/** The line under the surface: the choice that answered it, the press sent to the agent, or that it was closed. */
export function agentSurfaceLine(state: StudioAgentSurfaceState | null): string | null {
  if (!state) return null
  switch (state.state) {
    case 'answered':
      return chose(state.choice)
    case 'closed':
      return state.choice ? chose(state.choice) : t.closed
    case 'open':
      if (!state.sent) return null
      return state.sent.waiting ? t.sentWaiting(state.sent.label) : t.sent(state.sent.label)
  }
}
