import { useMemo, useState } from 'react'

import { copy } from '../../../../../shared/copy'
import { plainError } from '../../../utils/plainError'
import { plainReason } from '../../../utils/reportFailure'
import { describeImportResult, defaultImportSelection, importableCount } from '../../onboarding/conversationImport'
import { ConversationImportPicker, importSelected } from '../../onboarding/ConversationImportPicker'
import { SetupProblem } from '../parts'
import { useSetupContinue, useSetupState, type SetupStep } from '../setupStep'
import { readSetupImportScan, useSetupImportScan } from './useSetupImportScan'

// The chats step: the conversations that the person had with their agents
// outside BuildDog, offered as the last day, the last week (ticked to begin
// with) and the last 30 days, or chosen by hand. Continue brings the ticked
// ones in through the same picker and import that Settings uses
// (onboarding/ConversationImportPicker.tsx). With nothing to bring in, the
// step is passed over.

// How long the walk to this step waits for the scan before it shows the step
// anyway, with the wait in it.
const SCAN_PATIENCE_MS = 1500

/** Passed over when the agents saved nothing that is not a chat here already. */
async function shows(): Promise<boolean> {
  const scan = await Promise.race([
    readSetupImportScan(),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), SCAN_PATIENCE_MS)),
  ])
  return scan?.status !== 'ready' || importableCount(scan.folders) > 0
}

function ChatsBody() {
  const { scan, retry } = useSetupImportScan()
  const folders = useMemo(() => (scan.status === 'ready' ? scan.folders : []), [scan])
  // Null until the person changes a tick: the default range follows the scan until then.
  const [chosen, setChosen] = useSetupState<string[] | null>('chats.selected', null)
  const [importError, setImportError] = useState<string | null>(null)
  const selected = useMemo(
    () => (chosen ? new Set(chosen) : defaultImportSelection(folders, Date.now())),
    [chosen, folders],
  )

  useSetupContinue(async () => {
    setImportError(null)
    // Pressed while the scan is still reading: Continue waits for it, busy, and then takes the usual answer.
    const read = scan.status === 'loading' ? await readSetupImportScan() : scan
    if (read.status === 'error' && scan.status === 'loading') return false
    const offered = read.status === 'ready' ? read.folders : []
    let result: Awaited<ReturnType<typeof importSelected>>
    try {
      result = await importSelected(
        offered,
        scan.status === 'loading' ? defaultImportSelection(offered, Date.now()) : selected,
      )
    } catch (error) {
      setImportError(
        copy.onboarding.conversationImport.couldnTImport(plainReason(copy.setup.chats.headline.join(' '), error)),
      )
      return false
    }
    // Nothing ticked, or some chats came across: go on. Settings can bring in the rest later.
    if (!result || (result.ok && (result.imported.length > 0 || result.failed.length === 0))) return
    const said = describeImportResult(result)
    setImportError(said.description ? `${said.title} ${said.description}` : said.title)
    return false
  })

  if (scan.status === 'error')
    return (
      <SetupProblem onRetry={retry}>
        {copy.onboarding.conversationImportPicker.couldnTReadSavedSessions} {plainError(scan.message).text}
      </SetupProblem>
    )
  return (
    <>
      <ConversationImportPicker scan={scan} selected={selected} onSelectedChange={(next) => setChosen([...next])} />
      {importError ? <SetupProblem>{importError}</SetupProblem> : null}
    </>
  )
}

export const step: SetupStep = { words: copy.setup.chats, Body: ChatsBody, shows }
