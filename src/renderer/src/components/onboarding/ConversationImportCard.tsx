import { GhostButton, PrimaryButton } from '../ui'
import { ConversationImportPicker, useConversationImportSelection } from './ConversationImportPicker'
import { FirstRunCard } from './FirstRunCard'
import type { ConversationImportScan } from './useConversationImportScan'
import { copy } from '../../../../shared/copy'

// The first-run offer of the conversations this person already had with their
// agents outside BuildDog. "Not now" leaves the import in Settings → Agents
// for whenever they want it.
//
// Only shown once the scan has found something (onboardingState.ts), so the
// card always opens on a list.
export default function ConversationImportCard({
  scan,
  onDone,
}: {
  scan: Extract<ConversationImportScan, { status: 'ready' }>
  onDone: () => void
}) {
  const { selected, setSelected, importing, runImport } = useConversationImportSelection(scan.folders)
  return (
    <FirstRunCard
      widthClassName="max-w-[520px]"
      title={copy.onboarding.conversationImportCard.importYourConversations}
      detail={copy.onboarding.conversationImportCard.originalsStay}
      footer={
        <>
          <GhostButton size="sm" disabled={importing} onClick={onDone}>
            {copy.onboarding.conversationImportCard.notNow}
          </GhostButton>
          <PrimaryButton
            size="sm"
            busy={importing}
            disabled={!importing && selected.size === 0}
            onClick={() => {
              void runImport().then((imported) => {
                if (imported) onDone()
              })
            }}
          >
            {copy.onboarding.conversationImportCard.importSessions(selected.size)}
          </PrimaryButton>
        </>
      }
    >
      <ConversationImportPicker scan={scan} selected={selected} onSelectedChange={setSelected} disabled={importing} />
    </FirstRunCard>
  )
}
