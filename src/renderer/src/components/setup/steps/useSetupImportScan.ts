import { useEffect } from 'react'

import { useConversationImportScan, type ConversationImportScan } from '../../onboarding/useConversationImportScan'
import { useSetupState } from '../setupStep'

/**
 * The conversations that the agents saved, read once while setup is
 * open. The projects step lists their folders and the chats step lists the
 * sessions themselves, so the answer is held in setup's state and the second
 * step does not walk the agents' homes again. A scan that failed is not held, so the
 * next step tries once more.
 */
export function useSetupImportScan(): ConversationImportScan {
  const [held, setHeld] = useSetupState<ConversationImportScan | null>('importScan', null)
  const scan = useConversationImportScan(held === null)
  useEffect(() => {
    if (held === null && scan.status === 'ready') setHeld(scan)
  }, [held, scan, setHeld])
  return held ?? scan
}
