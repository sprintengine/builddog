import { useMemo, useState } from 'react'

import { copy } from '../../../../../shared/copy'
import { errorMessage } from '../../../../../shared/errors'
import { describeImportResult, defaultImportSelection } from '../../onboarding/conversationImport'
import { ConversationImportPicker, importSelected } from '../../onboarding/ConversationImportPicker'
import { SetupProblem } from '../parts'
import { useSetupContinue, useSetupState, type SetupStep } from '../setupStep'
import { useSetupImportScan } from './useSetupImportScan'

// The chats step: the conversations that the person had with their agents
// outside BuildDog, offered as the last day, the last week (ticked to begin
// with) and the last 30 days, or chosen by hand. Continue brings the ticked
// ones in through the same picker and import that Settings uses
// (onboarding/ConversationImportPicker.tsx). The step is whole in itself: any
// setup can place it, with its words, by its `step`.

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
    // Continue while the scan is still reading waits for it, so the usual answer is not lost.
    if (scan.status === 'loading') return false
    setImportError(null)
    let result: Awaited<ReturnType<typeof importSelected>>
    try {
      result = await importSelected(folders, selected)
    } catch (error) {
      setImportError(errorMessage(error))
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
        {copy.onboarding.conversationImportPicker.couldnTReadSavedSessions} {scan.message}
      </SetupProblem>
    )
  return (
    <>
      <ConversationImportPicker scan={scan} selected={selected} onSelectedChange={(next) => setChosen([...next])} />
      {importError ? <SetupProblem>{importError}</SetupProblem> : null}
    </>
  )
}

export const step: SetupStep = { words: copy.setup.chats, Body: ChatsBody }
