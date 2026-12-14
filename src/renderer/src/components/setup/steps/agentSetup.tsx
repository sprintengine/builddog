import { useEffect, useState } from 'react'

import type { AgentSetupImportRuntime, AgentSetupMode } from '../../../../../../packages/studio-protocol/src/public'
import { agentSetupImportCli, agentSyncHoldsWords, agentSyncRuntimeName } from '../../../../../shared/agent-sync-words'
import { copy } from '../../../../../shared/copy'
import {
  answerAgentSetupImport,
  chooseWindowAgentSetup,
  readAgentSetupImportOffer,
} from '../../../studio/agentSetupImport'
import CliIcon from '../../CliIcon'
import { SetupCard, SetupGlyphTile, SetupNote, SetupPick, SetupRow, SetupTick } from '../parts'
import { useSetupContinue, useSetupSkip, useSetupState, type SetupStep } from '../setupStep'

// The setup step: which setup this computer's agents read, and, with
// BuildDog's own, what to bring over into it from each agent's global folder.
// It is the one-time import (server/agent-setup-import/), so it shows only
// while that is still to be answered. That is only ever on a new install: an
// upgrade answers it by itself before setup could open.
//
// BuildDog's own setup is picked to begin with, with a row for each agent
// that has something to bring and every row ticked. Continue chooses the setup
// and, with BuildDog's own, imports the ticked rows. The existing setup hides
// the rows and leaves the offer open, so that a later switch to BuildDog's own
// in Settings ▸ Agents can still make it. Skip answers the offer with nothing.

const words = copy.setup.agentSetup
const choiceWords = copy.settings.agentSetupChoice

/** The step shows while the import is still to be answered. */
async function shows(): Promise<boolean> {
  const offer = await readAgentSetupImportOffer()
  return offer?.state === 'offered'
}

function AgentSetupBody() {
  const [choice, setChoice] = useSetupState<AgentSetupMode>('agentSetup.choice', 'builddog')
  // Read once while setup is open: with the existing setup chosen, the offer lists nothing.
  const [runtimes, setRuntimes] = useSetupState<AgentSetupImportRuntime[] | null>('agentSetup.runtimes', null)
  const [unticked, setUnticked] = useSetupState<string[]>('agentSetup.unticked', [])
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    if (runtimes) return
    let alive = true
    readAgentSetupImportOffer().then(
      (offer) => {
        if (alive) setRuntimes(offer?.runtimes ?? [])
      },
      () => {
        if (alive) setRuntimes([])
      },
    )
    return () => {
      alive = false
    }
    // Read once, when the step first shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const ticked = (runtimes ?? []).map((row) => row.runtime).filter((runtime) => !unticked.includes(runtime))

  useSetupContinue(async () => {
    setProblem(null)
    try {
      await chooseWindowAgentSetup(choice)
      if (choice === 'builddog') await answerAgentSetupImport(ticked)
    } catch (error) {
      setProblem(words.couldNotApply(error instanceof Error ? error.message : String(error)))
      return false
    }
    return true
  })

  useSetupSkip(async () => {
    await answerAgentSetupImport([])
  })

  const toggle = (runtime: string) =>
    setUnticked((before) =>
      before.includes(runtime) ? before.filter((other) => other !== runtime) : [...before, runtime],
    )

  return (
    <>
      <SetupPick<AgentSetupMode>
        ariaLabel={choiceWords.whichSetup}
        value={choice}
        onChange={setChoice}
        options={[
          { value: 'builddog', title: choiceWords.own, description: choiceWords.ownLine },
          { value: 'global', title: choiceWords.existing, description: choiceWords.existingLine },
        ]}
      />
      {choice === 'builddog' && runtimes && runtimes.length > 0 ? (
        <SetupCard>
          {runtimes.map((row) => {
            const cli = agentSetupImportCli(row.runtime)
            const on = !unticked.includes(row.runtime)
            return (
              <SetupRow
                key={row.runtime}
                glyph={
                  <SetupGlyphTile tone="plain">
                    <CliIcon cli={cli} />
                  </SetupGlyphTile>
                }
                title={agentSyncRuntimeName(cli)}
                description={agentSyncHoldsWords(row.holds)}
                trailing={<SetupTick checked={on} />}
                checked={on}
                onClick={() => toggle(row.runtime)}
              />
            )
          })}
        </SetupCard>
      ) : null}
      {problem ? <SetupNote>{problem}</SetupNote> : null}
    </>
  )
}

export const step: SetupStep = { words: copy.setup.agentSetup, Body: AgentSetupBody, shows }
