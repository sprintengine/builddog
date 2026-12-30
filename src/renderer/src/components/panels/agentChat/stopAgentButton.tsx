import { useState } from 'react'

import { copy } from '../../../../../shared/copy'
import { IconButton, Tooltip } from '../../ui'
import { StopGlyph } from './stopGlyph'

// In a file of its own because the agent's card draws it at launch, and the
// transcript's rows, which draw it too, arrive with the chat view's chunk
// (scripts/lint-startup-graph.mjs).

const words = copy.panels.agentChat.timelineRows

// Stops this agent alone; the chat and its turn go on. Shown beside a lane or
// on an agent's card while the agent runs, and held as stopping once asked.
// It goes with the agent's end, which is how a stop shows that it worked: the
// agent reports itself stopped. A stop the chat refused (said where the chat
// says any refusal), or that never reached it, offers it again.
export function StopAgentButton({
  laneId,
  stop,
  size = 'xs',
}: {
  laneId: string
  stop: (laneId: string) => Promise<boolean>
  /** `md` in an agent's own box, the size a chat's Stop is there; `sm` on a row of the Subagents list. */
  size?: 'xs' | 'sm' | 'md'
}) {
  const [stopping, setStopping] = useState(false)
  return (
    <Tooltip content={stopping ? words.stoppingThisAgent : words.stopThisAgent}>
      <IconButton
        size={size}
        aria-label={stopping ? words.stoppingThisAgent2 : words.stopThisAgent}
        busy={stopping}
        className="shrink-0"
        onClick={() => {
          setStopping(true)
          void stop(laneId)
            .catch(() => false)
            .then((asked) => {
              if (!asked) setStopping(false)
            })
        }}
      >
        <StopGlyph className={size === 'xs' ? 'icon-xs' : 'icon-sm'} />
      </IconButton>
    </Tooltip>
  )
}
