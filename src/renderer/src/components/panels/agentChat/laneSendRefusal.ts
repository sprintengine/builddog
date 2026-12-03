import { useEffect, useState } from 'react'

/**
 * Why the last message to an agent did not go, for the warning area above its
 * box. It belongs to one agent and one box: opening another agent, or a
 * question taking the box's place, clears it, so it never comes back stale.
 */
export function useLaneSendRefusal(laneId: string, boxCovered: boolean): [string | null, (why: string | null) => void] {
  const [refusal, setRefusal] = useState<{ laneId: string; why: string } | null>(null)
  useEffect(() => {
    if (boxCovered) setRefusal(null)
  }, [boxCovered])
  const set = (why: string | null) => setRefusal(why === null ? null : { laneId, why })
  // Held with the agent it is about, so another agent's view never shows it.
  return [refusal && refusal.laneId === laneId ? refusal.why : null, set]
}
