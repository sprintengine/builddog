import React, { useState } from 'react'

import type { AgentSetupImportRuntime } from '../../../../../packages/studio-protocol/src/public'
import { agentSetupImportCli, agentSyncHoldsWords, agentSyncRuntimeName } from '../../../../shared/agent-sync-words'
import { copy } from '../../../../shared/copy'
import { plainReason } from '../../utils/reportFailure'
import { showToast } from '../../store/toastStore'
import { answerAgentSetupImport } from '../../studio/agentSetupImport'
import CliIcon from '../CliIcon'
import { Checkbox, PrimaryButton, ProviderRow } from '../ui'
import { SettingCard } from './SettingsAtoms'

// The one-time import of the person's existing setup, as Settings ▸ Agents
// offers it when this machine switches from the existing setup to BuildDog's
// own and the import is still to be answered: the same rows as first-run
// setup's, one for each agent that has something to bring, each ticked to
// begin with. Import brings the ticked ones over and answers the offer for
// good, and with none ticked it is the person saying no.

const words = copy.settings.agentSetupChoice

export function AgentSetupImportRows({
  runtimes,
  onAnswered,
}: {
  runtimes: readonly AgentSetupImportRuntime[]
  /** Told once the offer has been answered, so that the rows go. */
  onAnswered: () => void
}): React.JSX.Element {
  const [unticked, setUnticked] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)

  const bringOver = async () => {
    setBusy(true)
    try {
      await answerAgentSetupImport(runtimes.map((row) => row.runtime).filter((name) => !unticked.includes(name)))
      onAnswered()
    } catch (error) {
      showToast({
        tone: 'error',
        title: words.couldNotImport(plainReason(words.couldNotImport(''), error)),
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <SettingCard as="ul" ariaLabel={words.importRows}>
        {runtimes.map((row) => {
          const cli = agentSetupImportCli(row.runtime)
          const name = agentSyncRuntimeName(cli)
          return (
            <ProviderRow
              key={row.runtime}
              as="li"
              surface="card"
              icon={<CliIcon cli={cli} className="size-icon-lg text-[color:var(--text-default)]" />}
              name={name}
              stateLine={agentSyncHoldsWords(row.holds)}
              actions={
                <Checkbox
                  checked={!unticked.includes(row.runtime)}
                  ariaLabel={words.bringOver(name)}
                  onChange={(on) =>
                    setUnticked((before) =>
                      on ? before.filter((other) => other !== row.runtime) : [...before, row.runtime],
                    )
                  }
                />
              }
            />
          )
        })}
      </SettingCard>
      <div className="flex justify-end">
        <PrimaryButton size="sm" busy={busy} onClick={() => void bringOver()}>
          {words.importSetup}
        </PrimaryButton>
      </div>
    </>
  )
}
