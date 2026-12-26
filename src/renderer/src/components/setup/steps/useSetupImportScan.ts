import { useCallback, useEffect, useSyncExternalStore } from 'react'

import { copy } from '../../../../../shared/copy'
import { errorMessage } from '../../../../../shared/errors'
import { windowChatStores } from '../../../studio/chatStores'
import type { ConversationImportScan } from '../../onboarding/useConversationImportScan'
import { useFirstRunSetup } from '../firstRunSetup'

// The conversations that the agents saved, read once while setup is open. The
// projects step lists their folders, the chats step lists the sessions
// themselves, and the frame asks before either whether there is anything to
// list, so the one answer is held here and not by a step's body. It is dropped
// when setup hands the window back, and a scan that failed runs again for the
// next step that asks.

type Held = { setup: number; scan: ConversationImportScan; settled: Promise<ConversationImportScan> }

let held: Held | null = null
const listeners = new Set<() => void>()
const LOADING: ConversationImportScan = { status: 'loading' }

async function read(): Promise<ConversationImportScan> {
  const stores = windowChatStores()
  if (!stores) return { status: 'error', message: copy.onboarding.useConversationImportScan.thisWindowReachesNoStudio }
  try {
    const result = await stores.scanImportableConversations()
    return result.ok ? { status: 'ready', folders: result.folders } : { status: 'error', message: result.message }
  } catch (error) {
    return { status: 'error', message: errorMessage(error) }
  }
}

const isHeld = () => held !== null && held.setup === useFirstRunSetup.getState().handBacks

/** The scan's answer, which starts it when it is not running and was not read. */
export function readSetupImportScan(again = false): Promise<ConversationImportScan> {
  if (held && isHeld() && !(again && held.scan.status === 'error')) return held.settled
  const settled = read()
  const mine: Held = { setup: useFirstRunSetup.getState().handBacks, scan: LOADING, settled }
  held = mine
  const tell = () => {
    for (const listener of listeners) listener()
  }
  tell()
  void settled.then((scan) => {
    mine.scan = scan
    tell()
  })
  return settled
}

export function useSetupImportScan(): { scan: ConversationImportScan; retry: () => void } {
  const scan = useSyncExternalStore(
    useCallback((changed) => {
      listeners.add(changed)
      return () => listeners.delete(changed)
    }, []),
    () => (held && isHeld() ? held.scan : LOADING),
  )
  useEffect(() => void readSetupImportScan(true), [])
  const retry = useCallback(() => void readSetupImportScan(true), [])
  return { scan, retry }
}
