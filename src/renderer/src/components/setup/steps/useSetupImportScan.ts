import { useCallback, useEffect, useState } from 'react'

import { useConversationImportScan, type ConversationImportScan } from '../../onboarding/useConversationImportScan'
import { useSetupState } from '../setupStep'

/**
 * The conversations that the agents saved, read once while setup is
 * open. The projects step lists their folders and the chats step lists the
 * sessions themselves, so the answer is held in setup's state and the second
 * step does not walk the agents' homes again. A scan that failed is not held, so the
 * next step tries once more, and so does `retry`.
 */
export function useSetupImportScan(): { scan: ConversationImportScan; retry: () => void } {
  const [held, setHeld] = useSetupState<ConversationImportScan | null>('importScan', null)
  const [attempt, setAttempt] = useState(0)
  const scan = useConversationImportScan(held === null, attempt)
  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  useEffect(() => {
    if (held === null && scan.status === 'ready') setHeld(scan)
  }, [held, scan, setHeld])
  return { scan: held ?? scan, retry }
}
