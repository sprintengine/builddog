import { useState } from 'react'

/**
 * Why the last message to an agent did not go, for the warning area above its
 * box. It belongs to one agent, so opening another agent's view never shows it.
 */
export function useLaneSendRefusal(laneId: string): [string | null, (why: string | null) => void] {
  const [refusal, setRefusal] = useState<{ laneId: string; why: string } | null>(null)
  const set = (why: string | null) => setRefusal(why === null ? null : { laneId, why })
  return [refusal && refusal.laneId === laneId ? refusal.why : null, set]
}
