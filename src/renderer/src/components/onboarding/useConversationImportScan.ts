import { useEffect, useState } from 'react'

import type { ConversationImportFolder } from '../../../../shared/electron-api'
import { windowChatStores } from '../../studio/chatStores'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'

// Apart from the picker so the shell can ask whether there is anything to
// offer without loading the list that offers it.

export type ConversationImportScan =
  | { status: 'loading' }
  | { status: 'ready'; folders: ConversationImportFolder[] }
  | { status: 'error'; message: string }

/** Read what the CLIs saved, once per mount, and again each time that `attempt` changes. */
export function useConversationImportScan(enabled = true, attempt = 0): ConversationImportScan {
  const [scan, setScan] = useState<ConversationImportScan>({ status: 'loading' })
  useEffect(() => {
    if (!enabled) return
    let disposed = false
    setScan((before) => (before.status === 'loading' ? before : { status: 'loading' }))
    const stores = windowChatStores()
    if (!stores) {
      setScan({ status: 'error', message: copy.onboarding.useConversationImportScan.thisWindowReachesNoStudio })
      return
    }
    void stores
      .scanImportableConversations()
      .then((result) => {
        if (disposed) return
        setScan(result.ok ? { status: 'ready', folders: result.folders } : { status: 'error', message: result.message })
      })
      .catch((error: unknown) => {
        if (!disposed) setScan({ status: 'error', message: errorMessage(error) })
      })
    return () => {
      disposed = true
    }
  }, [enabled, attempt])
  return scan
}
